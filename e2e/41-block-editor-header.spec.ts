import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BYPASS_MODE_PID,
  SCENE_IGNORE_PID,
  arrangeAdd,
  bootBlockEditorMock,
  checkedProfile,
  openAmpEditor,
  openMore,
  pickMore,
  pickProfile,
  profileRow,
  selectTile
} from './support/blockEditorMock';
import { clickNav } from './support/workbench';

// Block Editor rework, slice 3 (AXIS-76): the header — type chip (glyph · type · channel letter that
// unfolds A–D), page tabs / side page list, "Find a control…" popover with the flat results behind it,
// the Engaged | Bypass mode ▾ | Scene Ignore segments (the device's own per-channel params, AXIS-81:
// written through the board's enum write, disabled with the reason where the device / server lacks them)
// — and the ⋯ menu (Arrange, Top / Side, control size, layout profiles and resets, save as default,
// change type, remove) with its amber "custom" dot.
// Fully mocked backend (support/blockEditorMock.ts) — no device.

const board = (page: Page) => page.locator('[data-be-board]');
const tile = (page: Page, key: string) => page.locator(`[data-be-key="${key}"]`).first();
const dot = (page: Page) => page.locator('[data-be-more-dot]');
const searchButton = (page: Page) => page.locator('[data-be-find-toggle]');

/** A page tab click scrolls the board smoothly; wait until it rests (a select opened mid-scroll closes). */
async function gotoPage(page: Page, name: string) {
  await page.locator(`[data-be-tab="${name}"]`).click();
  await expect(page.locator(`section[data-be-page="${name}"]`)).toBeInViewport({ ratio: 0.5 });
  await expect
    .poll(() =>
      board(page).evaluate(
        (el) =>
          new Promise<boolean>((res) => {
            const a = `${el.scrollLeft},${el.scrollTop}`;
            setTimeout(() => res(a === `${el.scrollLeft},${el.scrollTop}`), 150);
          })
      )
    )
    .toBe(true);
}

/** Put controls on a page of the board (Arrange → "Add" library): the header's own are in no default board. */
async function placeOnBoard(page: Page, name: string, keys: string[]) {
  await gotoPage(page, name);
  await pickMore(page, 'arrange');
  for (const key of keys) {
    await arrangeAdd(page, key);
    await expect(page.locator(`section[data-be-page="${name}"] [data-be-key="${key}"]`)).toHaveCount(1);
  }
  await page.locator('[data-be-arrange-done]').click();
  await expect(page.locator('[data-be-arrange-done]')).toHaveCount(0);
}

/** Arrange (via ⋯), select a control and remove it with the arrange bar's ✕, finish arranging. */
async function removeInArrange(page: Page, key: string) {
  await pickMore(page, 'arrange');
  await expect(page.locator('[data-be-arrange-done]')).toBeVisible();
  await selectTile(page, key);
  await page.locator('[data-be-ab="remove"]').click();
  await expect(page.locator(`[data-be-key="${key}"]`)).toHaveCount(0);
  await page.locator('[data-be-arrange-done]').click();
  await expect(page.locator('[data-be-arrange-done]')).toHaveCount(0);
}

test.describe('Block Editor header (slice 3)', () => {
  test('channel: the chip letter unfolds A–D and a pick switches the channel', async ({ page }) => {
    const mock = await bootBlockEditorMock(page, { channel: 'A' });
    await openAmpEditor(page);
    const chip = page.locator('[data-be-chip]');
    await expect(chip).toContainText('Plexi 100W', { ignoreCase: true });
    const letter = chip.locator('[data-be-channel-toggle]');
    await expect(letter).toContainText('A');
    await expect(chip.locator('[data-be-channel]')).toHaveCount(0);

    await letter.click();
    await expect(chip.locator('[data-be-channel]')).toHaveText(['A', 'B', 'C', 'D']);
    await expect(chip.locator('[data-be-channel="A"]')).toHaveAttribute('aria-pressed', 'true');
    await chip.locator('[data-be-channel="C"]').click();
    await expect.poll(() => mock.channelWrites).toEqual(['C']);
    // the pick folds the chip again, showing the new letter; the board stays through the reload
    await expect(chip.locator('[data-be-channel]')).toHaveCount(0);
    await expect(chip.locator('[data-be-channel-toggle]')).toContainText('C');
    await expect(tile(page, 'k0')).toBeVisible();
  });

  test('a block without channels shows no channel letter', async ({ page }) => {
    await bootBlockEditorMock(page);
    await openAmpEditor(page);
    await expect(page.locator('[data-be-chip]')).toBeVisible();
    await expect(page.locator('[data-be-channel-toggle]')).toHaveCount(0);
  });

  test('the Engaged segment bypasses and engages the block; one joined group with Bypass mode and Scene Ignore', async ({ page }) => {
    const mock = await bootBlockEditorMock(page, { channel: 'A' });
    await openAmpEditor(page);
    const eng = page.locator('[data-be-engaged]');
    await expect(eng).toHaveAttribute('data-be-engaged', 'true');
    await expect(eng).toHaveText(/Engaged/);
    await eng.click();
    await expect.poll(() => mock.bypassWrites).toEqual([true]);
    await expect(eng).toHaveAttribute('data-be-engaged', 'false');
    await expect(eng).toHaveText(/Bypassed/);
    await expect(eng).toHaveAttribute('aria-pressed', 'false');
    await eng.click();
    await expect.poll(() => mock.bypassWrites).toEqual([true, false]);
    await expect(eng).toHaveText(/Engaged/);
    await expect(page.getByRole('group', { name: 'Block state' }).getByRole('button')).toHaveText([/Engaged/, /Bypass: Thru/, /Scene Ignore/]);
    expect(mock.enumWrites).toEqual([]);
  });

  test('Scene Ignore toggles the device param of the active channel; the board control follows and back', async ({ page }) => {
    const mock = await bootBlockEditorMock(page, { channel: 'A' });
    await openAmpEditor(page);
    const scene = page.locator('[data-be-scene]');
    await expect(scene).toHaveAttribute('aria-pressed', 'false');
    await expect(scene).not.toHaveAttribute('aria-disabled', 'true');
    await expect(scene).toHaveAttribute('title', 'Scene Ignore · channel A — this block keeps its state on scene changes');
    await scene.click();
    // the write is the ordinary enum write with the id the server tagged
    await expect.poll(() => mock.enumWrites).toEqual([{ pid: SCENE_IGNORE_PID, value: 1 }]);
    await expect(scene).toHaveAttribute('aria-pressed', 'true');
    await expect(scene).toHaveAttribute('data-be-scene', 'on');
    // a Scene Ignore control of one's own on the board (no default board has one) shows the same value
    await placeOnBoard(page, 'Preamp', [`e${SCENE_IGNORE_PID}`]);
    await gotoPage(page, 'Preamp');
    const boardSi = tile(page, `e${SCENE_IGNORE_PID}`).locator('button[aria-pressed]');
    await expect(boardSi).toHaveAttribute('aria-pressed', 'true');
    // …and a click there moves the header back
    await boardSi.click();
    await expect.poll(() => mock.enumWrites).toEqual([
      { pid: SCENE_IGNORE_PID, value: 1 },
      { pid: SCENE_IGNORE_PID, value: 0 }
    ]);
    await expect(scene).toHaveAttribute('aria-pressed', 'false');
    // per channel: another channel re-reads the block, the header shows that channel
    await page.locator('[data-be-channel-toggle]').click();
    await page.locator('[data-be-channel="B"]').click();
    await expect(scene).toHaveAttribute('title', /channel B/);
    await expect(page.getByText(/coming soon/)).toHaveCount(0);
  });

  test('Bypass mode: the block\'s own modes in a menu; a pick writes and relabels; a muting mode shows the mark', async ({ page }) => {
    const mock = await bootBlockEditorMock(page, { channel: 'A' });
    await openAmpEditor(page);
    const bm = page.locator('[data-be-bypass-mode]');
    await expect(bm).toHaveText(/Bypass: Thru/);
    await expect(bm).toHaveAttribute('data-be-bypass-muting', 'false');
    await expect(page.locator('[data-be-bypass-muted]')).toHaveCount(0);
    await bm.click();
    const menu = page.getByRole('menu', { name: 'Bypass mode' });
    await expect(menu).toBeVisible();
    await expect(bm).toHaveAttribute('aria-expanded', 'true');
    await expect(menu.locator('.be-bm-head')).toHaveText('Bypass mode · channel A');
    await expect(menu.locator('.be-bm-opt')).toHaveText([/Thru/, /Mute FX Out/, /Mute Out\s*mutes/]);
    await expect(menu.locator('.be-bm-0')).toHaveAttribute('aria-checked', 'true');
    await menu.locator('.be-bm-2').click();
    await expect(menu).toHaveCount(0);
    await expect.poll(() => mock.enumWrites).toEqual([{ pid: BYPASS_MODE_PID, value: 2 }]);
    await expect(bm).toHaveText(/Bypass: Mute Out/);
    await expect(bm).toHaveAttribute('data-be-bypass-muting', 'true');
    await expect(bm.locator('[data-be-bypass-muted]')).toBeVisible();
    await expect(bm).toHaveAttribute('title', /Mute Out — what this block does while bypassed \(it mutes\)/);
    // a Bypass Mode select of one's own on the board follows; a pick there relabels the header
    await placeOnBoard(page, 'Preamp', [`e${BYPASS_MODE_PID}`]);
    await gotoPage(page, 'Preamp');
    const field = tile(page, `e${BYPASS_MODE_PID}`).locator('.be-field');
    await expect(field).toContainText('Mute Out');
    await field.click();
    await page.locator('[data-be-select-menu] [data-be-option="Mute FX Out"]').click();
    await expect.poll(() => mock.enumWrites.at(-1)).toEqual({ pid: BYPASS_MODE_PID, value: 1 });
    await expect(bm).toHaveText(/Bypass: Mute FX Out/);
    await expect(bm).toHaveAttribute('data-be-bypass-muting', 'false');
  });

  test('keyboard: Bypass mode opens with Enter, Escape closes it and stays in the editor; Space toggles Scene Ignore', async ({ page }) => {
    const mock = await bootBlockEditorMock(page, { channel: 'A' });
    await openAmpEditor(page);
    await page.getByRole('button', { name: 'Maximize Block Editor' }).click();
    const restore = page.getByRole('button', { name: 'Restore Block Editor' });
    await expect(restore).toBeVisible();
    const bm = page.locator('[data-be-bypass-mode]');
    await bm.focus();
    await page.keyboard.press('Enter');
    const menu = page.getByRole('menu', { name: 'Bypass mode' });
    await expect(menu).toBeVisible();
    await expect(menu.locator('.be-bm-opt').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(bm).toBeFocused();
    await expect(restore).toBeVisible(); // the window's Escape chain never saw it
    await expect(page.locator('[data-be-board]')).toBeVisible();
    // arrows + Enter pick a mode
    await page.keyboard.press('Enter');
    await expect(menu).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
    await expect.poll(() => mock.enumWrites).toEqual([{ pid: BYPASS_MODE_PID, value: 1 }]);
    // Scene Ignore from the keyboard
    await page.locator('[data-be-scene]').focus();
    await page.keyboard.press('Space');
    await expect.poll(() => mock.enumWrites.at(-1)).toEqual({ pid: SCENE_IGNORE_PID, value: 1 });
    await expect(page.locator('[data-be-scene]')).toHaveAttribute('aria-pressed', 'true');
    await expect(restore).toBeVisible();
  });

  for (const [cap, reason] of [
    [false, 'Not available on FM3'],
    ['absent', 'Needs a newer ForgeFX server']
  ] as const) {
    test(`without the device capability (${cap === false ? 'device' : 'older ForgeFX'}): both disabled with the reason, nothing written`, async ({ page }) => {
      const mock = await bootBlockEditorMock(page, { channel: 'A', blockState: cap });
      await openAmpEditor(page);
      const scene = page.locator('[data-be-scene]');
      const bm = page.locator('[data-be-bypass-mode]');
      // aria-disabled (still focusable, so the reason in the title can be read)
      await expect(scene).toBeDisabled();
      await expect(scene).toHaveAttribute('title', `Scene Ignore — ${reason}`);
      await expect(bm).toBeDisabled();
      await expect(bm).toHaveAttribute('title', `Bypass mode — ${reason}`);
      await expect(bm).toHaveText(/Bypass mode/);
      await bm.focus();
      await expect(bm).toBeFocused();
      // a click (forced past the disabled state) does nothing
      await scene.click({ force: true });
      await bm.click({ force: true });
      await expect(page.getByRole('menu', { name: 'Bypass mode' })).toHaveCount(0);
      await expect(scene).toHaveAttribute('aria-pressed', 'false');
      // the board's own controls stay editable — and a board write is the FIRST write: the clicks above wrote
      // nothing (requests go out in order)
      await tile(page, 'e10').locator('[role="switch"]').click();
      await expect.poll(() => mock.enumWrites).toEqual([{ pid: 10, value: 1 }]);
      await expect(page.getByText(/coming soon/)).toHaveCount(0);
    });
  }

  test('a firmware gate: Scene Ignore disabled with "Needs firmware ≥ X.YY", Bypass mode still works', async ({ page }) => {
    const mock = await bootBlockEditorMock(page, { channel: 'A', sceneIgnoreGate: 'Needs firmware ≥ 5.03' });
    await openAmpEditor(page);
    const scene = page.locator('[data-be-scene]');
    await expect(scene).toBeDisabled();
    await expect(scene).toHaveAttribute('title', 'Scene Ignore — Needs firmware ≥ 5.03');
    await scene.click({ force: true });
    const bm = page.locator('[data-be-bypass-mode]');
    await expect(bm).toBeEnabled();
    await bm.click();
    await page.getByRole('menu', { name: 'Bypass mode' }).locator('.be-bm-1').click();
    await expect.poll(() => mock.enumWrites).toEqual([{ pid: BYPASS_MODE_PID, value: 1 }]); // the forced click wrote nothing
  });

  test('a write the device does not take: the header and the board go back, one toast', async ({ page }) => {
    const mock = await bootBlockEditorMock(page, { channel: 'A' });
    await openAmpEditor(page);
    await placeOnBoard(page, 'Preamp', [`e${SCENE_IGNORE_PID}`, `e${BYPASS_MODE_PID}`]);
    const scene = page.locator('[data-be-scene]');
    mock.failNextEnumWrite = SCENE_IGNORE_PID;
    await scene.click();
    await expect.poll(() => mock.enumWrites).toEqual([{ pid: SCENE_IGNORE_PID, value: 1 }]);
    await expect(scene).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.toast')).toHaveText('Scene Ignore: the device did not take the change');
    await gotoPage(page, 'Preamp');
    await expect(tile(page, `e${SCENE_IGNORE_PID}`).locator('button[aria-pressed]')).toHaveAttribute('aria-pressed', 'false');
    // the board's select on the same path: back to Thru, the header too
    mock.failNextEnumWrite = BYPASS_MODE_PID;
    await tile(page, `e${BYPASS_MODE_PID}`).locator('.be-field').click();
    await page.locator('[data-be-select-menu] [data-be-option="Mute Out"]').click();
    await expect.poll(() => mock.enumWrites.at(-1)).toEqual({ pid: BYPASS_MODE_PID, value: 2 });
    await expect(tile(page, `e${BYPASS_MODE_PID}`).locator('.be-field')).toContainText('Thru');
    await expect(page.locator('[data-be-bypass-mode]')).toHaveText(/Bypass: Thru/);
    // (the dropped undo step is covered by editor.blockState.runes.test.ts)
  });

  test('a channel switch keeps the last state on show while the block is re-read: disabled, nothing written, no width jump', async ({ page }) => {
    const mock = await bootBlockEditorMock(page, { channel: 'A' });
    await openAmpEditor(page);
    const scene = page.locator('[data-be-scene]');
    const bm = page.locator('[data-be-bypass-mode]');
    await scene.click();
    await bm.click();
    await page.getByRole('menu', { name: 'Bypass mode' }).locator('.be-bm-2').click();
    await expect(bm).toHaveText(/Bypass: Mute Out/);
    const width = (await bm.boundingBox())!.width;
    // hold the next block read
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    await page.route(`**/api/preset/blocks/*/params`, async (route) => {
      await held;
      await route.fallback();
    });
    await page.locator('[data-be-channel-toggle]').click();
    await page.locator('[data-be-channel="B"]').click();
    await expect(scene).toHaveAttribute('title', 'Scene Ignore — Reading the block…');
    await expect(scene).toBeDisabled();
    await expect(scene).toHaveAttribute('aria-pressed', 'true'); // the last state stays
    await expect(bm).toBeDisabled();
    await expect(bm).toHaveText(/Bypass: Mute Out/);
    await expect(bm.locator('[data-be-bypass-muted]')).toBeVisible();
    expect(Math.abs((await bm.boundingBox())!.width - width)).toBeLessThan(1);
    const before = mock.enumWrites.length;
    await scene.click({ force: true });
    await bm.click({ force: true });
    await expect(page.getByRole('menu', { name: 'Bypass mode' })).toHaveCount(0);
    release();
    await expect(scene).toBeEnabled();
    await expect(scene).toHaveAttribute('title', /channel B/);
    expect(mock.enumWrites.length).toBe(before); // the forced clicks wrote nothing
  });

  for (const target of [470, 500, 540]) {
    test(`a ${target} px editor with "Mute FX Out": chip · state · ⋯ stay on one row`, async ({ page }) => {
      // phone-width workbench: the header is the window's width less a fixed margin; aim it at `target`
      await page.setViewportSize({ width: target + 40, height: 844 });
      const mock = await bootBlockEditorMock(page, { channel: 'A' });
      await page.locator('[data-idx="0,0"].cell.block').click({ position: { x: 6, y: 6 } });
      const head = page.locator('[data-be-head]');
      await expect(head).toBeVisible();
      const margin = 40 + target - (await head.evaluate((el) => el.clientWidth));
      await page.setViewportSize({ width: target + margin, height: 844 });
      await expect.poll(() => head.evaluate((el) => el.clientWidth)).toBe(target);
      // touch targets, no ✕: below 538 px a readable chip, "Bypassed | Mute FX Out ▾ | Ignore" and ⋯ would not
      // share row one, so the control is in ⋯ at 470 and 500 and in the header at 540 (headerModel `bypassModeInMenu`)
      const inHeader = target >= 538;
      await expect.poll(() => page.locator('[data-be-bypass-mode]').count()).toBe(inHeader ? 1 : 0);
      if (inHeader) {
        await page.locator('[data-be-bypass-mode]').click();
        await page.getByRole('menu', { name: 'Bypass mode' }).locator('.be-bm-1').click();
        await expect(page.locator('[data-be-bypass-mode]')).toHaveText(/Mute FX Out/);
      } else {
        const menu = await openMore(page);
        await menu.locator('.be-mi-bypass-mode').click();
        await menu.locator('.be-bm-1').click();
        await expect(menu).toHaveCount(0);
      }
      await expect.poll(() => mock.enumWrites.at(-1)).toEqual({ pid: BYPASS_MODE_PID, value: 1 });
      await page.locator('[data-be-engaged]').click(); // "Bypassed": the widest Engaged label
      await expect(page.locator('[data-be-engaged]')).toHaveText(/Bypassed|Byp/);
      const top = async (sel: string) => (await page.locator(sel).first().boundingBox())!.y;
      expect(Math.abs((await top('[data-be-chip]')) - (await top('[data-be-engaged]')))).toBeLessThan(8);
      expect(Math.abs((await top('[data-be-engaged]')) - (await top('[data-be-more]')))).toBeLessThan(8);
      expect(Math.abs((await top('[data-be-scene]')) - (await top('[data-be-more]')))).toBeLessThan(8);
      expect(await head.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      // and the chip keeps a readable type name. At 540 the bypass segment is also in the header, so the
      // joined search · state · ⋯ group leaves the chip ~146 px instead of the ~160 px it had apart.
      expect((await page.locator('[data-be-chip]').boundingBox())!.width).toBeGreaterThanOrEqual(inHeader ? 140 : 160);
    });
  }

  test('phone 390 px: chip · Engaged | Ignore · ⋯ on one row, 40 px targets; Bypass mode is a ⋯ submenu', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const mock = await bootBlockEditorMock(page, { channel: 'A' });
    await page.locator('[data-idx="0,0"].cell.block').click({ position: { x: 6, y: 6 } });
    await expect(page.locator('[data-be-board]')).toBeVisible();
    const head = page.locator('[data-be-head]');
    // fits: nothing scrolls sideways
    expect(await head.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await expect(page.locator('[data-be-bypass-mode]')).toHaveCount(0);
    const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!;
    for (const sel of ['[data-be-engaged]', '[data-be-scene]', '[data-be-more]', '[data-be-channel-toggle]']) {
      const b = await box(sel);
      expect(Math.min(b.width, b.height), sel).toBeGreaterThanOrEqual(40);
      expect(b.x + b.width, sel).toBeLessThanOrEqual(390);
    }
    const top = async (sel: string) => (await box(sel)).y;
    expect(Math.abs((await top('[data-be-scene]')) - (await top('[data-be-more]')))).toBeLessThan(8);
    expect(Math.abs((await top('[data-be-engaged]')) - (await top('[data-be-chip]')))).toBeLessThan(8);
    // Scene Ignore toggles here too
    await page.locator('[data-be-scene]').click();
    await expect.poll(() => mock.enumWrites).toEqual([{ pid: SCENE_IGNORE_PID, value: 1 }]);
    // Bypass mode: ⋯ → Bypass mode ▸ → a mode
    let menu = await openMore(page);
    const row = menu.locator('.be-mi-bypass-mode');
    await expect(row).toContainText('Thru');
    const rb = (await row.boundingBox())!;
    expect(rb.height).toBeGreaterThanOrEqual(40);
    await row.click();
    await menu.locator('.be-bm-2').click();
    await expect(menu).toHaveCount(0);
    await expect.poll(() => mock.enumWrites.at(-1)).toEqual({ pid: BYPASS_MODE_PID, value: 2 });
    menu = await openMore(page);
    await expect(menu.locator('.be-mi-bypass-mode')).toContainText('Mute Out');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  });

  test('Navigation Top / Side via ⋯ is kept after a reload; the side list has no heading and no counts', async ({ page }) => {
    await bootBlockEditorMock(page);
    await openAmpEditor(page);
    const menu = await openMore(page);
    await expect(menu.locator('.be-mi-nav-top')).toHaveAttribute('aria-checked', 'true');
    await expect(menu.locator('.be-mi-nav-side')).toHaveAttribute('aria-checked', 'false');
    await menu.locator('.be-mi-nav-side').click();
    await expect(menu).toHaveCount(0);

    await expect(board(page)).toHaveAttribute('data-nav', 'side');
    const list = page.locator('[data-be-pagenav="list"]');
    await expect(list).toBeVisible();
    await expect(page.locator('[data-be-pagenav="tabs"]')).toHaveCount(0);
    const names = ['Authentic', 'Preamp', 'Power Amp', 'EQ', 'Dynamics', 'Advanced'];
    await expect(list.locator('[data-be-tab]')).toHaveText(names);
    expect((await list.innerText()).split('\n').map((t) => t.trim()).filter(Boolean)).toEqual(names);
    // the list sits left of the board
    const lb = (await list.boundingBox())!;
    const bb = (await board(page).boundingBox())!;
    expect(lb.x + lb.width).toBeLessThanOrEqual(bb.x + 1);
    // a list click scrolls the stack to its page
    await list.locator('[data-be-tab="Dynamics"]').click();
    await expect(page.locator('section[data-be-page="Dynamics"]')).toBeInViewport({ ratio: 0.9 });
    await expect(list.locator('[data-be-tab="Dynamics"]')).toHaveAttribute('data-active', 'true');

    await page.reload();
    await expect(page.locator('[data-idx="0,0"].cell.block')).toBeVisible();
    await openAmpEditor(page);
    await expect(board(page)).toHaveAttribute('data-nav', 'side');
    const again = await openMore(page);
    await expect(again.locator('.be-mi-nav-side')).toHaveAttribute('aria-checked', 'true');
    await again.locator('.be-mi-nav-top').click();
    await expect(board(page)).toHaveAttribute('data-nav', 'top');
    await expect(page.locator('[data-be-pagenav="tabs"] [data-be-tab]')).toHaveCount(6);
  });

  test('layout profiles via ⋯: reset this page, new copy, switch, delete', async ({ page }) => {
    await bootBlockEditorMock(page);
    await openAmpEditor(page);
    expect(await checkedProfile(page)).toBe('Default');

    // a change on the first page, then "Reset this page" brings it back
    await removeInArrange(page, 'k0');
    await expect(dot(page)).toBeVisible();
    await pickMore(page, 'reset-page', { confirm: true });
    await expect(page.locator('section[data-be-page="Authentic"] [data-be-key="k0"]')).toBeVisible();
    await expect(dot(page)).toHaveCount(0);

    // a new copy becomes the active profile, with the same board
    await pickMore(page, 'new-copy');
    expect(await checkedProfile(page)).toBe('Layout 1');
    await expect(page.locator('[data-be-tab]')).toHaveCount(6);

    // switch to Blank and back
    await pickProfile(page, 'Blank');
    await expect(page.locator('[data-be-empty]')).toContainText('This page is empty.');
    await expect(page.locator('[data-be-tab]')).toHaveText(['Page 1']);
    await pickProfile(page, 'Layout 1');
    await expect(page.locator('[data-be-tab="Authentic"]')).toBeVisible();

    // the copy can be deleted (inline confirm); the built-ins cannot
    const menu = await openMore(page);
    await expect(menu.locator('.be-mi-delete-copy')).toContainText('Layout 1');
    await menu.locator('.be-mi-delete-copy').click();
    await menu.locator('[data-menu-confirm]').click();
    await expect(menu).toHaveCount(0);
    expect(await checkedProfile(page)).toBe('Default');
    const after = await openMore(page);
    await expect(profileRow(after, 'Layout 1')).toHaveCount(0);
    await expect(after.locator('.be-mi-delete-copy')).toHaveCount(0);
  });

  test('the amber dot shows a changed layout and goes away after "Reset to device layout"', async ({ page }) => {
    await bootBlockEditorMock(page);
    await openAmpEditor(page);
    await expect(page.locator('[data-be-more]')).toHaveAttribute('data-custom', 'false');
    let menu = await openMore(page);
    await expect(menu.locator('.be-mi-layout-head')).toHaveText(/Layout · Default/);
    await expect(menu.locator('.be-mi-reset-all')).toBeDisabled();
    await page.keyboard.press('Escape');

    await removeInArrange(page, 'k0');
    await expect(dot(page)).toBeVisible();
    await expect(page.locator('[data-be-more]')).toHaveAttribute('data-custom', 'true');
    menu = await openMore(page);
    await expect(menu.locator('.be-mi-layout-head')).toHaveText(/Layout · Custom/);
    await page.keyboard.press('Escape');
    // still custom after a reload
    await page.reload();
    await expect(page.locator('[data-idx="0,0"].cell.block')).toBeVisible();
    await page.locator('[data-idx="0,0"].cell.block').click();
    await expect(board(page)).toBeVisible();
    await expect(dot(page)).toBeVisible();

    await pickMore(page, 'reset-all', { confirm: true });
    await expect(dot(page)).toHaveCount(0);
    await expect(page.locator('section[data-be-page="Authentic"] [data-be-key="k0"]')).toBeVisible();
    await page.reload();
    await expect(page.locator('[data-idx="0,0"].cell.block')).toBeVisible();
    await openAmpEditor(page);
    await expect(page.locator('[data-be-more]')).toHaveAttribute('data-custom', 'false');
  });

  test('"Save as default for Amp" makes the layout the seed: no dot, and "Reset all pages" returns to it', async ({ page }) => {
    await bootBlockEditorMock(page);
    await openAmpEditor(page);
    await removeInArrange(page, 'k0');
    await expect(dot(page)).toBeVisible();
    await pickMore(page, 'save-default');
    await expect(dot(page)).toHaveCount(0);
    const menu = await openMore(page);
    await expect(menu.locator('.be-mi-reset-device')).toBeVisible();
    await expect(menu.locator('.be-mi-forget-default')).toBeVisible();
    // back to the device layout: Drive returns and the layout differs from the saved default
    await menu.locator('.be-mi-reset-device').click();
    await menu.locator('[data-menu-confirm]').click();
    await expect(page.locator('section[data-be-page="Authentic"] [data-be-key="k0"]')).toBeVisible();
    await expect(dot(page)).toBeVisible();
    await pickMore(page, 'reset-all', { confirm: true });
    await expect(page.locator('[data-be-key="k0"]')).toHaveCount(0);
    await expect(dot(page)).toHaveCount(0);
    // forgetting the default: the family tombstone now inherits the device layout (WP10 6b: a reset is
    // inheritance, not a stored board, so it follows the new seed instead of keeping a stale copy)
    await pickMore(page, 'forget-default');
    await expect(page.locator('section[data-be-page="Authentic"] [data-be-key="k0"]')).toBeVisible();
    await expect(dot(page)).toHaveCount(0);
  });

  test('the type chip (and ⋯ "Change type…") opens the model palette', async ({ page }) => {
    await bootBlockEditorMock(page);
    await openAmpEditor(page);
    await page.locator('[data-be-type]').click();
    const search = page.getByPlaceholder('Search types…');
    await expect(search).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(search).toHaveCount(0);
    await pickMore(page, 'change-type');
    await expect(page.getByPlaceholder('Search types…')).toBeVisible();
  });

  test('search: the popover jumps to a control, "Show all" and Enter show the flat results, a search ends Arrange', async ({ page }) => {
    await bootBlockEditorMock(page);
    await openAmpEditor(page);
    await expect(page.locator('section[data-be-page="Dynamics"]')).not.toBeInViewport({ ratio: 0.5 });

    const input = page.locator('[data-be-find-input]');
    await searchButton(page).click();
    const pop = page.locator('[data-be-find]');
    await expect(pop).toBeVisible();
    await expect(input).toBeFocused();
    await input.fill('thresh');
    await expect(pop.locator('[data-be-find-row]')).toHaveCount(1);
    const row = pop.locator('[data-be-find-row="k22"]');
    await expect(row).toContainText('Threshold');
    await expect(row.locator('[data-be-find-page]')).toHaveText(['Dynamics']);
    await row.locator('.be-fmain').click();
    await expect(pop).toHaveCount(0);
    await expect(page.locator('section[data-be-page="Dynamics"]')).toBeInViewport({ ratio: 0.5 });
    await expect(page.locator('[data-be-tab="Dynamics"]')).toHaveAttribute('data-active', 'true');
    await expect(page.locator('section[data-be-page="Dynamics"] [data-be-key="k22"]')).toHaveClass(/flash/);

    // "Show all" → the flat, operable results replace the board
    await searchButton(page).click();
    await expect(pop).toBeVisible();
    await input.fill('a');
    await pop.locator('[data-be-find-all]').click();
    await expect(pop).toHaveCount(0);
    const results = page.locator('[data-be-results]');
    await expect(results).toBeVisible();
    await expect(board(page)).toHaveCount(0);
    await expect(results.locator('[data-be-key="k1"]')).toBeVisible(); // Bass
    await searchButton(page).click();
    await input.fill('treb');
    await expect(results.locator('[data-be-key]')).toHaveCount(1);
    await page.locator('[data-be-results-close]').click();
    await expect(board(page)).toBeVisible();

    // Enter shows the results too; Escape closes the search and restores focus.
    await searchButton(page).click();
    await input.fill('mid');
    await input.press('Enter');
    await expect(page.locator('[data-be-results] [data-be-key="k2"]')).toBeVisible();
    await searchButton(page).click();
    await input.press('Escape');
    await expect(searchButton(page)).toBeFocused();
    await page.locator('[data-be-results-close]').click();
    await expect(board(page)).toBeVisible();

    // a search ends Arrange
    await pickMore(page, 'arrange');
    await expect(page.locator('[data-be-arrange-done]')).toBeVisible();
    await searchButton(page).click();
    await expect(page.locator('[data-be-arrange-done]')).toHaveCount(0);
  });

  test('the header keeps scrolling tabs on one row down to 940 px, then gives them a row', async ({ page }) => {
    await bootBlockEditorMock(page, { channel: 'A' });
    await openAmpEditor(page);
    const head = page.locator('[data-be-head]');
    // the default 1440 px workbench gives the editor more than 1240 px
    expect(await head.evaluate((el) => el.clientWidth)).toBeGreaterThanOrEqual(1240);
    await expect(head).toHaveAttribute('data-be-head-rows', '1');
    const top = async (sel: string) => (await head.locator(sel).first().boundingBox())!.y;
    expect(Math.abs((await top('[data-be-chip]')) - (await top('[data-be-tab]')))).toBeLessThan(12);

    // a narrower window (this flips the workbench to its tablet profile, deliberately: there the default
    // panel is narrower than the one-row width): the tabs and the search move to a second row
    await page.setViewportSize({ width: 850, height: 800 });
    await expect(head).toHaveAttribute('data-be-head-rows', '2');
    expect(await head.evaluate((el) => el.clientWidth)).toBeLessThan(940);
    expect(await top('[data-be-tab]')).toBeGreaterThan((await top('[data-be-chip]')) + 20);
    expect(Math.abs((await top('[data-be-find-toggle]')) - (await top('[data-be-engaged]')))).toBeLessThan(8);
    // chip, state and ⋯ stay on the first row
    expect(Math.abs((await top('[data-be-more]')) - (await top('[data-be-engaged]')))).toBeLessThan(8);
  });

  test('⋯ "Remove block from grid" asks first, then removes the block', async ({ page }) => {
    await bootBlockEditorMock(page);
    await openAmpEditor(page);
    const clears: unknown[] = [];
    page.on('request', (r) => {
      if (r.method() === 'PUT' && r.url().includes('/api/preset/grid/cell')) clears.push(r.postDataJSON());
    });
    const menu = await openMore(page);
    await menu.locator('.be-mi-remove').click();
    await expect(menu.locator('[data-menu-confirm]')).toHaveText(/Remove/);
    await menu.locator('[data-menu-cancel]').click();
    await expect(menu.locator('.be-mi-remove')).toBeVisible();
    await menu.locator('.be-mi-remove').click();
    expect(clears).toEqual([]); // cancel removed nothing
    await menu.locator('[data-menu-confirm]').click();
    await expect.poll(() => clears).toEqual([{ row: 1, col: 1, blockId: 0 }]);
    await expect(page.locator('.toast')).toContainText('Block removed');
  });

  test('the Setup screen keeps page tabs, search and the same ⋯ menu (no block rows)', async ({ page }) => {
    await bootBlockEditorMock(page);
    await page.route('**/api/preset/blocks/1/params', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          block: 'Setup',
          slug: 'global',
          page: 1,
          named: ['Input Level', 'Output Level', 'Tuner Offset', 'Pan'].map((name, id) => ({ id, name, value: 0, norm: 0.5, min: 0, max: 10 })),
          enums: [{ id: 9, name: 'Mode', value: 0, options: [{ value: 0, label: 'A' }, { value: 1, label: 'B' }, { value: 2, label: 'C' }] }],
          type: null
        })
      })
    );
    await clickNav(page, 'setup');
    const screen = page.locator('.vscreen');
    await expect(screen.locator('[data-be-board]')).toBeVisible();
    await expect(screen.locator('[data-be-head]')).toBeVisible();
    await expect(screen.locator('[data-be-chip], [data-be-engaged]')).toHaveCount(0);
    await expect(screen.locator('[data-be-tab]').first()).toBeVisible();
    await expect(screen.locator('[data-be-find-toggle]')).toBeVisible();
    const menu = await openMore(page, screen);
    for (const id of ['arrange', 'nav-side', 'size-m', 'new-copy', 'save-default']) await expect(menu.locator(`.be-mi-${id}`)).toBeVisible();
    await expect(menu.locator('.be-mi-save-default')).toHaveText(/Save as default for Setup/);
    await expect(menu.locator('.be-mi-change-type, .be-mi-remove')).toHaveCount(0);
    await menu.locator('.be-mi-arrange').click();
    await expect(screen.locator('[data-be-arrange-done]')).toBeVisible();
  });
});

/** A short name for the focused header element (Tab order checks). */
async function focusedPart(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el) return '';
    const d = el.dataset;
    if (d.beTab) return 'tab:' + d.beTab;
    for (const k of ['beType', 'beChannelToggle', 'beFindInput', 'beFindToggle', 'beEngaged', 'beBypassMode', 'beScene', 'beMore'] as const) if (k in d) return k;
    return el.tagName.toLowerCase();
  });
}
async function tabWalk(page: Page, from: string, steps: number): Promise<string[]> {
  await page.locator(from).first().focus();
  const out = [await focusedPart(page)];
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press('Tab');
    out.push(await focusedPart(page));
  }
  return out;
}
const TABS = ['Authentic', 'Preamp', 'Power Amp', 'EQ', 'Dynamics', 'Advanced'].map((t) => 'tab:' + t);

test.describe('Block Editor header (slice 3): review fixes', () => {
  test('Escape inside the search popover or the channel letters stays there (the maximized panel stays)', async ({ page }) => {
    await bootBlockEditorMock(page, { channel: 'A' });
    await openAmpEditor(page);
    await page.getByRole('button', { name: 'Maximize Block Editor' }).click();
    const restore = page.getByRole('button', { name: 'Restore Block Editor' });
    await expect(restore).toBeVisible();

    await searchButton(page).click();
    const pop = page.locator('[data-be-find]');
    await expect(pop).toBeVisible();
    await pop.getByRole('button', { name: 'Unused' }).focus();
    await page.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);
    await expect(searchButton(page)).toBeFocused();
    await expect(restore).toBeVisible();
    await expect(page.locator('[data-be-board]')).toBeVisible();

    // the channel letters: Escape folds them, focus back on the letter
    await page.locator('[data-be-channel-toggle]').click();
    await expect(page.locator('[data-be-channel="A"]')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-be-channel]')).toHaveCount(0);
    await expect(page.locator('[data-be-channel-toggle]')).toBeFocused();
    await expect(restore).toBeVisible();
  });

  test('Tab passes through the header without opening the popover or ending Arrange; one row: chip → tabs → search → state → ⋯', async ({ page }) => {
    await bootBlockEditorMock(page, { channel: 'A' });
    await openAmpEditor(page);
    await pickMore(page, 'arrange');
    await expect(page.locator('[data-be-arrange-done]')).toBeVisible();
    // in arrange mode a seventh ＋ tab follows the page tabs
    const walk = await tabWalk(page, '[data-be-type]', 7);
    expect(walk).toEqual(['beType', 'beChannelToggle', TABS[0], 'button', 'beFindToggle', 'beEngaged', 'beBypassMode', 'beScene']);
    await page.keyboard.press('Tab');
    expect(await focusedPart(page)).toBe('beMore');
    await expect(page.locator('[data-be-find]')).toHaveCount(0); // focus alone never opens it
    await expect(page.locator('[data-be-arrange-done]')).toBeVisible(); // …nor ends Arrange
    // Keyboard activation opens the search and focuses the field. ArrowDown enters the results.
    await searchButton(page).press('Enter');
    await expect(page.locator('[data-be-find-input]')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('[data-be-find]')).toBeVisible();
    await expect(page.locator('[data-be-find] .be-fmain').first()).toBeFocused();
    await expect(page.locator('[data-be-arrange-done]')).toHaveCount(0);
    // focus leaving field and popover closes it
    await page.locator('[data-be-engaged]').focus();
    await expect(page.locator('[data-be-find]')).toHaveCount(0);
  });

  test('two rows: Tab walks the joined controls before the active page tab', async ({ page }) => {
    // a narrower window flips the workbench to its tablet profile on purpose: that is where the default
    // Block Editor panel is narrower than the one-row width
    await page.setViewportSize({ width: 850, height: 800 });
    await bootBlockEditorMock(page, { channel: 'A' });
    await openAmpEditor(page);
    await expect(page.locator('[data-be-head]')).toHaveAttribute('data-be-head-rows', '2');
    const walk = await tabWalk(page, '[data-be-type]', 7);
    expect(walk).toEqual(['beType', 'beChannelToggle', 'beFindToggle', 'beEngaged', 'beBypassMode', 'beScene', 'beMore', TABS[0]]);
  });

  test('page tabs and ⋯ Arrange work while the flat results show', async ({ page }) => {
    await bootBlockEditorMock(page);
    await openAmpEditor(page);
    const input = page.locator('[data-be-find-input]');
    await searchButton(page).click();
    await input.fill('a');
    await input.press('Enter');
    await expect(page.locator('[data-be-results]')).toBeVisible();
    await page.locator('[data-be-tab="Dynamics"]').click();
    await expect(page.locator('[data-be-results]')).toHaveCount(0);
    await expect(page.locator('section[data-be-page="Dynamics"]')).toBeInViewport({ ratio: 0.5 });
    await expect(page.locator('[data-be-tab="Dynamics"]')).toHaveAttribute('data-active', 'true');

    await searchButton(page).click();
    await page.locator('[data-be-find-all]').click();
    await expect(page.locator('[data-be-results]')).toBeVisible();
    await pickMore(page, 'arrange');
    await expect(page.locator('[data-be-results]')).toHaveCount(0);
    await expect(page.locator('[data-be-arrange-done]')).toBeVisible();
    await expect(page.locator('[data-be-grid][data-page="Authentic"]')).toHaveAttribute('data-cols', '24');
  });

  test('⚡ in the popover pins the control; the Unused filter carries into "Show all"', async ({ page }) => {
    await bootBlockEditorMock(page);
    await openAmpEditor(page);
    const input = page.locator('[data-be-find-input]');
    await searchButton(page).click();
    await input.fill('bass');
    await page.locator('[data-be-find-row="k1"] [data-be-find-pin]').click();
    await expect(page.locator('.toast')).toContainText('Pinned Bass');
    await expect(page.locator('.custom-panel .be-tile[data-be-view]').filter({ hasText: 'Bass' })).toHaveCount(1);

    // Drive leaves every page, then Unused + Show all lists it - beside the header's own three controls, which
    // are on no page of the default board
    await removeInArrange(page, 'k0');
    // the pinned control adds a panel, so the editor is narrower: search lives behind its toggle then
    if ((await input.count()) === 0) await page.locator('[data-be-find-toggle]').click();
    await input.fill('');
    const pop = page.locator('[data-be-find]');
    await pop.getByRole('button', { name: 'Unused' }).click();
    const unused = ['k0', `e${BYPASS_MODE_PID}`, `e${SCENE_IGNORE_PID}`, 'bypass'];
    await expect(pop.locator('[data-be-find-row]')).toHaveCount(unused.length);
    for (const k of unused) await expect(pop.locator(`[data-be-find-row="${k}"]`)).toHaveCount(1);
    await pop.locator('[data-be-find-all]').click();
    await expect(page.locator('[data-be-results] [data-be-key]')).toHaveCount(unused.length);
    await expect(page.locator('[data-be-results] [data-be-key="k0"]')).toBeVisible();
  });

  test('a cab: one type chip carrying both slot pickers, each opening the picker on its slot', async ({ page }) => {
    await bootBlockEditorMock(page, { extraBlocks: true });
    await page.locator('[data-idx="0,1"].cell.block').click();
    const chip = page.locator('[data-be-chip]');
    await expect(chip).toBeVisible();
    await expect(page.locator('[data-be-board]')).toBeVisible();

    // the type chip is the block's identity: no dropdown, no menu (it is inert for a cab)
    await expect(page.locator('[data-be-cab-menu]')).toHaveCount(0);
    await expect(chip.locator('[data-be-type]')).toHaveAttribute('aria-disabled', 'true');
    await expect(chip.locator('[data-be-type]')).toBeDisabled();
    await expect(page.getByPlaceholder('Search cab IRs…')).toHaveCount(0);

    // ONE element: both slot pickers live inside the chip (no separate slot group) and carry the served
    // names: the slot number, the bank as a caption and the IR name under it
    const slots = chip.locator('[data-be-cab-slot]');
    await expect(slots).toHaveCount(2);
    await expect(page.locator('[data-be-cab-slot]')).toHaveCount(2); // …and there are no others
    await expect(slots.nth(0).locator('[data-be-cab-slot-tag]')).toHaveText('1');
    await expect(slots.nth(1).locator('[data-be-cab-slot-tag]')).toHaveText('2');
    await expect(slots.nth(0).locator('[data-be-cab-bank]')).toHaveText('FACTORY 1');
    await expect(slots.nth(0).locator('[data-be-cab-name]')).toHaveText('4x12 Green');
    await expect(slots.nth(1).locator('[data-be-cab-bank]')).toHaveText('FACTORY 1');
    await expect(slots.nth(1).locator('[data-be-cab-name]')).toHaveText('2x12 Blue');
    await expect(page.locator('[data-be-cab-bank]')).toHaveText(['FACTORY 1', 'FACTORY 1']);
    await expect(page.locator('[data-be-cab-name]')).toHaveText(['4x12 Green', '2x12 Blue']);
    // the chip is the glyph plus the two compact slots: no "CAB" column and no "CAB IR · DYNACAB" caption
    await expect(chip.locator('.be-chip-txt')).toHaveCount(0);
    await expect(chip).not.toContainText('DYNACAB');
    // the names sit inside the chip too (no duplicated summary line in its type text)
    await expect(chip).toContainText('4x12 Green');

    // slot 2 opens the picker on SLOT 2 (the picker's slot segment marks the active column)
    await slots.nth(1).click();
    await expect(page.getByPlaceholder('Search cab IRs…')).toBeVisible();
    await expect(page.locator('.seg.slots button.on')).toHaveText('Slot 2');
    await page.keyboard.press('Escape');
    await expect(page.getByPlaceholder('Search cab IRs…')).toHaveCount(0);

    // slot 1 opens it on slot 1
    await slots.nth(0).click();
    await expect(page.getByPlaceholder('Search cab IRs…')).toBeVisible();
    await expect(page.locator('.seg.slots button.on')).toHaveText('Slot 1');
    await page.keyboard.press('Escape');
    await expect(page.getByPlaceholder('Search cab IRs…')).toHaveCount(0);

    // the ⋯ menu's "Choose cab…" still opens slot 1
    const menu = await openMore(page);
    await expect(menu.locator('.be-mi-change-type')).toHaveText(/Choose cab…/);
    await menu.locator('.be-mi-change-type').click();
    await expect(page.getByPlaceholder('Search cab IRs…')).toBeVisible();
  });
  test('the cab picker reads the USER bank from the device when it is opened, and leaves unused slots out', async ({ page }) => {
    await bootBlockEditorMock(page, { extraBlocks: true });
    await page.locator('[data-idx="0,1"].cell.block').click();
    await page.locator('[data-be-cab-slot]').first().click();
    await expect(page.locator('.rname')).toHaveText(['4x12 Green', '2x12 Blue']);
    await page.getByRole('button', { name: 'USER', exact: true }).click();
    await expect(page.locator('.rname')).toHaveText(['My Cab 57', 'My Cab 421']);
    await expect(page.locator('.rsub')).toHaveText(['USER #1', 'USER #3']); // slot numbers, not list positions
  });
  test('phone cab: both SLOT tags stay inside the one chip; the long slot names are hidden', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await bootBlockEditorMock(page, { extraBlocks: true });
    await page.locator('[data-idx="0,1"].cell.block').click({ position: { x: 6, y: 6 } });
    await expect(page.locator('[data-be-board]')).toBeVisible();
    const head = page.locator('[data-be-head]');
    // no sideways overflow: the two slot buttons are part of the one-row budget
    expect(await head.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await expect(head).toHaveAttribute('data-be-head-rows', '2');

    const chip = page.locator('[data-be-chip]');
    const slots = chip.locator('[data-be-cab-slot]');
    await expect(slots).toHaveCount(2);
    await expect(slots.nth(0).locator('[data-be-cab-slot-tag]')).toHaveText('1');
    await expect(slots.nth(1).locator('[data-be-cab-slot-tag]')).toHaveText('2');
    // below HEADER_NARROW_W the bank / name text is not rendered (numbers only) — no second line, no overflow
    await expect(page.locator('[data-be-cab-name]:visible')).toHaveCount(0);
    await expect(page.locator('[data-be-cab-bank]')).toHaveCount(0);

    // both slot buttons stay inside the chip (one element) and inside the viewport
    const box = (await chip.boundingBox())!;
    for (let i = 0; i < 2; i++) {
      const b = (await slots.nth(i).boundingBox())!;
      expect(Math.abs(b.y + b.height / 2 - (box.y + box.height / 2)), `slot ${i + 1} row`).toBeLessThan(12);
      expect(b.x, `slot ${i + 1} left`).toBeGreaterThanOrEqual(box.x - 1);
      expect(b.x + b.width, `slot ${i + 1} right`).toBeLessThanOrEqual(box.x + box.width + 1);
      expect(b.x + b.width, `slot ${i + 1} viewport`).toBeLessThanOrEqual(390);
    }
    // the identity chip is not merely aria-disabled: it cannot be clicked either
    await expect(page.locator('[data-be-type]')).toBeDisabled();
  });

  test('a 700 px editor: the cab header keeps one row, both SLOT tags visible, no overflow', async ({ page }) => {
    // side navigation has no tabs, so this is the width where a cab used to wrap while a plain block did not
    await page.setViewportSize({ width: 740, height: 900 });
    await bootBlockEditorMock(page, { extraBlocks: true, nav: 'side' });
    await page.locator('[data-idx="0,1"].cell.block').click({ position: { x: 6, y: 6 } });
    const head = page.locator('[data-be-head]');
    await expect(head).toBeVisible();
    // aim the header at 700 px (the workbench width differs by a fixed margin, as in the phone-width cases)
    const margin = 40 + 700 - (await head.evaluate((el) => el.clientWidth));
    await page.setViewportSize({ width: 700 + margin, height: 900 });
    await expect.poll(() => head.evaluate((el) => el.clientWidth)).toBe(700);
    await expect(head).toHaveAttribute('data-be-head-rows', '1');

    const chip = page.locator('[data-be-chip]');
    const slots = chip.locator('[data-be-cab-slot]');
    await expect(slots).toHaveCount(2);
    await expect(slots.nth(0).locator('[data-be-cab-slot-tag]')).toHaveText('1');
    await expect(slots.nth(1).locator('[data-be-cab-slot-tag]')).toHaveText('2');
    // the bank / name text is the elastic part: below the narrow break it is hidden instead of clipped to a letter
    await expect(page.locator('[data-be-cab-name]:visible')).toHaveCount(0);
    await expect(page.locator('[data-be-cab-bank]')).toHaveCount(0);
    expect(await head.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    // a plain 36 px header row (plus its padding), not two wrapped rows
    expect((await head.boundingBox())!.height).toBeLessThan(60);
  });

  test('an 806 px editor: the cab chip shrinks so the state row stays level with it', async ({ page }) => {
    // side navigation has no tabs: 806 px is where a cab chip with both slot names used to push the
    // Engaged / state group onto a visual second row while the header still reported one row
    await page.setViewportSize({ width: 880, height: 900 });
    await bootBlockEditorMock(page, { extraBlocks: true, nav: 'side' });
    await page.locator('[data-idx="0,1"].cell.block').click({ position: { x: 6, y: 6 } });
    const head = page.locator('[data-be-head]');
    await expect(head).toBeVisible();
    // aim the header at 806 px: the workbench width differs by a fixed margin, measured here
    const startW = page.viewportSize()!.width;
    const start = await head.evaluate((el) => el.clientWidth);
    await page.setViewportSize({ width: startW + 806 - start, height: 900 });
    await expect.poll(() => head.evaluate((el) => el.clientWidth)).toBe(806);
    await expect(head).toHaveAttribute('data-be-head-rows', '1');

    // above HEADER_NARROW_W the bank / name text is shown for both slots
    await expect(page.locator('[data-be-cab-name]:visible')).toHaveCount(2);
    // one visual row: the state group's top is the chip's top (a wrapped row would sit below it)
    const chipBox = (await page.locator('[data-be-chip]').boundingBox())!;
    const stateBox = (await page.locator('[data-be-engaged]').boundingBox())!;
    expect(Math.abs(stateBox.y - chipBox.y)).toBeLessThanOrEqual(1);
    expect((await head.boundingBox())!.height).toBeLessThan(70);
  });

  test('a cab on a wide editor: the chip sizes to its content (CH flush) and carries no MODE select', async ({ page }) => {
    // WP10 F2b/F2c. The served cab layout names CABINET_MODE as its variant selector (the real FM3
    // capture); the cab picker sets Legacy / DynaCab, so a second MODE select beside the chip duplicates it.
    // And the chip is content-sized: the old rule grew it to the free room, leaving an empty stretch after
    // "CH B" while every other block's chip ends at its own CH segment.
    const cab = readFileSync(join(fileURLToPath(new URL('../src/lib/blockEditor/source/__fixtures__/', import.meta.url)), 'fm3/cabinet-dynacab-fw12.json'), 'utf8');
    await page.setViewportSize({ width: 1400, height: 900 });
    await bootBlockEditorMock(page, { extraBlocks: true, channel: 'A', sourceFixture: 'fm3/distort-amp-ideal-fw12' });
    // the cab block on channel B with its own served layout (the generic mock's cab serves none)
    await page.route('**/api/preset/blocks', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          { slug: 'Amp', name: 'Amp 1', effectId: 100, row: 0, col: 0, fromRows: [], bypassed: false, channel: 'A' },
          { slug: 'Cab', name: 'Cab 1', effectId: 101, row: 0, col: 1, fromRows: [0], bypassed: false, channel: 'B' }
        ])
      })
    );
    await page.route('**/api/preset/blocks/101/params*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: cab }));
    await page.reload();

    await page.locator('[data-idx="0,1"].cell.block').click();
    const chip = page.locator('[data-be-chip]');
    await expect(chip).toBeVisible();
    const ch = chip.locator('[data-be-channel-toggle]');
    await expect(ch).toContainText('B');
    await expect(chip).toContainText('4x12 Green');
    // F2b: no MODE select (the served layout's variant selector is the cab's own)
    await expect(page.locator('[data-be-variant]')).toHaveCount(0);
    // F2c: the chip ends at its CH segment — no empty stretch inside the rounded box
    const box = (await chip.boundingBox())!;
    const chBox = (await ch.boundingBox())!;
    expect(Math.abs(box.x + box.width - (chBox.x + chBox.width))).toBeLessThanOrEqual(12);

    // …and the CH segment has a plain block's metrics: the amp chip's CH segment is the same width
    await page.locator('[data-idx="0,0"].cell.block').click();
    const ampChip = page.locator('[data-be-chip]');
    await expect(ampChip).toContainText('59 Bassguy Bright');
    const ampChBox = (await ampChip.locator('[data-be-channel-toggle]').boundingBox())!;
    expect(Math.abs(ampChBox.width - chBox.width)).toBeLessThanOrEqual(2);
  });

  test('no parameter pack / a read error: the message shows in the board area, the header stays usable', async ({ page }) => {
    const mock = await bootBlockEditorMock(page, { extraBlocks: true });
    // no pack: the type cannot change and nothing can be bypassed, but ⋯ still removes the block
    await page.locator('[data-idx="0,2"].cell.block').click();
    await expect(page.locator('[data-be-message]')).toContainText('No parameter pack for Mystery');
    await expect(page.locator('[data-be-type]')).toBeDisabled();
    let menu = await openMore(page);
    for (const id of ['arrange', 'size-m', 'new-copy', 'save-default']) await expect(menu.locator(`.be-mi-${id}`)).toBeDisabled();
    await expect(menu.locator('.be-mi-remove')).toBeEnabled();
    await page.keyboard.press('Escape');

    // a read error: the type palette and bypass still work
    await page.locator('[data-idx="0,3"].cell.block').click();
    await expect(page.locator('[data-be-message]')).toContainText("Couldn't read this block.");
    await page.locator('[data-be-engaged]').click();
    await expect.poll(() => mock.bypassByEid[103]).toEqual([true]);
    menu = await openMore(page);
    await expect(menu.locator('.be-mi-change-type')).toBeEnabled();
    await expect(menu.locator('.be-mi-arrange')).toBeDisabled();
    await page.keyboard.press('Escape');
    await page.locator('[data-be-type]').click();
    await expect(page.getByPlaceholder('Search types…')).toBeVisible();
  });

  test('a page the default layout does not have: "Clear this page" says so and asks first', async ({ page }) => {
    await bootBlockEditorMock(page);
    await openAmpEditor(page);
    await pickMore(page, 'arrange');
    await page.getByRole('button', { name: 'Add page' }).first().click();
    await arrangeAdd(page, 'k0'); // Drive onto the new page (library click = first free spot)
    await page.locator('[data-be-arrange-done]').click();
    const menu = await openMore(page);
    const row = menu.locator('.be-mi-reset-page');
    await expect(row).toHaveText(/Clear this page/);
    await row.click();
    await expect(menu.getByText('is not in the device layout — clear it?')).toBeVisible();
    await menu.locator('[data-menu-confirm]').click();
    await expect(menu).toHaveCount(0);
    await expect(page.locator('[data-be-empty]')).toBeVisible();
  });
});
