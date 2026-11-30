import { test, expect, type Locator, type Page } from '@playwright/test';
import { bootCleanWorkbench } from './support/workbench';
import { installGridMock, type GridMock } from './support/gridMock';

// M12/M16 — Quick Build is a Signal-Grid SIDECAR (not a scrimmed palette): a persistent right panel
// (bottom sheet on a phone) with no scrim, closed by ✕ / Esc / a click outside it. A tile drags with a
// pointer (capture + ghost + elementFromPoint); while a drag is in flight the sidecar retracts so the grid
// under it is uncovered, drops on an EMPTY cell or REPLACES a shunt, and stays open so drags chain.
// Everything runs against the mocked grid backend (no device write ever leaves the browser).

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Quick Build' });
const card = (page: Page, key: string) => page.locator(`[data-quick-build="${key}"]`);
const panel = (page: Page) => page.locator('[data-quick-build-panel]');

/** The tracks the card grid actually draws: `auto-fill` is resolved by the browser, so this is the truth. */
const gridTracks = (scope: Locator) =>
  scope
    .locator('[data-quick-build-grid]')
    .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length);

/**
 * Record the pointer position the APP sees (`clientX`/`clientY`). Comparing the ghost's box with that
 * value keeps both in the same coordinate space at any UI zoom (the scale setting zooms `<html>`).
 */
async function trackPointer(page: Page): Promise<void> {
  await page.evaluate(() => {
    interface Tracker {
      __qbPointer?: { x: number; y: number };
      __qbPointerTracked?: boolean;
    }
    const w = window as unknown as Tracker;
    w.__qbPointer = undefined;
    if (w.__qbPointerTracked) return;
    w.__qbPointerTracked = true;
    window.addEventListener('pointermove', (event) => (w.__qbPointer = { x: event.clientX, y: event.clientY }), true);
  });
}

/**
 * The drag ghost (F6) is a real tile that sits ON the pointer: its box centre is within 4 px of the last
 * mouse position and the whole chip stays inside the viewport. `toBeVisible()` alone passed while the ghost
 * was clipped inside the retracting sidecar.
 */
async function expectGhostUnderPointer(page: Page): Promise<void> {
  const ghost = page.locator('[data-quick-build-ghost]');
  await expect(ghost).toBeVisible();
  const box = await ghost.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const pointer = (window as unknown as { __qbPointer?: { x: number; y: number } }).__qbPointer;
    return {
      dx: pointer ? r.x + r.width / 2 - pointer.x : Number.NaN,
      dy: pointer ? r.y + r.height / 2 - pointer.y : Number.NaN,
      left: r.left,
      top: r.top,
      right: r.right,
      bottom: r.bottom,
      vw: window.innerWidth,
      vh: window.innerHeight
    };
  });
  expect(Math.abs(box.dx)).toBeLessThanOrEqual(4);
  expect(Math.abs(box.dy)).toBeLessThanOrEqual(4);
  expect(box.left).toBeGreaterThanOrEqual(0);
  expect(box.top).toBeGreaterThanOrEqual(0);
  expect(box.right).toBeLessThanOrEqual(box.vw);
  expect(box.bottom).toBeLessThanOrEqual(box.vh);
}

/** Persist the UI scale (the theme's `scale`, 80–130 %) and reload — the app zooms `<html>` to scale/100. */
async function setUiScale(page: Page, scale: number): Promise<void> {
  await page.evaluate((s) => {
    const key = 'axis.theme';
    const cfg = JSON.parse(window.localStorage.getItem(key) || '{}') as Record<string, unknown>;
    window.localStorage.setItem(key, JSON.stringify({ ...cfg, scale: s }));
  }, scale);
  await page.reload();
  await page.waitForSelector('.aw-root');
  await expect.poll(() => page.evaluate(() => document.documentElement.style.zoom)).toBe(String(scale / 100));
}

// A catalog for the cards: one Amp pair (families share a roster row, instances are consecutive eids),
// one Delay. The mocked grid has no 118/119/201 cells, so every card is available.
const BLOCKS = [
  { slug: 'input', name: 'Input 1', page: 37, paramCount: 0, typeCount: 0, label: 'Input', group: 'in' },
  { slug: 'amp', name: 'Amp 1', page: 118, paramCount: 4, typeCount: 1, label: 'Amp', group: 'block' },
  { slug: 'amp', name: 'Amp 2', page: 119, paramCount: 4, typeCount: 1, label: 'Amp', group: 'block' },
  { slug: 'delay', name: 'Delay 1', page: 201, paramCount: 4, typeCount: 1, label: 'Delay', group: 'block' }
];

/** Seed the default workbench doc with a Quick Build widget, reload, and open the sidecar from it. */
async function bootWithSidecar(page: Page): Promise<GridMock> {
  const mock = await installGridMock(page);
  await page.route('**/api/blocks', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(BLOCKS) })
  );
  await bootCleanWorkbench(page);
  await page.evaluate(() => {
    const key = 'axs.workbench.doc';
    const raw = window.localStorage.getItem(key);
    if (!raw) throw new Error('no workbench doc persisted');
    const doc = JSON.parse(raw) as { layouts: Record<string, { widgets: Record<string, unknown> }> };
    for (const layout of Object.values(doc.layouts)) {
      layout.widgets['e2e.quickBuild'] = { id: 'e2e.quickBuild', type: 'axis.quickBuild', zone: 'gridbar', order: 9, size: 'default' };
    }
    window.localStorage.setItem(key, JSON.stringify(doc));
  });
  await page.reload();
  await expect(page.locator('.qb-trigger')).toBeVisible();
  await page.locator('.qb-trigger').click();
  await expect(dialog(page)).toBeVisible();
  await expect(card(page, 'amp.1')).toBeVisible();
  // the sidecar slides in (0.18s): let it settle before measuring tiles for a drag
  await page.waitForTimeout(300);
  await trackPointer(page);
  return mock;
}

/** Pointer-drag a card tile onto the grid cell `idx` ("row,col", 0-indexed). The press starts inside the
 *  card's VISIBLE area: a docked panel can clip a 1×1 card at its scroll edge, and the geometric centre of
 *  a clipped card can lie outside the panel (the press would then land on whatever is under it). */
async function dragCardTo(page: Page, key: string, idx: string): Promise<void> {
  const from = (await card(page, key).boundingBox())!;
  const view = (await card(page, key).evaluate((el) => {
    const scroller = el.closest('.qb-scroll') ?? el.parentElement;
    const r = (scroller ?? el).getBoundingClientRect();
    return { top: r.top, bottom: r.bottom };
  }))!;
  const to = (await page.locator(`[data-idx="${idx}"]`).boundingBox())!;
  const top = Math.max(from.y, view.top);
  const bottom = Math.min(from.y + from.height, view.bottom);
  const y = bottom - top >= 12 ? (top + bottom) / 2 : from.y + from.height / 2;
  await page.mouse.move(from.x + from.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  // the pointer ghost follows the drag, and the grid paints the ＋/✕ preview
  await expectGhostUnderPointer(page);
  await expect(page.locator(`[data-idx="${idx}"] .dropmark, [data-idx="${idx}"] .deco-ring`).first()).toBeVisible();
  await page.mouse.up();
}

/**
 * Seed the default workbench doc with the DOCKED Quick Build PANEL (bottom region, active) — the same
 * surface as the sidecar but with the workbench's own chrome — reload and wait for the chips.
 */
async function bootWithPanel(page: Page): Promise<GridMock> {
  const mock = await installGridMock(page);
  await page.route('**/api/blocks', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(BLOCKS) })
  );
  await bootCleanWorkbench(page);
  await page.evaluate(() => {
    const key = 'axs.workbench.doc';
    const raw = window.localStorage.getItem(key);
    if (!raw) throw new Error('no workbench doc persisted');
    interface SeedDock {
      kind: string;
      panelIds: string[];
      activePanelId: string;
    }
    const doc = JSON.parse(raw) as {
      layouts: Record<
        string,
        {
          panels: Record<string, unknown>;
          widgets: Record<string, unknown>;
          pages: Record<string, { dock: { root: Record<string, SeedDock | null> } }>;
          activePageId: string;
        }
      >;
    };
    for (const layout of Object.values(doc.layouts)) {
      layout.panels['e2e.quickBuildPanel'] = {
        id: 'e2e.quickBuildPanel',
        type: 'axis.quickBuildPanel',
        title: 'Quick Build',
        closable: true,
        collapsible: true
      };
      // the sidecar trigger too: the docked panel and the flyout must draw the same size chips
      layout.widgets['e2e.quickBuild'] = { id: 'e2e.quickBuild', type: 'axis.quickBuild', zone: 'gridbar', order: 9, size: 'default' };
      const bottom = layout.pages[layout.activePageId]?.dock.root.bottom;
      if (!bottom || bottom.kind !== 'tabs') continue;
      bottom.panelIds = [...bottom.panelIds, 'e2e.quickBuildPanel'];
      bottom.activePanelId = 'e2e.quickBuildPanel';
    }
    window.localStorage.setItem(key, JSON.stringify(doc));
  });
  await page.reload();
  await expect(panel(page)).toBeVisible();
  await expect(card(page, 'amp.1')).toBeVisible();
  await trackPointer(page);
  return mock;
}


test.describe('Quick Build sidecar (M12)', () => {
  test('is a scrim-less sidecar: opens from the widget and closes on an outside click, ✕ or Esc', async ({ page }) => {
    await bootWithSidecar(page);

    // no full-window scrim: the shell wrapper is the sidecar variant and the grid stays visible behind it
    await expect(page.locator('.bg.sidecar')).toHaveCount(1);
    await expect(page.locator('.bg.overlay')).toHaveCount(0);
    await expect(page.locator('.cell.block').first()).toBeVisible();
    await expect(page.locator('[data-quick-build-retracted]')).toHaveCount(0);

    // an outside click closes it (M16: it replaces "✕ / Esc only")
    await page.mouse.click(120, 640);
    await expect(dialog(page)).toHaveCount(0);

    // ✕ closes it
    await page.locator('.qb-trigger').click();
    await expect(dialog(page)).toBeVisible();
    await dialog(page).getByRole('button', { name: 'Close Quick Build' }).click();
    await expect(dialog(page)).toHaveCount(0);

    // reopen and close with Esc (the app arms its Escape listener on the next task: let the panel settle)
    await page.locator('.qb-trigger').click();
    await expect(dialog(page)).toBeVisible();
    await page.waitForTimeout(150);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);

    // a click INSIDE the card keeps it open
    await page.locator('.qb-trigger').click();
    await expect(dialog(page)).toBeVisible();
    await dialog(page).getByPlaceholder('Search blocks…').click(); // inside the card: stays
    await expect(dialog(page)).toBeVisible();
  });

  test('a tile drag retracts the sidecar (grid uncovered), places the block, restores it and chains', async ({ page }) => {
    const mock = await bootWithSidecar(page);
    const before = (await dialog(page).boundingBox())!;

    // drag 1: Amp 1 — press, then move past the 6 px threshold
    const from = (await card(page, 'amp.1').boundingBox())!;
    const to = (await page.locator('[data-idx="0,2"]').boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 - 40, from.y + from.height / 2, { steps: 3 });
    // the sidecar slides out (mostly off-screen), takes no pointer events, and the ghost follows
    await expect(page.locator('[data-quick-build-retracted]')).toHaveCount(1);
    await expectGhostUnderPointer(page);
    await expect(dialog(page)).toHaveCSS('pointer-events', 'none');
    // the slide is a 140 ms transition: poll until the card has moved mostly off-screen
    await expect.poll(async () => (await dialog(page).boundingBox())!.x).toBeGreaterThan(before.x + before.width * 0.5);
    // the area the card covered no longer belongs to the card: whatever is under it receives the pointer
    await expect.poll(() => page.evaluate(([x, y]) => !document.elementFromPoint(x, y)?.closest('[data-quick-build-card]'), [before.x + 24, before.y + before.height / 2])).toBe(true);

    // the drop lands and the sidecar comes back
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
    await expect(page.locator(`[data-idx="0,2"] .dropmark, [data-idx="0,2"] .deco-ring`).first()).toBeVisible();
    await page.mouse.up();
    await expect.poll(() => mock.cellWrites.map((c) => `${c.row},${c.col}:${c.blockId}`)).toContain('1,3:118');
    await expect(page.locator('[data-quick-build-retracted]')).toHaveCount(0);
    // the restore is a transition too: poll until the card is back where it started
    await expect.poll(async () => Math.abs((await dialog(page).boundingBox())!.x - before.x)).toBeLessThan(3);
    await expect(dialog(page)).toHaveCSS('pointer-events', 'auto');

    // a second drag follows without reopening the sidecar (Amp 2 onto row1/col2)
    await dragCardTo(page, 'amp.2', '1,2');
    await expect.poll(() => mock.cellWrites.map((c) => `${c.row},${c.col}:${c.blockId}`)).toContain('2,3:119');
    await expect(dialog(page)).toBeVisible();
  });

  test('the drag ghost is a grid tile that follows the pointer and dims the source card', async ({ page }) => {
    const mock = await bootWithSidecar(page);
    const from = (await card(page, 'amp.1').boundingBox())!;
    const startX = from.x + from.width / 2;
    const startY = from.y + from.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();

    // the ghost leaves the (clipped, retracted) sidecar: it is on the pointer, fully on screen
    await page.mouse.move(startX - 80, startY - 40, { steps: 6 });
    await expectGhostUnderPointer(page);
    // the source card is dimmed while its copy travels
    await expect(card(page, 'amp.1')).toHaveCSS('opacity', '0.3');
    // a tile, not a bare label: the family glyph + the block name
    await expect(page.locator('[data-quick-build-ghost] .bdg-glyph')).toHaveCount(1);
    await expect(page.locator('[data-quick-build-ghost] .bdg-label')).toHaveText('Amp 1');

    // it keeps tracking over a longer move, and the drop still lands
    const to = (await page.locator('[data-idx="0,2"]').boundingBox())!;
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
    await expectGhostUnderPointer(page);
    await page.mouse.up();
    await expect(page.locator('[data-quick-build-ghost]')).toHaveCount(0);
    await expect.poll(() => mock.cellWrites.map((c) => `${c.row},${c.col}:${c.blockId}`)).toContain('1,3:118');
  });

  test('at a 125 % UI scale the ghost still sits under the pointer', async ({ page }) => {
    const mock = await bootWithSidecar(page);
    // The profile resolver sees the ZOOMED layout width (1440 / 1.25 = 1152 → tablet), so widen the window
    // first: 1800 layout px stays a desktop profile at 125 %.
    await page.setViewportSize({ width: 1800, height: 1000 });
    await setUiScale(page, 125);
    // the reload drops the flyout's open flag: reopen it on the same persisted workbench doc
    await page.locator('.qb-trigger').first().click();
    await expect(dialog(page)).toBeVisible();
    await expect(card(page, 'amp.1')).toBeVisible();
    await page.waitForTimeout(300);
    await trackPointer(page);

    const from = (await card(page, 'amp.1').boundingBox())!;
    const startX = from.x + from.width / 2;
    const startY = from.y + from.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX - 90, startY - 30, { steps: 6 });
    await expectGhostUnderPointer(page);
    await expect(card(page, 'amp.1')).toHaveCSS('opacity', '0.3');
    const to = (await page.locator('[data-idx="0,2"]').boundingBox())!;
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
    await expectGhostUnderPointer(page);
    await page.mouse.up();
    await expect.poll(() => mock.cellWrites.map((c) => `${c.row},${c.col}:${c.blockId}`)).toContain('1,3:118');
  });

  test('a tile dropped on a SHUNT replaces it (the shunt is a valid target)', async ({ page }) => {
    const mock = await bootWithSidecar(page);

    // the seeded grid has a shunt at row2/col1 (1-indexed 3,2)
    await expect(page.locator('[data-idx="2,1"].cell.shunt')).toBeVisible();
    await dragCardTo(page, 'amp.2', '2,1');

    // the grid's place path clears the shunt and drops the block into its cell (one undoable step)
    await expect
      .poll(() => mock.cellWrites.map((c) => `${c.row},${c.col}:${c.blockId}`))
      .toEqual(expect.arrayContaining(['3,2:0', '3,2:119']));
    // the shunt's wiring moved onto the new block
    await expect.poll(() => mock.cableWrites.length).toBeGreaterThanOrEqual(2);
    await expect(dialog(page)).toBeVisible();
  });

  test('an occupied block cell refuses the drop with a toast (sidecar stays open)', async ({ page }) => {
    await bootWithSidecar(page);

    // row0/col0 already holds PEQ 1
    await dragCardTo(page, 'amp.1', '0,0');
    await expect(page.locator('.toast .txt').filter({ hasText: /already holds a block/ })).toBeVisible();
    await expect(dialog(page)).toBeVisible();
  });

  test('phone: the sidecar docks as a bottom sheet (no scrim) and closes with Esc', async ({ page }) => {
    await bootWithSidecar(page);
    const wide = (await dialog(page).boundingBox())!;

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('.bg.sidecar.mob')).toHaveCount(1);

    const sheet = (await dialog(page).boundingBox())!;
    // full width, docked to the bottom, a sheet (not the desktop's full-height panel)
    expect(sheet.width).toBeGreaterThanOrEqual(380);
    expect(sheet.y + sheet.height).toBeGreaterThanOrEqual(830);
    expect(sheet.height).toBeLessThan(600);
    expect(sheet.height).toBeLessThan(wide.height);
    // still no scrim
    await expect(page.locator('.bg.overlay')).toHaveCount(0);
    // the phone stays two-per-row (the width-aware rule is the docked panel's, not the sheet's)
    await expect.poll(() => gridTracks(dialog(page))).toBe(2);

    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
  });
});

// The DOCKED Quick Build panel (the workbench's own chrome) looks and behaves like the sidecar: the same
// 1×1 Signal-Grid chips (accent gradient + glyph + ✓-dimmed present state), the same search field and filter
// chips, a click arms the placement and a card drag places on the visible grid.
test.describe('Quick Build panel (docked)', () => {
  test('shows the sidecar chips and the same search / filter row', async ({ page }) => {
    await bootWithPanel(page);
    // the panel is docked, never a sidecar/scrim
    await expect(page.locator('.bg.sidecar')).toHaveCount(0);
    await expect(dialog(page)).toHaveCount(0);

    // same search field + filter chips as the flyout
    await expect(panel(page).getByPlaceholder('Search blocks…')).toBeVisible();
    await expect(panel(page).locator('[data-quick-build-filter]')).toHaveText(['All', 'Inputs', 'Outputs', 'Loop', 'Effects']);

    // same chip markup: a glyph, the family accent gradient and a 1×1 box
    const amp = card(page, 'amp.1');
    await expect(amp.locator('.qb-glyph')).toHaveCount(1);
    expect((await amp.getAttribute('style'))!).toContain('linear-gradient(');
    const box = (await amp.boundingBox())!;
    expect(Math.abs(box.width - box.height)).toBeLessThan(2);

    // present state: Delay 1 is on the mocked grid (effectId 201) → dimmed with the ✓
    const delay = card(page, 'delay.1');
    await expect(delay).toHaveAttribute('data-state', 'present');
    await expect(delay.locator('.qb-done')).toHaveText('✓');
    expect(Number(await delay.evaluate((el) => getComputedStyle(el).opacity))).toBeLessThan(1);

    // the filters drive the same rule as the flyout
    await panel(page).locator('[data-quick-build-filter="fx"]').click();
    await expect(card(page, 'input.1')).toHaveCount(0);
    await expect(card(page, 'amp.1')).toBeVisible();
    await panel(page).locator('[data-quick-build-filter="all"]').click();
    await panel(page).getByPlaceholder('Search blocks…').fill('delay');
    await expect(card(page, 'amp.1')).toHaveCount(0);
    await expect(card(page, 'delay.1')).toBeVisible();
  });

  test('a wide dock keeps the flyout chip size and wraps into more columns', async ({ page }) => {
    await bootWithPanel(page);

    // the card is the SIDECAR's chip, not a 1/3-of-a-wide-dock ~450 px square
    const amp = (await panel(page).locator('[data-quick-build="amp.1"]').boundingBox())!;
    expect(amp.width).toBeGreaterThanOrEqual(90);
    expect(amp.width).toBeLessThanOrEqual(140);
    expect(Math.abs(amp.width - amp.height)).toBeLessThan(2);

    // the extra dock width became MORE columns (the flyout carries 3), and the 4 cards share one row
    const tracks = await gridTracks(panel(page));
    expect(tracks).toBeGreaterThan(3);
    const delay = (await panel(page).locator('[data-quick-build="delay.1"]').boundingBox())!;
    expect(Math.abs(delay.y - amp.y)).toBeLessThan(2);
    expect(delay.x).toBeGreaterThan(amp.x);

    // the same chip in the flyout is unchanged: same size class, same measure
    await page.locator('.qb-trigger').click();
    await expect(dialog(page)).toBeVisible();
    await page.waitForTimeout(300); // the sidecar slide
    const fly = (await dialog(page).locator('[data-quick-build="amp.1"]').boundingBox())!;
    expect(fly.width).toBeGreaterThanOrEqual(90);
    expect(fly.width).toBeLessThanOrEqual(140);
    expect(Math.abs(fly.width - amp.width)).toBeLessThan(12);
    expect(await gridTracks(dialog(page))).toBe(3);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
  });

  test('the search field keeps the palette keys: ←→ move, Enter places, Esc closes nothing, typing resets', async ({ page }) => {
    const mock = await bootWithPanel(page);
    const search = panel(page).getByPlaceholder('Search blocks…');
    await search.click();
    // the highlight starts on the first card; → moves one (the search is empty, the grid is 3 wide)
    await expect(panel(page).locator('.qb-card.on')).toHaveAttribute('data-quick-build', 'input.1');
    await page.keyboard.press('ArrowRight');
    await expect(panel(page).locator('.qb-card.on')).toHaveAttribute('data-quick-build', 'amp.1');
    // Enter picks the highlighted card and arms the same placement as a click
    await page.keyboard.press('Enter');
    await page.locator('[data-idx="1,1"]').click();
    await expect.poll(() => mock.cellWrites.map((c) => `${c.row},${c.col}:${c.blockId}`)).toContain('2,2:118');
    // a docked panel has nothing to close: Esc leaves it (and its search field) alone
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeVisible();
    // typing filters and resets the highlight to the first (only) card
    await search.fill('delay');
    await expect(panel(page).locator('.qb-card.on')).toHaveAttribute('data-quick-build', 'delay.1');
  });

  test('a chip click arms the placement and a grid click places the block', async ({ page }) => {
    const mock = await bootWithPanel(page);
    await card(page, 'amp.2').click();
    // the pick starts the existing placement session: the grid cell is the drop
    await expect.poll(() => page.evaluate(() => document.querySelectorAll('.cell[data-idx]').length)).toBeGreaterThan(0);
    await page.locator('[data-idx="1,2"]').click();
    await expect.poll(() => mock.cellWrites.map((c) => `${c.row},${c.col}:${c.blockId}`)).toContain('2,3:119');
    await expect(panel(page)).toBeVisible();
  });

  test('a drag from the panel shows the same tile ghost under the pointer', async ({ page }) => {
    const mock = await bootWithPanel(page);
    const from = (await card(page, 'amp.1').boundingBox())!;
    const startX = from.x + from.width / 2;
    const startY = from.y + from.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();

    // the dock never retracts, so the ghost travels over the docked panel's own chrome
    await page.mouse.move(startX, startY - 70, { steps: 6 });
    await expectGhostUnderPointer(page);
    await expect(card(page, 'amp.1')).toHaveCSS('opacity', '0.3');
    await expect(page.locator('[data-quick-build-ghost] .bdg-label')).toHaveText('Amp 1');

    const to = (await page.locator('[data-idx="0,2"]').boundingBox())!;
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
    await expectGhostUnderPointer(page);
    await page.mouse.up();
    await expect(page.locator('[data-quick-build-ghost]')).toHaveCount(0);
    await expect.poll(() => mock.cellWrites.map((c) => `${c.row},${c.col}:${c.blockId}`)).toContain('1,3:118');
    await expect(panel(page)).toBeVisible();
  });

  test('a drag from the panel places a block with the grid visible behind the dock', async ({ page }) => {
    const mock = await bootWithPanel(page);
    const dock = (await panel(page).boundingBox())!;

    await dragCardTo(page, 'amp.1', '0,2');
    await expect.poll(() => mock.cellWrites.map((c) => `${c.row},${c.col}:${c.blockId}`)).toContain('1,3:118');
    // the grid stays uncovered and the panel stays docked where it was (no retract, no close)
    await expect(page.locator('.cell.block').first()).toBeVisible();
    await expect(page.locator('[data-quick-build-retracted]')).toHaveCount(0);
    await expect(panel(page)).toBeVisible();
    const after = (await panel(page).boundingBox())!;
    expect(Math.abs(after.x - dock.x)).toBeLessThan(2);
    expect(Math.abs(after.y - dock.y)).toBeLessThan(2);
  });
});
