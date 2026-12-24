"""Export the solid lane boundaries used by the 2D Oracle preview.

Run with CARLA 0.9.16: python scripts/export-carla-markings.py CARLA_ROOT
"""
import argparse
from collections import defaultdict
import json
from pathlib import Path

import carla

OUT = Path(__file__).resolve().parents[1] / "src/data/markings"
SOLID = {carla.LaneMarkingType.Solid, carla.LaneMarkingType.SolidSolid}


def simplify(points):
    """Keep bends and changes in elevation to within 3 cm."""
    if len(points) <= 2:
        return points
    a, b = points[0], points[-1]
    delta = [v - u for u, v in zip(a, b)]
    length2 = sum(x * x for x in delta)
    worst, cut = 0.03 ** 2, None
    for i, p in enumerate(points[1:-1], start=1):
        offset = [v - u for u, v in zip(a, p)]
        t = sum(x * y for x, y in zip(delta, offset)) / length2 if length2 else 0
        err = sum((x - min(1, max(0, t)) * y) ** 2 for x, y in zip(offset, delta))
        if err > worst:
            worst, cut = err, i
    if cut is None:
        return [a, b]
    return simplify(points[:cut + 1])[:-1] + simplify(points[cut:])


def boundaries(world):
    lanes = defaultdict(list)
    for wp in world.generate_waypoints(0.5):
        lanes[wp.road_id, wp.section_id, wp.lane_id].append(wp)
    for lane in lanes.values():
        lane.sort(key=lambda wp: wp.s)
        for side in (-1, 1):
            line = []
            for wp in lane:
                marking = wp.left_lane_marking if side < 0 else wp.right_lane_marking
                if marking is None or marking.type not in SOLID:
                    if len(line) > 1:
                        yield simplify(line)
                    line = []
                    continue
                tf = wp.transform
                p = tf.location + tf.get_right_vector() * (side * wp.lane_width / 2)
                line.append([round(x, 2) for x in (p.x, p.y, p.z)])
            if len(line) > 1:
                yield simplify(line)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("carla_root", type=Path)
    opendrive = parser.parse_args().carla_root / "CarlaUE4/Content/Carla/Maps/OpenDrive"
    OUT.mkdir(exist_ok=True)
    for town in ("Town01", "Town02", "Town03", "Town04", "Town05", "Town10HD"):
        source = (opendrive / f"{town}.xodr").read_text(encoding="utf8")
        data = list(boundaries(carla.Map(town, source)))
        (OUT / f"{town}.json").write_text(json.dumps(data, separators=(",", ":")) + "\n", encoding="utf8")
        print(town, len(data), "solid boundaries")
