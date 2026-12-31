"""Exercise the Flow 3 client with the sibling checkout's fake CARLA world."""
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, Mock, patch

SCRIPTS = Path(__file__).resolve().parents[1]
with patch.object(sys, "path", [str(SCRIPTS), str(SCRIPTS.parents[1] / "Backend" / "tools"), *sys.path]):
    import flow3_carla as client
    import test_carla_record_run as fixtures


ORACLE = {
    "disabledChecks": [],
    "speedingToleranceKmh": 10,
    "speedingMinDurationS": 2,
    "freezingMaxStillS": 2,
    "routeGoalToleranceM": 5,
}


class CampaignCheckTests(unittest.TestCase):
    def test_freezing_requires_one_continuous_interval_outside_the_goal(self):
        checks = client.CampaignChecks({**ORACLE, "freezingMaxStillS": 20})
        header = {"warmup_s": 1, "goal": {"x": 55, "y": 0}}
        ego = {"x": 0, "y": 0, "vx": 0, "vy": 0, "speed_limit_kmh": 30}
        for t, x, vx in [(0, 0, 0), (1, 0, 0), (21, 0, 0), (21.05, 0, 1),
                         (21.1, 50, 0), (42, 50, 0), (42.05, 49, 0), (62.05, 49, 0)]:
            self.assertIsNone(checks.motion_failure(header, {**ego, "x": x, "vx": vx}, t), t)
        self.assertEqual(checks.motion_failure(header, {**ego, "x": 49}, 62.1), "freezing")

    def test_stopped_ahead_uses_road_lane_or_lateral_offset_and_all_actor_types(self):
        ego = {"x": 2, "y": 3, "road_id": 4, "lane_id": -1}
        actor = {**ego, "x": 17, "vx": 0, "vy": 0}
        for changes, expected in [
            ({"type": "walker", "vy": 0.099}, True),
            ({"type": "static"}, True),
            ({"vy": 0.1}, False),
            ({"x": 17.001}, False),
            ({"x": 2}, False),
            ({"x": 1}, False),
            ({"lane_id": -2}, False),
            ({"x": 10, "y": 5}, True),  # Same road and lane, no lateral test.
            ({"road_id": 5, "lane_id": 1, "x": 10, "y": 4.75}, True),
            ({"road_id": 5, "x": 10, "y": 1.249}, False),
        ]:
            with self.subTest(changes=changes):
                self.assertEqual(client.stopped_ahead(ego, [{**actor, **changes}]), expected)
        north = {**ego, "yaw": 90}
        self.assertTrue(client.stopped_ahead(north, [
            {**actor, "y": 2}, {**actor, "x": 2, "y": 10, "road_id": 5, "lane_id": 1},
        ]))
        self.assertFalse(client.stopped_ahead(north, [{**actor, "x": 2, "y": 0}]))

    def test_crawling_ego_behind_crawling_vehicle_still_counts_below_speed_threshold(self):
        header = {"warmup_s": 1, "goal": {"x": 55, "y": 0}}
        ego = {"x": 0, "y": 0, "vx": 0.099, "vy": 0}
        lead = {**ego, "type": "vehicle", "x": 10.01}
        checks = client.CampaignChecks(ORACLE)
        for t, vx in [(1, 0), (2, 0.1), (3, 0.099), (5, 0.099)]:
            self.assertIsNone(checks.motion_failure(header, {**ego, "vx": vx}, t, actors=[lead]), t)
        self.assertEqual(checks.motion_failure(header, ego, 5.05, actors=[lead]), "freezing")

    def test_speeding_uses_route_limit_and_resets_when_back_within_tolerance(self):
        checks = client.CampaignChecks(ORACLE)
        header = {"warmup_s": 0, "route_speed_limit_kmh": 26, "goal": {"x": 55, "y": 0}}
        ego = {"x": 0, "y": 0, "vx": 0, "vy": 11, "speed_limit_kmh": 10}
        # 10 m/s equals the 36 km/h tolerated limit.
        for t, vy in [(0, 10), (2.05, 10), (2.1, 11), (4, 10), (4.05, 11), (6.05, 11)]:
            self.assertIsNone(checks.motion_failure(header, {**ego, "vy": vy}, t), t)
        self.assertEqual(checks.motion_failure(header, ego, 6.1), "speeding")

    def test_warning_and_disabled_events_do_not_stop_the_run(self):
        checks = client.CampaignChecks({**ORACLE, "disabledChecks": ["red_light", "collision"]})
        for kind in ("ttc", "red_light", "collision"):
            self.assertFalse(checks.event_failure({"type": kind}))
        for marking, expected in (("Solid", True), ("SolidSolid", True), ("Broken", False)):
            event = {"type": "lane_invasion", "markings": [marking]}
            self.assertEqual(checks.event_failure(event), expected)


class RouteFinishTests(unittest.TestCase):
    def test_westbound_finish_requires_a_forward_crossing_at_the_end_of_the_route(self):
        # On a loop the car may pass the same flag or an overpass earlier.
        last = fixtures.Transform(fixtures.Vector(12), SimpleNamespace(yaw=180))
        finish = client.RouteFinish({"x": 10, "y": 0}, last, 100, 5)
        for progress, x, y, z in [(10, 11, 0, 0), (11, 10, 0, 0), (12, 9, 0, 0),
                                   (96, 11, 0, 6), (97, 9, 0, 6), (98, 11, 6, 0), (99, 9, 6, 0),
                                   (100, 10.4, 1, 0)]:
            self.assertFalse(finish.reached(fixtures.Vector(x, y, z), progress))
        self.assertTrue(finish.reached(fixtures.Vector(9.7, 1), 100.3))


class SignalTests(unittest.TestCase):
    def test_only_forward_crossings_inside_the_lane_count(self):
        lines = [((10, -2), (10, 2))]
        self.assertFalse(client.crossed_stop_line((9, 0), (10, 0), lines))
        self.assertTrue(client.crossed_stop_line((10, 0), (11, 0), lines))
        self.assertFalse(client.crossed_stop_line((11, 0), (9, 0), lines))
        self.assertFalse(client.crossed_stop_line((9, 4), (11, 4), lines))

    def test_braking_at_a_red_light_then_leaving_on_green_is_allowed(self):
        light = Mock()
        light.get_state.return_value = "Red"
        pending, ran = client.judge_red_light((light, 0, 0, False), 0, 1.2, 0)
        self.assertFalse(ran)
        self.assertEqual(pending, (light, 0, 0, True))
        light.get_state.return_value = "Green"
        self.assertEqual(client.judge_red_light(pending, 6, 8, 0), (None, False))

    def test_map_uses_opendrive_ids_and_samples_only_visible_or_tracked_lights(self):
        lights = []
        for key, x in enumerate((60, 120)):
            light = Mock(id=key)
            light.get_location.return_value = fixtures.Vector(x)
            light.get_state.return_value = "Red"
            light.get_opendrive_id.return_value = 2403 + key
            lights.append(light)
        signals = client.TrafficSignals(lights)
        ego = fixtures.FakeEgo(0)
        self.assertEqual(signals.sample(ego, ego.get_location())["signals"], {"2403": "red"})
        lights[1].get_state.assert_not_called()
        lights[0].get_state.return_value = "Green"
        tick = signals.sample(ego, ego.get_location(), tracked=lights[1])
        self.assertEqual(tick["signals"], {"2403": "green", "2404": "red"})
        self.assertEqual(tick["signal_id"], "2404")
        self.assertEqual(tick["traffic_light"], "none")


class RecordTests(unittest.TestCase):
    def setUp(self):
        # Reuse FakeCarla's package builder, world and sensor callbacks with the client entry point.
        recorder = patch.object(fixtures, "recorder", client)
        recorder.start()
        self.addCleanup(recorder.stop)

    def assert_stopped(self, rows, t):
        self.assertEqual(rows[-1], {"kind": "end", "outcome": "STOPPED_ON_VIOLATION", "t": t})
        self.assertEqual(max(row["t"] for row in rows if row["kind"] == "tick"), t)
        self.assertFalse(any(row.get("post_stop") for row in rows))

    def test_scripted_cut_in_yields_to_the_next_brake_on_the_same_tick(self):
        world = fixtures.FakeCarla()
        actor = MagicMock(id=5, type_id="vehicle.audi.a2")
        actor.get_location.return_value = fixtures.Vector(20, -3.5)
        actor.get_velocity.return_value = MagicMock(x=10, y=0, z=0, length=lambda: 10)
        world.world.try_spawn_actor.side_effect = [world.ego, actor]
        rows = world.record(goal_m=60, oracle_config=ORACLE,
            actors=[{"id": "npc_1", "type": "vehicle", "blueprint": "vehicle.audi.a2",
                     "behavior": "scripted", "initial_speed_kmh": 36, "spawn": {"x": 20, "y": -3.5, "z": 0}}],
            events=[{"id": "cut_in_1", "type": "vehicle_cut_in", "actor_ref": "npc_1",
                     "trigger": {"type": "simulation_time", "time_s": 1},
                     "params": {"side": "left", "cut_in_gap_m": 12, "lane_change_duration_s": 2}},
                    {"id": "brake_1", "type": "lead_vehicle_brake", "actor_ref": "npc_1",
                     "trigger": {"type": "simulation_time", "time_s": 3},
                     "params": {"deceleration_ms2": 6, "target_speed_kmh": 0}}])
        actions = [(r["event_id"], r["t"]) for r in rows if r.get("type") == "scenario_action"]
        self.assertEqual(actions, [("cut_in_1", 2), ("brake_1", 4)])  # one second warmup
        self.assertGreater(actor.enable_constant_velocity.call_count, 1)
        self.assertNotIn(True, [call.args[0] for call in actor.set_autopilot.call_args_list])

    def test_oracle_radius_does_not_cut_off_the_last_15_metres(self):
        for radius in (5, 15, 100):
            with self.subTest(radius=radius):
                rows = fixtures.FakeCarla().record(oracle_config={**ORACLE, "routeGoalToleranceM": radius})
                self.assertEqual(rows[-1], {"kind": "end", "outcome": "COMPLETED", "t": 11})
                self.assertEqual(rows[-2]["ego"]["x"], 100)

    def test_short_plan_still_drives_to_the_actual_flag(self):
        rows = fixtures.FakeCarla().record(goal_m=101.2, oracle_config=ORACLE)
        self.assertEqual(rows[-1]["outcome"], "COMPLETED")
        self.assertEqual(rows[-3]["ego"]["x"], 101)
        self.assertEqual(rows[-2]["ego"]["x"], 101.5)

    def test_last_metres_still_count_for_violations_and_timeout(self):
        config = {**ORACLE, "routeGoalToleranceM": 15}
        for t in (10, 11):
            self.assert_stopped(fixtures.FakeCarla(collision_at_s=t).record(oracle_config=config), t)
        late = fixtures.FakeCarla().record(oracle_config=config, timeout_s=9)
        self.assertEqual(late[-1], {"kind": "end", "outcome": "TIMED_OUT", "t": 10})
        on_time = fixtures.FakeCarla().record(oracle_config=config, timeout_s=10)
        self.assertEqual(on_time[-1]["outcome"], "COMPLETED")

    def test_first_enabled_failure_ends_telemetry_before_later_collision(self):
        for speed, config, t in [(0, ORACLE, 3.05), (10, {**ORACLE, "speedingToleranceKmh": 5}, 3.1)]:
            with self.subTest(speed=speed):
                world = fixtures.FakeCarla(speed_ms=speed, collision_at_s=4)
                rows = world.record(oracle_config=config)
                self.assert_stopped(rows, t)
                self.assertFalse(any(row.get("type") == "collision" for row in rows))

    def test_collision_stops_immediately_unless_disabled(self):
        self.assert_stopped(fixtures.FakeCarla(collision_at_s=2).record(oracle_config=ORACLE), 2)
        world = fixtures.FakeCarla(speed_ms=0, collision_at_s=1.5)
        config = {**ORACLE, "disabledChecks": ["freezing", "collision"]}
        rows = world.record(oracle_config=config, timeout_s=4)
        self.assertEqual(rows[-1], {"kind": "end", "outcome": "TIMED_OUT", "t": 5})

    def test_late_lane_callback_wins_over_later_collision_by_sensor_time(self):
        world = fixtures.FakeCarla(collision_at_s=2.05)

        def tick():
            frame = world.tick()
            if world.frame0 and frame == world.frame0 + 41:
                world.callbacks["sensor.other.lane_invasion"](SimpleNamespace(
                    frame=frame - 1, crossed_lane_markings=[SimpleNamespace(type="Solid")]))
            return frame

        world.world.tick.side_effect = tick
        rows = world.record(oracle_config=ORACLE)
        self.assert_stopped(rows, 2)
        self.assertEqual([row["type"] for row in rows if row["kind"] == "event"], ["lane_invasion"])

    def test_freezing_behind_scripted_vehicle_keeps_actor_telemetry_even_when_disabled(self):
        for disabled in (False, True):
            with self.subTest(disabled=disabled):
                world = fixtures.FakeCarla(speed_ms=0)
                lead = fixtures.FakeEgo(0)
                lead.id, lead.x = 2, 10.01
                world.world.try_spawn_actor.side_effect = [world.ego, lead]
                world.world.get_actors.return_value.__iter__.return_value = [world.ego, lead]
                config = {**ORACLE, "freezingMaxStillS": 20, "disabledChecks": ["freezing"] if disabled else []}
                rows = world.record(oracle_config=config, timeout_s=22, actors=[
                    {"id": "npc_1", "type": "vehicle", "blueprint": lead.type_id, "behavior": "idle",
                     "spawn": {"x": lead.x, "y": 0, "z": 0}}])
                self.assertEqual(rows[0]["scripted_actors"]["npc_1"], lead.id)
                actor = rows[-2]["actors"][0]
                self.assertEqual((actor["id"], actor["x"], actor["vx"]), (lead.id, 10.01, 0))
                if disabled:
                    self.assertEqual(rows[-1], {"kind": "end", "outcome": "TIMED_OUT", "t": 23})
                else:
                    self.assert_stopped(rows, 21.05)  # 1 s warmup + strictly over 20 s stopped.

    def test_background_actor_stopping_ahead_does_not_reset_freezing(self):
        world = fixtures.FakeCarla(speed_ms=0)
        blocker = fixtures.FakeEgo(0)
        blocker.id, blocker.x = 2, 15
        blocker.get_velocity = lambda: fixtures.Vector(0 if world.frame - world.frame0 >= 40 else 0.1)
        world.world.get_actors.return_value.__iter__.return_value = [world.ego, blocker]
        rows = world.record(oracle_config=ORACLE)
        ticks = {row["t"]: row for row in rows if row["kind"] == "tick"}
        self.assertEqual(ticks[1]["actors"][0]["vx"], 0.1)
        self.assertEqual(ticks[2]["actors"][0]["vx"], 0)
        self.assert_stopped(rows, 3.05)

    def test_non_vehicle_blocker_resets_freezing_even_with_a_stopped_vehicle_ahead(self):
        for type_id in ("walker.pedestrian.0001", "static.prop.trafficcone01"):
            with self.subTest(type_id=type_id):
                world = fixtures.FakeCarla(speed_ms=0)
                lead = fixtures.FakeEgo(0)
                lead.id, lead.x = 2, 10.01
                blocker = fixtures.FakeEgo(0)
                blocker.id, blocker.type_id, blocker.x = 3, type_id, 5
                world.world.get_actors.return_value.__iter__.side_effect = lambda: iter(
                    [world.ego, lead, blocker] if 40 <= world.frame - world.frame0 < 120 else [world.ego, lead])
                rows = world.record(oracle_config=ORACLE)
                # The blocker is present from 2 to 6 s. A fresh interval starts after it clears.
                self.assert_stopped(rows, 8.05)

    def test_route_red_suppresses_freezing_before_entering_the_trigger_volume(self):
        for distance, expected_light, failure_t in [(30, "red", 8.05), (30.01, "none", 3.05)]:
            with self.subTest(distance=distance):
                world = fixtures.FakeCarla(speed_ms=0)
                light = Mock(id=123)
                light.get_location.return_value = fixtures.Vector(120)
                light.get_opendrive_id.return_value = "2403"
                line = fixtures.Transform(fixtures.Vector(distance))
                light.get_affected_lane_waypoints.return_value = [None, Mock(transform=line, lane_width=3.5)]
                light.get_state.side_effect = lambda: "Red" if world.frame - world.frame0 < 120 else "Green"
                world.world.get_actors.return_value.filter.side_effect = (
                    lambda pattern: [light] if pattern.startswith("traffic.") else [])
                rows = world.record(oracle_config=ORACLE)
                ticks = {row["t"]: row for row in rows if row["kind"] == "tick"}
                self.assertEqual(ticks[2]["traffic_light"], expected_light)
                self.assert_stopped(rows, failure_t)

    def test_red_still_applies_if_the_trigger_ends_before_the_stop_line(self):
        world = fixtures.FakeCarla(speed_ms=0)
        light = Mock(id=123)
        light.get_opendrive_id.return_value = "2403"
        line = fixtures.Transform(fixtures.Vector(20))
        light.get_affected_lane_waypoints.return_value = [Mock(transform=line, lane_width=3.5)]
        light.get_state.side_effect = lambda: "Red" if world.frame - world.frame0 < 120 else "Green"
        world.ego.is_at_traffic_light = lambda: world.frame - world.frame0 < 40
        world.ego.get_traffic_light = lambda: light
        rows = world.record(oracle_config=ORACLE)
        ticks = {row["t"]: row for row in rows if row["kind"] == "tick"}
        self.assertEqual(ticks[5]["traffic_light"], "red")
        self.assertEqual(ticks[6]["traffic_light"], "green")
        self.assert_stopped(rows, 8.05)

    def test_waiting_on_red_resets_freezing_until_ego_has_a_full_stop_on_green(self):
        world = fixtures.FakeCarla(speed_ms=0)
        light = Mock(id=123)
        light.get_opendrive_id.return_value = "2403"
        light.get_affected_lane_waypoints.return_value = []
        light.get_stop_waypoints.return_value = []
        light.get_state.side_effect = lambda: "Red" if 40 <= world.frame - world.frame0 < 120 else "Green"
        world.ego.is_at_traffic_light = lambda: True
        world.ego.get_traffic_light = lambda: light
        world.ego.get_traffic_light_state = light.get_state
        rows = world.record(oracle_config={**ORACLE, "disabledChecks": ["red_light"]})
        ticks = {row["t"]: row for row in rows if row["kind"] == "tick"}
        self.assertEqual(ticks[2]["traffic_light"], "red")
        self.assertEqual(ticks[6]["traffic_light"], "green")
        # One second before red, four on red, then strictly over two on green.
        self.assert_stopped(rows, 8.05)

    def test_sensor_ends_many_ticks_before_stop_line_and_phase_is_resampled(self):
        # Like SCN-00566, the front crosses after CARLA has lost the sensor.
        # Omit the light from the route index so only the retained actor can identify it.
        for before, after, disabled in [("Red", "Red", False), ("Green", "Red", False),
                                        ("Red", "Green", False), ("Red", "Red", True)]:
            with self.subTest(before=before, after=after, disabled=disabled):
                world = fixtures.FakeCarla(speed_ms=10)
                ego = world.ego
                light = Mock(id=123)
                light.get_opendrive_id.return_value = "2020"
                line = fixtures.Transform(fixtures.Vector(30))
                light.get_affected_lane_waypoints.return_value = [None, Mock(transform=line, lane_width=3.5)]
                light.get_state.side_effect = lambda: before if ego.x < 24 else after
                ego.is_at_traffic_light = lambda: 14 <= ego.x <= 20
                ego.get_traffic_light = lambda: light
                ego.get_traffic_light_state = light.get_state
                config = {**ORACLE, "disabledChecks": ["red_light"] if disabled else []}
                rows = world.record(oracle_config=config)
                ticks = {row["t"]: row for row in rows if row["kind"] == "tick"}
                self.assertEqual(ticks[3.5]["signal_id"], "2020")
                self.assertEqual(ticks[3.5]["traffic_light"], after.lower())
                events = [row for row in rows if row.get("type") == "red_light"]
                if after == "Red":
                    # At 3.80 s the bumper has crossed. At 4.60 s Ego has driven another 8 m.
                    self.assertEqual(events, [{"kind": "event", "type": "red_light", "t": 4.6,
                                               "light_id": 123, "post_stop": False}])
                else:
                    self.assertEqual(events, [])
                if after == "Red" and not disabled:
                    self.assert_stopped(rows, 4.6)
                else:
                    self.assertEqual(rows[-1]["outcome"], "COMPLETED")
                    self.assertNotIn("signal_id", ticks[5])

    def test_without_sensor_only_a_matching_stop_line_on_the_route_is_used(self):
        world = fixtures.FakeCarla(speed_ms=10)
        lights = []
        # Adjacent lane, overpass, opposing traffic, then the actual stop line.
        for key, (x, y, z, yaw) in enumerate([(35, 4, 0, 0), (40, 0, 6, 0), (45, 0, 0, 180), (50, 0, 0, 0)]):
            light = Mock(id=key)
            line = fixtures.Transform(fixtures.Vector(x, y, z), SimpleNamespace(yaw=yaw))
            light.get_location.return_value = line.location
            light.get_opendrive_id.return_value = str(2020 + key)
            light.get_affected_lane_waypoints.return_value = [Mock(transform=line, lane_width=3.5)]
            light.get_state.return_value = "Red"
            lights.append(light)
        world.world.get_actors.return_value.filter.side_effect = (
            lambda pattern: lights if pattern.startswith("traffic.") else [])
        rows = world.record(oracle_config=ORACLE)
        ticks = {row["t"]: row for row in rows if row["kind"] == "tick"}
        self.assertEqual(ticks[2.5]["traffic_light"], "none")
        self.assertEqual(ticks[3.5]["signal_id"], "2023")
        self.assertEqual([row["light_id"] for row in rows if row.get("type") == "red_light"], [3])
        self.assert_stopped(rows, 6.6)

    def test_red_light_must_stay_red_after_ego_leaves_the_sensor(self):
        for turns_green, disabled in [(False, False), (True, False), (False, True)]:
            with self.subTest(turns_green=turns_green, disabled=disabled):
                world = fixtures.FakeCarla(speed_ms=10)
                ego = world.ego
                light = Mock(id=123)
                light.get_location.return_value = fixtures.Vector(120)
                light.get_opendrive_id.return_value = "2403"
                light.get_affected_lane_waypoints.return_value = [None]
                line = fixtures.Transform(fixtures.Vector(10))
                light.get_stop_waypoints.return_value = [Mock(transform=line, lane_width=3.5)]
                light.get_state.side_effect = lambda: "Green" if turns_green and ego.x >= 15.5 else "Red"
                world.world.get_actors.return_value.filter.side_effect = (
                    lambda pattern: [light] if pattern.startswith("traffic.") else [])
                ego.is_at_traffic_light = lambda: 5 <= ego.x < 8
                ego.get_traffic_light = lambda: light
                ego.get_traffic_light_state = lambda: "Red"
                config = {**ORACLE, "disabledChecks": ["red_light"] if disabled else []}
                rows = world.record(goal_m=150, oracle_config=config)
                ticks = {row["t"]: row for row in rows if row["kind"] == "tick"}
                self.assertEqual(ticks[1.75]["signal_id"], "2403")
                self.assertEqual(ticks[2.55]["signals"]["2403"], "green" if turns_green else "red")
                if turns_green or disabled:
                    self.assertEqual(rows[-1]["outcome"], "COMPLETED")
                else:
                    self.assert_stopped(rows, 2.6)
                    self.assertEqual([row["t"] for row in rows if row.get("type") == "red_light"], [2.6])
