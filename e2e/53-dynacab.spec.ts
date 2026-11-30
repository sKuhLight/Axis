import { test, expect, type Page } from '@playwright/test';
import { bootBlockEditorMock } from './support/blockEditorMock';
import { DYNACAB_EID, DYNACAB2_EID } from './support/graphBlocks';

// DynaCab mic graphic (item 4): the CAB block's DynaCab page carries a `dynaCab` visual — the mic on the
// cab, positioned by the block's own Position / Distance controls and captioned with the selected cab and
// mic. The synthetic block (support/graphBlocks.ts) serves the visual and the matching layout slot.

const board = (page: Page) => page.locator('[data-be-board]');
const tile = (page: Page) => page.locator('[data-be-key="graph:dynaCab"]');
const graph = (page: Page) => page.locator('[data-be-graph="dynaCab"]');
const caption = (page: Page) => graph(page).locator('[data-be-graph-caption]');

async function openCab(page: Page, eid: number = DYNACAB_EID): Promise<void> {
  const cell = eid === DYNACAB2_EID ? '[data-idx="3,2"].cell.block' : '[data-idx="2,2"].cell.block';
  await page.locator(cell).click();
  await expect(board(page)).toBeVisible();
  await expect(tile(page)).toBeVisible();
}

/** The mic dot's current x inside the graphic (the dot sits at Position). */
async function dotX(page: Page): Promise<number> {
  const box = (await graph(page).locator('circle[fill="var(--accent)"]').first().boundingBox())!;
  return box.x + box.width / 2;
}

/** Drag the mic dot to a norm along the cone (the hit band spans the cone's x range). */
async function dragDotTo(page: Page, norm: number): Promise<void> {
  const hit = graph(page).locator('.be-dynahit');
  const box = (await hit.boundingBox())!;
  const from = await dotX(page);
  const y = box.y + box.height / 2;
  await page.mouse.move(from, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * (0.18 + 0.62 * norm), y, { steps: 8 });
  await page.mouse.up();
}


test.describe('DynaCab mic and cab alignment', () => {
  test('the cone and the mic dot sit on the DynaCab page; dragging the dot writes Position', async ({ page }) => {
    await bootBlockEditorMock(page, { graphs: true });
    await openCab(page);

    await expect(page.locator('section[data-be-page="DynaCab"] [data-be-key="graph:dynaCab"]')).toHaveCount(1);
    await expect(tile(page)).toHaveAttribute('data-be-view', 'graph');
    await expect(graph(page)).toHaveAttribute('role', 'img');
    await expect(graph(page)).toHaveAttribute('aria-label', /^DynaCab mic: .*4x12 UK.*Condenser 57.*position /);
    await expect(caption(page)).toContainText('4x12 UK');
    await expect(caption(page)).toContainText('Condenser 57');
    await expect(caption(page)).toContainText('position');
    await expect(caption(page)).toContainText('distance');

    const captionBefore = await caption(page).innerText();
    const knob = page.locator('section[data-be-page="DynaCab"] [data-be-key="k93"] .be-dial');
    const valueBefore = await knob.getAttribute('aria-valuenow');
    await dragDotTo(page, 0.85);
    await expect.poll(() => caption(page).innerText()).not.toBe(captionBefore);
    await expect(graph(page)).toHaveAttribute('aria-label', /position 0\.(7|8|9)/);
    await expect(knob).not.toHaveAttribute('aria-valuenow', valueBefore!);
  });

  test('dragging slot 1 leaves slot 2 alone (per-slot isolation)', async ({ page }) => {
    await bootBlockEditorMock(page, { graphs: true });
    await openCab(page, DYNACAB2_EID);
    await expect.poll(() => caption(page).innerText()).toMatch(/position 0\.80/);

    await openCab(page, DYNACAB_EID);
    await dragDotTo(page, 0.9);
    expect(await caption(page).innerText()).toMatch(/position 0\.(7|8|9)/);

    await openCab(page, DYNACAB2_EID);
    // slot 2 still holds its own Position: slot 1\'s drag never touched it
    await expect.poll(() => caption(page).innerText()).toMatch(/position 0\.80/);
  });
  test('the cab alignment graph draws the two served IR traces (slot 1 and slot 2) and asks for both', async ({ page }) => {
    const mock = await bootBlockEditorMock(page, { graphs: true });
    await openCab(page);
    // the Align tile is on another, off-screen page: no trace is requested until it is on screen
    await page.waitForTimeout(600);
    expect(mock.curveReads).toEqual([]);
    await page.locator('[data-be-tab="Align"]').click();
    const align = page.locator('[data-be-key="graph:cabAlign"]');
    await expect(align).toBeVisible();
    const g = align.locator('[data-be-graph="cabAlign"]');
    // both traces arrive from the block's curve endpoint (slot 0 and 1), each as its own series
    await expect.poll(() => mock.curveReads).toEqual(expect.arrayContaining([`${DYNACAB_EID}:0`, `${DYNACAB_EID}:1`]));
    await expect(g).toHaveAttribute('aria-label', /^Cab alignment: slot 1 and slot 2 IR traces, 128 samples each/);
    await expect(align.locator('[data-be-graph-legend]')).toHaveText(['SLOT 1', 'SLOT 2']);
    await expect(align.locator('path.be-gline.t-main')).toHaveCount(1);
    await expect(align.locator('path.be-gline.t-alt')).toHaveCount(1);
    // the caption names both slots and the served view span (the block's Zoom enum, raw 0 here)
    await expect(align.locator('[data-be-graph-caption]')).toContainText('SLOT 1');
    await expect(align.locator('[data-be-graph-caption]')).toContainText('SLOT 2');
    await expect(align.locator('[data-be-graph-caption]')).toContainText('2.67 ms view');
    // no delay markers any more
    await expect(g.locator('line.be-gspike')).toHaveCount(0);
    // a bipolar waveform around the centre line: the path has 128 points
    const d = await align.locator('path.be-gline.t-main').getAttribute('d');
    expect(d!.split('L').length).toBe(128);
  });

  test('a /device poll neither wipes the drawn traces nor re-reads them', async ({ page }) => {
    // the poll tick (performance mode, 5 s) replaces editor.caps with a fresh, equal object
    await page.addInitScript(() => window.localStorage.setItem('axs.telemetry.pollingMode', 'performance'));
    const mock = await bootBlockEditorMock(page, { graphs: true });
    let deviceReads = 0;
    page.on('request', (r) => {
      if (new URL(r.url()).pathname === '/api/device') deviceReads++;
    });
    await openCab(page);
    await page.locator('[data-be-tab="Align"]').click();
    const align = page.locator('[data-be-key="graph:cabAlign"]');
    const main = align.locator('path.be-gline.t-main');
    await expect(main).toHaveCount(1);
    await page.waitForTimeout(500); // let a throttled re-read land before the baseline
    const readsBefore = mock.curveReads.length;
    const dBefore = await main.getAttribute('d');
    // the plot must never go empty while the poll lands (a caps-churn wipe would unmount the path)
    await page.evaluate(() => {
      const w = window as unknown as { __alignEmpty: number };
      w.__alignEmpty = 0;
      const host = document.querySelector('[data-be-key="graph:cabAlign"]');
      const obs = new MutationObserver(() => {
        if (host && !host.querySelector('path.be-gline.t-main')) w.__alignEmpty++;
      });
      if (host) obs.observe(host, { childList: true, subtree: true });
    });
    const seen = deviceReads;
    await expect.poll(() => deviceReads, { timeout: 20000 }).toBeGreaterThan(seen);
    await page.waitForTimeout(600); // past the read throttle: a churn-triggered re-read would have landed
    expect(mock.curveReads.length).toBe(readsBefore); // the poll is not a reason to read the traces again
    expect(await page.evaluate(() => (window as unknown as { __alignEmpty: number }).__alignEmpty)).toBe(0);
    await expect(main).toHaveCount(1);
    expect(await main.getAttribute('d')).toBe(dBefore);
  });

  test('a cab whose slots serve no trace shows "No IR trace" (never a fake plot)', async ({ page }) => {
    const mock = await bootBlockEditorMock(page, { graphs: true, noCurves: true });
    await openCab(page);
    await page.locator('[data-be-tab="Align"]').click();
    const g = page.locator('[data-be-graph="cabAlign"]');
    await expect(g.locator('.be-gempty')).toHaveText('No IR trace');
    await expect(g).toHaveAttribute('aria-label', /no IR trace/);
    await expect(g.locator('path.be-gline')).toHaveCount(0);
    // the request was made; the empty state is the served answer, not "no read yet"
    await expect.poll(() => mock.curveReads).toEqual(expect.arrayContaining([`${DYNACAB_EID}:0`, `${DYNACAB_EID}:1`]));
  });

  test('the second cab serves its own trace set (the tile follows the open block)', async ({ page }) => {
    const mock = await bootBlockEditorMock(page, { graphs: true });
    await openCab(page, DYNACAB2_EID);
    await page.locator('[data-be-tab="Align"]').click();
    const align = page.locator('[data-be-key="graph:cabAlign"]');
    await expect(align).toBeVisible();
    await expect.poll(() => mock.curveReads).toEqual(expect.arrayContaining([`${DYNACAB2_EID}:0`, `${DYNACAB2_EID}:1`]));
    // its Zoom enum is raw 1: the wide view
    await expect(align.locator('[data-be-graph-caption]')).toContainText('10.7 ms view');
    await expect(align.locator('[data-be-graph-legend]')).toHaveText(['SLOT 1', 'SLOT 2']);
  });

});
