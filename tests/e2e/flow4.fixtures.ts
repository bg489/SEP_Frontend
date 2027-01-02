import type { PublishedPageResponse, ReportResponse } from '../../src/services/flow4Api';
import { campaigns, expect, ids, test as base } from './flow2.fixtures';

export const listPath = '/api/v1/prioritization-reports';
export const campaignPath = campaigns + '/' + ids.completed;
export const openPath = campaignPath + '/prioritization-report';
const reportId = '00000000-0000-4000-8000-000000000601';
export const reviewPath = listPath + '/' + reportId;
const engineer = '00000000-0000-4000-8000-000000000900'; // /auth/me in fixtures.ts

export function saveDraft(snapshot: ReportResponse, step: 'proposed' | 'random' | 'curve') {
  Object.assign(snapshot, {
    reportId, createdBy: engineer, status: 'draft', lastSavedStep: step,
    revision: (snapshot.revision ?? 0) + 1, sourceChanged: false,
  });
}

export function publish(snapshot: ReportResponse) {
  saveDraft(snapshot, 'curve');
  Object.assign(snapshot, { status: 'published', publishedBy: engineer, publishedAt: '2026-10-29T08:00:00Z' });
}

export const test = base.extend<{ snapshot: ReportResponse }>({
  snapshot: async ({ page, backend }, provide) => {
    const campaign = backend.campaigns.get(ids.completed)!;
    const draft = backend.campaigns.get(ids.campaign)!;
    Object.assign(campaign, {
      name: 'Urban safety checks', scenarios: draft.scenarios, scenarioVersionIds: draft.scenarioVersionIds,
      runCount: 2, passRate: 50, failedRuns: 1, oracleConfigId: 'pinned-2',
    });
    const runs = backend.runs(campaign);
    const [rain, highway] = runs;
    rain.verdict = 'FAIL';
    const point = (testsRun: number, faultsFound: number) => ({ testsRun, faultsFound, fraction: faultsFound });
    const failure = { violation: 'lane_invasion', runId: rain.id };
    const snapshot: ReportResponse = {
      campaignId: campaign.id, campaignName: campaign.name, campaignCode: campaign.code,
      status: 'unsaved', revision: null, lastSavedStep: null, sourceChanged: false,
      reportId: null, createdBy: null, publishedAt: null, publishedBy: null,
      report: {
        seed: 0, sourceVersion: 'sha256:' + 'a'.repeat(64), blockedReason: null, errorRunIds: [], missingRunIds: [],
        rows: runs.map(run => ({
          runId: run.id, scenarioVersionId: run.scenarioVersionId, scenarioName: run.scenarioName,
          scenarioCode: run.scenarioCode, mapName: run.mapName, actorCount: 1, npcVehicleCount: 0, pedestrianCount: 0,
          sortOrder: run.sortOrder, iteration: 1, verdict: run === rain ? 'FAIL' : 'PASS',
          realViolation: run === rain ? failure.violation : null, detectedAtS: run === rain ? 1 : null,
        })),
        proposed: {
          runIds: [rain.id, highway.id], apfd: 0.75, firstDetections: [{ ...failure, position: 1 }],
          curve: [point(1, 1), point(2, 1)],
        },
        random: {
          runIds: [highway.id, rain.id], apfd: 0.25, firstDetections: [{ ...failure, position: 2 }],
          curve: [point(1, 0), point(2, 1)],
        },
      },
    };

    // Flow 3 preview uses the same campaign and runs, with its own result and replay endpoints.
    await page.route('**' + campaignPath + '/runs', route => {
      backend.requests.push(route.request());
      return route.fulfill({ json: runs });
    });
    for (const run of runs) {
      const path = '**/api/v1/runs/' + run.id;
      await page.route(path + '/result', route => route.fulfill({ json: {
        ...run, runId: run.id, campaignName: campaign.name, campaignCode: campaign.code,
        outcome: 'COMPLETED', durationS: 1, hasVideo: false, infraRetryCount: 0, telemetryReceivedAt: run.finishedAt,
        evaluations: [{ oracleConfigId: campaign.oracleConfigId, verdict: run.verdict,
          violations: run === rain ? [{ check: failure.violation, severity: 'FAILING', t: 1 }] : [] }],
      } }));
      const recording = [
        { kind: 'header', format: 'asx.telemetry/1', run_id: run.id, goal: { x: 191, y: 133 } },
        ...[0, 1].map(t => ({ kind: 'tick', t, actors: [], ego: { x: 157 + 5 * t, y: 133, yaw: 0, vx: 5, vy: 0 } })),
        { kind: 'end', outcome: 'COMPLETED', t: 1 },
      ].map(record => JSON.stringify(record)).join('\n');
      await page.route(path + '/telemetry', route => route.fulfill({ contentType: 'application/x-ndjson', body: recording }));
    }

    await page.route(url => url.pathname.startsWith(openPath) || url.pathname.startsWith(listPath), route => {
      const request = route.request();
      backend.requests.push(request);
      expect(request.headers()['x-asx-dev-role']).toBe('TEST_ENGINEER');
      const { pathname, searchParams } = new URL(request.url());
      if (request.method() === 'GET') {
        if (pathname === listPath) {
          const { campaignId, campaignCode, campaignName, report, publishedAt } = snapshot;
          const items = publishedAt ? [{
            reportId, campaignId, campaignCode, campaignName, publishedAt,
            proposedApfd: report.proposed.apfd, randomApfd: report.random.apfd,
          }] : [];
          const json: PublishedPageResponse = {
            items, page: 1, pageSize: Number(searchParams.get('pageSize') ?? 20),
            totalCount: items.length, totalPages: items.length,
          };
          return route.fulfill({ json });
        }
        if (pathname === openPath || (pathname === reviewPath && snapshot.status === 'published'))
          return route.fulfill({ json: snapshot });
      }
      const save = request.method() === 'PUT' && pathname === openPath + '/draft';
      const post = request.method() === 'POST' && pathname === openPath + '/publish';
      if (!save && !post) return route.fallback();
      const body = request.postDataJSON();
      if (body.revision !== snapshot.revision) return route.fulfill({ status: 409, json: {
        status: 409, code: 'PRIORITIZATION_REPORT_CHANGED', title: 'Request conflict',
        detail: 'This report was saved from another session. Reload it and try again.',
      } });
      if (save) saveDraft(snapshot, body.step);
      else publish(snapshot);
      return route.fulfill({ json: snapshot });
    });
    await provide(snapshot);
  },
});

export { expect };
