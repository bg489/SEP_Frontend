import { describe, expect, it } from "vitest";
import { trajectoryDuration, trajectoryPosition } from "../services/teamTrajectoryPreview";

const route = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 150 }];

describe("vehicle trajectory preview", () => {
  it("uses travel distance and gives each vehicle its own speed and heading", () => {
    expect(trajectoryDuration(route, 36)).toBe(20);
    expect(trajectoryDuration(route, 72)).toBe(10);
    expect(trajectoryPosition(route, 36, 4)).toEqual({ x: 40, y: 0, yaw: 0 });
    expect(trajectoryPosition(route, 72, 4)).toEqual({ x: 50, y: 30, yaw: 90 });
    expect(trajectoryPosition(route, 36, 5)).toEqual({ x: 50, y: 0, yaw: 90 });
  });

  it("stays at the endpoint after finishing and at the start when stationary", () => {
    expect(trajectoryPosition(route, 36, 30)).toEqual({ x: 50, y: 150, yaw: 90 });
    expect(trajectoryPosition(route, 36, -3)).toEqual({ x: 0, y: 0, yaw: 0 });
    expect(trajectoryDuration(route, 0)).toBe(0);
    expect(trajectoryPosition(route, 0, 30)).toEqual({ x: 0, y: 0, yaw: 0 });
  });

  it("handles empty and stationary paths and skips repeated points", () => {
    const start = { x: 10, y: 20, yaw: 45 };
    const goal = { x: 10, y: 10 };
    expect(trajectoryPosition([], 36, 1)).toBeNull();
    expect(trajectoryDuration([start, start], 36)).toBe(0);
    expect(trajectoryPosition([start, start], 36, 1)).toEqual(start);
    expect(trajectoryPosition([start, start, goal, goal], 36, 1)).toEqual({ x: 10, y: 10, yaw: -90 });
  });
});
