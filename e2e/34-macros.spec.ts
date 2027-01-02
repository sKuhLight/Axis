import { test, expect, type Page, type Route } from '@playwright/test';
import { bootCleanWorkbench, regionTabs, seedMyControls } from './support/workbench';

// Macros, end to end against a MOCKED device that remembers what it was sent: record edits on pinned
// controls, name them, replay in one click, and take the whole run back from one History row.

const AMP = 58;
const CAB = 62;
const CAPS = {
  slotModel: 'grid', slotCount: 512, grid: { rows: 4, cols: 6 }, hasScenes: false, sceneCount: 0,
  hasChannels: false, channelNames: [], channelBlocks: [], supportsSave: true, gridRouting: true,
  gridCursorSelect: false, shuntBase: 1024, editorLayouts: true, virtualEffects: []
};

async function boot(page: Page) {
  const device = { type: 0, comp: 0.1, room: 0, hasCab: true };
  const writes: string[] = [];
  const json = (route: Route, body: unknown) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api/, '');
    const write = /^\/preset\/blocks\/(\d+)\/params\/(\d+)$/.exec(path);
    if (write && route.request().method() === 'PUT') {
      const { value } = route.request().postDataJSON() as { value: number };
      const key = ({ 111: 'type', 77: 'comp', 35: 'room' } as const)[Number(write[2]) as 111 | 77 | 35];
      device[key] = value;
      writes.push(key);
      return json(route, { ok: true });
    }
    if (path === '/device') return json(route, { model: 'FM3', modelByte: '0x11', modelId: 17, apiVersion: 2, capabilities: CAPS, firmware: null, port: 'mock' });
    if (path === '/device/detect') return json(route, { connected: true, modelId: 17, name: 'FM3', short: 'FM3', gen: 3, supported: true, port: 'mock' });
    if (path === '/healthz') return json(route, { ok: true, api: { version: 2 }, device: 'FM3' });
    if (path === '/ports') return json(route, { chosen: null, override: null, profileOverride: null, ports: [] });
    if (path === '/preset/blocks') return json(route, []);
    if (path === '/preset/grid') {
      const cell = (col: number, effectId: number, display: string) => ({ row: 1, col, effectId, display, name: display, isShunt: false, fromRows: [] });
      return json(route, { model: 'FM3', name: 'MOCK', crcValid: true, rows: 4, cols: 6, scenes: [], cells: [cell(1, AMP, 'Amp 1'), ...(device.hasCab ? [cell(2, CAB, 'Cab 1')] : [])] });
    }
    if (path === `/preset/blocks/${AMP}/params`) return json(route, {
      block: 'Amp 1', slug: 'amp', page: 0, type: null,
      named: [{ id: 77, name: 'Out Compression', value: device.comp * 10, norm: device.comp, min: 0, max: 10 }],
      enums: [{ id: 111, name: 'Out Comp Type', value: device.type, options: [{ value: 0, label: 'OUTPUT' }, { value: 1, label: 'FEEDBACK' }, { value: 2, label: 'GAIN ENHANCER' }] }]
    });
    if (path === `/preset/blocks/${CAB}/params`) return json(route, {
      block: 'Cab 1', slug: 'cab', page: 0, type: null, enums: [],
      named: [{ id: 35, name: 'Room Level', value: device.room * 100, norm: device.room, min: 0, max: 100, unit: '%' }]
    });
    return json(route, {});
  });
  await page.route('**/api/events', (route) => route.abort());
  await bootCleanWorkbench(page, { interceptHealthz: false });
  await seedMyControls(page, [
    { section: 'Amp' },
    { effectId: AMP, paramId: 77, block: 'Amp 1', label: 'Out Compression', color: '#d98a2b' },
    { section: '' },
    { effectId: CAB, paramId: 35, block: 'Cab 1', label: 'Room Level', color: '#35c9d6' }
  ]);
  await regionTabs(page, 'right').filter({ hasText: 'Pinned Controls' }).click();
  return { device, writes };
}

async function typeValue(page: Page, label: string, value: string) {
  await page.locator('.custom-panel').getByRole('button', { name: `${label} value` }).click();
  const input = page.locator('.custom-panel').getByRole('textbox', { name: `${label} value` });
  await input.fill(value);
  await input.press('Enter');
}

async function recordMacro(page: Page, place?: string) {
  const panel = page.locator('.custom-panel');
  await panel.getByRole('button', { name: 'Record macro' }).click();
  await typeValue(page, 'Out Compression', '3.5');
  await typeValue(page, 'Room Level', '12');
  await expect(panel.getByText('Recording, 2 changes')).toBeVisible();
  await panel.getByRole('button', { name: 'Stop' }).click();
  await expect(panel.locator('.editor li')).toHaveCount(2);
  await panel.getByLabel('Macro name').fill('My usual');
  if (place) await panel.getByLabel('Show it in').selectOption({ label: place });
  await panel.getByRole('button', { name: 'Save macro' }).click();
  // The review list hides the pinned controls without dropping their live values.
  expect(await panel.getByRole('button', { name: 'Room Level value' }).textContent()).toBe('12.0%');
}

test('records, replays in one click and undoes from one History row', async ({ page }) => {
  const { device } = await boot(page);
  await recordMacro(page);
  await expect.poll(() => device.room).toBeCloseTo(0.12);

  await typeValue(page, 'Out Compression', '8');
  await typeValue(page, 'Room Level', '60');
  await expect.poll(() => device.room).toBeCloseTo(0.6);

  await page.getByRole('button', { name: 'Run macro My usual' }).click();
  await expect.poll(() => [device.comp, device.room].map((v) => v.toFixed(2))).toEqual(['0.35', '0.12']);
  // The pinned knobs follow without a re-read.
  await expect(page.locator('.custom-panel').getByRole('button', { name: 'Room Level value' })).toHaveText('12.0%');

  await regionTabs(page, 'right').filter({ hasText: 'History' }).click();
  await page.locator('.hist .row', { hasText: 'Macro “My usual” · 2 changes' }).click();
  await expect.poll(() => [device.comp, device.room].map((v) => v.toFixed(2))).toEqual(['0.80', '0.60']);
});

test('cannot be pressed when a block is missing, and survives a reload', async ({ page }) => {
  const { device, writes } = await boot(page);
  await recordMacro(page);
  await expect(page.getByRole('button', { name: 'Run macro My usual' })).toBeEnabled();
  await expect.poll(() => writes.length).toBe(2);

  device.hasCab = false;
  await page.reload();
  await page.waitForSelector('.aw-root');
  await regionTabs(page, 'right').filter({ hasText: 'Pinned Controls' }).click();
  await expect(page.getByRole('button', { name: 'My usual. Not in this preset: Cab 1' })).toBeDisabled();
  expect(writes).toHaveLength(2);

  // Still editable: two presses delete it.
  await page.getByRole('button', { name: 'Edit macro My usual' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm delete' }).click();
  await expect(page.locator('.custom-panel .macro')).toHaveCount(0);
});

test('sits in a section, moves below a divider, and returns to the strip', async ({ page }) => {
  const { device } = await boot(page);
  const panel = page.locator('.custom-panel');
  const cells = panel.locator('.aw-widget-grid-cell');
  const run = page.getByRole('button', { name: 'Run macro My usual' });
  await recordMacro(page, 'Amp');
  // Amp header, Out Compression, macro, divider, Room Level.
  await expect(cells.nth(2).locator('.macro')).toHaveCount(1);
  await expect(panel.locator('.band')).toHaveCount(0);

  await typeValue(page, 'Room Level', '60');
  await expect.poll(() => device.room).toBeCloseTo(0.6);
  await run.click();
  await expect.poll(() => device.room).toBeCloseTo(0.12);

  await page.getByRole('button', { name: 'Edit macro My usual' }).click();
  await panel.getByLabel('Show it in').selectOption({ label: 'Divider above Room Level (Cab 1)' });
  await panel.getByRole('button', { name: 'Save macro' }).click();
  await expect(cells.nth(4).locator('.macro')).toHaveCount(1);

  // Saving without touching the picker leaves it there, and so does a reload.
  await page.getByRole('button', { name: 'Edit macro My usual' }).click();
  await panel.getByRole('button', { name: 'Save macro' }).click();
  await page.waitForTimeout(300); // the layout cache is written on a 150 ms debounce
  await page.reload();
  await page.waitForSelector('.aw-root');
  await regionTabs(page, 'right').filter({ hasText: 'Pinned Controls' }).click();
  await expect(cells.nth(4).locator('.macro')).toHaveCount(1);

  await run.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to top strip' }).click();
  await expect(panel.locator('.band .macro')).toHaveCount(1);
  await expect(cells).toHaveCount(4);
});
