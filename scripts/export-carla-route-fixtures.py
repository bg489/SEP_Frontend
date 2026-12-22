"""Generate offline trace references with CARLA 0.9.16 and NetworkX 3.4.2.

Run in the ScenarioRunner environment, without starting a CARLA server:
    python scripts/export-carla-route-fixtures.py CARLA_ROOT [path/to/map_metadata]

Use the native planner and each town's own spawn metadata, independently of the
browser graph/exporter. Keep duplicate samples and traces unsuitable for playback.
"""
import argparse
import hashlib
import json
import struct
import sys
from pathlib import Path

import carla

ROOT = Path(__file__).resolve().parents[1]
CASES = {
    "Town01": [(50, 243), (160, 100), (55, 45)],
    "Town01_Opt": [(50, 243), (49, 242), (55, 45)],
    "Town02": [(93, 43), (18, 60), (76, 50)],
    "Town02_Opt": [(60, 35), (43, 93), (50, 76)],
    # Two multi-lane detours, a one-sample reverse request and a short lane change.
    "Town03": [(175, 78), (247, 227), (219, 7), (125, 104)],
    "Town03_Opt": [(175, 78), (247, 227), (219, 7)],
    "Town04": [(78, 89), (255, 364), (188, 147)],
    "Town04_Opt": [(78, 89), (255, 364), (188, 147)],
    # The first native sample for 232 -> 298 is 17.7 m from its spawn.
    "Town05": [(76, 239), (232, 298), (131, 68)],
    "Town05_Opt": [(76, 239), (232, 298), (131, 68)],
    "Town10HD": [(121, 48), (131, 59), (90, 124)],
    "Town10HD_Opt": [(121, 48), (131, 59), (90, 124)],
}


def location(point):
    return carla.Location(x=point["x"], y=point["y"], z=point["z"])


def references(name, pairs, opendrive, metadata, planner_class):
    source = (opendrive / f"{name}.xodr").read_text(encoding="utf8")
    planner = planner_class(carla.Map(name, source), sampling_resolution=2.0)
    data = json.loads((metadata / f"{name}.json").read_text(encoding="utf8"))
    points = {p["index"]: {key: p[key] for key in ("index", "x", "y", "z")}
              for p in data["spawn_points"]}
    for a, b in pairs:
        start, goal = points[a], points[b]
        trace = planner.trace_route(location(start), location(goal))
        digest = hashlib.sha256()
        for waypoint, _ in trace:
            p = waypoint.transform.location
            digest.update(struct.pack("<fff", p.x or 0, p.y or 0, p.z or 0))
        yield dict(town=name, start=start, goal=goal, samples=len(trace), sha256=digest.hexdigest())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("carla_root", type=Path)
    parser.add_argument("metadata", type=Path, nargs="?", default=ROOT.parent / "Backend" / "map_metadata")
    args = parser.parse_args()
    sys.path.insert(0, str(args.carla_root / "PythonAPI" / "carla"))
    from agents.navigation.global_route_planner import GlobalRoutePlanner

    maps = args.carla_root / "CarlaUE4/Content/Carla/Maps/OpenDrive"
    rows = [json.dumps(row, separators=(",", ":")) for name, pairs in CASES.items()
            for row in references(name, pairs, maps, args.metadata, GlobalRoutePlanner)]
    path = ROOT / "src/tests/fixtures/carla-routes.json"
    path.parent.mkdir(exist_ok=True)
    path.write_text("[\n  " + ",\n  ".join(rows) + "\n]\n", encoding="utf8", newline="\n")
    print(f"Wrote {len(rows)} CARLA routes across {len(CASES)} maps to {path}")
