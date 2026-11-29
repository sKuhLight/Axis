import { test, expect, type Locator, type Page } from '@playwright/test';
import { bootBlockEditorMock, pickMore, selectTile } from './support/blockEditorMock';

// EQ styles (item 3): the Block Editor's eq tile carries the block's served EQ renderings as view variants —
// Input EQ / Output EQ / PEQ — all the same footprint, picked from the control menu's View list and kept on
// the stored board. The synthetic EQ block (support/graphBlocks.ts) serves ten graphic band gains as its
// page's faders (the tile takes their place), plus an Input EQ, an Output EQ and a PEQ as `visuals`.

const board = (page: Page) => page.locator('[data-be-board]');
const eqTile = (page: Page) => page.locator('[data-be-key="eq"]');
const nodes = (page: Page) => eqTile(page).locator('.eq g.node');

async function openEq(page: Page): Promise<void> {
  await page.locator('[data-idx="2,1"].cell.block').click();
  await expect(board(page)).toBeVisible();
  await expect(eqTile(page)).toBeVisible();
}

async function openMenu(page: Page) {
  await eqTile(page).click({ button: 'right' });
  const menu = page.getByRole('menu', { name: /^Control options/ });
  await expect(menu).toBeVisible();
  return menu;
}

async function footprint(page: Page): Promise<[string | null, string | null]> {
  return eqTile(page).evaluate((el) => [el.getAttribute('data-be-w'), el.getAttribute('data-be-h')]);
}

/** The eq tile's plot as the DOM has it: the svg box, the tile's content box, and every node's dot. */
async function plot(tile: Locator): Promise<{ w: number; h: number; content: number; dots: { cx: number; left: number; right: number }[] }> {
  return tile.evaluate((el) => {
    const svg = el.querySelector('svg.eq')!;
    const cs = getComputedStyle(el);
    return {
      w: Number(svg.getAttribute('width')),
      h: Number(svg.getAttribute('height')),
      content: el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom),
      // the dot is the node's last circle (the hit area and the selection ring come before it)
      dots: Array.from(svg.querySelectorAll('g.node circle:last-child')).map((c) => {
        const cx = Number(c.getAttribute('cx'));
        const r = Number(c.getAttribute('r'));
        return { cx, left: cx - r, right: cx + r };
      })
    };
  });
}

/** WP3: an EQ view is the tile's whole cell — the eq chrome, no label strip, and every dot inside the plot. */
async function expectEqTileFilled(tile: Locator): Promise<void> {
  await expect(tile).toHaveClass(/\beq\b/);
  await expect(tile).not.toHaveClass(/\blbl\b/);
  const p = await plot(tile);
  expect(Math.abs(p.h - p.content)).toBeLessThanOrEqual(2);
  expect(p.dots.length).toBeGreaterThan(0);
  for (const d of p.dots) {
    expect(d.left).toBeGreaterThanOrEqual(0);
    expect(d.right).toBeLessThanOrEqual(p.w);
  }
}

test.describe('EQ styles on the eq tile', () => {
  test('the output EQ takes the faders’ place; the View list switches Input / Output / PEQ with the footprint kept and the choice persisted', async ({ page }) => {
    await bootBlockEditorMock(page, { graphs: true });
    await openEq(page);

    // the graphic gains are gone and the eq tile is on their page, drawn as the served Output EQ
    await expect(eqTile(page)).toHaveAttribute('data-be-view', 'eqOut');
    await expect(page.locator('section[data-be-page="Graphic EQ"] [data-be-key="eq"]')).toHaveCount(1);
    await expect(eqTile(page).locator('.be-eqtitle')).toHaveText('Output EQ');
    await expect(nodes(page)).toHaveCount(10);
    const size = await footprint(page);
    // the graphic gains AND the served Input EQ's cuts are drawn by the tile: no band control stays
    await expect(page.locator('[data-be-board] section[data-be-page="Graphic EQ"] [data-be-key^="k"]')).toHaveCount(0);

    // the control menu's View list offers all three styles, the current one checked
    let menu = await openMenu(page);
    await menu.locator('.be-ci-view').click();
    await expect(menu.getByRole('menuitemradio')).toHaveText(['Input EQ', 'Output EQ', 'PEQ', 'Curve', 'Curve + faders', 'Faders', 'Knobs']);
    await expect(menu.getByRole('menuitemradio', { name: 'Output EQ' })).toHaveAttribute('aria-checked', 'true');
    await menu.getByRole('menuitemradio', { name: 'Input EQ' }).click();
    await expect(menu).toHaveCount(0);

    // Input EQ: its own title and its bands (low cut, peak, high cut), the same tile size
    await expect(eqTile(page)).toHaveAttribute('data-be-view', 'eqIn');
    await expect(eqTile(page).locator('.be-eqtitle')).toHaveText('Input EQ');
    await expect(nodes(page)).toHaveCount(3);
    expect(await footprint(page)).toEqual(size);

    // PEQ: five bands, same footprint again
    menu = await openMenu(page);
    await menu.locator('.be-ci-view').click();
    await menu.getByRole('menuitemradio', { name: 'PEQ' }).click();
    await expect(eqTile(page)).toHaveAttribute('data-be-view', 'eqPeq');
    await expect(nodes(page)).toHaveCount(5);
    expect(await footprint(page)).toEqual(size);

    // the stored board keeps the chosen style after a reload
    await page.waitForTimeout(500);
    await page.reload();
    await openEq(page);
    await expect(eqTile(page)).toHaveAttribute('data-be-view', 'eqPeq');
    await expect(eqTile(page).locator('.be-eqtitle')).toHaveText('PEQ');
    await expect(nodes(page)).toHaveCount(5);
  });

  test('the eq tile fills its cell and keeps every dot inside the plot (eqIn / eqPeq)', async ({ page }) => {
    await bootBlockEditorMock(page, { graphs: true });
    await openEq(page);

    // Output EQ: the same tile chrome, the plot as tall as the cell (no label strip underneath)
    await expect(eqTile(page)).toHaveAttribute('data-be-view', 'eqOut');
    await expectEqTileFilled(eqTile(page));

    // Input EQ: its High Cut sits on 20 kHz — the plot margin keeps that dot inside the box
    let menu = await openMenu(page);
    await menu.locator('.be-ci-view').click();
    await menu.getByRole('menuitemradio', { name: 'Input EQ' }).click();
    await expect(eqTile(page)).toHaveAttribute('data-be-view', 'eqIn');
    await expectEqTileFilled(eqTile(page));
    const input = await plot(eqTile(page));
    expect(input.dots.some((d) => d.cx > input.w - 20)).toBe(true);

    // PEQ: five bands, same box
    menu = await openMenu(page);
    await menu.locator('.be-ci-view').click();
    await menu.getByRole('menuitemradio', { name: 'PEQ' }).click();
    await expect(eqTile(page)).toHaveAttribute('data-be-view', 'eqPeq');
    await expectEqTileFilled(eqTile(page));
  });

  test('the four render styles keep the bands and the footprint, and the choice persists', async ({ page }) => {
    await bootBlockEditorMock(page, { graphs: true });
    await openEq(page);
    const size = await footprint(page);
    const faders = eqTile(page).locator('[data-eq-fader]');

    // Faders: the same ten band gains as vertical faders, no curve
    let menu = await openMenu(page);
    await menu.locator('.be-ci-view').click();
    await menu.getByRole('menuitemradio', { name: 'Faders', exact: true }).click();
    await expect(faders).toHaveCount(10);
    await expect(eqTile(page).locator('.eq')).toHaveCount(0);
    expect(await footprint(page)).toEqual(size);

    // Curve + faders: both, still the same footprint
    menu = await openMenu(page);
    await menu.locator('.be-ci-view').click();
    await menu.getByRole('menuitemradio', { name: 'Curve + faders' }).click();
    await expect(eqTile(page).locator('.eq')).toHaveCount(1);
    await expect(faders).toHaveCount(10);
    expect(await footprint(page)).toEqual(size);

    // Knobs: one knob per band, no curve
    menu = await openMenu(page);
    await menu.locator('.be-ci-view').click();
    await menu.getByRole('menuitemradio', { name: 'Knobs' }).click();
    await expect(eqTile(page).locator('[data-eq-knob]')).toHaveCount(10);
    await expect(eqTile(page).locator('.eq')).toHaveCount(0);
    expect(await footprint(page)).toEqual(size);

    // the stored board keeps the style after a reload
    await page.waitForTimeout(500);
    await page.reload();
    await openEq(page);
    await expect(eqTile(page).locator('[data-eq-knob]')).toHaveCount(10);

    // back to the curve (the default), still in the same footprint
    menu = await openMenu(page);
    await menu.locator('.be-ci-view').click();
    await menu.getByRole('menuitemradio', { name: 'Curve', exact: true }).click();
    await expect(eqTile(page).locator('.eq')).toHaveCount(1);
    await expect(faders).toHaveCount(0);
    expect(await footprint(page)).toEqual(size);
  });

  test('the Arrange bar’s Style segment switches the tile (undoable) and the choice survives a reload', async ({ page }) => {
    await bootBlockEditorMock(page, { graphs: true });
    await openEq(page);
    // room for the whole bar (Style sits beside View and Size)
    await page.getByRole('button', { name: 'Maximize Block Editor' }).click();
    await pickMore(page, 'arrange');
    const bar = page.locator('[data-be-arrange-bar]');
    await expect(bar).toBeVisible();
    await selectTile(page, 'eq');

    // the segment is the same shape as View / Size: one button per style, the current one pressed
    const style = bar.locator('[data-be-ab-style]');
    await expect(style).toBeVisible();
    await expect(style).toHaveAttribute('aria-label', 'Style');
    const buttons = style.locator('button');
    await expect(buttons).toHaveText(['Curve', 'Curve + faders', 'Faders', 'Knobs']);
    await expect(style.locator('[data-be-ab-style-curve]')).toHaveAttribute('aria-pressed', 'true');
    const undo = page.locator('[data-be-ab="undo"]');
    await expect(undo).toBeDisabled();

    // Curve → Knobs: ten band knobs, one undoable step
    await style.locator('[data-be-ab-style-knobs]').click();
    await expect(eqTile(page).locator('[data-eq-knob]')).toHaveCount(10);
    await expect(style.locator('[data-be-ab-style-knobs]')).toHaveAttribute('aria-pressed', 'true');
    await expect(undo).toBeEnabled();
    await undo.click();
    await expect(eqTile(page).locator('.eq')).toHaveCount(1);
    await expect(style.locator('[data-be-ab-style-curve]')).toHaveAttribute('aria-pressed', 'true');

    // back to Knobs and keep it across a reload (the board stores the style)
    await style.locator('[data-be-ab-style-knobs]').click();
    await expect(eqTile(page).locator('[data-eq-knob]')).toHaveCount(10);
    await page.waitForTimeout(500);
    await page.reload();
    await openEq(page);
    await expect(eqTile(page).locator('[data-eq-knob]')).toHaveCount(10);
  });

  test('a Drive shows one editable EQ tile on its Graphic EQ page; its Style segment switches Curve ↔ Knobs', async ({ page }) => {
    await bootBlockEditorMock(page, { graphs: true });
    await page.locator('[data-idx="3,0"].cell.block').click();
    await expect(board(page)).toBeVisible();
    const g = page.locator('section[data-be-page="Graphic EQ"]');
    const tile = g.locator('[data-be-key="eq"]');
    // the ten faders collapse into the block's own (plain) eq view; Level and Mix stay beside it
    await expect(tile).toHaveCount(1);
    await expect(tile).toHaveAttribute('data-be-view', 'eq');
    await expect(tile.locator('.be-eqtitle')).toHaveText('EQ');
    await expect(tile.locator('.eq g.node')).toHaveCount(10);
    await expectEqTileFilled(tile);
    // the ten fixed-frequency faders are gone (drawn by the tile); the page's own knobs stay
    await expect(g.locator('[data-be-key="k0"]')).toHaveCount(0);
    await expect(g.locator('[data-be-key="k9"]')).toHaveCount(0);
    await expect(g.locator('[data-be-key="k30"]')).toHaveCount(1);

    await page.getByRole('button', { name: 'Maximize Block Editor' }).click();
    await pickMore(page, 'arrange');
    const bar = page.locator('[data-be-arrange-bar]');
    await selectTile(page, 'eq', g);
    const style = bar.locator('[data-be-ab-style]');
    await expect(style).toBeVisible();
    await expect(style.locator('button')).toHaveText(['Curve', 'Curve + faders', 'Faders', 'Knobs']);
    await expect(style.locator('[data-be-ab-style-curve]')).toHaveAttribute('aria-pressed', 'true');

    await style.locator('[data-be-ab-style-knobs]').click();
    await expect(tile.locator('[data-eq-knob]')).toHaveCount(10);
    await expect(tile.locator('.eq')).toHaveCount(0);
    await style.locator('[data-be-ab-style-curve]').click();
    await expect(tile.locator('.eq')).toHaveCount(1);
    await expect(tile.locator('[data-eq-knob]')).toHaveCount(0);
  });

  test('an Amp shows its Input EQ and Output EQ as editable eq tiles, the output slot as the tile (Style on both)', async ({ page }) => {
    await bootBlockEditorMock(page, { graphs: true, ampEq: true });
    await page.locator('[data-idx="0,0"].cell.block').click();
    await expect(board(page)).toBeVisible();

    // Input EQ: the parametric bands are drawn by the tile, none stays on the page
    await page.locator('[data-be-tab="Input EQ"]').click();
    const input = page.locator('section[data-be-page="Input EQ"]');
    const inTile = input.locator('[data-be-key="eq"]');
    await expect(inTile).toHaveCount(1);
    await expect(inTile).toHaveAttribute('data-be-view', 'eqIn');
    await expect(inTile.locator('.be-eqtitle')).toHaveText('Input EQ');
    await expect(inTile.locator('.eq g.node')).toHaveCount(3);
    await expect(input.locator('[data-be-key^="k"]')).toHaveCount(0);
    await expectEqTileFilled(inTile);
    // the band TYPE enum is not drawn by the tile, so it stays (the way to change the band shape)
    await expect(input.locator('[data-be-key="e45"]')).toHaveCount(1);

    // the Style segment works on the input tile too
    await page.getByRole('button', { name: 'Maximize Block Editor' }).click();
    await pickMore(page, 'arrange');
    const bar = page.locator('[data-be-arrange-bar]');
    await selectTile(page, 'eq', input);
    const style = bar.locator('[data-be-ab-style]');
    await expect(style).toBeVisible();
    await style.locator('[data-be-ab-style-knobs]').click();
    await expect(inTile.locator('[data-eq-knob]')).toHaveCount(1); // only the peak has a gain
    await style.locator('[data-be-ab-style-curve]').click();
    await expect(inTile.locator('.eq')).toHaveCount(1);
    await pickMore(page, 'arrange'); // finish arranging

    // Output EQ: the stamped graph slot is the editable tile, not a read-only graph
    await page.locator('[data-be-tab="Output EQ"]').click();
    const output = page.locator('section[data-be-page="Output EQ"]');
    const outTile = output.locator('[data-be-key="eq"]');
    await expect(outTile).toHaveCount(1);
    await expect(outTile).toHaveAttribute('data-be-view', 'eqOut');
    await expect(outTile.locator('.be-eqtitle')).toHaveText('Output EQ');
    await expect(outTile.locator('.eq g.node')).toHaveCount(8);
    await expect(output.locator('[data-be-view="graph"]')).toHaveCount(0);
    await expect(output.locator('[data-be-key^="k"]')).toHaveCount(0);
    await expectEqTileFilled(outTile);

    await pickMore(page, 'arrange');
    await selectTile(page, 'eq', output);
    const outStyle = bar.locator('[data-be-ab-style]');
    await expect(outStyle).toBeVisible();
    await expect(outStyle.locator('button')).toHaveText(['Curve', 'Curve + faders', 'Faders', 'Knobs']);
    await outStyle.locator('[data-be-ab-style-knobs]').click();
    await expect(outTile.locator('[data-eq-knob]')).toHaveCount(8);
  });
});
