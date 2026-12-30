import type { TestResult } from "../services/flow4Reports";

type Scenario = [name: string, objects: number, violation?: "collision" | "lane_invasion" | "freezing" | "route_incomplete" | "red_light" | "speeding"];

function result(number: number, name: string, day: number, town: number, scenarios: Scenario[]): TestResult {
  const id = `demo-${number}`;
  return {
    id, name, code: `DEMO-${String(number).padStart(3, "0")}`,
    createdAt: new Date(Date.UTC(2026, 11, day, 8)).toISOString(),
    rows: scenarios.map(([scenario, objects, violation], index) => ({
      id: `${id}-run-${index + 1}`, name: scenario, map: `Town ${town}`, objects, violation: violation ?? null,
    })),
  };
}

export const demoResults: TestResult[] = [
  result(12, "Downtown junctions", 29, 3, [
    ["Pedestrian steps out", 5, "collision"],
    ["Protected left turn", 4],
    ["Taxi cuts in", 6, "lane_invasion"],
    ["Clear intersection", 1],
    ["Blocked exit lane", 7, "freezing"],
  ]),
  result(11, "Rush hour traffic", 28, 5, [
    ["Late amber at junction", 9, "red_light"],
    ["Double parked van", 8, "lane_invasion"],
    ["Bus pulls away", 11],
    ["Turn against signal", 6, "red_light"],
    ["Lead vehicle brakes", 10, "collision"],
    ["Queue at roundabout", 14, "freezing"],
    ["Delivery truck merges", 7],
    ["Pedestrian behind bus", 13, "collision"],
    ["School zone entry", 8, "speeding"],
    ["Right turn with cyclists", 9],
    ["Underpass queue", 12, "route_incomplete"],
  ]),
  result(10, "Residential baseline", 27, 1, [
    ["Empty side street", 1], ["Four-way stop", 3], ["Parked cars", 6],
    ["School crossing", 5], ["Residential speed limit", 2], ["Clear right turn", 2],
  ]),
  result(9, "Rainy motorway", 26, 4, [
    ["Sudden braking", 6, "collision"], ["Wet tunnel entry", 3, "speeding"],
    ["Overtaking on a bend", 4], ["Lorry changes lane", 7, "lane_invasion"],
    ["Exit ramp congestion", 8, "route_incomplete"], ["Passing a convoy", 9],
  ]),
  result(8, "City centre crossings", 24, 5, [
    ["Child at crosswalk", 7, "collision"], ["Turning bus", 5, "lane_invasion"],
    ["Signal changes late", 6, "red_light"], ["Crowded crossing", 13, "collision"],
    ["Cyclist waits at curb", 4], ["Pedestrian island", 6], ["Parked taxi", 3],
    ["Corner shop entrance", 5], ["Market exit", 10, "lane_invasion"],
  ]),
  result(7, "Expressway merges", 22, 4, [
    ["Clear slip road", 2], ["Long acceleration lane", 5], ["Parallel traffic", 7],
    ["Passing a truck", 4, "speeding"], ["Merging convoy", 8, "collision"],
    ["Abrupt lane change", 6, "lane_invasion"], ["Missed exit", 4, "route_incomplete"],
  ]),
  result(6, "Traffic signal timing", 20, 3, [
    ["Short green phase", 2, "red_light"], ["Left-turn signal", 4],
    ["Late pedestrian phase", 5, "red_light"], ["Green wave", 6], ["Staggered lights", 3],
  ]),
  result(5, "Roundabout priority", 17, 3, [
    ["Blocked inner lane", 7, "freezing"], ["Entry from side road", 4],
    ["Second exit", 3, "lane_invasion"], ["Heavy goods vehicle", 7, "collision"],
    ["Empty roundabout", 1], ["Yield to cyclists", 6], ["Exit near bus stop", 8],
    ["Lane split at exit", 4, "lane_invasion"],
  ]),
  result(4, "Night driving", 14, 10, [
    ["Unlit crossing", 4, "collision"], ["Parked truck", 3], ["Tunnel approach", 2],
    ["Overhead signal", 4, "red_light"], ["Late lane change", 6, "lane_invasion"],
    ["Broken-down car", 5, "freezing"], ["Divided highway", 3], ["Night roadworks", 8],
    ["Taxi pickup", 5, "collision"], ["Right turn on green", 2],
  ]),
  result(3, "Suburban school zones", 11, 7, [
    ["Morning drop-off", 6], ["Slow school bus", 4], ["School gate", 7, "speeding"],
    ["Pedestrian refuge", 3], ["Children crossing", 8, "collision"], ["Bus overtakes", 4],
  ]),
  result(2, "Roadworks and detours", 8, 5, [
    ["Lane closed ahead", 5, "lane_invasion"], ["Detour sign", 2, "route_incomplete"],
    ["Traffic cones", 6], ["Worker crossing", 4, "collision"], ["Flagger releases traffic", 6],
    ["Single-lane bridge", 7, "freezing"], ["Temporary signal", 2], ["Road narrows", 4],
  ]),
  result(1, "Coastal road bends", 4, 2, [
    ["Blind curve", 3], ["Cyclist behind bend", 4, "collision"], ["Steep downhill", 2, "speeding"],
    ["Coastal junction", 6], ["Narrow shoulder", 4, "lane_invasion"],
  ]),
];
