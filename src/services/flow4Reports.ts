export type ResultRow = {
  id: string;
  name: string;
  map: string;
  objects: number;
  violation: string | null;
};

export type TestResult = {
  id: string;
  code: string;
  name: string;
  createdAt?: string;
  rows: ResultRow[];
};

export type OrderScore = {
  rows: ResultRow[];
  first: { violation: string; position: number }[];
  apfd: number | null;
  curve: number[];
};

export function scoreOrder(rows: ResultRow[]): OrderScore {
  const first: OrderScore["first"] = [];
  const seen = new Set<string>();
  let positionSum = 0;
  const curve = rows.map(({ violation }, index) => {
    if (violation && !seen.has(violation)) {
      seen.add(violation);
      first.push({ violation, position: index + 1 });
      positionSum += index + 1;
    }
    return seen.size;
  });
  const n = rows.length, m = first.length;
  // APFD = 1 - sum(TF) / (n * m) + 1 / (2 * n), with one final division.
  const apfd = m ? ((2 * n + 1) * m - 2 * positionSum) / (2 * n * m) : null;
  return { rows, first, apfd, curve };
}

export function shuffledIds(rows: ResultRow[], seed: number): string[] {
  const ids = rows.map(row => row.id);
  for (let end = ids.length - 1; end > 0; end--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const i = Math.floor(seed / 4294967296 * (end + 1));
    [ids[end], ids[i]] = [ids[i], ids[end]];
  }
  return ids;
}

export function compareOrders(result: TestResult, randomIds: string[]) {
  const byId = new Map(result.rows.map(row => [row.id, row]));
  if (randomIds.length !== result.rows.length || byId.size !== result.rows.length) {
    throw new Error("Both orders must contain the same unique runs.");
  }
  const random = randomIds.map(id => {
    const row = byId.get(id);
    if (!row) throw new Error("Unknown or repeated run in random order.");
    byId.delete(id);
    return row;
  });
  return { proposed: scoreOrder(result.rows), random: scoreOrder(random) };
}
