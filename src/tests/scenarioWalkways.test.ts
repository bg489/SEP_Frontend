import { describe, expect, it } from "vitest";
import { routeProjection } from "../services/scenarioRouteMap";
import { createWalkways, loadWalkways, type WalkwayData } from "../services/scenarioWalkways";

const view = { project: ({ x, y }: { x: number; y: number }) => ({ x, y }), width: 100, height: 100 };

describe("pedestrian navigation surfaces", () => {
  it.each(["Town01", "Town02", "Town03", "Town04", "Town05", "Town10HD"])(
    "%s accepts real sidewalk and crossing points on the aerial map", async town => {
      const data = await loadWalkways(town);
      expect(await loadWalkways(town + "_Opt")).toBe(data);
      const projection = routeProjection(town, []);
      const paths = createWalkways(data, projection);
      for (const type of [1, 2, 3]) {
        const centre = data.polygons.filter(([area]) => area === type).map(([, ...ids]) => {
          const vertices = ids.map(id => data.vertices[id]);
          const mean = (i: number) => vertices.reduce((n, v) => n + v[i], 0) / vertices.length;
          return { x: mean(0), y: mean(1), z: mean(2) + 0.5 };
        }).find(p => {
          const { x, y } = projection.project(p);
          return x > 0 && y > 0 && x < projection.width && y < projection.height;
        })!;
        const picked = paths.pick(projection.project(centre));
        expect(picked?.x).toBeCloseTo(centre.x, 1);
        expect(picked?.y).toBeCloseTo(centre.y, 1);
        expect(paths.validPath([picked!])).toBe(true);
      }
      expect(paths.pick({ x: -1, y: 1 })).toBeNull();
      expect(paths.pick({ x: 601, y: 1 })).toBeNull();
      expect(paths.pick({ x: 1, y: projection.height + 1 })).toBeNull();
    });

  it("keeps a real Town01 crosswalk, rejects off-road picks and blocked sidewalk shortcuts", async () => {
    const projection = routeProjection("Town01", []);
    const paths = createWalkways(await loadWalkways("Town01"), projection);
    const a = { x: 157, y: 125.5 }, b = { x: 157, y: 137.5 };
    expect(paths.validPath([a, b])).toBe(true);
    expect(paths.validPath([b, a])).toBe(true);
    expect(paths.validPath([a, { x: 181, y: 125.5 }])).toBe(true);
    expect(paths.pick(projection.project({ x: 159, y: 109 }))).toBeNull();
    const c = { x: 202, y: 104 };
    expect(paths.validPath([c])).toBe(true);
    expect(paths.validPath([a, c])).toBe(false);
    expect(paths.canWalk({ x: 171, y: 125.5 }, { x: 171, y: 138 })).toBe(false);
  });

  it("connects Town 10 sidewalks across ordinary roads and a fragmented zebra crossing", async () => {
    const map = routeProjection("Town10HD", []);
    const paths = createWalkways(await loadWalkways("Town10HD"), map);
    expect(paths.road).not.toBe("");
    for (const [x, y, endX, endY] of [
      [0, 59.5, 0, 78], [0, -75, 0, -51], [-58, -27, -36, -27], [-31, 59, -31, 77],
    ]) {
      const a = paths.pick(map.project({ x, y }));
      const b = paths.pick(map.project({ x: endX, y: endY }));
      expect(a).not.toBeNull();
      expect(b).not.toBeNull();
      expect(paths.validPath([a!, b!])).toBe(true);
      expect(paths.validPath([b!, a!])).toBe(true);
    }
  });

  it("still rejects Town 10 buildings and raised medians between valid sidewalks", async () => {
    const map = routeProjection("Town10HD_Opt", []);
    const paths = createWalkways(await loadWalkways("Town10HD_Opt"), map);
    const sidewalk = { x: 0, y: 5 };
    expect(paths.validPath([sidewalk])).toBe(true);
    for (const [endY, obstructionY] of [[-51, -25], [35, 21]]) {
      const otherSide = { x: 0, y: endY };
      expect(paths.validPath([otherSide])).toBe(true);
      expect(paths.pick(map.project({ x: 0, y: obstructionY }))).toBeNull();
      expect(paths.validPath([sidewalk, otherSide])).toBe(false);
    }
  });

  it("does not join disconnected decks or miss a narrow obstacle between valid ends", () => {
    const data: WalkwayData = {
      vertices: [[0,0,0], [0,5,0], [5,5,0], [5,0,0], [5.01,0,0], [5.01,5,0], [10,5,0], [10,0,0],
        [0,0,6], [0,5,6], [10,5,6], [10,0,6]],
      polygons: [[1,0,1,2,3], [1,4,5,6,7], [3,8,9,10,11]],
    };
    const paths = createWalkways(data, view);
    const a = { x: 1, y: 1, z: 0.5 }, b = { x: 9, y: 1, z: 0.5 };
    expect(paths.validPath([a, b])).toBe(false);
    expect(paths.validPath([{ ...a, z: 6.5 }, { ...b, z: 6.5 }])).toBe(true);
    expect(paths.pick(a)?.z).toBe(6.5);
    expect(paths.validPath([a, { ...b, z: 6.5 }])).toBe(false);
  });

  it("checks the direct sync target even if the preview's intermediate stops avoid the obstacle", () => {
    const paths = createWalkways({
      vertices: [[0,0,0], [0,2,0], [2,2,0], [2,0,0], [2,8,0], [0,8,0], [8,2,0], [8,0,0]],
      polygons: [[1,0,1,2,3], [1,1,5,4,2], [1,2,6,7,3]],
    }, view);
    const a = { x: 1, y: 7 }, b = { x: 1, y: 1 }, c = { x: 7, y: 1 };
    expect(paths.canWalk(a, b)).toBe(true);
    expect(paths.canWalk(b, c)).toBe(true);
    expect(paths.validPath([a, b, c])).toBe(false);
  });
});
