// Published Town 5 queues shared by the editor and campaign playback tests.
export const townFiveSpawnPoints = [
  { index: 2, x: -54.711, y: -41.65, z: 0.45, yaw: 89.663 },
  { index: 41, x: -54.196, y: 55.445, z: 0.6, yaw: 90.379 },
  { index: 242, x: -54.06, y: 34.895, z: 0.6, yaw: 90.379 },
  { index: 153, x: -54.91, y: -77.224, z: 0.45, yaw: 89.663 },
  { index: 276, x: -54.6, y: -22.81, z: 0.45, yaw: 89.663 },
  { index: 206, x: -54.081, y: 14.434, z: 0.6, yaw: 88.908 },
  { index: 291, x: -54.506, y: 102.278, z: 0.5, yaw: 90.379 },
];

export const slowQueueApproach = {
  map: { name: "Town05" }, execution: { timeout_s: 48, warmup_s: 0 },
  route: { start: { spawn_point_index: 153 }, goal: { spawn_point_index: 291 }, speed_limit_kmh: 30 },
  ego_vehicle: { blueprint: "vehicle.tesla.model3", initial_speed_kmh: 30, target_speed_kmh: 30 },
  actors: [
    { id: "npc_1", type: "vehicle", blueprint: "vehicle.audi.tt", behavior: "idle", spawn: { spawn_point_index: 276 }, initial_speed_kmh: 0 },
    { id: "npc_2", type: "vehicle", blueprint: "vehicle.nissan.patrol", behavior: "idle", spawn: { spawn_point_index: 206 }, initial_speed_kmh: 0 },
  ],
  events: [
    { id: "event_1", type: "traffic_light_override", trigger: { type: "simulation_time", time_s: 0 },
      params: { state: "red", target: "next_on_route", duration_s: 2 } },
    { id: "event_2", type: "traffic_light_override", trigger: { type: "simulation_time", time_s: 2 },
      params: { state: "green", target: "next_on_route", duration_s: 30 } },
  ],
};

export const fastQueueApproach = {
  map: { name: "Town05" }, execution: { timeout_s: 16, warmup_s: 0 },
  route: { start: { spawn_point_index: 2 }, goal: { spawn_point_index: 291 }, speed_limit_kmh: 95 },
  ego_vehicle: { blueprint: "vehicle.tesla.model3", initial_speed_kmh: 95, target_speed_kmh: 95 },
  actors: [
    { id: "npc_1", type: "vehicle", blueprint: "vehicle.audi.tt", behavior: "idle", spawn: { spawn_point_index: 206 }, initial_speed_kmh: 0 },
    { id: "npc_2", type: "vehicle", blueprint: "vehicle.nissan.patrol", behavior: "idle", spawn: { spawn_point_index: 242 }, initial_speed_kmh: 0 },
    { id: "npc_3", type: "vehicle", blueprint: "vehicle.ford.mustang", behavior: "idle", spawn: { spawn_point_index: 41 }, initial_speed_kmh: 0 },
  ],
  events: [{ id: "event_1", type: "traffic_light_override", trigger: { type: "simulation_time", time_s: 0 },
    params: { state: "green", target: "next_on_route", duration_s: 12 } }],
};
