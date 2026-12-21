import { describe, expect, it } from "vitest";
import {
  mapImage, pedestrianImage, scenarioMaps, scenarioPedestrians, scenarioVehicles,
  vehicleImage, wheelchairPreview,
} from "../data/scenarioImages";

describe("Scenario image catalogue", () => {
  it("uses all 95 local reference photos, one per option or illustration", () => {
    const assets = [...scenarioMaps, ...scenarioVehicles, ...scenarioPedestrians, wheelchairPreview];
    expect(assets).toHaveLength(95);
    expect(new Set(assets.map(item => item.image)).size).toBe(95);
    const files = import.meta.glob("../../public/scenario-assets/*/*.jpg", { query: "?url" });
    const urls = Object.keys(files).map(path => path.replace("../../public", ""));
    expect(assets.map(item => item.image).sort()).toEqual(urls.sort());
  });

  it("resolves both versions of each supported map and avoids a wrong fallback", () => {
    expect(scenarioMaps.map(item => item.id)).toEqual(["Town01", "Town02", "Town03", "Town04", "Town05", "Town10HD"]);
    for (const { id, image } of scenarioMaps) {
      expect(mapImage(id)).toBe(image);
      expect(mapImage(`${id}_Opt`)).toBe(image);
    }
    expect(mapImage("Town99")).toBeUndefined();
  });

  it("only offers backend-compatible vehicle blueprints for selection", () => {
    expect(scenarioVehicles).toHaveLength(40);
    expect(scenarioVehicles.filter(item => item.previewOnly).map(item => item.id)).toEqual(["vehicle.harley-davidson.low_rider"]);
    for (const { id, image, previewOnly } of scenarioVehicles) {
      expect(vehicleImage(id)).toBe(image);
      if (!previewOnly) expect(id).toMatch(/^vehicle\.[a-z0-9_]+\.[a-z0-9_]+$/);
    }
    expect(vehicleImage("vehicle.audi.etron")).toBeUndefined();
  });

  it("matches pedestrian variants by CARLA blueprint rather than file order", () => {
    expect(scenarioPedestrians).toHaveLength(48);
    for (const { id, image } of scenarioPedestrians) {
      expect(id).toMatch(/^walker\.pedestrian\.\d{4}$/);
      expect(pedestrianImage(id)).toBe(image);
    }
    expect(scenarioPedestrians.find(item => item.id === "walker.pedestrian.0002")?.name).toBe("Adult 2 · Variant 3");
    expect(scenarioPedestrians.find(item => item.id === "walker.pedestrian.0010")?.name).toBe("Child 1 · Variant 2");
    expect(wheelchairPreview.previewOnly).toBe(true);
    expect(pedestrianImage("walker.pedestrian.0045")).toBeUndefined();
  });
});
