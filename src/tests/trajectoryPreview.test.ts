import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useTeamTrajectory } from "../hooks/useTeamTrajectory";
import { readTrajectory, saveTrajectory } from "../services/teamTrajectoryDraft";
import { trajectoryDuration, trajectoryPosition } from "../services/teamTrajectoryPreview";

const route = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 150 }];

describe("vehicle trajectory preview", () => {
  const points = route.map((position, index) => ({ ...position, index, z: 0, yaw: 0 }));
  const spawn = (spawn_point_index: number) => ({ spawn_point_index });
  const draft = { actors: [{ type: "vehicle", id: "car", spawn: spawn(0), route: [spawn(1), spawn(2)] }] };

  it("uses only the NPC endpoints in older sketches while preserving Ego waypoints", () => {
    expect(readTrajectory(draft, "npc", points)).toEqual([points[0], points[2]]);
    expect(saveTrajectory(draft, "npc", points)).toMatchObject({ actors: [{ spawn: spawn(0), route: [spawn(2)] }] });
    const ego = saveTrajectory(draft, "ego", points);
    expect(readTrajectory(ego, "ego", points)).toEqual(points);
    expect(ego).toMatchObject(draft);
  });

  it("changes the NPC destination on a third click without adding a waypoint", () => {
    const save = vi.fn();
    const { result } = renderHook(() => useTeamTrajectory(draft, points, save));
    act(() => result.current.setVehicle("npc"));
    act(() => result.current.startDrawing());
    act(() => points.forEach(result.current.addPoint));
    expect(result.current.drawing?.points).toEqual([points[0], points[2]]);
    act(() => result.current.finishDrawing());
    expect(save).toHaveBeenCalledWith(saveTrajectory(draft, "npc", [points[0], points[2]]));
  });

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
