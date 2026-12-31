import { describe, expect, it } from "vitest";
import { demoResults } from "../data/flow4Demo";
import { compareOrders, scoreOrder, shuffledIds } from "../services/flow4Reports";

describe("Flow 4 prioritization reports", () => {
  const sample = demoResults[0];
  const ids = sample.rows.map(row => row.id);

  it("scores both orders of the same five runs from their first detections", () => {
    const [a, b, c, d, e] = ids;
    const { proposed, random } = compareOrders(sample, [a, c, e, b, d]);
    expect(proposed.first).toEqual([
      { violation: "collision", position: 1 },
      { violation: "lane_invasion", position: 3 },
      { violation: "freezing", position: 5 },
    ]);
    expect(proposed.apfd).toBe(0.5);
    expect(proposed.curve).toEqual([1, 1, 2, 2, 3]);
    expect(random.apfd).toBe(0.7);
    expect(random.curve).toEqual([1, 2, 3, 3, 3]);
    expect(random.rows.map(row => row.id)).toEqual([a, c, e, b, d]);
  });

  it("counts each violation type once even when multiple scenarios fail for that reason", () => {
    const [collision, , lane] = sample.rows;
    const result = scoreOrder([collision, { ...collision, id: "another" }, lane]);
    expect(result.first.map(f => f.position)).toEqual([1, 3]);
    expect(result.curve).toEqual([1, 1, 2]);
    expect(result.apfd).toBe(0.5);
  });

  it("returns null for APFD for an empty suite or results without any faults", () => {
    expect(scoreOrder([])).toEqual({ apfd: null, rows: [], first: [], curve: [] });
    const pass = demoResults[2].rows;
    expect(scoreOrder(pass)).toEqual({ apfd: null, rows: pass, first: [], curve: pass.map(() => 0) });
    expect(scoreOrder([sample.rows[0]]).apfd).toBe(0.5);
  });

  it("shuffles reproducibly without changing the proposed order", () => {
    const shuffled = shuffledIds(sample.rows, 42);
    expect(shuffledIds(sample.rows, 42)).toEqual(shuffled);
    expect(shuffledIds(sample.rows, 949)).not.toEqual(shuffled);
    expect(shuffled.toSorted()).toEqual(ids.toSorted());
    expect(sample.rows.map(row => row.id)).toEqual(ids);
  });

  it("rejects incomplete, repeated or foreign run IDs", () => {
    expect(() => compareOrders(sample, ids.slice(1))).toThrow();
    expect(() => compareOrders(sample, [ids[1], ...ids.slice(1)])).toThrow();
    expect(() => compareOrders(sample, ["unknown", ...ids.slice(1)])).toThrow();
    const duplicate = { ...sample, rows: [sample.rows[1], ...sample.rows.slice(1)] };
    expect(() => compareOrders(duplicate, ids)).toThrow();
  });
});
