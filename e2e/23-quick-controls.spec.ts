import { test, expect, type Page } from '@playwright/test';
import { addCustomPanel, bootCleanWorkbench, enterEditMode } from './support/workbench';
import { bootBlockEditorMock } from './support/blockEditorMock';

// Quick Controls (custom panel as a Block Editor board): one panel collects every control dropped on it and
// lays the controls out on the block editor's cell raster. By DEFAULT the board is grouped by block (M16):
// one labelled, full-width divider per block, its controls packed two per row inside the band, and the
// arrange bar's "Group by block" toggle frees the board (turning it back on re-syncs the groups).

const PARAM_MIME = 'application/x-workbench-parameter-source+json';

function paramPayload(opts: { effectId: number; paramId: number; block: string; label: string; color: string }): string {
  return JSON.stringify({
    id: `axis.param.${opts.effectId}.${opts.paramId}`,
    label: opts.label,
    preferredWidgetType: 'axis.paramControl',
    defaultSize: 'default',
    binding: {
      kind: 'axis.paramControl',
      version: 1,
      target: {
        effectId: opts.effectId,
        paramId: opts.paramId,
        block: opts.block,
        param: opts.label,
        label: opts.label
      }
    },
    state: { block: opts.block, label: opts.label, color: opts.color }
  });
}

async function dropParam(page: Page, selector: string, payload: string, at?: { x: number; y: number }): Promise<void> {
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await page.evaluate(({ dt, mime, data }) => dt.setData(mime, data), { dt: dataTransfer, mime: PARAM_MIME, data: payload });
  const init = at ? { dataTransfer, clientX: at.x, clientY: at.y } : { dataTransfer };
  await page.dispatchEvent(selector, 'dragover', init);
  await page.dispatchEvent(selector, 'drop', init);
}

/** Drop a control on empty workspace space in the main region: the first drop creates the one panel. */
async function dropOnWorkspace(page: Page, payload: string): Promise<void> {
  const main = (await page.locator('.aw-region[data-region="main"]').boundingBox())!;
  await dropParam(page, '.aw-workspace', payload, { x: main.x + main.width / 2, y: main.y + main.height / 2 });
}

/** Drop onto the panel's bottom-left cell, so the control is appended after the ones already there. */
async function dropOnPanel(page: Page, payload: string): Promise<void> {
  const box = (await page.locator('.custom-panel').boundingBox())!;
  await dropParam(page, '.custom-panel', payload, { x: box.x + 16, y: box.y + box.height - 8 });
}

const GAIN = paramPayload({ effectId: 100, paramId: 0, block: 'Amp 1', label: 'Gain', color: '#d98a2b' });
const MASTER = paramPayload({ effectId: 100, paramId: 1, block: 'Amp 1', label: 'Master', color: '#d98a2b' });
const LEVEL = paramPayload({ effectId: 200, paramId: 1, block: 'Drive 1', label: 'Level', color: '#d6543f' });
const TONE = paramPayload({ effectId: 200, paramId: 2, block: 'Drive 1', label: 'Tone', color: '#d6543f' });
const MIX = paramPayload({ effectId: 300, paramId: 3, block: 'Delay 1', label: 'Mix', color: '#4f8fd6' });

const grid = (page: Page) => page.locator('.custom-panel [data-be-grid]');
const tiles = (page: Page) => page.locator('.custom-panel .be-tile[data-be-view]:not(.divider)');
const dividers = (page: Page) => page.locator('.custom-panel .be-tile.divider');
const dividerLabels = (page: Page) => dividers(page).locator('.be-divlbl');

async function colsOf(page: Page): Promise<number> {
  return Number(await grid(page).getAttribute('data-cols'));
}

/** The columns the MEASURED dock width allows (cell 42, gap 14, clamp 4..8; padding 24 px). */
async function dockCols(page: Page): Promise<number> {
  const width = await page.locator('.custom-panel').evaluate((el) => el.clientWidth);
  return Math.max(4, Math.min(8, Math.floor((width - 24 + 14) / 56)));
}

/** Turn "Group by block" off / on from the arrange bar (the toggle is panel-only). */
async function toggleGroup(page: Page): Promise<void> {
  await page.locator('.custom-panel [data-be-ab-group]').first().click();
}

/** The first knob tile's value readout and fill arc — what must never fall back to "–". */
const tileValue = (page: Page) => page.locator('.custom-panel .be-tile[data-be-view="knob"] [data-be-value]').first();
const tileArc = (page: Page) => page.locator('.custom-panel .be-tile[data-be-view="knob"] .be-arc').first();

/** Sample the tile every 100 ms for a second: the value text and the arc's dasharray. */
async function sampleTile(page: Page, during?: (step: number) => Promise<void>): Promise<{ values: string[]; arcs: string[] }> {
  const values: string[] = [];
  const arcs: string[] = [];
  for (let step = 0; step < 10; step++) {
    if (during) await during(step);
    values.push(((await tileValue(page).textContent()) ?? '').trim());
    arcs.push((await tileArc(page).getAttribute('stroke-dasharray')) ?? '');
    await page.waitForTimeout(100);
  }
  return { values, arcs };
}

/** The readout holds a real value in every sample and the fill arc is drawn (and steady). */
function expectLiveTile(sample: { values: string[]; arcs: string[] }): void {
  expect(sample.values.every((value) => value !== '' && value !== '–')).toBe(true);
  expect(new Set(sample.values).size).toBe(1); // no "–" flash, no flapping
  expect(new Set(sample.arcs).size).toBe(1);
  expect(Number.parseFloat(sample.arcs[0] ?? '0')).toBeGreaterThan(0);
}

async function addDivider(page: Page): Promise<void> {
  await page.locator('[data-quick-controls-menu]').click();
  await page.locator('[data-quick-controls-add-divider]').click();
}

test.describe('Quick Controls — one panel, block-editor board', () => {
  test('the first drop creates exactly one Quick Controls panel at the dock cell width, drawn with block-editor tiles', async ({ page }) => {
    await bootCleanWorkbench(page);
    await expect(page.locator('.custom-panel')).toHaveCount(0);

    await dropOnWorkspace(page, GAIN);

    await expect(page.locator('.custom-panel')).toHaveCount(1);
    await expect(page.locator('[data-panel-tab]').filter({ hasText: 'Quick Controls' })).toHaveCount(1);
    await expect(grid(page)).toBeVisible();
    expect(await colsOf(page)).toBe(await dockCols(page));
    // Two knobs a row: at least a 210 px grid (4 × 42 + 3 × 14), never squashed.
    expect((await grid(page).boundingBox())!.width).toBeGreaterThanOrEqual(210);

    await dropOnPanel(page, MASTER);
    await dropOnPanel(page, LEVEL);

    await expect(tiles(page)).toHaveCount(3);
    await expect(page.locator('.custom-panel')).toHaveCount(1);
    // grouped by default: one labelled divider per block that has pins
    await expect(dividerLabels(page)).toHaveText(['Amp 1', 'Drive 1']);
    await expect(dividers(page).first()).toHaveAttribute('data-be-w', String(await dockCols(page)));
    // Block-editor visuals: knobs, in the block editor's cell units (2×2 cells each).
    expect(await tiles(page).first().getAttribute('data-be-view')).toBe('knob');
    expect(await tiles(page).first().getAttribute('data-be-w')).toBe('2');
    expect(await tiles(page).first().getAttribute('data-be-h')).toBe('2');
    expect(await colsOf(page)).toBe(await dockCols(page));
  });

  test('controls flow inside the dock width (the dock size decides the columns)', async ({ page }) => {
    await bootCleanWorkbench(page);
    await dropOnWorkspace(page, GAIN);
    for (const payload of [MASTER, LEVEL, TONE]) await dropOnPanel(page, payload);
    await expect(tiles(page)).toHaveCount(4);
    const cols = await dockCols(page);
    expect(await colsOf(page)).toBe(cols);

    // The fifth control uses the dock's free cells; nothing gates the flow.
    await dropOnPanel(page, MIX);

    await expect(tiles(page)).toHaveCount(5);
    expect(await colsOf(page)).toBe(cols);
    const rows = await tiles(page).evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-be-y'))));
    // 2 knobs a row: the fifth control opens the third row (y = 2), never an extra column
    expect(Math.max(...rows)).toBeLessThanOrEqual(4);
    const xs = await tiles(page).evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-be-x'))));
    expect(Math.max(...xs)).toBeLessThanOrEqual((await dockCols(page)) - 2);
  });

  test('own dividers are board items: Add divider draws a labelled band beside the auto groups', async ({ page }) => {
    await bootCleanWorkbench(page);
    await enterEditMode(page);
    await dropOnWorkspace(page, GAIN);
    for (const payload of [MASTER, LEVEL, TONE, MIX]) await dropOnPanel(page, payload);
    await expect(tiles(page)).toHaveCount(5);
    // the auto groups are real dividers too
    await expect(dividerLabels(page)).toHaveText(['Amp 1', 'Drive 1', 'Delay 1']);

    // Add divider: a real board divider with its label band (the block editor's own rendering), no group
    await addDivider(page);
    await expect(dividers(page)).toHaveCount(4);
    await expect(dividers(page).filter({ has: page.locator('.be-divlbl') })).toHaveCount(3);
    await expect(dividers(page).filter({ hasNot: page.locator('.be-divlbl') })).toHaveCount(1);
    await expect(page.locator('.custom-panel .be-hdiv').first()).toHaveAttribute('role', 'separator');

    // Tidy is a free-board tool: grouped, the bar and the menu do not offer it
    await page.locator('[data-quick-controls-arrange]').click();
    await expect(page.locator('.custom-panel [data-be-ab="tidy"]')).toHaveCount(0);
    await page.locator('[data-quick-controls-menu]').click();
    await expect(page.locator('[data-quick-controls-tidy]')).toHaveCount(0);
    await page.keyboard.press('Escape');
  });

  test('a control cannot be dropped across a divider: the ghost is red and the tile stays in its band', async ({ page }) => {
    await bootCleanWorkbench(page);
    await enterEditMode(page);
    await dropOnWorkspace(page, GAIN);
    for (const payload of [MASTER, LEVEL]) await dropOnPanel(page, payload);
    await expect(tiles(page)).toHaveCount(3);
    await page.locator('[data-quick-controls-arrange]').click();

    const gain = tiles(page).first();
    await expect(gain).toHaveAttribute('data-be-x', '0');
    await expect(gain).toHaveAttribute('data-be-y', '0');
    expect(await gain.locator('.be-lbl').textContent()).toBe('Gain');
    // the amp band ends where the drive divider starts (row 2)
    const drive = tiles(page).nth(2);
    await expect(drive).toHaveAttribute('data-be-y', '2');
    const pitch = Number(await grid(page).getAttribute('data-c')) + Number(await grid(page).getAttribute('data-g'));

    const from = (await gain.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + 4);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, from.y + 4 + 2 * pitch, { steps: 8 });
    // the ghost shows the refused drop (red) …
    await expect(page.locator('.custom-panel .be-ghost')).toHaveCount(1);
    await expect(page.locator('.custom-panel .be-ghost')).toHaveClass(/bad/);
    await page.mouse.up();
    // … and nothing moved
    await expect(gain).toHaveAttribute('data-be-y', '0');
    await expect(drive).toHaveAttribute('data-be-y', '2');
  });

  test('a group drag reorders the whole band (its divider and its controls)', async ({ page }) => {
    await bootCleanWorkbench(page);
    await enterEditMode(page);
    await dropOnWorkspace(page, GAIN);
    for (const payload of [MASTER, LEVEL]) await dropOnPanel(page, payload);
    await expect(tiles(page)).toHaveCount(3);
    await page.locator('[data-quick-controls-arrange]').click();
    await expect(dividerLabels(page)).toHaveText(['Amp 1', 'Drive 1']);

    // drag the DRIVE divider (its label row) above the first band
    const label = (await dividers(page).nth(1).locator('.be-divlbl').boundingBox())!;
    const grid = (await page.locator('.custom-panel [data-be-grid]').boundingBox())!;
    await page.mouse.move(label.x + label.width / 2, label.y + label.height / 2);
    await page.mouse.down();
    await page.mouse.move(label.x + label.width / 2, grid.y + 2, { steps: 8 });
    await page.mouse.up();

    // the bands swapped: Drive 1 first, its tile too, Amp 1 (with both knobs) after it
    const bandsTopDown = () =>
      page
        .locator('.custom-panel .be-tile.divider')
        .evaluateAll((els) =>
          els
            .map((el) => ({ label: el.querySelector('.be-divlbl')?.textContent ?? '', y: Number(el.getAttribute('data-be-y')) }))
            .sort((a, b) => a.y - b.y)
            .map((d) => d.label)
        );
    await expect.poll(bandsTopDown).toEqual(['Drive 1', 'Amp 1']);
    const positions = await tiles(page).evaluateAll((els) => els.map((el) => [el.querySelector('.be-lbl')?.textContent ?? '', Number(el.getAttribute('data-be-y'))]));
    expect(positions).toEqual([
      ['Gain', 2],
      ['Master', 2],
      ['Level', 0]
    ]);
  });

  test('toggling grouping OFF frees the board; ON re-syncs the groups', async ({ page }) => {
    await bootCleanWorkbench(page);
    await enterEditMode(page);
    await dropOnWorkspace(page, GAIN);
    for (const payload of [MASTER, LEVEL]) await dropOnPanel(page, payload);
    await expect(tiles(page)).toHaveCount(3);
    await page.locator('[data-quick-controls-arrange]').click();
    const toggle = page.locator('.custom-panel [data-be-ab-group]');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');

    // OFF: the same layout stays, but it is a free board now (Tidy is back, a control may cross the divider)
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(dividerLabels(page)).toHaveText(['Amp 1', 'Drive 1']);
    await expect(page.locator('.custom-panel [data-be-ab="tidy"]')).toHaveCount(1);
    const pitch = Number(await grid(page).getAttribute('data-c')) + Number(await grid(page).getAttribute('data-g'));
    const level = tiles(page).nth(2);
    await expect(level).toHaveAttribute('data-be-y', '2');
    const box = (await level.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 4);
    await page.mouse.down();
    // downward, into the free rows below its band — grouping ON refused exactly this
    await page.mouse.move(box.x + box.width / 2, box.y + 4 + 2 * pitch, { steps: 8 });
    await page.mouse.up();
    await expect(level).toHaveAttribute('data-be-y', '4');

    // ON again: the band re-syncs (Level back inside Drive's band, below its divider)
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(level).toHaveAttribute('data-be-y', '2');
    await expect(dividerLabels(page)).toHaveText(['Amp 1', 'Drive 1']);
    // and the mode survives a reload
    await page.waitForTimeout(400);
    await page.reload();
    await page.waitForSelector('.aw-root');
    await expect(tiles(page)).toHaveCount(3);
    await expect(dividerLabels(page)).toHaveText(['Amp 1', 'Drive 1']);
  });

  test('the panel and its width survive a reload', async ({ page }) => {
    await bootCleanWorkbench(page);
    await dropOnWorkspace(page, GAIN);
    for (const payload of [MASTER, LEVEL, TONE]) await dropOnPanel(page, payload);
    await dropOnPanel(page, MIX);
    await expect(tiles(page)).toHaveCount(5);
    const cols = await dockCols(page);
    expect(await colsOf(page)).toBe(cols);

    await page.waitForTimeout(400); // the store's 150 ms debounce
    await page.reload();
    await page.waitForSelector('.aw-root');
    await expect(page.locator('.custom-panel')).toHaveCount(1);
    await expect(tiles(page)).toHaveCount(5);
    expect(await colsOf(page)).toBe(cols);
  });

  test('a control can be selected and deleted with the arrange bar (the dock keeps its width)', async ({ page }) => {
    await bootCleanWorkbench(page);
    await enterEditMode(page);
    await dropOnWorkspace(page, GAIN);
    for (const payload of [MASTER, LEVEL, TONE]) await dropOnPanel(page, payload);
    await dropOnPanel(page, MIX);
    await expect(tiles(page)).toHaveCount(5);

    await page.locator('[data-quick-controls-arrange]').click();
    await tiles(page).last().click();
    // the bar's selection tools appear; ✕ Remove drops the tile
    await page.locator('.be-ab').first().waitFor();
    await page.locator('.custom-panel [data-be-ab="remove"]').first().click();

    await expect(tiles(page)).toHaveCount(4);
    expect(await colsOf(page)).toBe(await dockCols(page));
  });

  test('in Customize (Arrange) a plain drag moves the tile on the panel board', async ({ page }) => {
    await bootCleanWorkbench(page);
    await enterEditMode(page);
    await dropOnWorkspace(page, GAIN);
    await dropOnPanel(page, MASTER);
    await expect(tiles(page)).toHaveCount(2);

    await page.locator('[data-quick-controls-arrange]').click();
    await toggleGroup(page); // a free board: this test is about the plain drag, not the bands
    const first = tiles(page).first();
    const beforeY = await first.getAttribute('data-be-y');
    const from = (await first.boundingBox())!;
    const grid = (await page.locator('.custom-panel [data-be-grid]').boundingBox())!;
    // drop it into the free row below (the ghost snaps to the cell)
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 4, from.y + from.height / 2 + 2 * 50, { steps: 8 });
    await expect(page.locator('.custom-panel .be-ghost')).toHaveCount(1);
    await page.waitForTimeout(120);
    await page.mouse.up();
    await expect(tiles(page)).toHaveCount(2);
    expect(await first.getAttribute('data-be-y')).not.toBe(beforeY);
    expect(grid.width).toBeGreaterThan(0);
  });

  test('arrange mode reorders a tile with a drag and the order survives a reload', async ({ page }) => {
    await bootCleanWorkbench(page);
    await dropOnWorkspace(page, GAIN);
    await dropOnPanel(page, MASTER);
    await expect(tiles(page)).toHaveCount(2);

    const labels = () => tiles(page).evaluateAll((els) => els.map((el) => el.querySelector('.be-lbl')?.textContent ?? ''));
    const before = await labels();
    expect(before.slice().sort()).toEqual(['Gain', 'Master']);

    await enterEditMode(page);
    await page.locator('[data-quick-controls-arrange]').click();
    await expect(page.locator('[data-quick-controls-done]')).toBeVisible();
    await expect(page.locator('.be-ab').first()).toBeVisible();
    await toggleGroup(page); // a free board: this test is about the drag + persistence, not the bands

    // Move the first tile into the free row below: the board keeps both, the first one moved.
    const from = (await tiles(page).first().boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 4, from.y + from.height / 2 + 2 * 50, { steps: 6 });
    await page.mouse.up();
    await expect(tiles(page).first()).toHaveAttribute('data-be-y', '2');
    expect(await labels()).toEqual(before); // both controls are still there, none dropped

    await page.waitForTimeout(400); // the store's 150 ms debounce
    await page.reload();
    await page.waitForSelector('.aw-root');
    await expect(tiles(page)).toHaveCount(2);
    expect(await tiles(page).first().getAttribute('data-be-y')).toBe('2');
  });

  test('parity: one cell of mouse drag lands on the same cell the block editor board would take', async ({ page }) => {
    await bootCleanWorkbench(page);
    await enterEditMode(page);
    await dropOnWorkspace(page, GAIN);
    await dropOnPanel(page, MASTER);
    await page.locator('[data-quick-controls-arrange]').click();
    await toggleGroup(page); // a free board: the parity math is the block editor's dropCell

    // The board's own metrics decide the cell: one pitch (cell + gap) of a horizontal drag is one cell,
    // exactly the block editor's dropCell math (the panel now uses that engine).
    const grid = page.locator('.custom-panel [data-be-grid]');
    const c = Number(await grid.getAttribute('data-c'));
    const g = Number(await grid.getAttribute('data-g'));
    const first = tiles(page).first();
    const box = (await first.boundingBox())!;
    const y0 = Number(await first.getAttribute('data-be-y'));
    // grab at the tile's top edge, so the drop cell is the pointer's cell: one pitch down = one row
    await page.mouse.move(box.x + box.width / 2, box.y + 4);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 2, box.y + 4 + (c + g), { steps: 6 });
    await page.mouse.up();
    await expect(first).toHaveAttribute('data-be-y', String(y0 + 1));
    // and a footprint of two cells is unchanged by the move (no resize on a drag)
    await expect(first).toHaveAttribute('data-be-w', '2');
  });

  test('a size preset that would cross the band is refused with a toast; the band stays whole', async ({ page }) => {
    await bootCleanWorkbench(page);
    await enterEditMode(page);
    await dropOnWorkspace(page, GAIN);
    for (const payload of [MASTER, LEVEL]) await dropOnPanel(page, payload);
    await expect(tiles(page)).toHaveCount(3);
    await page.locator('[data-quick-controls-arrange]').click();
    await expect(dividerLabels(page)).toHaveText(['Amp 1', 'Drive 1']);

    // the Amp band is two rows tall (a 2×2 knob), so its L (4×4) preset would jump into Drive's band
    await tiles(page).first().click();
    await page.locator('.custom-panel [data-be-ab-size="L"]').click();
    await expect(page.locator('.aw-toast')).toContainText(/leave its block/);
    // nothing moved and no headerless / foreign band appeared
    await expect(tiles(page).first()).toHaveAttribute('data-be-y', '0');
    await expect(tiles(page).first()).toHaveAttribute('data-be-w', '2');
    await expect(dividerLabels(page)).toHaveText(['Amp 1', 'Drive 1']);
    await expect(tiles(page).nth(2)).toHaveAttribute('data-be-y', '2');
  });

  test('removing an auto group divider re-flows the block: the header comes straight back', async ({ page }) => {
    await bootCleanWorkbench(page);
    await enterEditMode(page);
    await dropOnWorkspace(page, GAIN);
    for (const payload of [MASTER, LEVEL]) await dropOnPanel(page, payload);
    await expect(tiles(page)).toHaveCount(3);
    await page.locator('[data-quick-controls-arrange]').click();

    // select the Amp header and remove it: its controls are still there, so the grouping re-runs and the
    // header stays (no headerless band while the toggle reads ON)
    await dividers(page).first().click();
    await expect(page.locator('.custom-panel [data-be-ab="remove"]')).toBeVisible();
    await page.locator('.custom-panel [data-be-ab="remove"]').click();
    await expect(page.locator('.aw-toast')).toContainText(/header stays/);
    await expect(dividerLabels(page)).toHaveText(['Amp 1', 'Drive 1']);
    await expect(tiles(page)).toHaveCount(3);
    await expect(tiles(page).first()).toHaveAttribute('data-be-y', '0');
  });

  test('a pinned value survives a tab switch and a dock resize while another block is open', async ({ page }) => {
    await bootBlockEditorMock(page, { extraBlocks: true });
    // the amp (block A) open, so its params are the live arrays when the pin is created
    await page.locator('[data-idx="0,0"].cell.block').click();
    await page.waitForTimeout(400); // the grid's single tap opens the block after 240 ms
    await dropOnWorkspace(page, paramPayload({ effectId: 100, paramId: 0, block: 'Amp 1', label: 'Drive', color: '#d98a2b' }));
    await expect(tiles(page)).toHaveCount(1);
    await expect.poll(async () => (await tileValue(page).textContent())?.trim()).not.toBe('–');

    // open the cab (block B): the pinned amp is no longer the open block
    await page.locator('.aw-tabstack[data-region="main"] [data-panel-tab]').filter({ hasText: 'Signal Grid' }).click();
    await page.locator('[data-idx="0,1"].cell.block').click();
    await page.waitForTimeout(400);

    // (i) switch to another tab and back: the panel unmounts and remounts inside the grace
    await page.locator('.aw-tabstack[data-region="main"] [data-panel-tab]').filter({ hasText: 'Quick Controls' }).click();
    await expect(tiles(page)).toHaveCount(1);
    expectLiveTile(await sampleTile(page));

    // (ii) drag the bottom region's main/bottom edge for a second, sampling the tile while it resizes
    // (the default desktop layout splits main/bottom as REGIONS, so the edge is the region's resize strip —
    // a `.aw-split-handle` only exists inside a split node, which this layout has none of on that edge)
    const handle = page.locator('.aw-region[data-region="bottom"] .aw-region-resize').first();
    const box = (await handle.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    const resized = await sampleTile(page, async (step) => {
      await page.mouse.move(x, y - 4 * (step + 1));
    });
    await page.mouse.up();
    expectLiveTile(resized);
  });

  test('a Quick Build card dropped on the panel becomes a favourite action tile', async ({ page }) => {
    await bootCleanWorkbench(page);
    await enterEditMode(page);
    await addCustomPanel(page);
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
    await page.evaluate(({ dt }) => {
      dt.setData('application/x-axis-quick-build', JSON.stringify({ slug: 'amp', instance: 2, label: 'Amp 2' }));
    }, { dt: dataTransfer });
    const box = (await page.locator('.custom-panel').boundingBox())!;
    await page.dispatchEvent('.custom-panel', 'dragover', { dataTransfer });
    await page.dispatchEvent('.custom-panel', 'drop', { dataTransfer, clientX: box.x + 20, clientY: box.y + box.height - 20 });
    const tile = page.locator('.custom-panel .be-tile[data-be-view="action"]');
    await expect(tile).toHaveCount(1);
    // the pill names the favourite (never "Engaged"/"Bypassed") and the label slot shows it
    await expect(tile.locator('.be-pilltxt')).toHaveText('Amp 2');
    await expect(tile.locator('.be-lbl')).toHaveText('Amp 2');
    // it stays draggable and starts the Quick Build drag when picked up
    await expect(tile).toHaveAttribute('draggable', 'true');
    const payload = await page.evaluate((el) => {
      const dt = new DataTransfer();
      el.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
      return dt.getData('application/x-axis-quick-build');
    }, await tile.elementHandle());
    expect(JSON.parse(payload)).toMatchObject({ slug: 'amp', instance: 2 });
  });

});
