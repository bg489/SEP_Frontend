import { carlaVehicles, type CarlaVehicleCategory } from "../data/carlaVehicles";
import type { CanvasActor } from "./scenarioRoutes";
import { mapDistance } from "./teamMapGeometry";
import { maxScenarioTimeout } from "./teamScenarioTime";

export interface MotionSignal {
  distance: number; // metres along the route to the stop line
  stateAt: (time: number) => string;
  lane?: object; // shared stop-line lane, for queues at the same approach
}

// CARLA supplies actual bounding boxes only during a run. Use the same
// approximate half-length, half-width and height (m) for lights and contact.
type Size = readonly [number, number, number];
const sizes: Record<CarlaVehicleCategory | "Walker", Size> = {
  Car: [2.4, 1, 1.5], Van: [2.8, 1.05, 2.5], Truck: [4, 1.25, 3.2],
  Bus: [6, 1.25, 3.2], Motorcycle: [1.1, 0.45, 1.5], Bicycle: [0.95, 0.35, 1.6],
  Walker: [0.3, 0.3, 1.8],
};

interface Travel {
  start: number; end: number;
  distance: number; speed: number; acceleration: number;
}

export interface MotionSegment extends Travel {
  x: number; y: number; z: number;
  cos: number; sin: number; slope: number;
  size: Size;
}

export interface ActorMotion {
  segments: readonly MotionSegment[];
  arrival: number | null;
  positionAt: (time: number) => {
    x: number; y: number; z: number; yaw: number; distance: number; speed: number;
  } | null;
}

// Distances along Ego's route. Detect the vehicle by its centre and stop behind its rear.
export interface QueueStop { start: number; end: number; center: number; rear: number }

export function queueStops(actors: readonly CanvasActor[], motions: ReadonlyMap<string, ActorMotion>) {
  const path = actors.find(a => a.kind === "ego")?.path ?? [];
  const stops: QueueStop[] = [];
  for (const actor of actors) {
    if (actor.kind !== "vehicle" && actor.kind !== "bicycle") continue;
    const segments = motions.get(actor.id)?.segments ?? [];
    for (let j = 0; j < segments.length; j++) {
      const car = segments[j];
      if (car.speed !== 0 || car.acceleration !== 0) continue;
      // A braking leader's eventual stop becomes predictable when it starts slowing.
      let first = j;
      while (first && segments[first - 1].acceleration < 0) first--;
      const oriented = actor.path.length > 1 || actor.path[0]?.yaw != null;
      let offset = 0;
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1], b = path[i];
        const length = mapDistance(a, b);
        if (!length) continue;
        const cos = (b.x - a.x) / length, sin = (b.y - a.y) / length;
        const dx = car.x - a.x, dy = car.y - a.y;
        const along = dx * cos + dy * sin;
        const distance = offset + along;
        offset += length;
        // The browser has no CARLA lane IDs. Match the direction, lane and road deck.
        if (along < 0 || along > length || Math.abs(dy * cos - dx * sin) > 1.75) continue;
        if (oriented && cos * car.cos + sin * car.sin < Math.SQRT1_2) continue;
        const z = a.z == null || b.z == null ? a.z ?? b.z : a.z + (b.z - a.z) * along / length;
        if (z != null && Math.abs(car.z - z) > 2) continue;
        stops.push({ start: segments[first].start, end: car.end, center: distance, rear: distance - car.size[0] });
      }
    }
  }
  return stops;
}

// The browser has no engine, tyres or PID feedback. Approximate longitudinal
// response with bounded acceleration and braking (m/s²), evaluated at 20 Hz.
// Cruise remains exact. A late red can require stronger emergency braking.
export const previewHz = 20;
const step = 1 / previewHz;
const brake = 3.5;
const queueClearance = 3; // requested bumper-to-bumper gap in metres
// BehaviorAgent requests a bounded emergency brake. The preview has no
// vehicle physics, so use an estimated deceleration ceiling in m/s².
const emergencyBrake = 8;
const epsilon = 1e-8;
const units = (actor: CanvasActor) => actor.kind === "pedestrian" ? 1 : 3.6;
const moved = (part: Travel, dt: number) => (part.speed + part.acceleration * dt / 2) * dt;

function driver(actor: CanvasActor, signals: readonly MotionSignal[]) {
  const walker = actor.kind === "pedestrian";
  const category = carlaVehicles.find(v => v.blueprint === actor.blueprint)?.category;
  const size = sizes[walker ? "Walker" : actor.kind === "bicycle" ? "Bicycle" : category ?? "Car"];
  const length = actor.path.reduce((sum, p, i) => i ? sum + mapDistance(actor.path[i - 1], p) : 0, 0);
  const delay = Math.max(0, actor.delay || 0);
  const target = Number.isFinite(actor.speed) ? Math.max(0, actor.speed) / units(actor) : 0;
  const lights = walker ? [] : signals.filter(s => s.distance >= 0 && s.distance <= length)
    .sort((a, b) => a.distance - b.distance);
  const travel: Travel[] = [];
  if (delay > 0) travel.push({ start: 0, end: delay, distance: 0, speed: 0, acceleration: 0 });
  return {
    actor, size, length, lights, travel,
    nextLight: 0, time: delay, distance: 0, speed: target, target, stop: Infinity,
  };
}

type Driver = ReturnType<typeof driver>;

// BehaviorAgent reacts to red. Traffic Manager also holds crossing vehicles
// on yellow. Compare only vehicles converging on the very same directed lane.
function updateStops(drivers: Driver[], time: number) {
  const queues = new Map<object, Driver[]>();
  for (const d of drivers) {
    d.stop = Infinity;
    while (d.nextLight < d.lights.length) {
      const signal = d.lights[d.nextLight];
      const stop = Math.max(0, signal.distance - d.size[0]);
      if (d.distance > stop + epsilon) {
        d.nextLight++;
        continue;
      }
      const state = signal.stateAt(time);
      if (state === "red" || (state === "yellow" && d.actor.kind !== "ego")) {
        d.stop = stop;
        if (signal.lane) {
          const queue = queues.get(signal.lane);
          if (queue) queue.push(d);
          else queues.set(signal.lane, [d]);
        }
      }
      break;
    }
  }
  for (const queue of queues.values()) {
    queue.sort((a, b) => (a.stop - a.distance) - (b.stop - b.distance));
    let leaderRear: number | null = null;
    for (const d of queue) {
      // Measure back from the line, including a slower leader's predicted
      // stopping point. Normal BehaviorAgent brakes within 5 m. Leave 2 m
      // between queued Traffic Manager vehicles.
      const clearance = d.actor.kind === "ego" ? 5 : 2;
      const occupied: number = leaderRear === null ? 0 : leaderRear + clearance;
      const remaining = d.stop - d.distance;
      d.stop -= occupied;
      const speed = d.time > time ? 0 : d.speed;
      leaderRear = Math.max(occupied, remaining - speed ** 2 / (2 * brake)) + 2 * d.size[0];
    }
  }
}

// Coalesce long cruise and waiting periods. Only acceleration needs
// short intervals for swept collision checks.
function appendTravel(d: Driver, end: number, speed: number, acceleration: number) {
  let part = d.travel.at(-1);
  if (!part || acceleration || part.acceleration || part.speed !== speed) {
    part = { start: d.time, end, distance: d.distance, speed, acceleration };
    d.travel.push(part);
  }
  part.end = end;
  d.distance = part.distance + moved(part, end - part.start);
  d.time = end;
}

function advance(d: Driver, until: number, queueStop = Infinity) {
  const brakeAt = d.actor.previewBrakeAt ?? Infinity;
  while (d.time < until && d.distance < d.length) {
    const braking = d.time >= brakeAt;
    let target = braking ? 0 : d.target;
    let rate = braking ? brake : 2.5;
    const gap = Math.min(d.stop, queueStop) - d.distance;
    // Allow one control tick before braking. Include acceleration so even
    // a vehicle starting a few millimetres from a red cannot slip past it.
    const peak = Math.max(d.speed, Math.min(target, d.speed + rate * step));
    const stopping = (d.speed + peak) * step / 2 + peak ** 2 / (2 * brake);
    if (queueStop < d.stop && gap <= epsilon && gap > -queueClearance && d.speed > epsilon) {
      // Keep braking inside the desired clearance. Once the bumpers meet,
      // hold at the first tick after contact instead of driving through the
      // queue. The swept bodies still determine the exact collision time.
      target = 0;
      rate = emergencyBrake;
    } else if (gap <= epsilon || (!d.speed && gap <= stopping)) {
      d.speed = target = 0;
    } else if (gap <= stopping) {
      target = 0;
      const required = Math.min(emergencyBrake, d.speed ** 2 / (2 * gap));
      rate = braking ? Math.max(brake, required) : required;
    }
    if (Math.abs(target - d.speed) < epsilon) d.speed = target;
    const acceleration = Math.sign(target - d.speed) * rate;
    const reached = acceleration ? d.time + (target - d.speed) / acceleration : Infinity;
    // Split cruise at the authored instant, including between physics ticks.
    const end = Math.min(until, braking ? Infinity : brakeAt, reached, acceleration ? d.time + step : Infinity);

    const initial = d.speed;
    d.speed = end === reached ? target : d.speed + acceleration * (end - d.time);
    appendTravel(d, end, initial, acceleration);
  }
}

// Split longitudinal motion at every road vertex. The display and the
// swept-body risk check consume this same time-ordered set of segments.
function project(d: Driver, duration: number): ActorMotion {
  const { path } = d.actor;
  const segments: MotionSegment[] = [];
  let time = 0, distance = 0, offset = 0, partIndex = 0;
  let heading = (path[0]?.yaw ?? 0) * Math.PI / 180;
  for (let i = 1; i < path.length && time < duration; i++) {
    const a = path[i - 1], b = path[i], length = mapDistance(a, b);
    if (!length) continue;
    heading = Math.atan2(b.y - a.y, b.x - a.x);
    const cos = Math.cos(heading), sin = Math.sin(heading);
    const slope = a.z != null && b.z != null ? (b.z - a.z) / length : 0;
    const edgeEnd = offset + length;
    while (distance < edgeEnd && time < duration) {
      const part = d.travel[partIndex];
      const speed = part.speed + part.acceleration * (time - part.start);
      const local = distance - offset;
      let end = Math.min(duration, part.end);
      let next = part.distance + moved(part, end - part.start);
      if (next > edgeEnd) {
        // Solve ds = v*dt + a*dt²/2 using the average speed on this edge.
        const ds = edgeEnd - distance;
        const v = Math.sqrt(Math.max(0, speed * speed + 2 * part.acceleration * ds));
        end = Math.min(end, time + 2 * ds / (speed + v));
        next = edgeEnd;
      }
      segments.push({ start: time, end, distance, speed, acceleration: part.acceleration,
        x: a.x + cos * local, y: a.y + sin * local, z: (a.z ?? 0) + slope * local,
        cos, sin, slope, size: d.size });
      time = end;
      distance = next;
      if (time === part.end) partIndex++;
    }
    offset = edgeEnd;
  }
  const arrival = d.length > 0 && distance >= d.length ? time : null;
  if (path.length && time < duration) {
    const p = path[path.length - 1];
    segments.push({ start: time, end: duration, x: p.x, y: p.y, z: p.z ?? 0,
      cos: Math.cos(heading), sin: Math.sin(heading), slope: 0,
      distance, speed: 0, acceleration: 0, size: d.size });
  }

  return motionFromSegments(d.actor, duration, segments, arrival);
}

export function motionFromSegments(actor: CanvasActor, duration: number, segments: MotionSegment[], arrival: number | null): ActorMotion {
  function positionAt(seconds: number) {
    if (!segments.length) {
      const p = actor.path[0];
      return p ? { x: p.x, y: p.y, z: p.z ?? 0, yaw: p.yaw ?? 0, distance: 0, speed: 0 } : null;
    }
    const t = Math.max(0, Math.min(duration, seconds));
    let left = 0, right = segments.length - 1;
    while (left < right) {
      const middle = (left + right) >>> 1;
      if (segments[middle].end <= t) left = middle + 1;
      else right = middle;
    }
    const s = segments[left], dt = t - s.start, ds = moved(s, dt);
    return {
      x: s.x + s.cos * ds, y: s.y + s.sin * ds, z: s.z + s.slope * ds,
      yaw: Math.atan2(s.sin, s.cos) * 180 / Math.PI, distance: s.distance + ds,
      speed: arrival !== null && t >= arrival ? 0 : Math.max(0, s.speed + s.acceleration * dt) * units(actor),
    };
  }
  return { segments, arrival, positionAt };
}

/** Project a scripted speed profile through the same road vertices used by the collision checks.
 * Speeds are m/s. Each command lasts until its end time, or one physics tick by default. */
export function scriptedMotion(actor: CanvasActor, duration: number,
  command: (at: number, distance: number) => { speed: number; acceleration?: number; end?: number }) {
  const d = driver({ ...actor, delay: 0 }, []);
  while (d.time < duration && d.distance < d.length) {
    const { speed, acceleration = 0, end = d.time + step } = command(d.time, d.distance);
    const until = Math.min(duration, end > d.time ? end : d.time + step, acceleration ? d.time + step : Infinity);
    appendTravel(d, until, speed, acceleration);
  }
  return project(d, duration);
}

/** Precompute once per edit. Seeking and animation use a binary search per actor. */
export function buildMotions<T extends CanvasActor>(
  actors: readonly T[], duration: number,
  signalsOf: (actor: T) => readonly MotionSignal[] = () => [],
  queue: readonly QueueStop[] = [],
): ReadonlyMap<string, ActorMotion> {
  duration = Math.min(maxScenarioTimeout, Math.max(0, duration || 0));
  const drivers = actors.map(a => driver(a, signalsOf(a)));
  // CARLA 0.9.16 BehaviorAgent (normal, lane following) checks vehicles
  // within 45 m, then uses max(10, speed limit in km/h / 3) from the
  // front bumper. The runner sets that limit to Ego's target speed.
  const ego = drivers.find(d => d.actor.kind === "ego");
  const queueRange = ego ? Math.min(45, ego.size[0] + Math.max(10, ego.actor.speed / 3)) : 0;
  const needsControl = (d: Driver) => d.distance < d.length &&
    (d.nextLight < d.lights.length || (d.actor.kind === "ego" && queue.length > 0));
  let controlled = drivers.filter(needsControl);
  for (let tick = 0; controlled.length && tick * step < duration; tick++) {
    const time = tick * step;
    updateStops(controlled, time);
    for (const d of controlled) {
      let stop = Infinity;
      if (d === ego) {
        for (const car of queue) {
          if (time + epsilon < car.start || time + epsilon >= car.end || car.rear <= d.distance) continue;
          if (car.center - d.distance > queueRange) continue;
          stop = Math.min(stop, car.rear - d.size[0] - queueClearance);
        }
      }
      advance(d, Math.min(duration, (tick + 1) * step), stop);
    }
    controlled = controlled.filter(needsControl);
  }
  return new Map(drivers.map(d => {
    advance(d, duration);
    return [d.actor.id, project(d, duration)];
  }));
}

export function buildMotion(actor: CanvasActor, duration: number, signals: readonly MotionSignal[] = []): ActorMotion {
  return buildMotions([actor], duration, () => signals).get(actor.id)!;
}
