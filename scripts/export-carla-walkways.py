"""Export pedestrian surfaces from CARLA 0.9.16 without running the simulator.

Usage: python scripts/export-carla-walkways.py CARLA_ROOT
Use the ScenarioRunner Python environment with carla 0.9.16 and Shapely 2.1+
(GEOS 3.10+) for Town10HD. Unclassified surfaces include
rooftops, so neither these nor grass should be treated as pedestrian routes.
"""
import argparse
import json
from pathlib import Path
from struct import unpack_from

TOWNS = ("Town01", "Town02", "Town03", "Town04", "Town05", "Town10HD")
OUTPUT = Path(__file__).resolve().parents[1] / "src" / "data" / "walkways"


def town10_mesh(opendrive, vertices, polygons, obstacles):
    """Town10HD has no Detour road faces. Join its sidewalks to the actual
    lane surfaces, preserving islands and holes instead of filling the map.
    This planar repair is only valid for Town10HD's zero-elevation OpenDRIVE.
    """
    import math
    import xml.etree.ElementTree as ET

    import carla
    import shapely as sh

    if opendrive.read_bytes() != opendrive.with_name("Town10HD_Opt.xodr").read_bytes():
        raise ValueError("Town10HD_Opt has a different OpenDRIVE network")
    source = opendrive.read_text(encoding="utf8")
    roads = ET.fromstring(source)
    if any(float(e.get(k)) for e in roads.iter("elevation") for k in "abcd"):
        raise ValueError("Cannot flatten a multi-level road network")
    town = carla.Map("Town10HD", source)
    lanes, curbs = [], []
    for road in roads.iter("road"):
        length = float(road.get("length"))
        steps = max(1, math.ceil(length))
        for lane in road.iter("lane"):
            kind = lane.get("type")
            if kind not in ("driving", "shoulder", "sidewalk"):
                continue
            left, right = [], []
            for i in range(steps + 1):
                s = min(length - 1e-5, max(1e-5, length * i / steps))
                wp = town.get_waypoint_xodr(int(road.get("id")), int(lane.get("id")), s)
                if wp is None:
                    raise ValueError(f"Cannot locate lane {lane.get('id')} on road {road.get('id')} at {s}")
                position = wp.transform.location
                offset = wp.transform.get_right_vector() * (wp.lane_width / 2)
                left.append((position.x - offset.x, position.y - offset.y))
                right.append((position.x + offset.x, position.y + offset.y))
            surface = sh.Polygon(left + right[::-1]).buffer(0)
            (curbs if kind == "sidewalk" else lanes).append(surface)

    def merge(shapes):
        return sh.union_all(shapes, grid_size=0.01).simplify(0.03)

    def area(kind):
        return merge([sh.Polygon([vertices[i][:2] for i in indices])
                      for key, *indices in polygons if key == kind])

    sidewalks, crossings = area(1), area(2)
    # Detour fragments a few painted crossings at the kerb. Include the actual
    # crosswalk outlines supplied by the same OpenDRIVE, not their bounding boxes.
    outlines, ring = [], []
    for point in town.get_crosswalks():
        xy = (point.x, point.y)
        if ring and ring[0] == xy:
            outlines.append(sh.Polygon(ring))
            ring = []
        else:
            ring.append(xy)
    if ring or not outlines:
        raise ValueError("Missing or incomplete marked crossings")
    # Close centimetre-scale seams between lane sections before subtracting
    # obstacles. The pedestrian navigation grid has 0.30 m cells.
    street = merge(lanes).buffer(0.15).buffer(-0.1)
    crossings = crossings | merge(outlines)
    # Bridge curb gaps only within mapped sidewalk lanes and near a known
    # sidewalk. Leave grass, unmapped surfaces and planted medians blocked.
    curb = merge(curbs).buffer(0.20) & street.buffer(2.7) & sidewalks.buffer(2.7)
    blocked = merge([sh.Polygon(face) for face in obstacles])
    street = ((street | curb | crossings.buffer(0.15)) - blocked).simplify(0.03)
    crossings = crossings - blocked

    # Split all boundaries together so adjacent triangles use identical edge
    # IDs. The browser can then use its normal continuous segment validator.
    layers = [(2, crossings), (1, sidewalks), (3, street)]
    boundary = sh.union_all([geom.boundary for _, geom in layers], grid_size=0.01)
    for _, geom in layers:
        sh.prepare(geom)
    points, faces, ids = [], [], {}
    for region in sh.get_parts(sh.polygonize(sh.get_parts(boundary))):
        centre = region.representative_point()
        kind = next((k for k, geom in layers if geom.covers(centre)), None)
        if not kind:
            continue
        for triangle in sh.get_parts(sh.constrained_delaunay_triangles(region)):
            face = [kind]
            for xy in sh.orient_polygons(triangle, exterior_cw=True).exterior.coords[:-1]:
                if xy not in ids:
                    ids[xy] = len(points)
                    points.append([xy[0], xy[1], 0.1])
                face.append(ids[xy])
            faces.append(face)
    if not any(face[0] == 3 for face in faces):
        raise ValueError("No Town10HD road faces reconstructed")
    return points, faces


def export(nav, town):
    # These CARLA builds ship a single Detour v7 tile per map. The mesh set
    # header is 40 bytes, then a 32-bit tile ref and size, then dtMeshHeader.
    data = (nav / f"{town}.bin").read_bytes()
    if data != (nav / f"{town}_Opt.bin").read_bytes():
        raise ValueError(f"{town} and its optimized map have different navigation data")
    if unpack_from("<4sII", data) != (b"TESM", 1, 1) or unpack_from("<4sI", data, 48) != (b"VAND", 7):
        raise ValueError(f"Unsupported Detour mesh format for {town}")
    polygon_count, vertex_count = unpack_from("<II", data, 72)
    start = 48 + 100
    vertices, polygons, remap = [], [], {}
    obstacles = []
    for i in range(polygon_count):
        # dtPoly: first link, 6 vertex ids, 6 neighbours, flags, count, area/type.
        face = unpack_from("<I6H6HHBB", data, start + 12 * vertex_count + 32 * i)
        flags, count, area = face[-3:]
        if area not in (1, 2, 3):
            if town == "Town10HD":
                # Ground-level grass and obstacles cut holes in the rebuilt
                # surface. Do not project overhead structures onto the street.
                pts = [unpack_from("<3f", data, start + key * 12) for key in face[1:1 + count]]
                if min(z for x, z, y in pts) < 1.8:
                    obstacles.append([(x, y) for x, z, y in pts])
            continue
        if flags != 1 << area or not 3 <= count <= 6:
            raise ValueError(f"Unexpected navigation polygon in {town}")
        polygon = [area]
        for key in face[1:1 + count]:
            if key not in remap:
                # Detour is Y-up. CARLA and the preview use Z as elevation.
                x, z, y = unpack_from("<3f", data, start + key * 12)
                remap[key] = len(vertices)
                vertices.append([round(v, 3) for v in (x, y, z)])
            polygon.append(remap[key])
        polygons.append(polygon)
    if not polygons:
        raise ValueError(f"No walkable areas in {town}")
    if town == "Town10HD" and not any(p[0] == 3 for p in polygons):
        vertices, polygons = town10_mesh(nav.parent / "OpenDrive" / "Town10HD.xodr",
                                        vertices, polygons, obstacles)
    result = {"vertices": vertices, "polygons": polygons}
    (OUTPUT / f"{town}.json").write_text(json.dumps(result, separators=(",", ":")) + "\n", encoding="utf8")
    print(f"{town}: {len(polygons)} polygons, {len(vertices)} vertices")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    args = parser.parse_args()
    OUTPUT.mkdir(exist_ok=True, parents=True)
    for name in TOWNS:
        export(args.root / "CarlaUE4/Content/Carla/Maps/Nav", name)
