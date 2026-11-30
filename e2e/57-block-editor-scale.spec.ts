import { expect, test, type Page } from '@playwright/test';
import { bootBlockEditorMock } from './support/blockEditorMock';

// WP10 feedback F2a: the Block Editor's panel can be dragged small again.
// The editor writes its panel / docked region's floor as an inline `min(<px>px, …)` from
// `minimumPanelHeight`: the LEGACY reference rows (4) on the source path too. The served source board's
// tallest page (its own rows — six for this FM3 AMP capture, more for taller layouts) is only a FIT
// input, so as a floor it raised the panel above the legacy minimum and the panel could not be dragged
// smaller; below the fitted height the board scrolls instead.
// Above the floor the fit still works: a taller panel gives bigger cells until the width / size caps them.
// Fully mocked backend (support/blockEditorMock.ts, `sourceFixture`) — no device.

const IDEAL = 'fm3/distort-amp-ideal-fw12';

const board = (page: Page) => page.locator('[data-be-board]');

/** Open the block at (0,0) (the fixture's keys differ from the generic mock, so no `openAmpEditor`). */
async function openBoard(page: Page): Promise<void> {
  await page.locator('[data-idx="0,0"].cell.block').click();
  await expect(board(page)).toBeVisible();
  await expect(page.locator('[data-be-head]')).toBeVisible();
}

/** The px floor the editor wrote onto its docked region / panel (inline `min(<px>px, max(0px, …))`). */
async function editorMinHeight(page: Page): Promise<number> {
  return board(page).evaluate((el) => {
    for (let n = el.parentElement; n; n = n.parentElement) {
      const m = /^min\(\s*(\d+(?:\.\d+)?)px/.exec((n as HTMLElement).style.minHeight || '');
      if (m) return Number(m[1]);
    }
    return -1;
  });
}

/** Width of the first knob tile of the board (two cells plus the gap: the cell size made visible). */
async function knobWidth(page: Page): Promise<number> {
  return page
    .locator('[data-be-grid] [data-be-view="knob"]')
    .first()
    .evaluate((el) => el.getBoundingClientRect().width);
}

test.describe('Block Editor scale (WP10 F2a)', () => {
  test('the panel floor is the legacy one on the source path too', async ({ browser }) => {
    // one clean context per path: same window size, same default workbench layout
    const floorOf = async (sourceFixture?: string): Promise<number> => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await bootBlockEditorMock(page, sourceFixture ? { sourceFixture } : {});
      await openBoard(page);
      await expect.poll(() => editorMinHeight(page)).toBeGreaterThan(0);
      const min = await editorMinHeight(page);
      await context.close();
      return min;
    };
    const legacy = await floorOf();
    const source = await floorOf(IDEAL);

    // the source board's tallest page never raises the floor…
    expect(source).toBeLessThanOrEqual(legacy);
    // …and both floors are the same legacy reference (only the editor's chrome / the container's overhead
    // could differ by a few px; a floor counted from the page's rows was 76 px higher here)
    expect(Math.abs(source - legacy)).toBeLessThanOrEqual(40);
    expect(legacy).toBeGreaterThan(150); // a real floor, not a missing measurement
  });

  test('a taller panel gives bigger knobs on the source board, until the size cap', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1000 });
    await bootBlockEditorMock(page, { sourceFixture: IDEAL });
    await openBoard(page);
    const before = await knobWidth(page);
    expect(before).toBeGreaterThan(0);

    // The editor is scaled by its dock region's resize handle (the workbench region has a fixed px
    // height, not a share of the window — the window height does not reach the panel): drag it up.
    const handle = page.locator('.aw-region-bottom .aw-region-resize');
    const drag = async (dy: number) => {
      const b = (await handle.boundingBox())!;
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + dy, { steps: 8 });
      await page.mouse.up();
    };
    await drag(-300);
    await expect.poll(() => knobWidth(page)).toBeGreaterThan(before);

    // …and past the fit's cap (the control size, the width budget) the tiles stop growing
    const grown = await knobWidth(page);
    await drag(-250);
    await expect.poll(() => knobWidth(page)).toBe(grown);

    // the source board is still the source board: the served pages
    await expect(page.locator('[data-be-tab="Ideal"]')).toBeVisible();
  });
});
