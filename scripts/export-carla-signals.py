"""Export CARLA 0.9.16 traffic lights and lane stop lines without a server.

Run with the ScenarioRunner Python environment:
    python scripts/export-carla-signals.py CARLA_ROOT
"""
import argparse
import json
import xml.etree.ElementTree as ET
from collections import defaultdict
from pathlib import Path

import carla

OUTPUT = Path(__file__).resolve().parents[1] / "src/data/signals"
TOWNS = ("Town01", "Town02", "Town03", "Town04", "Town05", "Town10HD")


def xyz(point):
    return dict(x=round(point.x, 3), y=round(point.y, 3), z=round(point.z, 3))


def groups(root, posts):
    controllers = {
        c.get("id"): {s.get("signalId") for s in c.findall("control")}
        for c in root.findall("controller")
    }
    for junction in root.findall("junction"):
        phases = {}
        for controller in junction.findall("controller"):
            ids = controllers[controller.get("id")] & posts.keys()
            for light in ids:
                # Town10HD lists 958 on both a shared and a dedicated controller.
                # Prefer the dedicated controller's sequence.
                rank = (len(ids), int(controller.get("sequence")))
                phases[light] = min(phases.get(light, rank), rank)
        # Compact gaps in the sequence. Keep one phase per controlled approach:
        # Town05 junction 2296 puts two perpendicular approaches on controller 2487.
        ordered = sorted(phases, key=lambda key: (phases[key][1], int(key)))
        for phase, light in enumerate(ordered):
            yield dict(id=light, groupId=junction.get("id"), phase=phase, phaseCount=len(ordered))


def export(opendrive, town):
    source = (opendrive / f"{town}.xodr").read_text(encoding="utf8")
    if source != (opendrive / f"{town}_Opt.xodr").read_text(encoding="utf8"):
        raise ValueError(f"Different OpenDRIVE geometry for {town}_Opt")
    root = ET.fromstring(source)
    world = carla.Map(town, source)
    lengths = {int(r.get("id")): float(r.get("length")) for r in root.findall("road")}
    incoming = {
        (int(c.get("connectingRoad")), int(link.get("to"))):
            (int(c.get("incomingRoad")), int(link.get("from")))
        for c in root.findall("junction/connection") for link in c.findall("laneLink")
    }
    posts = {}
    lanes = defaultdict(dict)
    for ref in world.get_all_landmarks_of_type("1000001"):
        # Town10HD also contains two anonymous lane records (955, 956)
        # 3 cm apart on the road reference axis with no pole or controller.
        if not ref.name:
            continue
        # CARLA reports the pole's transform, but road_id and s refer to the
        # controlled movement. Some poles stand across the entire junction.
        posts[ref.id] = xyz(ref.transform.location)
        length = lengths[ref.road_id]
        # The Python API can reject s exactly at the end of a road.
        s = min(max(ref.s, 0.001), length - 0.001)
        for first, last in ref.get_lane_validities():
            for lane in range(min(first, last), max(first, last) + 1):
                key = incoming[ref.road_id, lane]
                wp = world.get_waypoint_xodr(ref.road_id, lane, s)
                if not wp or wp.lane_type != carla.LaneType.Driving:
                    raise ValueError(f"Invalid lane for {town} light {ref.id}")
                # Straight and turning connections can repeat the same stop.
                # Retain the first gate encountered from the common incoming lane.
                offset = length - s if lane > 0 else s
                previous = lanes[ref.id].get(key)
                if previous and previous[0] <= offset:
                    continue
                yaw = (wp.transform.rotation.yaw + 180) % 360 - 180
                stop = dict(**xyz(wp.transform.location), yaw=round(yaw, 3), width=round(wp.lane_width, 3))
                lanes[ref.id][key] = (offset, stop)
    signals = list(groups(root, posts))
    if len(signals) != len(posts) or {p["id"] for p in signals} != posts.keys():
        raise ValueError(f"Missing or duplicate controller groups in {town}")
    for signal in signals:
        light = signal["id"]
        signal.update(posts[light], lanes=[stop for _, stop in sorted(lanes[light].values(), key=lambda v: v[1]["x"])])
    rows = [json.dumps(signal, separators=(",", ":")) for signal in signals]
    (OUTPUT / f"{town}.json").write_text("[\n" + ",\n".join(rows) + "\n]\n", encoding="utf8")
    print(town, len(signals), "lights,", len({p["groupId"] for p in signals}), "junctions,",
          sum(len(p["lanes"]) for p in signals), "lanes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    args = parser.parse_args()
    OUTPUT.mkdir(exist_ok=True, parents=True)
    for name in TOWNS:
        export(args.root / "CarlaUE4/Content/Carla/Maps/OpenDrive", name)
