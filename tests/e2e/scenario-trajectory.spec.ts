import type { Page } from '@playwright/test';
import { expect, ids, test } from './fixtures';

const spawnPoints = [
  { index: 0, x: 0, y: 0, z: 0, yaw: 0 },
  { index: 1, x: 50, y: 0, z: 0, yaw: 0 },
  { index: 2, x: 110, y: 25, z: 0, yaw: 0 },
  { index: 3, x: 0, y: 65, z: 0, yaw: 0 },
  { index: 4, x: 65, y: 65, z: 0, yaw: 0 },
  { index: 5, x: 130, y: 85, z: 0, yaw: 0 },
];

async function openDraft(page: Page) {
  await page.route('**/api/v1/reference/maps/Town01', route => route.fulfill({
    json: { mapName: 'Town01', carlaVersion: '0.9.16', spawnPointCount: spawnPoints.length, spawnPoints },
  }));
  await page.locator('aside').getByRole('button', { name: 'Scenario Management', exact: true }).click();
  await page.getByRole('button', { name: /SCN-00001.*Draft crossing/ }).click();
  const map = page.getByRole('region', { name: 'Scenario map metadata' });
  await expect(map.getByRole('button', { name: 'Draw route · Ego', exact: true })).toBeEnabled();
  return map;
}

test('draws independent paths, edits each speed, and saves both vehicles', async ({ workspace: page, backend }) => {
  const map = await openDraft(page);
  await map.getByRole('combobox', { name: 'Main Vehicle (Ego)', exact: true }).selectOption('vehicle.audi.tt');
  await map.getByRole('button', { name: 'Draw route · Ego', exact: true }).click();
  const apply = map.getByRole('button', { name: 'Apply route', exact: true });
  const point = map.getByRole('combobox', { name: 'Add route point', exact: true });
  await point.selectOption('0');
  await expect(apply).toBeDisabled();
  await point.selectOption('1');
  await map.locator('.tm-spawn g').filter({ has: page.locator('title', { hasText: /^#2 ·/ }) }).locator('circle').click();
  await apply.click();
  const egoRoute = map.locator('polyline[data-route="ego"]');
  const npcRoute = map.locator('polyline[data-route="npc"]');
  await expect(egoRoute).toHaveAttribute('points', '0,0 50,0 110,25');

  await map.getByRole('combobox', { name: 'Other Vehicle (NPC)', exact: true }).selectOption('vehicle.ford.mustang');
  await map.getByRole('button', { name: 'Draw route · NPC', exact: true }).click();
  for (const index of ['3', '4', '5']) await point.selectOption(index);
  await expect(egoRoute).toHaveAttribute('points', '0,0 50,0 110,25');
  await apply.click();
  await expect(npcRoute).toHaveAttribute('points', '0,65 65,65 130,85');
  await expect(egoRoute).toHaveAttribute('marker-end', /-ego\)$/);
  await expect(npcRoute).toHaveAttribute('marker-end', /-npc\)$/);

  const savedDraft = () => backend.drafts.get(ids.draft)?.content;
  const speed = map.getByRole('spinbutton', { name: 'Speed in km/h', exact: true });
  const editor = page.getByLabel('Full canonical scenario JSON');
  await map.getByRole('button', { name: 'Edit Ego speed', exact: true }).locator('rect').click();
  await speed.fill('45');
  await speed.press('Enter');
  await map.getByRole('button', { name: 'Close speed', exact: true }).click();
  expect(JSON.parse(await editor.inputValue())).toMatchObject({
    ego_vehicle: { target_speed_kmh: 45 }, actors: [{ initial_speed_kmh: 30 }],
  });

  await map.getByRole('button', { name: 'Edit NPC speed', exact: true }).locator('rect').click();
  await speed.fill('20');
  await speed.press('Enter');
  await map.getByRole('button', { name: 'Increase speed', exact: true }).click();
  await expect(speed).toHaveValue('21');
  await map.getByRole('button', { name: 'Close speed', exact: true }).click();
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect.poll(savedDraft).toMatchObject({
    ego_vehicle: { blueprint: 'vehicle.audi.tt', target_speed_kmh: 45 },
    route: { start: { spawn_point_index: 0 }, waypoints: [{ spawn_point_index: 1 }], goal: { spawn_point_index: 2 } },
    actors: [{ blueprint: 'vehicle.ford.mustang', spawn: { spawn_point_index: 3 }, initial_speed_kmh: 21,
      route: [{ spawn_point_index: 4 }, { spawn_point_index: 5 }] }],
  });
});

test('pausing keeps both positions at the selected preview time', async ({ workspace: page, backend }) => {
  const draft = backend.drafts.get(ids.draft)!;
  draft.content = {
    ...draft.content,
    actors: [{ id: 'traffic', type: 'vehicle', blueprint: 'vehicle.ford.mustang', behavior: 'idle',
      spawn: { spawn_point_index: 3 }, route: [{ spawn_point_index: 4 }, { spawn_point_index: 5 }], initial_speed_kmh: 30 }],
  };
  const map = await openDraft(page);
  const ego = map.locator('[data-vehicle="ego"]');
  const npc = map.locator('[data-vehicle="npc"]');
  const timeline = map.getByRole('slider', { name: 'Preview timeline', exact: true });
  const play = map.getByRole('button', { name: 'Play preview', exact: true });
  const pause = map.getByRole('button', { name: 'Pause preview', exact: true });

  await expect(ego).toHaveAttribute('transform', 'translate(0 0)');
  await expect(npc).toHaveAttribute('transform', 'translate(0 65)');
  await page.clock.install();
  await play.click();
  await page.clock.runFor(1000);
  await pause.click();
  const heldTime = await timeline.inputValue();
  const heldEgo = await ego.getAttribute('transform');
  const heldNpc = await npc.getAttribute('transform');
  expect(Number(heldTime)).toBeGreaterThan(0);
  expect(heldEgo).not.toBe('translate(0 0)');
  expect(heldNpc).not.toBe('translate(0 65)');
  await page.clock.runFor(1600);
  await expect(timeline).toHaveValue(heldTime);
  await expect(ego).toHaveAttribute('transform', heldEgo!);
  await expect(npc).toHaveAttribute('transform', heldNpc!);

  await timeline.press('End');
  await expect(ego).toHaveAttribute('transform', 'translate(50 0)');
  await expect(npc).toHaveAttribute('transform', 'translate(130 85)');
});
