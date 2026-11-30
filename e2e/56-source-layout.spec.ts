import { expect, test, type Page } from '@playwright/test';
import { bootBlockEditorMock } from './support/blockEditorMock';

// WP10 Stage 5: the served source geometry (T8 gate: caps `layoutGeometry` + `?geometry=1` + `paramScope`)
// builds the Block Editor's Default board — the device editor's own pages and cells, no More page, the mixer
// controls COMMON to half the pages in the Fixed area (F1) with the block's level meter beside them (F5),
// unsupported editor actions as disabled P5 placeholders, the P3 variant selector in the header and the P10
// compact knob. Fully mocked backend (support/blockEditorMock.ts, `sourceFixture`) — no device.

const IDEAL = 'fm3/distort-amp-ideal-fw12';
const EQ_ALTERNATE = 'fm3/distort-amp-eq-alternate-fw12';
const DELAY = 'fm3/delay-variant-fw12';

const board = (page: Page) => page.locator('[data-be-board]');
const pageSection = (page: Page, name: string) => page.locator(`section[data-be-page="${name}"]`);
const tile = (page: Page, pg: string, key: string) => pageSection(page, pg).locator(`[data-be-key="${key}"]`);
const fixedArea = (page: Page) => page.getByRole('region', { name: 'Fixed controls' });
/** The fixed area's tile of a key. */
const inFixed = (page: Page, key: string) => fixedArea(page).locator(`[data-be-key="${key}"]`);
/** A fixed tile's data-be-x/y/w/h. */
async function fixedCell(page: Page, key: string): Promise<number[]> {
  return inFixed(page, key).evaluate((el) => ['x', 'y', 'w', 'h'].map((a) => Number(el.getAttribute(`data-be-${a}`))));
}

/** Open the amp block (the fixture's keys differ from the generic mock, so no `openAmpEditor`). */
async function openBoard(page: Page): Promise<void> {
  await page.locator('[data-idx="0,0"].cell.block').click();
  await expect(board(page)).toBeVisible();
  await expect(page.locator('[data-be-head]')).toBeVisible();
}

/** The tile's data-be-x/y/w/h. */
async function cell(page: Page, pg: string, key: string): Promise<number[]> {
  return tile(page, pg, key).evaluate((el) => ['x', 'y', 'w', 'h'].map((a) => Number(el.getAttribute(`data-be-${a}`))));
}

/** True when a rendered item of the page covers cell (x, y). */
async function covers(page: Page, pg: string, x: number, y: number): Promise<boolean> {
  return pageSection(page, pg)
    .locator('[data-be-item]')
    .evaluateAll(
      (els, [cx, cy]) =>
        els.some((el) => {
          const n = (a: string) => Number(el.getAttribute(`data-be-${a}`) ?? 0);
          const [ix, iy, iw, ih] = [n('x'), n('y'), n('w'), n('h')];
          return iw > 0 && ih > 0 && ix <= cx && cx < ix + iw && iy <= cy && cy < iy + ih;
        }),
      [x, y]
    );
}

/** Element screenshot kept as a run artifact (not an assertion). */
async function shot(page: Page, pg: string, name: string): Promise<void> {
  await pageSection(page, pg).screenshot({ path: test.info().outputPath(`wp10-${name}.png`) });
}

test.describe('the served source layout builds the board', () => {
  test('AMP: the Ideal, Speaker and Preamp cells, the Fixed mixer, no More tab', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 900 });
    await bootBlockEditorMock(page, { sourceFixture: IDEAL, monitors: true });
    await openBoard(page);

    // the ten served pages, in source order; no More page (P1)
    for (const name of ['Authentic', 'Ideal', 'Preamp', 'Power Amp', 'Speaker', 'Output EQ', 'Dynamics']) {
      await expect(page.locator(`[data-be-tab="${name}"]`)).toBeVisible();
    }
    await expect(page.locator('[data-be-tab="More"]')).toHaveCount(0);
    await expect(page.locator('[data-be-page="More"]')).toHaveCount(0);

    // F1: the mixer controls common to at least half of the mixer pages are in the Fixed area — Level and
    // Balance (10/10 pages) and Input Select (9/10 of 10 >= ceil(10/2) = 5; Speaker's slimmer mixer lacks it) —
    // at 0,0 / 2,0 / 0,3 in a 4-cell area.
    await expect(fixedArea(page)).toBeVisible();
    expect(await fixedCell(page, 'k1')).toEqual([0, 0, 2, 2]); // Level
    expect(await fixedCell(page, 'k2')).toEqual([2, 0, 2, 2]); // Balance
    expect(await fixedCell(page, 'e21')).toEqual([0, 3, 2, 1]); // Input Select
    for (const name of ['Authentic', 'Ideal', 'Preamp', 'Speaker']) {
      await expect(page.locator(`section[data-be-page="${name}"] [data-be-key="k1"]`)).toHaveCount(0);
      await expect(page.locator(`section[data-be-page="${name}"] [data-be-key="k2"]`)).toHaveCount(0);
      await expect(page.locator(`section[data-be-page="${name}"] [data-be-key="e21"]`)).toHaveCount(0);
    }

    // F5: the block-level level meter is TELEMETRY, not a layout control — it takes the column AFTER the Fixed
    // mixer (x 4, 2 cells wide, as tall as the area's 4-row content), so the area is 6 cells wide. No page holds
    // it (the served pages' own `meter` widgets stay their param-keyed knobs).
    await expect(inFixed(page, 'meter')).toBeVisible();
    expect(await fixedCell(page, 'meter')).toEqual([4, 0, 2, 4]);
    await expect(page.locator('[data-be-board] section[data-be-page] [data-be-key="meter"]')).toHaveCount(0);

    // Ideal: the compact Boost toggle takes its band row, Input Trim stays a knob below it (P1)
    expect(await cell(page, 'Ideal', 'e42')).toEqual([0, 2, 2, 1]); // Boost 305,162,83,55 → y 2..3
    expect(await cell(page, 'Ideal', 'k49')).toEqual([0, 3, 2, 2]); // Input Trim 305,232 → y 3
    await expect(tile(page, 'Ideal', 'e42')).toBeVisible();
    // V1: a one-row switch keeps its caption beside the switch (the bare toggle would say nothing)
    await expect(tile(page, 'Ideal', 'e42')).toContainText('Boost');
    // V1: a one-row select shows its caption above the value — Input Select is in the Fixed area now
    await expect(inFixed(page, 'e21')).toContainText('Input Select');
    // the P10 compact knob: the tile is one cell high and still shows its dial, label and value
    await expect(tile(page, 'Speaker', 'k29')).toHaveAttribute('data-be-h', '1');
    await expect(tile(page, 'Speaker', 'k29').locator('.be-dial')).toBeVisible();
    await expect(tile(page, 'Speaker', 'k29').locator('.be-ckval')).toBeVisible();

    // Speaker: the right column at x 14 / 16; its mixer emptied into Fixed (Level, and Pan as Balance)
    expect(await cell(page, 'Speaker', 'k52')).toEqual([14, 0, 2, 2]);
    expect(await cell(page, 'Speaker', 'k117')).toEqual([16, 0, 2, 2]);

    // Preamp: the spacer leaves a hole at x 12..13 in row 0; Input Select moved into Fixed (9 of 10 mixer pages
    // is above the half threshold of 5), so its old source cell 19,3 is empty and only the parameters remain.
    expect(await covers(page, 'Preamp', 12, 0)).toBe(false);
    expect(await covers(page, 'Preamp', 13, 0)).toBe(false);
    expect(await covers(page, 'Preamp', 19, 3)).toBe(false);

    // V2: no text of the Speaker impedance graph renders outside its tile (the description line used to spill
    // across the page under the tile and over the controls)
    const outside = await tile(page, 'Speaker', 'graph:speaker').evaluate((el) => {
      const box = el.getBoundingClientRect();
      const bad: string[] = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent?.trim();
        if (!text) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const r of Array.from(range.getClientRects())) {
          if (r.width <= 0 || r.height <= 0) continue;
          if (r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.top < box.top - 0.5 || r.bottom > box.bottom + 0.5) bad.push(text);
        }
      }
      return bad;
    });
    expect(outside).toEqual([]);

    await shot(page, 'Preamp', 'preamp');
    await shot(page, 'Ideal', 'ideal');
    await shot(page, 'Speaker', 'speaker');
  });

  test('the Output EQ page shows Zero All as a disabled placeholder (P5)', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 900 });
    await bootBlockEditorMock(page, { sourceFixture: EQ_ALTERNATE });
    await openBoard(page);

    const zeroAll = pageSection(page, 'Output EQ').locator('[data-be-placeholder="Zero All"]');
    await expect(zeroAll).toBeVisible();
    await expect(zeroAll).toHaveAttribute('aria-disabled', 'true');
    await expect(zeroAll).toHaveAttribute('title', /editor action, not available/);
    // its source cells stay free of tiles: the placeholder is not an item
    expect(await covers(page, 'Output EQ', 1, 3)).toBe(false);
    expect(await covers(page, 'Output EQ', 2, 3)).toBe(false);

    await shot(page, 'Output EQ', 'output-eq');
  });

  test('the DELAY header shows its variant selector (P3)', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 900 });
    await bootBlockEditorMock(page, { sourceFixture: DELAY });
    await openBoard(page);

    const variant = page.locator('[data-be-head] [data-be-variant="DELAY_TYPE"]');
    await expect(variant).toBeVisible();
    await expect(variant.locator('option')).toHaveCount(8);
    await expect(variant.locator('option', { hasText: 'PING-PONG' })).toHaveCount(1);
  });

  test('the dev override pins the legacy board', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 900 });
    await page.addInitScript(() => window.localStorage.setItem('axs.dev.layoutEngine', 'legacy'));
    await bootBlockEditorMock(page, { sourceFixture: IDEAL });
    await openBoard(page);

    // the legacy heuristics: a fixed area again, and the row-flow toggle is a full 2×2 cell
    await expect(fixedArea(page)).toBeVisible();
    expect(await cell(page, 'Ideal', 'e42')).toEqual([0, 2, 2, 2]);
  });
});
