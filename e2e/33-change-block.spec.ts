import { test, expect, type Locator, type Page, type Route } from '@playwright/test';
import { bootCleanWorkbench, WORKBENCH_DOC_KEY } from './support/workbench';

// Right-clicking a placed block changes it in place. The backend is fully mocked and STATEFUL for the
// grid, so nothing touches a live device and the result is read back the way the app really does it.

const CAPS = {
  slotModel: 'grid', slotCount: 512, grid: { rows: 4, cols: 6 }, hasScenes: false, sceneCount: 0,
  hasChannels: false, channelNames: [], channelBlocks: [], supportsSave: true, gridRouting: true,
  gridCursorSelect: false, shuntBase: 1024, editorLayouts: true
};
const NAMES: Record<number, string> = { 200: 'Drive 1', 300: 'Chorus 1' };

async function boot(page: Page) {
  let eid = 200;
  const writes: string[] = [];
  const json = (route: Route, body: unknown) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api/, '');
    if (path === '/device') return json(route, { model: 'FM3', modelByte: '0x11', modelId: 17, apiVersion: 2, capabilities: CAPS, firmware: null, port: 'mock' });
    if (path === '/device/detect') return json(route, { connected: true, modelId: 17, name: 'FM3', short: 'FM3', gen: 3, supported: true, port: 'mock' });
    if (path === '/healthz') return json(route, { ok: true, api: { version: 2 }, device: 'FM3' });
    if (path === '/preset/grid') {
      const cells = eid ? [{ row: 0, col: 0, effectId: eid, name: NAMES[eid], isShunt: false, routeFlag: 0, fromRows: [] }] : [];
      return json(route, { model: 'FM3', name: 'MOCK', crcValid: true, rows: 4, cols: 6, scenes: [], cells });
    }
    if (path === '/preset/grid/cell') {
      const body = req.postDataJSON() as { blockId?: number };
      eid = body?.blockId ?? 0;
      writes.push(eid ? `place ${eid}` : 'clear');
      return json(route, { ok: true });
    }
    if (path === '/preset/blocks') return json(route, []);
    if (path === '/blocks') return json(route, [{ slug: 'drive', name: 'Drive 1', page: 200 }, { slug: 'chorus', name: 'Chorus 1', page: 300 }]);
    if (path === '/ports') return json(route, { chosen: null, override: null, profileOverride: null, ports: [] });
    if (/^\/preset\/blocks\/\d+\/params$/.test(path)) return json(route, { block: 'X', slug: 'x', page: 1, named: [], enums: [], type: null });
    return json(route, {});
  });
  await page.route('**/api/events', (route) => route.abort());
  await bootCleanWorkbench(page, { interceptHealthz: false });
  return writes;
}

/** Dock the large Signal Grid in the main region — the default layout only shows the compact Grid Map. */
async function dockSignalGrid(page: Page) {
  await page.evaluate((key) => {
    const doc = JSON.parse(localStorage.getItem(key)!);
    for (const layout of Object.values<any>(doc.layouts)) {
      const main = layout.pages['axis.page.grid'].dock.root.main;
      main.panelIds = [main.activePanelId = 'axis.signalGrid'];
    }
    localStorage.setItem(key, JSON.stringify(doc));
  }, WORKBENCH_DOC_KEY);
  await page.reload();
}

/** Right-click → pick Chorus → the cell holds Chorus → undo brings Drive back. */
async function changeAndUndo(page: Page, cell: Locator, writes: string[]) {
  await cell.click({ button: 'right' });
  const palette = page.locator('.cmd-palette-dlg');
  await expect(palette.locator('.target')).toHaveText('↻ Change Drive 1');
  await palette.locator('.row', { hasText: 'Chorus 1' }).first().click();
  await expect(palette).toHaveCount(0);
  await expect.poll(() => writes).toEqual(['clear', 'place 300']);
  await expect(page.getByText('Changed Drive 1 to Chorus 1').first()).toBeVisible();

  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => writes).toEqual(['clear', 'place 300', 'clear', 'place 200']);
}

test('right-clicking a block on the Grid Map changes it in place', async ({ page }) => {
  const writes = await boot(page);
  await page.getByRole('button', { name: 'Expand map' }).click();
  await changeAndUndo(page, page.locator('.mc.block[data-idx="0,0"]'), writes);
});

test('right-clicking a block on the Signal Grid changes it without also opening it', async ({ page }) => {
  const writes = await boot(page);
  await dockSignalGrid(page);
  const cell = page.locator('[data-screen="Signal Grid"] .cell.block[data-idx="0,0"]');
  await cell.click({ button: 'right' });
  await expect(page.locator('.cmd-palette-dlg')).toBeVisible();
  await page.waitForTimeout(350); // past the tap delay
  await expect(cell).not.toHaveClass(/\bsel\b/);
  await page.keyboard.press('Escape');
  await changeAndUndo(page, cell, writes);
});
