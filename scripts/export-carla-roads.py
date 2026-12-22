"""Rebuild preview data using the installed CARLA 0.9.16 Python API, without a server.

Run with the ScenarioRunner Python environment:
    python scripts/export-carla-roads.py CARLA_ROOT [path/to/map_metadata]

The browser loads only the selected town. The normal and _Opt OpenDRIVE files
must match; their spawn indexes may differ, so localize by coordinates instead.
"""
import argparse
import json
import sys
from pathlib import Path

import carla

ROOT = Path(__file__).resolve().parents[1]
TOWNS = ("Town01", "Town02", "Town03", "Town04", "Town05", "Town10HD")


def xyz(point):
    # Nine significant digits round-trip CARLA's float32 coordinates. Rounding
    # to millimetres can change the closest sample and the 4 m arrival test.
    return [float(format(n, ".9g")) if n else 0 for n in (point.x, point.y, point.z)]


def export(name, opendrive, metadata, planner_class, road_option):
    source = (opendrive / f"{name}.xodr").read_text(encoding="utf8")
    if source != (opendrive / f"{name}_Opt.xodr").read_text(encoding="utf8"):
        raise ValueError(f"Different road topology for {name}_Opt")
    world = carla.Map(name, source)
    planner = planner_class(world, sampling_resolution=2.0)
    # Preserve the original edge order for stable equal-cost choices in A*.
    graph = planner._graph
    vertices = [list(map(float, graph.nodes[i]["vertex"])) for i in range(len(graph))]
    keys = {key: i for i, key in enumerate(graph.edges)}
    edges = []
    pivots = []
    for u, v, data in graph.edges(data=True):
        change = -1
        geometry = []
        if data["type"] == road_option.LANEFOLLOW:
            lane = [data["entry_waypoint"], *data["path"], data["exit_waypoint"]]
            geometry = [xyz(wp.transform.location) for wp in lane]
            # Snap an automatic via point with the same Map.get_waypoint call
            # used by the worker. Crossing roads may share a visual centreline.
            mid = lane[len(lane) // 2].transform.location
            snapped = world.get_waypoint(mid).transform.location
            pivots.append([keys[(u, v)], keys[planner._localize(mid)], *xyz(snapped)])
        else:
            wp = data["exit_waypoint"]
            target = planner._road_id_to_edge[wp.road_id][wp.section_id][wp.lane_id]
            change = keys[target]
        edges.append([u, v, data["length"], change, geometry])

    anchors = {}
    for suffix in ("", "_Opt"):
        spawn_data = json.loads((metadata / f"{name}{suffix}.json").read_text(encoding="utf8"))
        for p in spawn_data["spawn_points"]:
            location = carla.Location(x=p["x"], y=p["y"], z=p["z"])
            lane = keys[planner._localize(location)]
            snapped = xyz(world.get_waypoint(location).transform.location)
            raw = (p["x"], p["y"], p["z"])
            anchors[raw] = [*raw, lane, *snapped]
    result = dict(town=name, vertices=vertices, edges=edges, spawns=list(anchors.values()), pivots=pivots)
    path = ROOT / "src" / "data" / "roads" / f"{name}.json"
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps(result, separators=(",", ":")) + "\n", encoding="utf8")
    print(name, len(edges), "edges,", len(anchors), "spawn anchors")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("carla_root", type=Path)
    parser.add_argument("metadata", type=Path, nargs="?", default=ROOT.parent / "Backend" / "map_metadata")
    args = parser.parse_args()
    sys.path.insert(0, str(args.carla_root / "PythonAPI" / "carla"))
    from agents.navigation.global_route_planner import GlobalRoutePlanner
    from agents.navigation.local_planner import RoadOption
    for town in TOWNS:
        export(town, args.carla_root / "CarlaUE4/Content/Carla/Maps/OpenDrive",
               args.metadata, GlobalRoutePlanner, RoadOption)
