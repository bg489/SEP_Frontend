export type DemoScenario = {
  id: string;
  name: string;
  description: string;
  town: number;
  values: [
    speedLimitKmh: number,
    concurrentVehicles: number,
    minTtcSeconds: number,
    lightOverrides: number,
    objectAheadSeconds: number,
  ];
  pass: number;
  fail: number;
  publishedAt: string;
};

export type DemoCampaign = {
  id: string;
  name: string;
  description: string;
  scenarioIds: string[];
  confirmed: number;
  step: number;
  published: boolean;
};

export type Candidate = {
  index: number;
  diversity: number;
  score: number;
};

export const demoScenarios: DemoScenario[] = [
  {
    id: "A", name: "Lead vehicle brakes", town: 3,
    description: "A car ahead brakes sharply in city traffic.",
    values: [50, 3, 1.2, 0, 8], pass: 2, fail: 8, publishedAt: "2026-11-18T08:00:00Z",
  },
  {
    id: "B", name: "Lane merge", town: 4,
    description: "Two lanes of traffic merge into one.",
    values: [40, 2, 2.2, 0, 5], pass: 10, fail: 0, publishedAt: "2026-11-17T08:00:00Z",
  },
  {
    id: "C", name: "Signal change", town: 5,
    description: "The traffic light changes as the car approaches the junction.",
    values: [30, 0, 3.5, 2, 0], pass: 0, fail: 0, publishedAt: "2026-11-16T08:00:00Z",
  },
  {
    id: "D", name: "Sudden cut-in", town: 3,
    description: "A vehicle cuts in from the adjacent lane at speed.",
    values: [70, 1, 1.6, 0, 4], pass: 3, fail: 7, publishedAt: "2026-11-15T08:00:00Z",
  },
  {
    id: "E", name: "Busy junction", town: 10,
    description: "Cross traffic enters a signalized junction.",
    values: [40, 2, 1.8, 1, 6], pass: 4, fail: 2, publishedAt: "2026-11-14T08:00:00Z",
  },
  {
    id: "F", name: "Queue ahead", town: 4,
    description: "A line of stopped vehicles blocks the lane ahead.",
    values: [40, 3, 2.1, 0, 9], pass: 0, fail: 0, publishedAt: "2026-11-13T08:00:00Z",
  },
];

export const initialCampaigns: DemoCampaign[] = [
  {
    id: "urban-traffic", name: "Urban traffic", description: "Braking, merging and traffic signals",
    scenarioIds: ["A", "B", "C", "D"], confirmed: 0, step: 0, published: false,
  },
  {
    id: "junctions", name: "Junctions", description: "Cross traffic and stopped vehicles",
    scenarioIds: ["C", "E", "F"], confirmed: 0, step: 0, published: false,
  },
];

export function analyzeCampaign(scenarios: DemoScenario[]) {
  const columns = scenarios[0]?.values.map((_, i) => scenarios.map(({ values }) => values[i])) ?? [];
  const min = columns.map(column => Math.min(...column));
  const max = columns.map(column => Math.max(...column));
  const normalized = scenarios.map(({ values }) => values.map((value, i) =>
    max[i] === min[i] ? 0 : (value - min[i]) / (max[i] - min[i]),
  ));
  const distances = normalized.map(a => normalized.map(b =>
    Math.hypot(...a.map((value, i) => value - b[i])),
  ));
  const risks = scenarios.map(({ pass, fail }) => pass + fail ? fail / (pass + fail) : 0.5);

  const order: Candidate[] = [];
  const rounds: Candidate[][] = [];
  let remaining = scenarios.map((_, index) => index);
  while (remaining.length) {
    const candidates = remaining.map(index => {
      if (!order.length) return { index, diversity: 0, score: risks[index] };
      const total = order.reduce((sum, chosen) => sum + distances[index][chosen.index], 0);
      const diversity = total / order.length;
      return { index, diversity, score: 0.55 * risks[index] + 0.45 * diversity };
    }).sort((a, b) => b.score - a.score || a.index - b.index);
    rounds.push(candidates);

    // Once the first scenario is chosen, the last pair shares one confirmation and one scoring round.
    if (order.length && candidates.length === 2) {
      order.push(...candidates);
      break;
    }
    order.push(candidates[0]);
    remaining = remaining.filter(index => index !== candidates[0].index);
  }
  return { min, max, normalized, distances, risks, order, rounds };
}
