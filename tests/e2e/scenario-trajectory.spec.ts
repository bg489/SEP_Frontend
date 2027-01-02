import { routeProjection } from '../../src/services/scenarioRouteMap';
import { fastQueueApproach, slowQueueApproach, townFiveSpawnPoints } from '../../src/tests/townFiveQueue';
import type { Locator, Page } from '@playwright/test';
import { expect, ids, test, town01Spawns } from './fixtures';

const spawnPoints = [
  ...town01Spawns,
  { index: 2, x: 229.014, y: 133.24, z: 0.3, yaw: 0 },
  { index: 3, x: 248.399, y: 129.75, z: 0.3, yaw: 180 },
  { index: 4, x: 219.645, y: 129.75, z: 0.3, yaw: 180 },
  { index: 5, x: 191.32, y: 129.75, z: 0.3, yaw: 180 },
  { index: 6, x: 299.4, y: 133.24, z: 0.3, yaw: 0 },
  { index: 7, x: 335.49, y: 273.743, z: 0.3, yaw: 90 },
];

async function openDraft(page: Page) {
  await page.route('**/api/v1/reference/maps/Town01', route => route.fulfill({
    json: { mapName: 'Town01', carlaVersion: '0.9.16', spawnPointCount: spawnPoints.length, spawnPoints },
  }));
  await page.locator('aside').getByRole('button', { name: 'Scenario Management', exact: true }).click();
  await page.getByRole('button', { name: /Draft crossing/ }).click();
  const map = page.getByRole('region', { name: 'Routes and speed' });
  await expect(map.getByRole('button', { name: /^Draw route/ })).toBeEnabled();
  return map;
}

test('draws a detour for a goal behind Ego and saves only sparse via points', async ({ workspace: page, backend }) => {
  const map = await openDraft(page);
  await map.getByRole('button', { name: /^Draw route/ }).click();
  const drawing = map.locator('svg.drawing');
  const dots = drawing.locator(':scope > circle[stroke="#105339"]');
  const choose = async (index: number) => {
    const dot = dots.nth(index);
    await drawing.click({ position: { x: Number(await dot.getAttribute('cx')), y: Number(await dot.getAttribute('cy')) } });
  };
  await choose(1);
  await choose(0);
  await expect(map.getByText(/Detour found/)).toBeVisible();
  const apply = map.getByRole('button', { name: 'Apply route' });
  await map.getByRole('button', { name: 'Undo' }).click();
  await expect(apply).toBeDisabled();
  await choose(0);
  const line = map.locator('polyline[stroke="currentColor"]');
  const drawn = await line.getAttribute('points');
  expect(drawn!.split(' ').length).toBeGreaterThan(100);
  await apply.click();
  await expect(line).toHaveAttribute('points', drawn!);
  await page.getByRole('button', { name: 'Save & Validate' }).click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  expect(backend.drafts.get(ids.draft)?.content.route).toMatchObject({
    start: { spawn_point_index: 1 }, goal: { spawn_point_index: 0 },
    waypoints: [{ x: expect.any(Number), y: expect.any(Number), z: expect.any(Number) }],
  });
});

test('places an NPC on the map and saves, edits and removes real brake and cut-in actions', async ({ workspace: page, backend }) => {
  const map = await openDraft(page);
  await page.locator('.sc-npc .sc-pick-value').click();
  const picker = page.getByRole('dialog');
  await picker.getByRole('searchbox').fill('Ford Mustang');
  await picker.getByRole('button', { name: 'Ford Mustang' }).click();
  const vehicle = map.getByRole('button', { name: 'Vehicle event' });
  const save = page.getByRole('button', { name: 'Save & Validate' });
  await vehicle.click();
  const drawing = map.locator('svg.drawing');
  const dot = drawing.locator(':scope > circle[stroke="#105339"]').nth(1);
  await drawing.click({ position: { x: Number(await dot.getAttribute('cx')), y: Number(await dot.getAttribute('cy')) } });
  const editor = map.getByRole('group', { name: 'Vehicle event' });
  await expect(save).toBeDisabled();
  await editor.getByLabel('Trigger time').fill('60');
  await expect(editor.getByRole('button', { name: 'Add event' })).toBeDisabled();
  await editor.getByLabel('Trigger time').fill('1');
  await editor.getByLabel('Deceleration').fill('7');
  await editor.getByRole('button', { name: 'Add event' }).click();
  const events = page.getByRole('region', { name: 'Map events' });
  await expect(events).toContainText('Lead vehicle brake');
  await scrub(map, 2);
  const npc = map.getByRole('button', { name: /^Speed · NPC 1/ });
  expect(Number(await npc.getAttribute('data-speed'))).toBeCloseTo(4.8, 1);
  await save.click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  expect(backend.drafts.get(ids.draft)?.content).toMatchObject({
    actors: [{ id: 'npc_1', spawn: { spawn_point_index: 1 }, initial_speed_kmh: 30, behavior: 'scripted' }],
    events: [{ type: 'lead_vehicle_brake', actor_ref: 'npc_1', trigger: { type: 'simulation_time', time_s: 1 },
      params: { deceleration_ms2: 7, target_speed_kmh: 0 } }],
  });
  await events.getByRole('button', { name: /Edit · Lead/ }).click();
  await editor.getByLabel('Trigger time').fill('5');
  await editor.getByRole('button', { name: 'Update event' }).click();
  await vehicle.click();
  await editor.getByRole('button', { name: 'Vehicle cut-in' }).click();
  await editor.getByLabel('Approach from').selectOption('left');
  await editor.getByLabel('Gap ahead').fill('14');
  await editor.getByRole('button', { name: 'Add event' }).click();
  await events.getByRole('button', { name: /Remove · Lead/ }).click();
  await save.click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  expect(backend.drafts.get(ids.draft)?.content.events).toEqual([
    { id: 'cut_in_1', type: 'vehicle_cut_in', actor_ref: 'npc_1', trigger: { type: 'simulation_time', time_s: 2 },
      params: { side: 'left', cut_in_gap_m: 14, lane_change_duration_s: 2 } },
  ]);
});

test('Town 4 previews a left cut-in followed by braking on the same NPC', async ({ workspace: page, backend }) => {
  const points = [
    { index: 8, x: 262.966, y: -391.843, z: 0.282, yaw: -179.57 },
    { index: 9, x: 260.392, y: -395.363, z: 0.282, yaw: -179.57 },
    { index: 207, x: 158.488, y: -396.158, z: 0.482, yaw: -179.499 },
  ];
  const draft = backend.drafts.get(ids.draft)!;
  draft.content = { ...draft.content, map: { name: 'Town04' },
    route: { start: { spawn_point_index: 9 }, goal: { spawn_point_index: 207 } },
    ego_vehicle: { blueprint: 'vehicle.tesla.model3', target_speed_kmh: 50 } };
  await page.route('**/api/v1/reference/maps/Town04', route => route.fulfill({
    json: { mapName: 'Town04', carlaVersion: '0.9.16', spawnPointCount: 372, spawnPoints: points },
  }));
  const map = await openDraft(page);
  await page.locator('.sc-npc .sc-pick-value').click();
  const picker = page.getByRole('dialog');
  await picker.getByRole('searchbox').fill('Audi A2');
  await picker.getByRole('button', { name: 'Audi A2' }).click();
  const add = map.getByRole('button', { name: 'Vehicle event' });
  await add.click();
  const drawing = map.locator('svg.drawing');
  const dot = drawing.locator(':scope > circle[stroke="#105339"]').first();
  await drawing.click({ position: { x: Number(await dot.getAttribute('cx')), y: Number(await dot.getAttribute('cy')) } });
  const editor = map.getByRole('group', { name: 'Vehicle event' });
  await editor.getByRole('button', { name: 'Vehicle cut-in' }).click();
  await editor.getByLabel('Initial speed').fill('50');
  await editor.getByRole('button', { name: 'Add event' }).click();
  await add.click();
  await editor.getByLabel('Trigger time').fill('4');
  await editor.getByRole('button', { name: 'Add event' }).click();
  const events = page.getByRole('region', { name: 'Map events' });
  await expect(events.getByRole('alert')).toHaveCount(0);
  const npc = map.getByRole('button', { name: /^Speed · NPC 1/ });
  await events.getByRole('button', { name: '2 s', exact: true }).click();
  await expect(map.getByRole('slider', { name: 'Preview time' })).toHaveValue('2');
  const merging = Number(await npc.getAttribute('data-speed'));
  expect(merging).toBeGreaterThan(50);
  await events.getByRole('button', { name: '4 s', exact: true }).click();
  await expect(npc).toHaveAttribute('data-speed', '50.00');
  await scrub(map, 4.5);
  expect(Number(await npc.getAttribute('data-speed'))).toBeCloseTo(39.2, 1);
  await page.getByRole('button', { name: 'Save & Validate' }).click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  expect(backend.drafts.get(ids.draft)?.content).toMatchObject({
    actors: [{ id: 'npc_1', spawn: { spawn_point_index: 8 }, behavior: 'scripted', initial_speed_kmh: 50 }],
    events: [{ type: 'vehicle_cut_in', trigger: { time_s: 2 } }, { type: 'lead_vehicle_brake', trigger: { time_s: 4 } }],
  });
});

test('draws independent paths, edits each speed, and saves both vehicles', async ({ workspace: page, backend }) => {
  const map = await openDraft(page);
  async function select(which: string, model: string) {
    await page.locator(which + ' .sc-pick-value').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('searchbox').fill(model);
    await dialog.getByRole('button', { name: model }).click();
  }
  async function draw(indexes: number[]) {
    await map.getByRole('button', { name: /^Draw route/ }).click();
    const apply = map.getByRole('button', { name: 'Apply route' });
    const drawing = map.locator('svg.drawing');
    const dots = drawing.locator(':scope > circle[stroke="#105339"]');
    await expect(dots).toHaveCount(spawnPoints.length);
    for (const index of indexes) {
      const dot = dots.nth(index);
      await drawing.click({ position: { x: Number(await dot.getAttribute('cx')), y: Number(await dot.getAttribute('cy')) } });
      if (index === indexes[0]) await expect(apply).toBeDisabled();
    }
    await apply.click();
    await expect(apply).toHaveCount(0);
  }
  await select('.sc-ego', 'Audi TT');
  await draw([0, 1, 2]);
  await select('.sc-npc', 'Ford Mustang');
  await draw([3, 4, 5]);
  await expect(map.locator('svg > g > polyline[stroke="currentColor"]')).toHaveCount(2);
  const speed = map.getByRole('spinbutton', { name: 'Speed', exact: true });
  async function expectSpeedCardToFit() {
    const { contentWidth, cardWidth } = await map.locator('.rc-speed').evaluate(el => ({
      contentWidth: el.scrollWidth, cardWidth: el.clientWidth,
    }));
    expect(contentWidth).toBeLessThanOrEqual(cardWidth);
  }
  await map.getByRole('button', { name: /^Speed · Ego/ }).click();
  await speed.fill('131');
  await expect(speed).toHaveAttribute('aria-invalid', 'true');
  await expectSpeedCardToFit();
  await expect(page.getByRole('button', { name: 'Save & Validate' })).toBeDisabled();
  await speed.fill('45');
  await speed.press('Enter');
  await scrub(map, 0.5);
  await map.getByRole('button', { name: /^Speed · NPC 1/ }).click();
  await speed.fill('20');
  await map.getByRole('button', { name: 'Increase speed' }).click();
  await expect(speed).toHaveValue('21');
  await expectSpeedCardToFit();
  await map.getByRole('button', { name: 'Close' }).click();
  await scrub(map, 0);
  await expect(map.getByRole('button', { name: /^Speed · NPC 1/ })).toHaveAttribute('data-speed', '21.00');
  await page.getByRole('button', { name: 'Save & Validate' }).click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  const saved = backend.drafts.get(ids.draft)?.content;
  expect(saved).toMatchObject({
    ego_vehicle: { blueprint: 'vehicle.audi.tt', target_speed_kmh: 45 },
    route: { start: { spawn_point_index: 0 }, waypoints: [{ spawn_point_index: 1 }], goal: { spawn_point_index: 2 }, speed_limit_kmh: 45 },
    actors: [{ blueprint: 'vehicle.ford.mustang', spawn: { spawn_point_index: 3 }, behavior: 'scripted' }],
    events: [{ type: 'vehicle_crossing', actor_ref: 'npc_1', params: { speed_kmh: 21, destination: { spawn_point_index: 5 } } }],
  });
  expect(saved).not.toHaveProperty('extensions.canvasRoutes');
  expect(saved).not.toHaveProperty('extensions.canvasPlayback.speeds');
  expect(saved).not.toHaveProperty('actors.0.route');
});

test('pausing keeps both positions at the selected preview time', async ({ workspace: page, backend }) => {
  const draft = backend.drafts.get(ids.draft)!;
  draft.content = {
    ...draft.content,
    actors: [{ id: 'traffic', type: 'vehicle', blueprint: 'vehicle.ford.mustang', behavior: 'scripted',
      spawn: { spawn_point_index: 3 } }],
    events: [{ id: 'crossing_1', type: 'vehicle_crossing', actor_ref: 'traffic',
      params: { speed_kmh: 30, destination: { spawn_point_index: 5 } }, trigger: { type: 'simulation_time', time_s: 0 } }],
  };
  const map = await openDraft(page);
  const timeline = map.getByRole('slider', { name: 'Preview time' });
  const markers = map.locator('.rc-marker');
  const positions = () => markers.evaluateAll(items => items.map(item => item.getAttribute('style')));
  await expect(markers).toHaveCount(2);
  const start = await positions();
  await page.clock.install();
  await map.getByRole('button', { name: 'Play' }).click();
  await page.clock.runFor(1000);
  await map.getByRole('button', { name: 'Pause' }).click();
  const heldTime = await timeline.inputValue();
  const held = await positions();
  expect(Number(heldTime)).toBeGreaterThan(0);
  expect(held[0]).not.toBe(start[0]);
  expect(held[1]).not.toBe(start[1]);
  await page.clock.runFor(1600);
  await expect(timeline).toHaveValue(heldTime);
  expect(await positions()).toEqual(held);
  await timeline.press('End');
  await expect(timeline).toHaveValue('60');
  const end = await positions();
  expect(end[0]).not.toBe(held[0]);
  expect(end[1]).not.toBe(held[1]);
});

test('wheel zoom stays anchored and middle-drag never adds a stop while drawing', async ({ workspace: page }) => {
  const map = await openDraft(page);
  await map.getByRole('button', { name: /^Draw route/ }).click();
  const scene = map.locator('.rc-scene');
  await scene.scrollIntoViewIfNeeded();
  const bounds = (await scene.boundingBox())!;
  const x = bounds.width * 0.55, y = bounds.height * 0.42;
  await page.mouse.move(bounds.x + x, bounds.y + y);
  const photo = scene.locator('svg > image');
  const geometry = () => photo.evaluate(el => ['x', 'y', 'width'].map(k => Number(el.getAttribute(k))));
  const scroll = await page.evaluate(() => window.scrollY);
  const before = await geometry();
  await page.mouse.wheel(0, -180);
  await expect.poll(async () => (await geometry())[2]).toBeGreaterThan(before[2]);
  const enlarged = await geometry();
  expect((x - enlarged[0]) / enlarged[2]).toBeCloseTo((x - before[0]) / before[2], 3);
  expect((y - enlarged[1]) / enlarged[2]).toBeCloseTo((y - before[1]) / before[2], 3);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(bounds.x + x + 42, bounds.y + y - 24, { steps: 4 });
  await page.mouse.up({ button: 'middle' });
  await expect.poll(async () => (await geometry())[0] - enlarged[0]).toBeCloseTo(42, 0);
  expect((await geometry())[1] - enlarged[1]).toBeCloseTo(-24, 0);
  await expect(map.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await page.mouse.wheel(0, 180);
  await expect.poll(async () => (await geometry())[2]).toBeCloseTo(before[2], 2);
  expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
});

test('map change confirms in the workspace and restores the gallery on Escape', async ({ workspace: page, backend }) => {
  const draft = backend.drafts.get(ids.draft)!;
  draft.content = { ...draft.content, route: { start: { spawn_point_index: 0 }, goal: { spawn_point_index: 2 } } };
  await openDraft(page);
  const picker = page.locator('.sc-map .sc-pick-value');
  await picker.click();
  const option = page.getByRole('button', { name: 'Town 2', exact: true });
  await option.click();
  const popup = page.getByRole('alertdialog', { name: 'Switch to Town 2?' });
  const cancel = popup.getByRole('button', { name: 'Cancel' });
  const change = popup.getByRole('button', { name: 'Change map' });
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(change).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(option).toBeFocused();
  await expect(picker).toContainText('Town 1');
  await option.click();
  await change.click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(picker).toContainText('Town 2');
  await expect(picker).toBeFocused();
  await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden');
});

test('adding and removing another NPC keeps the first route and speed intact', async ({ workspace: page, backend }) => {
  const draft = backend.drafts.get(ids.draft)!;
  draft.content = {
    ...draft.content,
    actors: [{ id: 'npc_1', type: 'vehicle', blueprint: 'vehicle.ford.mustang', behavior: 'scripted', spawn: { spawn_point_index: 3 } }],
    events: [{ id: 'crossing_1', type: 'vehicle_crossing', actor_ref: 'npc_1',
      params: { speed_kmh: 24, destination: { spawn_point_index: 5 } }, trigger: { type: 'simulation_time', time_s: 0 } }],
  };
  const map = await openDraft(page);
  await page.getByRole('button', { name: 'Add NPC' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('searchbox').fill('Audi TT');
  await dialog.getByRole('button', { name: 'Audi TT' }).click();
  await expect(page.locator('.sc-npc-chip')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Save & Validate' })).toBeDisabled();
  await map.getByRole('button', { name: /Draw route.*NPC 2/ }).click();
  const drawing = map.locator('svg.drawing');
  for (const index of [4, 5]) {
    const dot = drawing.locator(':scope > circle[stroke="#105339"]').nth(index);
    await drawing.click({ position: { x: Number(await dot.getAttribute('cx')), y: Number(await dot.getAttribute('cy')) } });
  }
  await map.getByRole('button', { name: 'Apply route' }).click();
  await expect(map.locator('svg > g > polyline[stroke="currentColor"]')).toHaveCount(3);
  await page.getByRole('button', { name: 'Save & Validate' }).click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  expect(backend.drafts.get(ids.draft)?.content.actors).toHaveLength(2);
  await page.locator('.sc-npc-select').first().click();
  await expect(map.getByRole('button', { name: /Draw route.*NPC 1/ })).toBeVisible();
  await page.getByRole('button', { name: 'Remove NPC 2' }).click();
  await page.getByRole('alertdialog', { name: 'Remove NPC 2?' }).getByRole('button', { name: 'Remove' }).click();
  await expect(page.locator('.sc-npc-chip')).toHaveCount(1);
  await expect(map.getByRole('button', { name: /^Speed · NPC 1 · 24/ })).toBeVisible();
  await page.getByRole('button', { name: 'Save & Validate' }).click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  expect(backend.drafts.get(ids.draft)?.content.events).toEqual([
    expect.objectContaining({ actor_ref: 'npc_1', params: { speed_kmh: 24, destination: { spawn_point_index: 5 } } }),
  ]);
});

function withParkedTraffic() {
  return {
    ego_vehicle: { blueprint: 'vehicle.tesla.model3', target_speed_kmh: 36 },
    actors: [
      // Face Ego head-on for collision tests. A same-direction queue now gets a braking response.
      { id: 'npc_1', type: 'vehicle', blueprint: 'vehicle.ford.mustang', spawn: { x: 191.32, y: 133.24, z: 0.3, yaw: 180 }, initial_speed_kmh: 0 },
      { id: 'npc_2', type: 'vehicle', blueprint: 'vehicle.audi.tt', spawn: { spawn_point_index: 2 }, initial_speed_kmh: 0 },
    ],
    events: [],
  };
}

async function townFivePreview(page: Page) {
  await page.route('**/api/v1/reference/maps/Town05', route => route.fulfill({
    json: { mapName: 'Town05', carlaVersion: '0.9.16', spawnPointCount: 302, spawnPoints: townFiveSpawnPoints },
  }));
  await page.route('**/api/v1/oracle-configs', route => route.fulfill({ json: [
    { id: 'road', name: 'Oracle v2', version: 2, ttcThresholdS: 1.5, disabledChecks: [],
      routeGoalToleranceM: 15, freezingMaxStillS: 20 },
  ] }));
}

test('Town 5 at 95 km/h warns about TTC, then shows a collision with the first vehicle', async ({ workspace: page, backend }) => {
  const ready = backend.scenarios.get(ids.rain)!;
  ready.latestContent = { ...ready.latestContent, ...fastQueueApproach };
  await townFivePreview(page);
  await page.locator('aside').getByRole('button', { name: 'Scenario Management', exact: true }).click();
  await page.getByRole('button', { name: /Rain crossing/ }).click();
  const map = page.getByRole('region', { name: 'Routes and speed' });
  const timeline = map.getByRole('slider', { name: 'Preview time' });
  const rules = page.getByRole('list', { name: 'Oracle rules' });
  await expect(timeline).toBeEnabled();
  await scrub(map, 5);
  await expect(map).toHaveAttribute('data-risk', 'ttc');
  await expect(map.getByRole('alert')).toContainText('NPC 1');
  await map.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(map).toHaveAttribute('data-risk', 'collision');
  expect(Math.abs(Number(await timeline.inputValue()) - 2.15)).toBeLessThan(0.25);
  await expect(rules.getByRole('listitem').first()).toContainText(/Collision.*Violation/);
  await scrub(map, 5);
  await expect(rules.getByText(/Counting ·/)).toHaveCount(0);
  const ego = map.getByRole('button', { name: /^Speed · Ego/ });
  await expect(ego).toHaveAttribute('data-speed', '0.00');
  expect(Math.abs(Number(await ego.getAttribute('data-distance')) - 51.3)).toBeLessThan(1.5);
  await scrub(map, 0);
  await expect(rules.getByText(/Violation ·/)).toHaveCount(0);
});

test('Town 5 replays a saved Ego stop before the queue and detects freezing instead of contact', async ({ workspace: page, backend }) => {
  const ready = backend.scenarios.get(ids.rain)!;
  ready.latestContent = {
    ...ready.latestContent, ...slowQueueApproach,
    extensions: { canvasPlayback: { speeds: [{ id: 'ego', at: 1, speed: 0 }] } },
  };
  await townFivePreview(page);
  await page.locator('aside').getByRole('button', { name: 'Scenario Management', exact: true }).click();
  await page.getByRole('button', { name: /Rain crossing/ }).click();
  const map = page.getByRole('region', { name: 'Routes and speed' });
  const ego = map.getByRole('button', { name: /^Speed · Ego/ });
  const rules = page.getByRole('list', { name: 'Oracle rules' });
  const first = rules.getByRole('listitem').first();
  const expectCounting = async (elapsed: string) => {
    await expect(first).toContainText('Vehicle freezing');
    await expect(first).toHaveAttribute('data-counting', 'true');
    await expect(first).toHaveCSS('background-color', 'rgb(255, 244, 229)');
    await expect(first).toContainText(`Counting · ${elapsed} s`);
    await expect(rules.getByText(/Violation ·/)).toHaveCount(0);
  };
  await expect(map.getByRole('slider', { name: 'Preview time' })).toBeEnabled();
  await scrub(map, 3.35);
  await expect(first).toContainText('Collision');
  await expect(rules.getByText(/Counting ·/)).toHaveCount(0);
  await scrub(map, 3.4);
  await expectCounting('0.00');
  await scrub(map, 4.47);
  await expectCounting('1.05');
  await expect(map.getByRole('alert')).toHaveCount(0);
  await expect(ego).toHaveAttribute('data-speed', '0.00');
  expect(Number(await ego.getAttribute('data-distance'))).toBeCloseTo(18.25, 1);
  await scrub(map, 23.4);
  await expectCounting('20.00');
  await expect(map.getByRole('alert')).toHaveCount(0);
  await scrub(map, 30);
  await expect(map).toHaveAttribute('data-risk', 'freezing');
  await expect(first).toContainText('Vehicle freezing');
  await expect(first).toHaveCSS('background-color', 'rgb(255, 241, 240)');
  await expect(rules.getByText(/Counting ·/)).toHaveCount(0);
  await expect(rules.getByText('Violation · 23.45 s')).toBeVisible();
  await expect(page.getByText('Ego starts braking at 1 s in the 2D preview only.')).toBeVisible();
  await scrub(map, 4.47);
  await expectCounting('1.05');
  await scrub(map, 0.5);
  await expect(first).toContainText('Collision');
  await expect(rules.getByText(/Counting ·/)).toHaveCount(0);
  await expect(ego).toHaveAttribute('data-speed', '30.00');
  await expect(rules.getByText(/Violation ·/)).toHaveCount(0);
  await page.clock.install();
  await map.getByRole('button', { name: 'Play', exact: true }).click();
  await page.clock.fastForward(4000);
  const timer = first.getByRole('timer');
  await expect(timer).toContainText('Counting');
  await map.getByRole('button', { name: 'Pause', exact: true }).click();
  const paused = await timer.innerText();
  await page.clock.fastForward(2000);
  await expect(timer).toHaveText(paused);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(map.getByRole('slider', { name: 'Preview time' })).toBeEnabled();
  await scrub(map, 30);
  await expect(map).toHaveAttribute('data-risk', 'freezing');
  await ego.click();
  const speed = map.getByRole('spinbutton', { name: 'Speed' });
  await speed.fill('35');
  await speed.press('Enter');
  // Replacing the legacy brake still leaves two parked vehicles ahead.
  await scrub(map, 10);
  await expect(ego).toHaveAttribute('data-speed', '0.00');
  await expect(first).toContainText('Counting');
  await expect(rules.getByText(/Violation ·/)).toHaveCount(0);
  await scrub(map, 30);
  await expect(map).toHaveAttribute('data-risk', 'freezing');
  await expect(first).toContainText('Vehicle freezing');
  await expect(rules.getByText(/Violation ·/)).toHaveCount(1);
});

test('a TTC warning stops playback and highlights every vehicle until reset', async ({ workspace: page, backend }) => {
  const draft = backend.drafts.get(ids.draft)!;
  draft.content = { ...draft.content, ...withParkedTraffic() };
  const map = await openDraft(page);
  const play = map.getByRole('button', { name: 'Play', exact: true });
  await expect(play).toBeEnabled();
  await page.clock.install();
  await play.click();
  await page.clock.fastForward(4500);
  const alert = map.getByRole('alert');
  await expect(alert).toContainText('may FAIL');
  await expect(alert).toContainText('Estimated TTC');
  await expect(alert).toContainText('Oracle threshold 2 s');
  await expect(alert).toContainText('NPC 1');
  await expect(play).toBeVisible();
  const timeline = map.getByRole('slider', { name: 'Preview time' });
  const heldTime = await timeline.inputValue();
  expect(Number(heldTime)).toBeCloseTo(0.94, 1);
  await page.clock.fastForward(1000);
  await expect(timeline).toHaveValue(heldTime);
  const vehicles = page.locator('.team-definition :is(.rc-marker, .sc-ego, .sc-npc, .sc-npc-chip)');
  await expect(vehicles).toHaveCount(7);
  const red = 'rgb(213, 31, 50)';
  for (const item of await vehicles.all()) await expect(item).toHaveCSS('border-top-color', red);
  await map.getByRole('button', { name: 'Reset preview' }).click();
  await expect(alert).toHaveCount(0);
  await expect(timeline).toHaveValue('0');
  for (const item of await vehicles.all()) await expect(item).not.toHaveCSS('border-top-color', red);
});

test('with TTC disabled, seeking past contact stops on the possible collision', async ({ workspace: page, backend }) => {
  const draft = backend.drafts.get(ids.draft)!;
  draft.content = { ...draft.content, ...withParkedTraffic() };
  await page.route('**/api/v1/oracle-configs', route => route.fulfill({ json: [
    { id: 'road', name: 'Road v2', version: 2, isActive: true, ttcThresholdS: 3, disabledChecks: ['ttc'],
      routeGoalToleranceM: 15, freezingMaxStillS: 20 },
  ] }));
  const map = await openDraft(page);
  const timeline = map.getByRole('slider', { name: 'Preview time' });
  await expect(timeline).toBeEnabled();
  await timeline.press('End');
  await expect(map.getByRole('alert')).toContainText('Possible collision');
  await expect(map).toHaveAttribute('data-risk', 'collision');
  expect(Number(await timeline.inputValue())).toBeCloseTo(2.93, 1);
  const panel = page.getByRole('region', { name: 'Oracle and time' });
  await expect(panel.locator('dd')).toHaveText(['Road', '2']);
  const first = panel.getByRole('listitem').first();
  await expect(first).toContainText('Collision');
  await expect(first).toContainText('Violation · 2.93 s');
  await scrub(map, 1);
  await expect(panel.getByText(/Violation ·/)).toHaveCount(0);
  await page.clock.install();
  await map.getByRole('button', { name: 'Play', exact: true }).click();
  await page.clock.fastForward(3000);
  await expect(first).toContainText('Violation · 2.93 s');
  await map.getByRole('button', { name: 'Reset preview' }).click();
  await expect(panel.getByText(/Violation ·/)).toHaveCount(0);
});

test('the editor promotes reached rules in time order and rewinds one violation at a time', async ({ workspace: page, backend }) => {
  const draft = backend.drafts.get(ids.draft)!;
  draft.content = {
    ...draft.content, ...withParkedTraffic(), execution: { timeout_s: 10 },
    route: { start: { spawn_point_index: 0 }, goal: { spawn_point_index: 2 } },
    ego_vehicle: { blueprint: 'vehicle.tesla.model3', target_speed_kmh: 18 },
  };
  await page.route('**/api/v1/oracle-configs', route => route.fulfill({ json: [
    { id: 'road', name: 'Oracle v2', version: 2, ttcThresholdS: 1.5, disabledChecks: [],
      routeGoalToleranceM: 15, freezingMaxStillS: 20 },
  ] }));
  const map = await openDraft(page);
  const rules = page.getByRole('list', { name: 'Oracle rules' });
  const hits = rules.getByRole('listitem').filter({ hasText: 'Violation ·' });
  await expect(rules).toBeVisible();
  await expect(rules).not.toContainText('TTC');
  await scrub(map, 10);
  await expect(map).toHaveAttribute('data-risk', 'ttc');
  await expect(hits).toHaveCount(0);
  await page.clock.install();
  const play = map.getByRole('button', { name: 'Play', exact: true });
  await play.click();
  await page.clock.fastForward(3000);
  await expect(map).toHaveAttribute('data-risk', 'collision');
  await expect(hits).toHaveCount(1);
  await play.click();
  await page.clock.fastForward(5000);
  await expect(map).toHaveAttribute('data-risk', 'route_incomplete');
  await expect(hits).toHaveCount(2);
  await expect(hits.first()).toContainText('Route incompletion');
  await expect(hits.first()).toContainText('Violation · 10.00 s');
  await expect(hits.last()).toContainText('Collision');
  await scrub(map, 7);
  await expect(hits).toHaveCount(1);
  await expect(hits.first()).toContainText('Collision');
  await scrub(map, 1);
  await expect(hits).toHaveCount(0);
});

test('the TTC stop follows the active Oracle even when a newer version exists', async ({ workspace: page, backend }) => {
  const draft = backend.drafts.get(ids.draft)!;
  draft.content = { ...draft.content, ...withParkedTraffic() };
  await page.route('**/api/v1/oracle-configs', route => route.fulfill({ json: [
    { id: 'v7', name: 'Active', version: 7, isActive: true, ttcThresholdS: 5, freezingMaxStillS: 20, routeGoalToleranceM: 15, disabledChecks: [] },
    { id: 'v8', name: 'New', version: 8, isActive: false, ttcThresholdS: 1, freezingMaxStillS: 20, routeGoalToleranceM: 15, disabledChecks: [] },
  ] }));
  const map = await openDraft(page);
  const play = map.getByRole('button', { name: 'Play', exact: true });
  await expect(play).toBeEnabled();
  await play.click();
  await expect(map.getByRole('alert')).toContainText('Estimated TTC 2.93 s');
  await expect(map.getByRole('alert')).toContainText('Oracle threshold 5 s');
  await expect(map.getByRole('slider', { name: 'Preview time' })).toHaveValue('0');
  await expect(play).toBeVisible();
});

async function startWalker(page: Page, map: Locator, town: string) {
  await page.locator('.sc-npc .sc-pick-value').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Pedestrians' }).click();
  await dialog.getByRole('searchbox').fill('Adult 1 · Variant 1');
  await dialog.getByRole('button', { name: 'Adult 1 · Variant 1', exact: true }).click();
  const draw = map.getByRole('button', { name: /^Draw route/ });
  await expect(draw).toBeEnabled();
  await draw.click();
  const svg = map.locator('svg.drawing');
  const photo = svg.locator(':scope > image');
  const apply = map.getByRole('button', { name: 'Apply route' });
  const warning = map.getByRole('alert');
  const projection = routeProjection(town, []);
  async function clickWorld(x: number, y: number) {
    const point = projection.project({ x, y });
    const scale = Number(await photo.getAttribute('width')) / projection.width;
    await svg.click({ position: {
      x: Number(await photo.getAttribute('x')) + point.x * scale,
      y: Number(await photo.getAttribute('y')) + point.y * scale,
    } });
  }
  return { svg, apply, warning, clickWorld };
}

test('walkers can cross on a sidewalk connection but not through a building or outside the photo', async ({ workspace: page, backend }) => {
  const map = await openDraft(page);
  const { svg, apply, warning, clickWorld } = await startWalker(page, map, 'Town01');
  await map.getByRole('button', { name: 'Whole map' }).click();
  await svg.click({ position: { x: 10, y: 155 } });
  await expect(warning).toContainText('highlighted sidewalk');
  await expect(map.getByRole('button', { name: 'Undo' })).toBeDisabled();
  for (let i = 0; i < 3; i++) await map.getByRole('button', { name: 'Zoom in' }).click();
  const rect = (await svg.boundingBox())!;
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height * 0.65);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height * 0.29);
  await page.mouse.up({ button: 'middle' });
  await clickWorld(159, 109);
  await expect(warning).toContainText('highlighted sidewalk');
  await expect(map.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await clickWorld(157, 125.5);
  await expect(map.getByRole('button', { name: 'Undo' })).toBeEnabled();
  await clickWorld(202.1, 104);
  await expect(warning).toContainText('crossing is blocked');
  await expect(apply).toBeDisabled();
  await clickWorld(157, 137.5);
  await expect(apply).toBeEnabled();
  await expect(warning).toHaveCount(0);
  await expect(map.locator('.rc-marker')).toHaveCount(0);
  await apply.click();
  await page.getByRole('button', { name: 'Save & Validate' }).click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  const saved = backend.drafts.get(ids.draft)?.content;
  expect(saved).toMatchObject({
    actors: [{ type: 'pedestrian', spawn: { x: expect.closeTo(157, 0), y: expect.closeTo(125.5, 0) } }],
    events: [{ type: 'pedestrian_crossing', params: { sync: { point: { x: expect.closeTo(157, 0), y: expect.closeTo(137.5, 0) } } } }],
  });
});

test('Town 10 accepts a pedestrian crossing on the two-lane road and saves its target', async ({ workspace: page, backend }) => {
  // Real Town10HD spawn points 134 and 32. This street has no road polygons
  // in CARLA's original pedestrian mesh.
  const town10 = [
    { index: 0, x: 27.142, y: 66.283, z: 0.6, yaw: -179.927 },
    { index: 1, x: -7.967, y: 66.283, z: 0.6, yaw: -179.927 },
  ];
  const draft = backend.drafts.get(ids.draft)!;
  draft.content = { ...draft.content, map: { name: 'Town10HD' } };
  await page.route('**/api/v1/reference/maps/Town10HD', route => route.fulfill({
    json: { mapName: 'Town10HD', carlaVersion: '0.9.16', spawnPointCount: 2, spawnPoints: town10 },
  }));
  const map = await openDraft(page);
  await expect(map.getByLabel('Town 10', { exact: true })).toBeVisible();
  const { apply, warning, clickWorld } = await startWalker(page, map, 'Town10HD');
  await clickWorld(0, 59.5);
  await clickWorld(0, 78);
  await expect(warning).toHaveCount(0);
  await expect(apply).toBeEnabled();
  await apply.click();
  await scrub(map, 0.3);
  const walker = map.getByRole('button', { name: /^Speed · NPC 1/ });
  await walker.click();
  const speed = map.getByRole('spinbutton', { name: 'Speed' });
  await speed.fill('2.1');
  await speed.press('Enter');
  await scrub(map, 0);
  await expect(walker).toHaveAttribute('data-speed', '2.10');
  await page.getByRole('button', { name: 'Save & Validate' }).click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  expect(backend.drafts.get(ids.draft)?.content).toMatchObject({
    map: { name: 'Town10HD' },
    actors: [{ type: 'pedestrian', spawn: { y: expect.closeTo(59.5, 0) } }],
    events: [{ type: 'pedestrian_crossing', params: { speed_ms: 2.1, sync: { point: { y: expect.closeTo(78, 0) } } } }],
  });
});

async function scrub(map: Locator, time: number) {
  await map.getByRole('slider', { name: 'Preview time' }).evaluate((node, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(node, String(value));
    node.dispatchEvent(new Event('input', { bubbles: true }));
  }, time);
}

test('a paused speed edit applies to the whole route and replaces legacy timing data on save', async ({ workspace: page, backend }) => {
  const draft = backend.drafts.get(ids.draft)!;
  draft.content = { ...draft.content, route: { start: { spawn_point_index: 0 }, goal: { spawn_point_index: 2 } },
    extensions: { future: { retained: true }, canvasPlayback: { speeds: [{ id: 'ego', at: 1, speed: 80 }] } } };
  const map = await openDraft(page);
  const ego = map.getByRole('button', { name: /^Speed · Ego/ });
  const clock = map.getByRole('slider', { name: 'Preview time' });
  await scrub(map, 1.5);
  await expect(ego).toHaveAttribute('data-speed', '30.00');
  await ego.click();
  const input = map.getByRole('spinbutton', { name: 'Speed' });
  await expect(map.locator('.rc-speed')).toContainText('Whole route');
  await input.fill('55');
  await input.press('Enter');
  await expect(clock).toHaveValue('1.5');
  for (const at of [1.5, 0, 0.5, 2]) {
    await scrub(map, at);
    await expect(ego).toHaveAccessibleName('Speed · Ego · 55 km/h');
    await expect(ego).toHaveAttribute('data-speed', '55.00');
    expect(Number(await ego.getAttribute('data-distance'))).toBeCloseTo(55 / 3.6 * at, 2);
  }
  await page.getByRole('button', { name: 'Save & Validate' }).click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  const saved = backend.drafts.get(ids.draft)?.content;
  expect(saved).toMatchObject({
    ego_vehicle: { initial_speed_kmh: 55, target_speed_kmh: 55 },
    route: { speed_limit_kmh: 55 },
    extensions: { future: { retained: true } },
  });
  expect(saved).not.toHaveProperty('extensions.canvasPlayback');
});

test('scrubbing cannot bypass the minimum speed or create a timed Ego stop', async ({ workspace: page, backend }) => {
  const draft = backend.drafts.get(ids.draft)!;
  draft.content = { ...draft.content, route: { start: { spawn_point_index: 0 }, goal: { spawn_point_index: 2 } } };
  const map = await openDraft(page);
  const ego = map.getByRole('button', { name: /^Speed · Ego/ });
  const input = map.getByRole('spinbutton', { name: 'Speed' });
  await scrub(map, 1);
  await ego.click();
  await input.fill('0');
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('button', { name: 'Save & Validate' })).toBeDisabled();
  await input.fill('25');
  await input.press('Enter');
  await scrub(map, 0);
  await expect(ego).toHaveAttribute('data-speed', '25.00');
  await scrub(map, 20);
  await expect(map.getByRole('alert')).toHaveCount(0);
  expect(Number(await ego.getAttribute('data-distance'))).toBeGreaterThan(50);
});

test('Town 3 catches an early red after a green override and clears the warning on rewind', async ({ workspace: page, backend }) => {
  await page.route('**/api/v1/oracle-configs', route => route.fulfill({ json: [
    { id: 'road', name: 'Oracle v2', version: 2, ttcThresholdS: 1.5, disabledChecks: [],
      routeGoalToleranceM: 15, freezingMaxStillS: 20 },
  ] }));
  const spawnPoints = [
    { index: 46, x: 9.185, y: -101.743, z: 0.275, yaw: -88.586 },
    { index: 238, x: 6.64, y: -156.769, z: 0.275, yaw: -88.586 },
    { index: 94, x: 42.847, y: -193.132, z: 0.275, yaw: 1.44 },
  ];
  await page.route('**/api/v1/reference/maps/Town03', route => route.fulfill({
    json: { mapName: 'Town03', carlaVersion: '0.9.16', spawnPointCount: 265, spawnPoints },
  }));
  const draft = backend.drafts.get(ids.draft)!;
  draft.content = {
    ...draft.content, map: { name: 'Town03' }, execution: { timeout_s: 15, warmup_s: 2 },
    route: { start: { spawn_point_index: 46 }, waypoints: [{ spawn_point_index: 238 }], goal: { spawn_point_index: 94 } },
    ego_vehicle: { blueprint: 'vehicle.tesla.model3', initial_speed_kmh: 60, target_speed_kmh: 60 },
    events: [
      { id: 'light_1', type: 'traffic_light_override', trigger: { type: 'simulation_time', time_s: 0 },
        params: { target: 'next_on_route', state: 'green', duration_s: 10 } },
      { id: 'light_2', type: 'traffic_light_override', trigger: { type: 'simulation_time', time_s: 0.874 },
        params: { target: 'next_on_route', state: 'red', duration_s: 47 } },
    ],
  };
  const map = await openDraft(page);
  await scrub(map, 1.5);
  await expect(map.getByRole('alert')).toHaveCount(0);
  const rules = page.getByRole('list', { name: 'Oracle rules' });
  const first = rules.getByRole('listitem').first();
  await expect(first).toContainText('Collision');
  await expect(rules.getByRole('listitem').nth(2)).toContainText('Traffic-light violation');
  await expect(rules.getByText(/Violation ·/)).toHaveCount(0);
  // Capture the initial displacements during the reorder, before a fast animation can finish.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const slides = await rules.evaluateHandle(list => {
    const samples: number[][] = [];
    new MutationObserver(() => {
      samples.push(Array.from(list.children, row => {
        const effect = row.getAnimations().find(animation => animation.id === 'rule-slide')?.effect;
        if (!(effect instanceof KeyframeEffect)) return 0;
        return Math.sign(new DOMMatrix(String(effect.getKeyframes()[0].transform)).m42);
      }));
    }).observe(list, { childList: true });
    return samples;
  });
  await scrub(map, 2.4);
  await expect(map.getByRole('alert')).toContainText('Traffic-light violation #2020');
  await expect(map.getByRole('slider', { name: 'Preview time' })).toHaveValue('2.1');
  await expect(first).toContainText('Traffic-light violation');
  await expect(first).toContainText('Violation · 2.10 s');
  await expect(first).toHaveCSS('background-color', 'rgb(255, 241, 240)');
  expect(await slides.jsonValue()).toEqual([[1, -1, -1, 0, 0]]);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await scrub(map, 0.5);
  await expect(map.getByRole('alert')).toHaveCount(0);
  await expect(first).toContainText('Collision');
  await expect(rules.getByText(/Violation ·/)).toHaveCount(0);
  await scrub(map, 8);
  await expect(map).toHaveAttribute('data-risk', 'red_light');
  await expect(first).toContainText('Violation · 2.10 s');
  expect((await slides.jsonValue()).slice(1)).toEqual([[0, 0, 0, 0, 0], [0, 0, 0, 0, 0]]);
});

test('Town 3 keeps the second light at its own junction when Ego slows down', async ({ workspace: page, backend }) => {
  const town = [
    { index: 46, x: 9.185, y: -101.743, z: 0.275, yaw: -88.586 },
    { index: 237, x: 10.139, y: -146.583, z: 0.275, yaw: -88.586 },
    { index: 51, x: 128.564, y: -190.4, z: 0.275, yaw: 0 },
    { index: 53, x: 150.919, y: -162.626, z: 4.518, yaw: 90.996 },
    { index: 54, x: 149.958, y: -102.336, z: 8.306, yaw: 90.996 },
  ];
  await page.route('**/api/v1/reference/maps/Town03', route => route.fulfill({
    json: { mapName: 'Town03', carlaVersion: '0.9.16', spawnPointCount: 265, spawnPoints: town },
  }));
  const point = (spawn_point_index: number) => ({ spawn_point_index });
  const draft = backend.drafts.get(ids.draft)!;
  draft.content = {
    ...draft.content, map: { name: 'Town03' }, execution: { timeout_s: 60, warmup_s: 2 },
    route: { start: point(46), waypoints: [
      // The map editor inserts the turning point so CARLA takes the road past #2013.
      point(237), { x: 13.163902, y: -190.441315, z: 0 }, point(51), point(53),
    ], goal: point(54), speed_limit_kmh: 60 },
    ego_vehicle: { blueprint: 'vehicle.tesla.model3', initial_speed_kmh: 60, target_speed_kmh: 60 },
    actors: [], events: ['green', 'red'].map((state, i) => ({
      id: 'light_' + (i + 1), type: 'traffic_light_override', trigger: { type: 'simulation_time', time_s: 3 * i },
      params: { target: 'next_on_route', state, duration_s: i ? 10 : 60 },
    })),
  };
  const map = await openDraft(page);
  const list = page.getByRole('region', { name: 'Map events' });
  const convert = list.getByRole('button', { name: 'Use position' });
  await expect(convert).toHaveCount(2);
  await convert.first().click();
  await convert.click();
  await expect(list).toContainText('Traffic light #2013');
  await expect(list).toContainText('Ego ≤ 32.3 m');
  await expect(list.getByRole('button', { name: '≈ 3 s' })).toBeEnabled();
  await map.getByRole('button', { name: /^Speed · Ego/ }).click();
  const speed = map.getByRole('spinbutton', { name: 'Speed' });
  await speed.fill('30');
  await speed.press('Enter');
  await scrub(map, 3);
  await expect(map.locator('[data-light="2020"]')).toHaveAttribute('data-color', 'green');
  await list.getByRole('button', { name: '≈ 6 s' }).click();
  await expect(map.getByRole('slider', { name: 'Preview time' })).toHaveValue('6');
  await expect(map.locator('[data-light="2013"]')).toHaveAttribute('data-color', 'red');
  await page.getByRole('button', { name: 'Save & Validate' }).click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  expect(backend.drafts.get(ids.draft)?.content).toMatchObject({ events: [
    { id: 'light_1', trigger: { type: 'ego_distance_to_location', location: { x: 9.632, y: -126.055, z: 0 } },
      params: { target: 'next_on_route', state: 'green', duration_s: 60 } },
    { id: 'light_2', trigger: { type: 'ego_distance_to_location', location: { x: 11.064, y: -184.058, z: 0 } },
      params: { target: 'next_on_route', state: 'red', duration_s: 10 } },
  ] });
});

test('Ego running through a late red pauses the editable map at the affected signal', async ({ workspace: page, backend }) => {
  const draft = backend.drafts.get(ids.draft)!;
  draft.content = { ...draft.content, route: { start: { spawn_point_index: 6 }, goal: { spawn_point_index: 7 } } };
  const map = await openDraft(page);
  const panel = map.getByRole('group', { name: 'Traffic light 387' });
  await scrub(map, 2.7);
  await panel.getByRole('button', { name: 'Red' }).click();
  await scrub(map, 9);
  await expect(map.getByRole('alert')).toContainText('Traffic-light violation #387');
  await expect(map.locator('[data-stop-line="387"]')).toHaveCount(1);
  await map.getByRole('button', { name: 'Reset preview' }).click();
  await expect(map.getByRole('alert')).toHaveCount(0);
});

test('map overrides target Ego’s next light, stop and release Ego, and save executable CARLA events', async ({ workspace: page, backend }) => {
  const draft = backend.drafts.get(ids.draft)!;
  draft.content = { ...draft.content, route: { start: { spawn_point_index: 6 }, goal: { spawn_point_index: 7 } } };
  const map = await openDraft(page);
  const ego = map.getByRole('button', { name: /^Speed · Ego/ });
  const panel = map.getByRole('group', { name: 'Traffic light 387' });
  const timer = panel.getByRole('textbox', { name: 'Remaining seconds' });
  await expect(timer).toHaveValue('10');
  await map.locator('[data-light="389"]').click();
  const other = map.getByRole('group', { name: 'Traffic light 389' });
  await expect(other.getByRole('textbox')).toHaveCount(0);
  await expect(other.getByRole('button', { name: 'Green' })).toBeDisabled();
  await expect(other).toContainText('#387');
  await map.locator('[data-light="387"]').click();
  await panel.getByRole('button', { name: 'Red' }).click();
  await timer.fill('999');
  await expect(timer).toHaveAttribute('aria-invalid', 'true');
  await timer.fill('120');
  await timer.press('Enter');
  await expect(timer).toHaveValue('120');
  await scrub(map, 8);
  await expect(timer).toHaveValue('112');
  await expect(ego).toHaveAttribute('data-speed', '0.00');
  const stopped = Number(await ego.getAttribute('data-distance'));
  expect(stopped).toBeGreaterThan(19);
  expect(stopped).toBeLessThan(26.8);
  await panel.getByRole('button', { name: 'Green' }).click();
  await timer.fill('7');
  await timer.press('Enter');
  await expect(timer).toHaveValue('7');
  await expect(ego).toHaveAttribute('data-speed', '0.00');
  await scrub(map, 10);
  await expect(panel).toHaveAttribute('data-color', 'green');
  expect(Number(await ego.getAttribute('data-distance'))).toBeGreaterThan(stopped);
  await scrub(map, 7);
  await expect(timer).toHaveValue('113');
  await expect(panel).toHaveAttribute('data-color', 'red');
  await scrub(map, 15);
  await expect(map.locator('[data-light="387"]')).toHaveAttribute('data-color', 'red');
  await scrub(map, 7);
  await map.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(timer).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Red' })).toBeDisabled();
  await map.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('button', { name: 'Save & Validate' }).click();
  await expect(page.getByText('Ready to publish')).toBeVisible();
  expect(backend.drafts.get(ids.draft)?.content).toMatchObject({
    events: [
      { type: 'traffic_light_override', trigger: { type: 'ego_distance_to_location', distance_m: expect.any(Number) },
        params: { target: 'next_on_route', state: 'red', duration_s: 120 } },
      { type: 'traffic_light_override', trigger: { type: 'after_event', event_ref: 'light_1', delay_s: 8 },
        params: { target: 'next_on_route', state: 'green', duration_s: 7 } },
    ],
  });
});
