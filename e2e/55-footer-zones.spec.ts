import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  bootCleanWorkbench,
  enterEditMode,
  WORKBENCH_DOC_KEY
} from './support/workbench';

/**
 * WP7 — the footer is three widget zones (left / center / right).
 *
 * Covers the customize-mode footer shape, a widget drag into `bottom.right`
 * that survives a reload, and the upward overflow menu of a bottom zone
 * (a footer menu must never open below the viewport edge).
 */

const widgetEl = (page: Page, kind: string) => page.locator(`[data-widget="axis.widget.${kind}"]`);
const footerZone = (page: Page, zone: string) => page.locator(`.aw-bottombar [data-zone="${zone}"]`);

async function rectOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('no bounding box');
  return box;
}

/** Press on a widget and pull it past the drag threshold (it lifts out of the flow). */
async function startWidgetDrag(page: Page, kind: string): Promise<void> {
  const box = await rectOf(widgetEl(page, kind));
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2 + 4, { steps: 3 });
  await expect(widgetEl(page, kind)).toBeHidden();
}

/**
 * A SHORT release at (x, y): the move and the release are dispatched in one
 * task, so no 350 ms dwell can arm and the drop stays a plain zone insert.
 */
async function shortReleaseAt(page: Page, x: number, y: number): Promise<void> {
  await page.evaluate(({ x, y }) => {
    const fire = (type: 'pointermove' | 'pointerup') =>
      (document.elementFromPoint(x, y) ?? document.body).dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
          pointerId: 1,
          pointerType: 'mouse',
          isPrimary: true,
          button: type === 'pointerup' ? 0 : -1,
          buttons: type === 'pointerup' ? 0 : 1
        })
      );
    fire('pointermove');
    fire('pointerup');
  }, { x, y });
  await page.mouse.up();
}

/** The active layout's persisted widget from localStorage (null until written). */
async function persistedWidget(page: Page, widgetId: string) {
  return page.evaluate(
    ({ key, widgetId }) => {
      const raw = window.localStorage.getItem(key);
      if (!raw) return null;
      const doc = JSON.parse(raw) as {
        activeProfileId: string;
        profiles: Record<string, { layoutId: string }>;
        layouts: Record<string, { widgets: Record<string, { zone?: string; order?: number }> }>;
      };
      const layout = doc.layouts[doc.profiles[doc.activeProfileId].layoutId];
      return layout?.widgets[widgetId] ?? null;
    },
    { key: WORKBENCH_DOC_KEY, widgetId }
  );
}

test.describe('Footer widget zones', () => {
  test('customize mode shows the three footer zones; hint is left, legal is right', async ({ page }) => {
    await bootCleanWorkbench(page);
    await enterEditMode(page);

    await expect(footerZone(page, 'bottom')).toHaveCount(1);
    await expect(footerZone(page, 'bottom.center')).toHaveCount(1);
    await expect(footerZone(page, 'bottom.right')).toHaveCount(1);

    await expect(footerZone(page, 'bottom').locator('[data-widget="axis.widget.hint"]')).toHaveCount(1);
    await expect(footerZone(page, 'bottom.right').locator('[data-widget="axis.widget.legal"]')).toHaveCount(1);
  });

  test('a widget dragged to bottom.right stays there after a reload', async ({ page }) => {
    await bootCleanWorkbench(page);
    await enterEditMode(page);
    await expect(widgetEl(page, 'view')).toHaveCount(1);

    await startWidgetDrag(page, 'view');
    const target = await rectOf(footerZone(page, 'bottom.right'));
    await shortReleaseAt(page, target.x + target.width / 2, target.y + target.height / 2);

    await expect(footerZone(page, 'bottom.right').locator('[data-widget="axis.widget.view"]')).toHaveCount(1);
    // The store writes the doc on a 150 ms debounce; wait for the persisted zone…
    await expect.poll(async () => (await persistedWidget(page, 'axis.widget.view'))?.zone).toBe('bottom.right');
    // …then let any trailing writes drain before reloading.
    await page.waitForTimeout(400);
    await page.reload();
    await page.waitForSelector('.aw-root');

    await expect(footerZone(page, 'bottom.right').locator('[data-widget="axis.widget.view"]')).toHaveCount(1);
    await expect(footerZone(page, 'bottom.right').locator('[data-widget="axis.widget.legal"]')).toHaveCount(1);
  });

  test('a bottom zone overflow menu opens upward and stays inside the viewport', async ({ page }) => {
    await bootCleanWorkbench(page);
    // Let the boot write settle, then crowd bottom.right so the fit sheds into ⋯.
    await page.waitForTimeout(400);
    await page.evaluate(
      ({ key }) => {
        const doc = JSON.parse(window.localStorage.getItem(key) as string) as {
          activeProfileId: string;
          profiles: Record<string, { layoutId: string }>;
          layouts: Record<string, { widgets: Record<string, { id: string; type: string; zone: string; order: number; size?: string }> }>;
        };
        const layout = doc.layouts[doc.profiles[doc.activeProfileId].layoutId];
        const source = layout.widgets['axis.widget.legal'];
        for (let i = 0; i < 40; i += 1) {
          const id = `axis.widget.legal.${i}`;
          layout.widgets[id] = { ...source, id, zone: 'bottom.right', order: (source.order ?? 0) + i + 1 };
        }
        window.localStorage.setItem(key, JSON.stringify(doc));
      },
      { key: WORKBENCH_DOC_KEY }
    );
    await page.reload();
    await page.waitForSelector('.aw-root');

    const zone = footerZone(page, 'bottom.right');
    const chip = zone.locator('.aw-overflow-chip');
    await expect(chip).toBeVisible();
    const chipBox = await rectOf(chip);
    await chip.click();

    const menu = zone.locator('.aw-overflow-menu');
    await expect(menu).toBeVisible();
    const menuBox = await rectOf(menu);
    const viewport = page.viewportSize()!;

    // Opens upward: the whole menu sits above the chip...
    expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(chipBox.y + 1);
    // ...and the viewport clamps it on every side.
    expect(menuBox.y).toBeGreaterThanOrEqual(0);
    expect(menuBox.x).toBeGreaterThanOrEqual(0);
    expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(viewport.width);
    expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(viewport.height);
  });
});
