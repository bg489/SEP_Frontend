"""Local CARLA client used by the Flow 3 preview/dev bridge.

The synchronous tick loop is adapted from the project's CARLA recorder at
9b8ab0d. This client needs control BEFORE the next world.tick() for stop
decisions and signal sampling. The shared scenario helpers stay read-only.
"""
from collections import deque
import math
import os
from pathlib import Path
import random
import sys
import uuid

TOOLS = Path(__file__).resolve().parents[2] / "Backend" / "tools"
sys.path.insert(0, str(TOOLS))
from carla_maps import normalize_map_name
from carla_vehicle_sync import start_vehicle_crossing_sync
from carla_windows import find_local_carla_process
from carla_recorder import (
    ACTOR_RADIUS_M, FACING_LIGHT_M, LIGHT_STATES, MAX_VIDEO_FRAMES, SUPPORTED_EVENTS,
    ScenarioConfigurationError, TelemetryFile, _apply_cut_in_holds, _apply_lead_gaps, _brake_step,
    _clear_world, _configure_ego_controller, _find_carla_hwnd, _fire,
    _focus_carla, _grab_carla_window, _lane, _lead_gap_distance, _movement_step,
    _r, _spawn_background_walkers, _spawn_scenario_actor, _stamp_evidence,
    _start_moving, _start_synced_pedestrian, _tracked, _transform, _type_of,
    chase_camera, cleanup_recording, expire_light_overrides, fire_due_events,
    front_bumper, impact_side, lights_on_route, report_cleanup_errors, require_route_fits_timeout,
    resolve_location, resolve_route_placement, route_crossing, route_direction,
    route_distances, route_placed_actors, route_progress, speeding_limit_kmh,
    stop_line_ahead, stop_line_segment, validate_execution_package, write_mp4, write_progress_snapshot,
)

SIGNAL_RADIUS_M = 65.0
SIGNAL_STATES = LIGHT_STATES | {"off", "unknown"}
EVENT_PRIORITY = ("collision", "red_light", "lane_invasion")
STILL_SPEED_MS = 0.1
BLOCKED_AHEAD_M = 15.0
HALF_LANE_M = 1.75


def stopped_ahead(ego, actors):
    """Match OracleEvaluator.StoppedAhead for every actor in the recorded tick."""
    yaw = ego.get("yaw", 0) * math.pi / 180
    cos, sin = math.cos(yaw), math.sin(yaw)
    for actor in actors:
        if math.sqrt(actor["vx"] ** 2 + actor["vy"] ** 2) >= STILL_SPEED_MS:
            continue
        dx, dy = actor["x"] - ego["x"], actor["y"] - ego["y"]
        # Lane IDs are local to a road. Across a junction use lateral offset instead.
        if actor.get("road_id") == ego.get("road_id"):
            same_lane = actor.get("lane_id") == ego.get("lane_id")
        else:
            same_lane = abs(dy * cos - dx * sin) <= HALF_LANE_M
        if same_lane and dx * cos + dy * sin > 0 and math.sqrt(dx * dx + dy * dy) <= BLOCKED_AHEAD_M:
            return True
    return False


class CampaignChecks:
    """Dừng ở tick phát hiện lỗi. OracleEvaluator vẫn chấm bản ghi để quyết định kết quả."""

    def __init__(self, config):
        self.disabled = set(config.get("disabledChecks") or ())
        self.tolerance_kmh = config["speedingToleranceKmh"]
        self.speeding_s = config["speedingMinDurationS"]
        self.freezing_s = config["freezingMaxStillS"]
        self.goal_m = config["routeGoalToleranceM"]
        self.fast_since = self.still_since = None

    def within_goal_tolerance(self, header, ego):
        goal = header["goal"]
        return math.sqrt((ego["x"] - goal["x"]) ** 2 + (ego["y"] - goal["y"]) ** 2) <= self.goal_m

    def motion_failure(self, header, ego, t, *, traffic_light="none", actors=()):
        # Dùng đúng số đã làm tròn trong JSONL, kể cả khi tốc độ sát ngưỡng.
        speed = math.sqrt(ego["vx"] ** 2 + ego["vy"] ** 2)
        limit = header.get("route_speed_limit_kmh")
        if limit is None:
            limit = ego.get("speed_limit_kmh", math.inf)
        if "speeding" not in self.disabled and speed * 3.6 - limit > self.tolerance_kmh:
            if self.fast_since is None:
                self.fast_since = t
            elif t - self.fast_since - self.speeding_s > 1e-7:
                return "speeding"
        else:
            self.fast_since = None
        # Waiting behind vehicles counts, even if a vehicle stops midway through the interval.
        if ("freezing" not in self.disabled and traffic_light != "red" and t >= header["warmup_s"]
                and speed < STILL_SPEED_MS and not self.within_goal_tolerance(header, ego)
                and not stopped_ahead(ego, (a for a in actors if a.get("type") != "vehicle"))):
            if self.still_since is None:
                self.still_since = t
            elif t - self.still_since > self.freezing_s:
                return "freezing"
        else:
            self.still_since = None
        return None

    def event_failure(self, event):
        kind = event["type"]
        if kind in self.disabled:
            return False
        if kind == "lane_invasion":
            return any(m in ("Solid", "SolidSolid") for m in event["markings"])
        return kind in ("collision", "red_light")


class RouteFinish:
    """The flag is a finish line across the final lane, not the Oracle scoring radius."""

    def __init__(self, goal, last_transform, route_length, tolerance):
        self.x, self.y = goal["x"], goal["y"]
        last = last_transform.location
        self.z = last.z
        yaw = math.radians(last_transform.rotation.yaw)
        self.forward = math.cos(yaw), math.sin(yaw)
        self.tolerance = tolerance
        # CARLA samples every 2 m and can end the plan a few metres from the
        # actual goal. Require progress on the final approach even on a loop.
        self.approach = route_length - math.hypot(last.x - self.x, last.y - self.y) - 2.0
        self.previous = None

    def reached(self, position, progress):
        dx, dy = position.x - self.x, position.y - self.y
        along = dx * self.forward[0] + dy * self.forward[1]
        previous, self.previous = self.previous, along
        if progress < self.approach or abs(position.z - self.z) > 2.0:
            return False
        # Use the centre of the car. A tick can cross the line without landing
        # exactly on the flag, especially at speed or with a lateral offset.
        distance = math.hypot(dx, dy)
        return distance <= self.tolerance and (
            distance <= 0.1 or (previous is not None and previous < 0 <= along))


def crossed_stop_line(prev_front, front, stop_lines):
    """Đầu xe đi đúng hướng từ trước vạch (hoặc ngay trên vạch) sang phía sau vạch."""
    if prev_front is None:
        return False
    for (x, y), (x2, y2) in stop_lines:
        dx, dy = x2 - x, y2 - y
        # stop_line_segment sắp hai đầu vạch theo hướng của làn.
        before = (prev_front[0] - x) * dy - (prev_front[1] - y) * dx
        after = (front[0] - x) * dy - (front[1] - y) * dx
        if before <= 0 < after:
            t = -before / (after - before)
            px = prev_front[0] + t * (front[0] - prev_front[0])
            py = prev_front[1] + t * (front[1] - prev_front[1])
            if 0 < (px - x) * dx + (py - y) * dy < dx * dx + dy * dy:
                return True
    return False


# Dừng sát vạch, kể cả trôi thêm một đoạn khi phanh, không phải vượt đèn.
# Chỉ tính vượt đèn khi vẫn chạy thêm quãng này trong lúc đèn đỏ.
RED_STOP_SPEED_MS = 0.5
RED_RUN_THROUGH_M = 8.0


def judge_red_light(pending, speed_ms, x, y, state=None):
    """pending là None hoặc (light, x0, y0, stopped) tại lúc cắt vạch của đèn light.

    Trả (pending mới, ran_through). Cắt vạch rồi dừng thì ran_through là False.
    Chạy tiếp hơn RED_RUN_THROUGH_M mét khi đèn vẫn đỏ thì True.
    Hỏi thẳng cây đèn: ego hết is_at_traffic_light() khi đuôi rời vùng đèn, xe dài 4,8 m thì mới qua vạch được 6,3 m.
    """
    if pending is None:
        return None, False
    light, x0, y0, stopped = pending
    if state is None:
        state = _signal_state(light)
    if state != "red":
        return None, False
    dist = math.dist((x0, y0), (x, y))
    if speed_ms < RED_STOP_SPEED_MS and dist < RED_RUN_THROUGH_M:
        return (light, x0, y0, True), False
    if dist >= RED_RUN_THROUGH_M and speed_ms >= RED_STOP_SPEED_MS:
        return None, True
    return pending, False


def _yaw_delta(a, b):
    return abs((a - b + 180.0) % 360.0 - 180.0)


def _signal_waypoints(tl):
    """Cùng làn OpenDRIVE với next_light_on_route. Vùng cảm biến có thể kết thúc trước vạch."""
    for method in ("get_affected_lane_waypoints", "get_stop_waypoints"):
        try:
            lanes = tuple(filter(None, getattr(tl, method)() or ()))
        except (AttributeError, RuntimeError):
            continue
        if lanes:
            return lanes
    return ()


def _stop_lines(waypoints, ego_location, ego_yaw):
    """Vạch dừng gần Ego, cùng cao độ và cùng hướng di chuyển."""
    lines = []
    for wp in waypoints:
        loc = wp.transform.location
        if abs(ego_location.z - loc.z) > 2.0 or ego_location.distance(loc) > FACING_LIGHT_M:
            continue
        if _yaw_delta(wp.transform.rotation.yaw, ego_yaw) > 60.0:
            continue
        if wp.lane_width > 0:
            lines.append(stop_line_segment(loc.x, loc.y, wp.transform.rotation.yaw, wp.lane_width / 2))
    return lines


def _signal_state(light):
    try:
        state = str(light.get_state()).lower()
    except RuntimeError:
        return "unknown"
    return state if state in SIGNAL_STATES else "unknown"


class TrafficSignals:
    """Giữ tham chiếu cột đèn theo ô bản đồ cho một run. Chỉ đọc pha hiện tại mỗi tick."""

    def __init__(self, lights, route_lights=()):
        self.route_lights = route_lights
        self.cells = {}
        self.signal_ids = {}
        self.waypoints = {}
        self.active = None
        self.candidates = {}
        self.states = {}
        for light in lights:
            loc = light.get_location()
            self.cells.setdefault(self._cell(loc), []).append((light, loc))

    @staticmethod
    def _cell(loc):
        return math.floor(loc.x / SIGNAL_RADIUS_M), math.floor(loc.y / SIGNAL_RADIUS_M)

    def _signal_id(self, light):
        if light.id not in self.signal_ids:
            try:
                value = light.get_opendrive_id()
            except (AttributeError, RuntimeError):
                value = None
            self.signal_ids[light.id] = str(value) if value is not None else None
        return self.signal_ids[light.id]

    def _lines(self, light, location, yaw):
        if light.id not in self.waypoints:
            self.waypoints[light.id] = _signal_waypoints(light)
        return _stop_lines(self.waypoints[light.id], location, yaw)

    def sample(self, ego, location, tracked=None, *, prev_front=None, yaw=0.0, route_m=0.0, extent_x=0.0):
        """Trả dữ liệu cho bản đồ. Không suy màu đèn từ lịch override."""
        at_light = ego.is_at_traffic_light()
        previous = self.active
        self.active = ego.get_traffic_light() if at_light else None
        # Vùng cảm biến có thể kết thúc nhiều tick trước vạch. Giữ cột đèn,
        # không giữ màu cũ. Dùng đầu xe tick trước để xét cả tick cắt vạch.
        if self.active is None and prev_front is not None:
            if previous is not None and stop_line_ahead(prev_front, yaw, self._lines(previous, location, yaw)):
                self.active = previous
            else:
                # Ego cũng có thể dừng trước vùng cảm biến. Chỉ xét đèn trên tuyến.
                self.active = next((light for along, light in self.route_lights
                                    if extent_x < along - route_m <= FACING_LIGHT_M
                                    and stop_line_ahead(prev_front, yaw, self._lines(light, location, yaw))), None)
        self.candidates = {tl.id: tl for tl in (previous, self.active) if tl is not None}
        cx, cy = self._cell(location)
        visible = {}
        for x in range(cx - 1, cx + 2):
            for y in range(cy - 1, cy + 2):
                for light, loc in self.cells.get((x, y), ()):
                    if location.distance(loc) <= SIGNAL_RADIUS_M:
                        visible[light.id] = light
        # Cột điều khiển có thể ở xa bên kia giao lộ. Vẫn cần đo pha sau khi ego rời vùng cảm biến.
        visible.update(self.candidates)
        if tracked is not None:
            visible[tracked.id] = tracked
        self.states = {key: _signal_state(light) for key, light in visible.items()}
        signals = {sid: self.states[key] for key, light in visible.items() if (sid := self._signal_id(light))}
        ego_state = self.states[self.active.id] if self.active is not None else "none"
        if self.active is None and at_light:
            ego_state = str(ego.get_traffic_light_state()).lower()
        tick = {"signals": signals, "traffic_light": ego_state if ego_state in LIGHT_STATES else "none"}
        if self.active is not None and (sid := self._signal_id(self.active)):
            tick["signal_id"] = sid
        elif self.active is None and tracked is not None and self.states[tracked.id] == "red":
            # Keep the crossed light on the map without treating it as a reason to wait.
            if sid := self._signal_id(tracked):
                tick["signal_id"] = sid
        return tick

    def crossed_red(self, tf, prev_front, front):
        """Ego có thể rời vùng cảm biến ngay trong tick cắt vạch. Đọc lại cả đèn của tick trước."""
        for key, light in self.candidates.items():
            if self.states[key] != "red":
                continue
            lines = self._lines(light, tf.location, tf.rotation.yaw)
            if crossed_stop_line(prev_front, front, lines):
                return light
        return None


def record(pkg, profile, out_dir, host, port, tm_port, run_id=None, seed=None,
           record_video=True, lite=False, max_sim_s=None, sut_type="behavior_agent", progress_path=None,
           cancel_path=None, *, oracle_config):
    """Chạy scenario trên CARLA. Trả (jsonl_path, mp4_path|None).

    lite=True: no_rendering_mode + bỏ walker nền + cap NPC — tránh crash
    FSkeletalMeshSceneProxy / ACCESS_VIOLATION trên GPU yếu.
    max_sim_s: cắt timeout scenario (smoke/quick test), None = dùng package.
    oracle_config lấy từ phiên bản Oracle đã ghim cho campaign.
    """
    c, locs = validate_execution_package(pkg, sut_type, lite=lite)
    checks = CampaignChecks(oracle_config)
    sys.path.append(os.path.join(os.environ.get("CARLA_ROOT", ""), "PythonAPI", "carla"))
    import carla
    from agents.navigation.behavior_agent import BehaviorAgent

    ex = c["execution"]
    dt = ex["fixed_delta_seconds"]
    seed = ex["seed"] if seed is None else seed   # ở chế độ --api, seed do campaign cấp cho từng lần lặp
    rng = random.Random(seed)
    # no_rendering tắt luôn RGB video (sensor không ra frame hữu ích).
    if lite:
        record_video = False

    client = carla.Client(host, port)
    client.set_timeout(180.0)
    server = client.get_server_version().split("-")[0]
    if server != pkg["map"]["carlaVersion"]:
        raise RuntimeError(f"CARLA server is {server} but the package needs {pkg['map']['carlaVersion']}.")

    # Nạp map. Trên GPU yếu, load_world(TownXX) hay crash FSkeletalMesh — ưu tiên
    # boot CARLA sẵn đúng map rồi soft-reset (không gọi load_world lại).
    map_name = normalize_map_name(pkg["map"]["name"])
    world = client.get_world()
    if lite:
        try:
            pre_s = world.get_settings()
            pre_s.no_rendering_mode = True
            world.apply_settings(pre_s)
            print("  lite: no_rendering enabled")
        except Exception as error:  # noqa: BLE001 — không đặt tên ex: Python xoá biến này sau except, mất execution
            print(f"  warning: no_rendering failed: {error}", file=sys.stderr)

    current = ""
    try:
        current = world.get_map().name  # e.g. /Game/Carla/Maps/Town03
    except Exception:  # noqa: BLE001
        current = ""
    try:
        already = normalize_map_name(current) == map_name
    except ValueError:
        already = False
    if already:
        print(f"map already {map_name} — soft reset (skip load_world)")
    elif lite:
        # load_world trên GPU yếu hay FATAL FSkeletalMesh — không gọi, báo INFRA rõ.
        raise RuntimeError(
            f"CARLA is on '{current or '?'}' but scenario needs '{map_name}'. "
            f"Boot CARLA with --boot-map {map_name} (skip load_world). "
            "On this machine load_world often crashes (ACCESS_VIOLATION / skeletal mesh)."
        )
    else:
        print(f"loading map {map_name}...")
        world = client.load_world(map_name)

    original = world.get_settings()
    settings = world.get_settings()
    settings.synchronous_mode = True
    settings.fixed_delta_seconds = dt
    if lite:
        settings.no_rendering_mode = True
    # Apply ngay — trước mọi tick/spawn (tránh render skeletal mesh).
    world.apply_settings(settings)
    tm = client.get_trafficmanager(tm_port)
    actors = []        # mọi actor tự spawn, hủy khi kết thúc
    sensors = []
    walker_ctrls = []
    light_overrides = []
    cancelled = False
    try:
        world.apply_settings(settings)
        tm.set_synchronous_mode(True)
        tm.set_random_device_seed(seed)
        world.set_pedestrians_seed(seed)
        _clear_world(world)
        # Không nạp lại map thì đèn giữ pha (và khoá) của run trước: cùng seed vẫn gặp đèn khác. Reset không tự mở khoá.
        world.freeze_all_traffic_lights(False)
        world.reset_all_traffic_lights()
        for _ in range(30):
            world.tick()
        world_map = world.get_map()
        bps = world.get_blueprint_library()
        spectator = None if lite else world.get_spectator()

        weather = getattr(carla.WeatherParameters, c["weather"].get("preset", "ClearNoon"))
        for key, value in c["weather"].items():
            if key != "preset":
                setattr(weather, key, value)
        world.set_weather(weather)

        # ego
        ego_cfg = c["ego_vehicle"]
        bp = bps.find(ego_cfg["blueprint"])
        bp.set_attribute("role_name", ego_cfg.get("role_name", "hero"))
        if "color" in ego_cfg and bp.has_attribute("color"):
            bp.set_attribute("color", ego_cfg["color"])
        route = c["route"]
        start = resolve_location(route["start"], "/route/start", locs)
        ego = _spawn_scenario_actor(world, carla, bp, start, label="ego")
        actors.append(ego)
        if spectator is not None:
            # Camera cửa sổ CARLA bám sau ego — bỏ khi lite/no-render
            ex0, ey0, ez0, ep0, eyaw0 = chase_camera(
                ego.get_transform().location.x, ego.get_transform().location.y,
                ego.get_transform().location.z, ego.get_transform().rotation.yaw)
            spectator.set_transform(carla.Transform(
                carla.Location(ex0, ey0, ez0), carla.Rotation(pitch=ep0, yaw=eyaw0)))
            print("ego spawned — watch the CARLA window (camera follows the hero car)")
        else:
            print("ego spawned [lite: no window chase / no_rendering]")
        print("  setup: actors / traffic / route (console quiet until ticks)…", flush=True)

        # Không dùng sensor.camera.rgb: sync mode bắt world.tick() chờ ảnh →
        # RenderOffScreen/GPU này không trả frame nên kẹt t=0 mãi.
        # Video = chụp cửa sổ CARLA sau tick (không nằm trong pipeline sensor).
        video_frames = deque(maxlen=MAX_VIDEO_FRAMES)
        video_path = None
        frame_stride = max(1, int(round(1.0 / max(dt, 1e-3) / 12.0)))  # ~12 fps
        shot_i = 0
        video_process_id = None
        if record_video:
            carla_root = os.environ.get("CARLA_ROOT")
            process = (find_local_carla_process(carla_root, port)
                       if carla_root and host.lower() in ("localhost", "127.0.0.1", "::1") else None)
            if process is None:
                print(f"  warning: no local CARLA process found for {host}:{port}; recording telemetry only", flush=True)
                record_video = False
            else:
                video_process_id = process[0]
                print(f"  video: window capture for CARLA PID {video_process_id} on RPC port {port}", flush=True)

        # SUT: kế hoạch đi qua start -> waypoints -> goal. Lập trước khi spawn actor: người đi bộ đặt theo route cần nó.
        from agents.navigation.global_route_planner import GlobalRoutePlanner
        planner = GlobalRoutePlanner(world_map, sampling_resolution=2.0)
        stops = [start] + [resolve_location(w, f"/route/waypoints/{i}", locs) for i, w in enumerate(route.get("waypoints", []))]
        goal = resolve_location(route["goal"], "/route/goal", locs)
        stops.append(goal)
        plan = []
        for src, dst in zip(stops, stops[1:]):
            plan += planner.trace_route(_transform(carla, src).location, _transform(carla, dst).location)
        if len(plan) < 2:
            raise RuntimeError("Route planner returned no drivable route")
        route_xy = [(wp.transform.location.x, wp.transform.location.y) for wp, _ in plan]
        route_cum = route_distances(route_xy)
        finish = RouteFinish(goal, plan[-1][0].transform, route_cum[-1], route.get("goal_tolerance_m", 5))
        require_route_fits_timeout(route_cum[-1], route, ego_cfg, ex["timeout_s"])

        # actor của scenario, theo id để event/trigger tra
        actor_cfgs = c.get("actors", [])
        route_spawns = route_placed_actors(c)
        placements = {}    # id → vị trí đã giải của người đi bộ đặt theo route
        named = {}
        for i, a in enumerate(actor_cfgs):
            bp = bps.find(a["blueprint"])
            if bp.has_attribute("role_name"):
                bp.set_attribute("role_name", a["id"])
            if bp.has_attribute("is_invincible"):
                bp.set_attribute("is_invincible", "false")
            if a["id"] in route_spawns:
                along, side = route_spawns[a["id"]]["along_route_m"], route_spawns[a["id"]]["side"]
                placements[a["id"]] = resolve_route_placement(
                    plan, route_cum, a["id"], along, side, carla.LaneType.Sidewalk)
                spawn = placements[a["id"]]["spawn"]
                print(f"  {a['id']}: sidewalk on the {side} at {along:g} m along the route "
                      f"({spawn['x']:.1f}, {spawn['y']:.1f})", flush=True)
            else:
                spawn = resolve_location(a["spawn"], f"/actors/{i}/spawn", locs)
            label = a.get("id", f"actor{i}")
            actor = _spawn_scenario_actor(world, carla, bp, spawn, label=label)
            actors.append(actor)
            named[a["id"]] = actor
            if a.get("behavior") == "autopilot":
                actor.set_autopilot(True, tm_port)

        # traffic nền: chọn spawn point bằng rng có seed, tránh chỗ ego và actor scenario đang đứng
        npc = c.get("traffic", {}).get("npc_vehicles", {})
        npc_count = int(npc.get("count", 0) or 0)
        if lite:
            npc_count = min(npc_count, 3)
        occupied = [ego.get_location()] + [a.get_location() for a in named.values()]
        points = [p for p in world_map.get_spawn_points() if all(p.location.distance(o) > 10 for o in occupied)]
        rng.shuffle(points)
        vbps = [b for b in bps.filter(npc.get("blueprint_filter", "vehicle.*"))
                if not npc.get("four_wheels_only", True) or int(b.get_attribute("number_of_wheels")) == 4]
        vbps.sort(key=lambda b: b.id)
        batch = []
        if npc_count and (not vbps or len(points) < npc_count):
            raise RuntimeError(f"Requested {npc_count} background vehicles, but only {len(points)} free spawn points exist")
        for p in points[:npc_count]:
            b = rng.choice(vbps)
            b.set_attribute("role_name", "autopilot")
            batch.append(carla.command.SpawnActor(b, p).then(
                carla.command.SetAutopilot(carla.command.FutureActor, True, tm_port)))
        results = client.apply_batch_sync(batch, True)
        actors += [world.get_actor(r.actor_id) for r in results if not r.error]
        if any(result.error for result in results):
            raise RuntimeError("Background vehicle spawn failed; configured traffic was not fully created")
        print(f"  traffic: {npc_count} NPC vehicles", flush=True)
        tm.global_percentage_speed_difference(npc.get("speed_difference_percent", 0))
        tm.set_global_distance_to_leading_vehicle(npc.get("distance_to_leading_m", 2.5))

        peds = c.get("traffic", {}).get("pedestrians", {})
        ped_count = 0 if lite else int(peds.get("count", 0) or 0)
        world.set_pedestrians_cross_factor(0 if lite else peds.get("crossing_probability", 0))
        wbps = sorted(bps.filter("walker.pedestrian.*"), key=lambda b: b.id)
        walkers = _spawn_background_walkers(world, carla, wbps, rng, ped_count, actors)
        world.tick()
        if walkers:
            ctrl_bp = bps.find("controller.ai.walker")
            for w in walkers:
                ctrl = world.spawn_actor(ctrl_bp, carla.Transform(), attach_to=w)
                walker_ctrls.append(ctrl)
            world.tick()
            for ctrl in walker_ctrls:
                ctrl.start()
                ctrl.go_to_location(world.get_random_location_from_navigation())
                ctrl.set_max_speed(3.0 if rng.random() < peds.get("running_probability", 0) else 1.4)

        agent = _configure_ego_controller(
            ego, tm, plan, sut_type, profile, ego_cfg.get("target_speed_kmh"), BehaviorAgent)

        events = deque()
        frame0 = world.tick()
        print("  first tick ok", flush=True)

        def at(frame):
            return _r((frame - frame0) * dt)

        def on_collision(e):
            imp = e.normal_impulse
            tf = ego.get_transform()
            fwd, right = tf.get_forward_vector(), tf.get_right_vector()
            other = e.other_actor   # có thể None khi đâm vào hình học tĩnh của map
            events.append({"t": at(e.frame), "type": "collision",
                           "other_actor": {"id": other.id if other else 0, "type": _type_of(other.type_id) if other else "static"},
                           "impulse": _r(imp.length()),
                           "impact_side": impact_side((fwd.x, fwd.y), (right.x, right.y), (imp.x, imp.y))})

        def on_lane(e):
            events.append({"t": at(e.frame), "type": "lane_invasion",
                           "markings": [str(m.type) for m in e.crossed_lane_markings]})

        for name, cb in (("sensor.other.collision", on_collision), ("sensor.other.lane_invasion", on_lane)):
            s = world.spawn_actor(bps.find(name), carla.Transform(), attach_to=ego)
            s.listen(cb)
            sensors.append(s)

        pending = []
        lead_gaps, cut_in_holds = {}, {}
        actor_configs = {a["id"]: a for a in actor_cfgs}
        for i, e in enumerate(c.get("events", [])):
            if e["type"] == "pedestrian_crossing" and e.get("actor_ref") in placements:
                e["params"].setdefault("direction", route_direction(placements[e["actor_ref"]]["side"]))
            if e["type"] in SUPPORTED_EVENTS:
                where = None
                if e["trigger"]["type"] == "ego_distance_to_location":
                    where = resolve_location(e["trigger"]["location"], f"/events/{i}/trigger/location", locs)
                pending.append((e, where, i))
                if e["type"] == "lead_vehicle_brake" and "time_gap_s" in e["params"]:
                    ref = e["actor_ref"]
                    # One controller per lead until an event first takes over its motion.
                    initial_speed = (actor_configs[ref].get("initial_speed_kmh") or 0) / 3.6
                    lead_gaps.setdefault(ref, (e["params"]["time_gap_s"], initial_speed))
                elif e["type"] == "vehicle_cut_in" and e["trigger"]["type"] not in ("ego_distance_to_actor", "time_to_collision"):
                    ref = e["actor_ref"]
                    config = actor_configs[ref]
                    if config.get("behavior") == "scripted" and config.get("initial_speed_kmh"):
                        cut_in_holds.setdefault(ref, (e["params"]["cut_in_gap_m"], config["initial_speed_kmh"] / 3.6))
            else:
                raise RuntimeError(f"Unsupported event {e['id']} ({e['type']})")
        braking = []   # (actor, deceleration, target m/s)
        movements, event_times = [], {}
        waiting_pedestrians = {}
        synchronized_vehicles = {}
        route_hint, ego_route_m = 0, 0.0

        extent = ego.bounding_box.extent
        header = {"run_id": run_id or str(uuid.uuid4()), "scenario_version_id": pkg["scenarioVersionId"],
                  "content_hash": pkg["contentHash"], "carla_version": server,
                  "sut": {"agent": sut_type, "profile": profile}, "seed": seed,
                  "scripted_actors": {ref: actor.id for ref, actor in named.items()},
                  # Oracle (Q7): event nào không có scenario_action thì PASS thành ERROR "Scenario not exercised".
                  "scenario_events": [e["id"] for e in c.get("events", [])],
                  "fixed_delta_seconds": dt, "ego_extent": {"x": _r(extent.x), "y": _r(extent.y)},
                  # Oracle đọc: Route completion (goal), Freezing (warmup_s), Speeding (giới hạn cố định nếu có)
                  "goal": {"x": _r(goal["x"]), "y": _r(goal["y"])}, "warmup_s": ex.get("warmup_s", 2)}
        speeding_limit = speeding_limit_kmh(route, ego_cfg)
        if speeding_limit is not None:
            header["route_speed_limit_kmh"] = speeding_limit
        if placements:
            # Flow 4/FE xem lại người đi bộ đặt theo route thực sự đứng đâu và hẹn gặp ego ở đâu
            header["route_placements"] = {
                ref: {"along_route_m": p["along_route_m"], "side": p["side"],
                      "spawn": {axis: _r(p["spawn"][axis]) for axis in ("x", "y", "z")},
                      "meeting_point": {axis: _r(p["meeting"][axis]) for axis in ("x", "y")}}
                for ref, p in placements.items()}
        os.makedirs(out_dir, exist_ok=True)
        path = os.path.join(out_dir, f"{pkg['scenarioCode']}_v{pkg['versionNumber']}_{profile}_{header['run_id'][:8]}.jsonl")
        print(f"recording {path}")

        warmup, timeout = ex.get("warmup_s", 2), float(ex["timeout_s"])
        package_timeout = timeout
        smoke_cap = max_sim_s is not None and max_sim_s > 0 and float(max_sim_s) < package_timeout
        if smoke_cap:
            timeout = float(max_sim_s)
        # Phanh và đứng chờ đèn, kể cả trôi qua vạch một đoạn ngắn, không phải vượt đèn.
        extent_x = float(extent.x)
        lights = world.get_actors().filter("traffic.traffic_light*")
        signals = TrafficSignals(lights, lights_on_route(lights, route_xy, route_cum))
        with TelemetryFile(path, header) as out:
            frame, started = frame0, False
            prev_front = None
            pending_red = None
            last_heartbeat = -10.0
            print(f"  sim start timeout_s={timeout} warmup_s={warmup}", flush=True)
            while True:
                t = at(frame)
                if t - last_heartbeat >= 5.0:
                    print(f"  … t={t:.1f}s frames={len(video_frames) if record_video else 0}", flush=True)
                    last_heartbeat = t
                tf, v, acc, ctl = ego.get_transform(), ego.get_velocity(), ego.get_acceleration(), ego.get_control()
                if progress_path and frame % max(1, int(1 / dt)) == 0:
                    progress = {"simulationTimeS": t, "frame": frame, "egoX": tf.location.x,
                                "egoY": tf.location.y, "egoZ": tf.location.z,
                                "speedKmh": math.hypot(v.x, v.y) * 3.6, "message": f"Running {map_name}"}
                    write_progress_snapshot(progress_path, progress)
                road, lane = _lane(world_map, tf.location, carla)
                front = front_bumper(tf.location.x, tf.location.y, tf.rotation.yaw, extent_x)
                signal_tick = signals.sample(
                    ego, tf.location, pending_red[0] if pending_red else None,
                    prev_front=prev_front or front, yaw=tf.rotation.yaw, route_m=ego_route_m, extent_x=extent_x)
                speed_ms = math.hypot(v.x, v.y)
                if t >= warmup:
                    if pending_red is None and prev_front is not None:
                        tl = signals.crossed_red(tf, prev_front, front)
                        if tl is not None:
                            pending_red = (tl, tf.location.x, tf.location.y, False)
                            print(
                                f"  reached a red stop line at t={t:.1f}s — waiting to see if the car stops",
                                flush=True,
                            )
                    elif pending_red is not None:
                        crossed_light, _, _, was_stopped = pending_red
                        judged, ran = judge_red_light(pending_red, speed_ms, tf.location.x, tf.location.y,
                                                     state=signals.states[crossed_light.id])
                        if ran:
                            events.append({"t": t, "type": "red_light", "light_id": crossed_light.id})
                            pending_red = None
                        elif judged is None:
                            if was_stopped:
                                print(f"  waited out the red light at t={t:.1f}s — not a violation", flush=True)
                            pending_red = None
                        else:
                            if judged[3] and not was_stopped:
                                print(f"  stopped for the red light at t={t:.1f}s — not a violation", flush=True)
                            pending_red = judged
                prev_front = front
                if spectator is not None:
                    # Giữ camera sau xe cả khi có lỗi, để video thấy xe và ngã tư phía trước.
                    cx, cy, cz, cpitch, cyaw = chase_camera(
                        tf.location.x, tf.location.y, tf.location.z, tf.rotation.yaw)
                    spectator.set_transform(carla.Transform(
                        carla.Location(cx, cy, cz), carla.Rotation(pitch=cpitch, yaw=cyaw)))
                nearby = []
                for a in world.get_actors():
                    if a.id == ego.id or not _tracked(a):
                        continue
                    loc = a.get_location()
                    if loc.distance(tf.location) > ACTOR_RADIUS_M:
                        continue
                    av, ae = a.get_velocity(), a.bounding_box.extent
                    a_road, a_lane = _lane(world_map, loc, carla)
                    nearby.append({"id": a.id, "type": _type_of(a.type_id), "x": _r(loc.x), "y": _r(loc.y),
                                   "yaw": _r(a.get_transform().rotation.yaw), "vx": _r(av.x), "vy": _r(av.y),
                                   "road_id": a_road, "lane_id": a_lane, "extent": {"x": _r(ae.x), "y": _r(ae.y)}})
                ego_tick = {"x": _r(tf.location.x), "y": _r(tf.location.y), "z": _r(tf.location.z),
                            "yaw": _r(tf.rotation.yaw), "pitch": _r(tf.rotation.pitch), "roll": _r(tf.rotation.roll),
                            "vx": _r(v.x), "vy": _r(v.y), "ax": _r(acc.x), "ay": _r(acc.y),
                            "throttle": _r(ctl.throttle), "brake": _r(ctl.brake), "steer": _r(ctl.steer),
                            "speed_limit_kmh": _r(ego.get_speed_limit()), "road_id": road, "lane_id": lane}
                # Hai callback CARLA có thể đến trễ hoặc ngược thứ tự. Ưu tiên thời điểm
                # của sensor, rồi cùng thứ tự với Oracle khi các lỗi trùng tick.
                batch = []
                while events:
                    batch.append(events.popleft())
                failure, stop_at = None, t
                for event in sorted(batch, key=lambda e: (e["t"], EVENT_PRIORITY.index(e["type"]))):
                    if checks.event_failure(event):
                        failure, stop_at = event["type"], event["t"]
                        break
                failure = failure or checks.motion_failure(
                    header, ego_tick, t, traffic_light=signal_tick["traffic_light"], actors=nearby)
                for event in batch:
                    if event["t"] <= stop_at:
                        out.event({**event, "post_stop": False})
                if t <= stop_at:
                    out.tick({"t": t, "post_stop": False, "ego": ego_tick, **signal_tick, "actors": nearby})
                if failure:
                    print(f"  violation {failure} at t={stop_at:.3f}s", flush=True)
                    if record_video:
                        _focus_carla(_find_carla_hwnd(video_process_id))
                        fr = _grab_carla_window(video_process_id)
                        if fr is not None:
                            label = failure.upper().replace("_", " ")
                            video_frames.append(_stamp_evidence(fr, f"{label}  {speed_ms * 3.6:.0f} km/h"))

                arrived = False
                if t >= warmup:
                    route_hint, ego_route_m = route_progress(route_xy, route_cum, tf.location.x, tf.location.y, route_hint)
                    arrived = finish.reached(tf.location, ego_route_m)

                if cancel_path and os.path.exists(cancel_path):
                    # Worker báo campaign bị hủy: kết thúc Telemetry hợp lệ, giữ tick/video đã thu, finally dọn world.
                    print(f"  cancelled at t={t:.1f}s — stopping and cleaning up", flush=True)
                    outcome = "CANCELLED"
                    cancelled = True
                elif failure:
                    outcome = "STOPPED_ON_VIOLATION"
                elif smoke_cap and t >= float(max_sim_s):
                    outcome = "TRUNCATED"
                elif started and arrived:
                    outcome = "COMPLETED"
                elif not smoke_cap and t >= warmup + timeout:
                    outcome = "TIMED_OUT"
                else:
                    outcome = None
                if outcome:
                    # Event chưa kích hoạt là việc của Oracle (header.scenario_events): giữ FAIL, chỉ đổi PASS thành ERROR.
                    out.finish(outcome)
                    break

                if t < warmup:
                    ego.apply_control(carla.VehicleControl(brake=1.0, hand_brake=True))
                else:
                    if not started:
                        started = True
                        _start_moving(carla, ego, ego_cfg.get("initial_speed_kmh", 0), actor_cfgs, named)
                        for ref in lead_gaps:
                            named[ref].set_autopilot(False, tm_port)
                        if agent is None:
                            ego.set_autopilot(True, tm_port)
                    ego_pos = (tf.location.x, tf.location.y, tf.location.z)
                    positions = {ref: (l.x, l.y, l.z) for ref, l in ((ref, a.get_location()) for ref, a in named.items())}
                    velocities = {ref: tuple(getattr(a.get_velocity(), axis) for axis in ("x", "y", "z")) for ref, a in named.items()}
                    def write_scenario_action(event):
                        out.event({"t": t, "post_stop": False, "type": "scenario_action",
                                   "event_id": event["id"], "action": event["type"], "actor_ref": event.get("actor_ref")})

                    def dispatch_event(item):
                        event, _, event_index = item
                        ref = event.get("actor_ref")
                        synchronized_vehicles.pop(ref, None)
                        # One motion controller per NPC. In particular a completed
                        # cut-in must not re-enable autopilot over the next brake.
                        if ref is not None:
                            movements[:] = [m for m in movements if m["actor"] is not named[ref]]
                            braking[:] = [b for b in braking if b[0] is not named[ref]]
                        params = event["params"]
                        sync = params.get("sync")
                        if sync is None:
                            _fire(carla, event, named.get(ref), tf, tm_port, braking,
                                  tm=tm, world=world, locations=locs, event_index=event_index, movements=movements,
                                  light_overrides=light_overrides, t=t, ego_speed=speed_ms,
                                  route=(route_xy, route_cum, route_hint))
                        else:
                            path = f"/events/{event_index}/params"
                            placement = placements.get(ref) if "point" not in sync else None
                            point = placement["meeting"] if placement else resolve_location(
                                sync["point"], path + "/sync/point", locs)
                            if event["type"] == "pedestrian_crossing":
                                if placement:
                                    meeting_m = placement["meeting_distance_m"]
                                else:
                                    # Hẹn ở chỗ nét đi bộ cắt route, không phải cuối nét; không cắt thì canh theo point
                                    point, meeting_m = route_crossing(
                                        route_xy, route_cum, positions[ref], point, route_hint) or (point, None)
                                waiting_pedestrians[event["id"]] = (event, point, t, meeting_m)
                                return False
                            actor = named[ref]
                            actor.disable_constant_velocity()
                            actor.set_autopilot(True, tm_port)
                            destination = resolve_location(params["destination"], path + "/destination", locs)
                            controller = start_vehicle_crossing_sync(
                                world_map, tm, actor, _transform(carla, point).location,
                                _transform(carla, destination).location, params["speed_kmh"],
                                params.get("ignore_traffic_lights", False), sync.get("offset_s", 0),
                                event["id"], planner=planner, ego_plan=plan)
                            synchronized_vehicles[ref] = controller
                        gap = lead_gaps.pop(ref, None)
                        cut_in_holds.pop(ref, None)
                        if gap is not None and event["type"] == "lead_vehicle_brake":
                            gap_seconds, _ = gap
                            distance = _lead_gap_distance(tf, positions[ref])
                            print(f"  {event['id']}: lead gap {distance:.2f} m center-to-center "
                                  f"(target {gap_seconds * speed_ms:.2f} m, {gap_seconds:g} s) before braking", flush=True)
                        write_scenario_action(event)

                    fire_due_events(pending, event_times, t - warmup, ego_pos, positions, (v.x, v.y, v.z), velocities, dispatch_event)
                    for event_id, (event, point, armed_at, meeting_m) in list(waiting_pedestrians.items()):
                        ref = event["actor_ref"]
                        ego_distance = None if meeting_m is None else max(0.0, meeting_m - ego_route_m)
                        lateness = _start_synced_pedestrian(
                            carla, named[ref], event, point, tf, speed_ms, positions[ref], ego_distance)
                        if lateness is None:
                            continue
                        if t == armed_at and lateness > dt:
                            out.event({"t": t, "post_stop": False, "type": "sync_missed", "event_id": event_id,
                                       "actor_ref": ref, "estimated_late_s": _r(lateness)})
                        write_scenario_action(event)
                        event_times[event_id] = t - warmup
                        del waiting_pedestrians[event_id]
                    for ref, controller in list(synchronized_vehicles.items()):
                        done, event = controller.step(tf, speed_ms, t, dt)
                        if event:
                            out.event({**event, "t": t, "post_stop": False, "actor_ref": ref})
                        if done:
                            del synchronized_vehicles[ref]
                    _apply_lead_gaps(carla, lead_gaps, named, positions, tf, speed_ms)
                    _apply_cut_in_holds(carla, cut_in_holds, named, positions, tf, speed_ms)
                    for movement in list(movements):
                        if _movement_step(carla, movement, t, tm_port):
                            movements.remove(movement)
                    expire_light_overrides(light_overrides, t)
                    for b in braking:
                        _brake_step(carla, b, dt)
                    if agent is not None:
                        ego.apply_control(agent.run_step())
                frame = world.tick()
                if record_video:
                    shot_i += 1
                    if shot_i % frame_stride == 0:
                        fr = _grab_carla_window(video_process_id)
                        if fr is not None:
                            video_frames.append(fr)
        if record_video and video_frames:
            video_path = os.path.splitext(path)[0] + ".mp4"
            video_path = write_mp4(video_path, video_frames, fps=12)
            if video_path:
                print(f"video {video_path} ({len(video_frames)} frames)")
        return path, video_path
    finally:
        report_cleanup_errors(
            cleanup_recording(client, world, tm, carla, sensors, walker_ctrls, actors, original, light_overrides),
            active_error=sys.exc_info()[0] is not None, cancelled=cancelled)
