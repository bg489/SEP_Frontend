import type { TeamReadyVersion } from '../../src/services/teamContracts';
import { content, expect, ids, test as base, town01Spawns } from './fixtures';

export const campaigns = '/api/v1/campaigns';
export const created = campaigns + '/' + ids.created;
export const rank = '/api/v1/prioritization/rank';
const oracle = {
  id: 'pinned-2', name: 'Urban safety v2', version: 2, disabledChecks: ['red_light', 'freezing'],
  ttcThresholdS: 1.5, routeGoalToleranceM: 15, freezingMaxStillS: 20,
};
export const executionPackage = (id: string) => '/api/v1/scenario-versions/' + id + '/execution-package';

// Fixtures for three- and four-version responses. Matrix order and
// candidate order follow the request. The first candidate is never the winner.
function ranking(versions: TeamReadyVersion[]) {
  const columns = [
    { key: 'speedLimitKmh', unit: 'km/h', min: 30, max: 60, active: true },
    { key: 'peakSharedVehicles', unit: 'vehicles', min: 0, max: 0, active: false },
    { key: 'minTtcS', unit: 's', min: 2, max: 10, active: true },
    { key: 'lightOverrideCount', unit: 'commands', min: null, max: null, active: false },
    { key: 'frontObjectSeconds', unit: 's', min: 0, max: 0, active: false },
  ];
  const versionIds = versions.map(v => v.scenarioVersionId);
  const [a, b, c, d] = versionIds;
  const values = [[30, 0, 2, 0, 0], [30, 0, 6, 0, 0], [60, 0, 10, 0, 0], [30, 0, 10, 0, 0]];
  const normalized = [[0, 0, 0, 0, 0], [0, 0, 0.5, 0, 0], [1, 0, 1, 0, 0], [0, 0, 1, 0, 0]];
  const rows = versionIds.map((scenarioVersionId, i) => ({
    scenarioVersionId, values: values[i], normalized: normalized[i].map((v, col) => col === 3 ? null : v), warnings: [],
    pass: [10, 2, 0, 3][i], fail: [0, 8, 0, 7][i], risk: [0, 0.8, 0.5, 0.7][i], isDefault: i === 2,
  }));
  const distance = [[0, 0.5, Math.SQRT2, 1], [0.5, 0, Math.sqrt(1.25), 0.5],
    [Math.SQRT2, Math.sqrt(1.25), 0, 1], [1, 0.5, 1, 0]];
  const candidate = (i: number, diversity: number | null, score: number | null) =>
    ({ scenarioVersionId: versionIds[i], risk: rows[i].risk, diversity, score });
  const second = candidate(2, Math.sqrt(1.25), 0.7781152949374528);
  const rounds = [
    { selectedIds: [], candidates: rows.map((_, i) => candidate(i, null, null)), acceptedIds: [b] },
    { selectedIds: [b], candidates: [candidate(0, 0.5, 0.225), second,
      ...(d ? [candidate(3, 0.5, 0.61)] : [])], acceptedIds: d ? [c] : [c, a] },
  ];
  if (d) rounds.push({
    selectedIds: [b, c], candidates: [candidate(0, 0.95710678, 0.43069805), candidate(3, 0.75, 0.7225)],
    acceptedIds: [d, a],
  });
  const scores = d ? [0.8, second.score, 0.7225, 0.43069805] : [0.8, second.score, 0.225];
  const order = d ? [1, 2, 3, 0] : [1, 2, 0];
  return {
    strategy: 'flow2_v1', featureNames: columns.map(column => column.key),
    ordered: order.map((i, index) => ({ ...versions[i], rank: index + 1, score: scores[index] })),
    distanceMatrix: distance.slice(0, versions.length).map(row => row.slice(0, versions.length)),
    flow2: { oracle, matrixVersionIds: versionIds, rows, rounds,
      columns: columns.map(col => ({ ...col, excludedByOracle: col.key === 'lightOverrideCount' })) },
  };
}

export const test = base.extend<{ flow2: void }>({
  flow2: [async ({ page, backend }, use) => {
    await page.route('**/api/v1/oracle-configs', route => route.fulfill({
      json: [{ ...oracle, id: 'latest', name: 'Latest', version: 3, disabledChecks: [] }, oracle],
    }));
    await page.route('**' + rank, async route => {
      backend.requests.push(route.request());
      const { strategy, scenarioVersionIds } = route.request().postDataJSON();
      expect(strategy).toBe('flow2_v1');
      const ready = backend.ready();
      const versions = scenarioVersionIds.map((id: string) => ready.find(row => row.scenarioVersionId === id)!);
      await route.fulfill({ json: ranking(versions) });
    });
    await page.route('**' + created + '/publish', async route => {
      backend.requests.push(route.request());
      const item = backend.campaigns.get(ids.created)!;
      expect(route.request().method()).toBe('POST');
      expect(item.status).toBe('Draft');
      expect(route.request().postDataJSON()).toEqual({ expectedOrder: item.scenarioVersionIds, expectedOracleConfigId: oracle.id });
      item.status = 'Queued';
      await route.fulfill({ json: item });
    });
    await page.route('**' + created + '/start', async route => {
      backend.requests.push(route.request());
      const item = backend.campaigns.get(ids.created)!;
      expect(route.request().method()).toBe('POST');
      expect(item.status).toBe('Queued');
      Object.assign(item, { status: 'Running', startedAt: '2026-10-28T09:00:00Z', runCount: item.scenarioVersionIds.length });
      await route.fulfill({ json: item });
    });
    await page.route('**' + executionPackage('*'), async route => {
      backend.requests.push(route.request());
      const ready = backend.ready();
      const version = ready.find(row => route.request().url().endsWith(executionPackage(row.scenarioVersionId)))!;
      // Town01's 387 stop line and a parked vehicle on Ego's lane.
      const red = version === ready[3];
      const blocked = version === ready[4];
      const start = red ? { x: 299.4, y: 133.24, z: 0.3, yaw: 0 } : town01Spawns[0];
      const goal = red ? { x: 335.49, y: 273.743, z: 0.3, yaw: 90 } : { x: 229.014, y: 133.24, z: 0.3, yaw: 0 };
      const resolvedContent = {
        ...content, route: { start, goal }, execution: { timeout_s: 25 },
        ...(red && { events: [{ id: 'red', type: 'traffic_light_override', trigger: { type: 'simulation_time', time_s: 2.7 },
          params: { state: 'red', duration_s: 12 } }] }),
        ...(blocked && { actors: [{ id: 'npc_1', type: 'vehicle', blueprint: 'vehicle.audi.tt',
          spawn: { spawn_point_index: 1 }, behavior: 'idle' }] }),
      };
      await route.fulfill({ json: {
        ...version, scenarioStatus: 'ACTIVE', versionStatus: 'READY', runnable: true, issues: [],
        map: { name: version.mapName, carlaVersion: '0.9.16', spawnPointCount: 2 }, resolvedContent,
      } });
    });
    await use();
  }, { auto: true }],
});

export { expect, ids };
