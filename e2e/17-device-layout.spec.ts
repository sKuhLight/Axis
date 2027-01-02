import { test, expect, type Page, type Route } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { bootCleanWorkbench, regionTabs, seedPinnedControls } from './support/workbench';

// The Block Editor's embedded Grid Map (GridMap.svelte): starts collapsed on a clean boot, and a
// selected top-row block keeps its mini-map outline clear of the scroll edge. Driven against a fully
// MOCKED backend (single Drive block whose params carry a v2 layout) so nothing touches the
// operator's live FM3 on :5056.
//
// NOTE: this file used to also assert the ControlSurface "Default" board (`.boardwrap`/`.rail`,
// column-authored placement, the mixer rail). That component was removed when the Block Editor
// switched to rendering the device's own pixel-exact canvas (DeviceCanvas.svelte); those board
// tests were deleted with it. DeviceCanvas has unit coverage in `src/lib/deviceCanvas.test.ts` but
// no e2e rendering spec yet.

const SHUNT_BASE = 1024;

const CAPS = {
  slotModel: 'grid',
  slotCount: 512,
  grid: { rows: 4, cols: 6 },
  hasScenes: false,
  sceneCount: 0,
  hasChannels: false,
  channelNames: [],
  channelBlocks: [],
  supportsSave: true,
  gridRouting: true,
  gridCursorSelect: false,
  shuntBase: SHUNT_BASE,
  editorLayouts: true
};
const DEVICE = { model: 'FM3', modelByte: '0x11', modelId: 17, apiVersion: 2, capabilities: CAPS, firmware: null, port: 'mock' };
const DETECT = { connected: true, modelId: 17, name: 'FM3', short: 'FM3', gen: 3, supported: true, port: 'mock' };

// One Drive block at row 0, col 0 — the block we select to render the surface.
const GRID = {
  model: 'FM3',
  name: 'MOCK LAYOUT',
  crcValid: true,
  rows: 4,
  cols: 6,
  scenes: [],
  cells: [{ row: 0, col: 0, effectId: 200, name: 'Drive 1', slug: 'Drive', isShunt: false, routeFlag: 0, fromRows: [] }]
};

// Drive block params + a v2 DeviceLayout:
//   row 0: Gain (knob, col 2), Tone (knob, col 0), <spacer>, Gain meter (dropped — no monitor → gap)
//          — authored `placement.col`: Gain is FIRST in the array but the device puts it RIGHT of Tone.
//   row 1: Mode (dropdown → select), Bright (toggle), Level (slider) — no cols, flows as before
//   row 2 + row 3: two consecutive `mixer` rows → the block-level RAIL, rendered right of the page
const knob = (id: number, name: string) => ({ id, name, value: 0, norm: 0.5, min: 0, max: 10 });
const BLOCK_PARAMS = {
  block: 'Drive',
  slug: 'drive',
  page: 12,
  named: [knob(0, 'Gain'), knob(1, 'Tone'), knob(5, 'Level'), knob(7, 'Balance')],
  enums: [
    { id: 4, name: 'Mode', value: 0, options: [{ value: 0, label: 'Fat' }, { value: 1, label: 'Thick' }, { value: 2, label: 'Bright' }] },
    { id: 9, name: 'Bright', value: 0, options: [{ value: 0, label: 'Off' }, { value: 1, label: 'On' }] },
    { id: 10, name: 'Bypass Mode', value: 0, options: [{ value: 0, label: 'Mute' }, { value: 1, label: 'Thru' }, { value: 2, label: 'Mute In' }] }
  ],
  type: { value: 3, name: 'FET Boost' },
  layout: {
    editorName: 'Drive',
    family: 'DRIVE',
    variantName: 'Type',
    variantValue: 'FET Boost',
    pages: [
      {
        name: 'Drive',
        rows: [
          {
            section: 'parameters',
            controls: [
              { label: 'Gain', paramName: 'DRIVE_GAIN', paramId: 0, widget: 'knob', rawWidget: 'knob', placement: { col: 2 } },
              { label: 'Tone', paramName: 'DRIVE_TONE', paramId: 1, widget: 'knob', rawWidget: 'knob', placement: { col: 0 } },
              { label: '', paramName: null, paramId: null, widget: 'spacer', rawWidget: 'spacer', placement: { col: 1 } },
              { label: 'Gain', paramName: 'DRIVE_GAINMON', paramId: 8, widget: 'meter', rawWidget: 'meterGainVert' }
            ]
          },
          {
            section: 'parameters',
            controls: [
              { label: 'Mode', paramName: 'DRIVE_MODE', paramId: 4, widget: 'dropdown', rawWidget: 'dropdown1' },
              { label: 'Bright', paramName: 'DRIVE_BRIGHT', paramId: 9, widget: 'toggle', rawWidget: 'toggle' },
              { label: 'Level', paramName: 'DRIVE_LEVEL', paramId: 5, widget: 'slider', rawWidget: 'slider' }
            ]
          },
          {
            section: 'mixer',
            controls: [{ label: 'Balance', paramName: 'DRIVE_BAL', paramId: 7, widget: 'knob', rawWidget: 'knob' }]
          },
          {
            section: 'mixer',
            controls: [
              { label: 'Bypass Mode', paramName: 'DRIVE_BYPMODE', paramId: 10, widget: 'dropdown', rawWidget: 'dropdown1Tight' },
              { label: 'Bypass', paramName: 'DRIVE_BYP', paramId: 6, widget: 'button', rawWidget: 'btnBypass' }
            ]
          }
        ]
      },
      {
        // Page 2 repeats the rail MINUS the dropdown — exactly how the amp's "Speaker" tab drops Input
        // Select and Bypass Mode. The knobs and the button must not move when this page is selected.
        name: 'Tone',
        rows: [
          {
            section: 'parameters',
            controls: [{ label: 'Tone', paramName: 'DRIVE_TONE', paramId: 1, widget: 'knob', rawWidget: 'knob' }]
          },
          {
            section: 'mixer',
            controls: [
              { label: 'Balance', paramName: 'DRIVE_BAL', paramId: 7, widget: 'knob', rawWidget: 'knob' },
              { label: 'Bypass', paramName: 'DRIVE_BYP', paramId: 6, widget: 'button', rawWidget: 'btnBypass' }
            ]
          }
        ]
      }
    ]
  }
};

async function bootWithLayout(page: Page, blockParams: unknown = BLOCK_PARAMS, speakerCurve?: () => number[]): Promise<void> {
  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

  // Match ONLY real backend calls (`/api/...` right after the origin) — not Vite's
  // module requests for `src/lib/api/*`, which a substring `**/api/**` glob would also
  // catch and answer with JSON, breaking the module graph.
  const isBackend = (url: URL) => url.pathname.startsWith('/api/');
  await page.route(isBackend, async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api/, '');
    if (path === '/device') return json(route, { ...DEVICE, capabilities: { ...CAPS, speakerCurve: !!speakerCurve } });
    if (path === '/preset/speaker-curve' && speakerCurve) return json(route, { points: speakerCurve(), minHz: 20, maxHz: 20000 });
    if (path === '/device/detect') return json(route, DETECT);
    if (path === '/healthz') return json(route, { ok: true, api: { version: 2 }, device: 'FM3' });
    if (path === '/preset/grid') return json(route, GRID);
    if (path === '/preset/blocks') return json(route, []);
    if (path === '/blocks') return json(route, []);
    if (path === '/ports') return json(route, { chosen: null, override: null, profileOverride: null, ports: [] });
    if (/^\/preset\/blocks\/200\/params$/.test(path)) return json(route, blockParams);
    // everything else (meters, monitors, cab, selects…) → benign empty; all boot reads are guarded.
    return json(route, {});
  });
  await page.route('**/api/events', (route) => route.abort());

  // This spec provides its own `/healthz` mock (above, reporting the device online) —
  // opt out of bootCleanWorkbench's default offline-forcing intercept, which would
  // otherwise win (Playwright resolves routes last-registered-first).
  await bootCleanWorkbench(page, { interceptHealthz: false });
  // Confirms the mocked grid/block routes took effect: the Block Editor's own embedded map
  // (GridMap.svelte, always mounted with the Block Editor — no selection or expansion needed).
  await expect(page.locator('.map')).toBeVisible();
}

/**
 * Expand the Block Editor's embedded Grid Map and tap the mocked Drive block (row 0, col 0). Split
 * out from `bootWithLayout()` because the map starts collapsed by default (its own tested behaviour)
 * and cells only render when expanded.
 */
async function selectDriveBlock(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Expand map' }).click();
  await page.locator('.mc.block[data-idx="0,0"]').click();
}

test.describe('Block Editor grid map', () => {
  test('starts the block editor map collapsed on a clean boot', async ({ page }) => {
    await bootWithLayout(page);

    await expect(page.getByRole('button', { name: 'Expand map' })).toBeVisible();
    await expect(page.locator('.map .body')).toHaveCount(0);

    await page.getByRole('button', { name: 'Expand map' }).click();
    await expect(page.locator('.map .body')).toBeVisible();
  });

  test('keeps a top-row selected mini-map block outline clear of the scroll edge', async ({ page }) => {
    await bootWithLayout(page);
    await selectDriveBlock(page);

    const bounds = await page.locator('.map .body').evaluate((body) => {
      const selected = body.querySelector<HTMLElement>('.mc.block.open');
      if (!selected) return null;
      const bodyBox = body.getBoundingClientRect();
      const selectedBox = selected.getBoundingClientRect();
      return { topInset: selectedBox.top - bodyBox.top };
    });

    // The outline extends 2px past the selected cell's scaled box.
    expect(bounds?.topInset).toBeGreaterThanOrEqual(2);
  });
});

// A pinned control must reproduce the control the Block Editor draws — a knob
// stays a knob, a dropdown a dropdown, a toggle a toggle — instead of the generic
// ring the pin used to flatten every control into.
test.describe('Pinned control kinds', () => {
  test('pinned controls render the same bodies as the Block Editor', async ({ page }) => {
    await bootWithLayout(page);
    // Drive block 200: Gain (id 0, knob), Mode (id 4, dropdown), Bright (id 9, toggle).
    await seedPinnedControls(page, [
      { effectId: 200, paramId: 0, block: 'Drive 1', label: 'Gain', color: '#d6543f', view: 'knob' },
      { effectId: 200, paramId: 4, block: 'Drive 1', label: 'Mode', color: '#d6543f', view: 'dropdown' },
      { effectId: 200, paramId: 9, block: 'Drive 1', label: 'Bright', color: '#d6543f', view: 'toggle' }
    ]);
    // Make the bound block the open one so its params/enums hydrate live.
    await selectDriveBlock(page);
    await regionTabs(page, 'right').filter({ hasText: 'Pinned Controls' }).click();

    const panel = page.locator('.custom-panel').first();
    const knob = panel.locator('.axis-widget.param[data-param-view="knob"]');
    const dropdown = panel.locator('.axis-widget.param[data-param-view="dropdown"]');
    const toggle = panel.locator('.axis-widget.param[data-param-view="toggle"]');
    await expect(knob).toHaveCount(1);
    await expect(dropdown).toHaveCount(1);
    await expect(toggle).toHaveCount(1);

    // The Block Editor primitives, not the fallback ring.
    await expect(knob.locator('.knob')).toHaveCount(1);
    await expect(dropdown.locator('.dd-wrap')).toHaveCount(1);
    await expect(toggle.locator('.switch')).toHaveCount(1);
    await expect(knob.locator('.param-ring')).toHaveCount(0);
    await expect(dropdown.locator('.param-ring')).toHaveCount(0);
    await expect(toggle.locator('.param-ring')).toHaveCount(0);
  });
});

// Every frequency-response graph (PEQ, amp, filter, compressor sidechain, …) is one component, so one
// of them stands in for all. The canvas draws it under a scale transform — hence measuring on screen.
test.describe('EQ graph frequency cursor', () => {
  const freq = { id: 20, name: 'Freq 1', value: 0, norm: 0.5, min: 20, max: 20000, log: true, unit: 'Hz' };
  const gain = { id: 21, name: 'Gain 1', value: 0, norm: 0.75, min: -20, max: 20, unit: 'dB' };
  const EQ_PARAMS = {
    ...BLOCK_PARAMS,
    named: [freq, gain],
    enums: [],
    layout: {
      ...BLOCK_PARAMS.layout,
      pages: [
        {
          name: 'EQ',
          rows: [
            { section: 'parameters', controls: [{ label: '', paramName: null, paramId: null, widget: 'graph', rawWidget: 'graph_peq' }] },
            {
              section: 'parameters',
              controls: [
                { label: 'Freq 1', paramName: 'PEQ_FREQ1', paramId: 20, widget: 'knob', rawWidget: 'knob' },
                { label: 'Gain 1', paramName: 'PEQ_GAIN1', paramId: 21, widget: 'knob', rawWidget: 'knob' }
              ]
            }
          ]
        }
      ]
    }
  };

  test('a labelled bar follows the pointer and leaves with it', async ({ page }) => {
    await bootWithLayout(page, EQ_PARAMS);
    await selectDriveBlock(page);
    const graph = page.getByRole('application', { name: 'EQ response' });
    await expect(graph).toBeVisible();
    await graph.scrollIntoViewIfNeeded();
    const bar = graph.locator('line.cursor');
    const label = graph.getByTestId('eq-cursor');
    await expect(bar).toHaveCount(0);

    const box = (await graph.boundingBox())!;
    const y = box.y + box.height * 0.7;
    // 20 Hz – 20 kHz is three decades, so the thirds land on 200 Hz and 2 kHz.
    for (const [at, hz] of [[1 / 3, 200], [2 / 3, 2000]]) {
      const x = box.x + box.width * at;
      await page.mouse.move(x, y);
      await expect(bar).toHaveCount(1);
      const barX = await bar.evaluate((el) => el.getBoundingClientRect().left);
      expect(Math.abs(barX - x)).toBeLessThan(2);
      const [num, unit] = (await label.textContent())!.trim().split(' ');
      const shown = Number(num) * (unit === 'kHz' ? 1000 : 1);
      expect(Math.abs(shown / hz - 1)).toBeLessThan(0.02);
    }

    // At the very edge the label stays inside the plot.
    await page.mouse.move(box.x + box.width - 2, y);
    const lb = (await label.boundingBox())!;
    expect(lb.x + lb.width).toBeLessThanOrEqual(box.x + box.width + 1);
    // …and sits at the top, clear of the grid's own frequency labels along the bottom.
    expect(lb.y + lb.height).toBeLessThan(box.y + box.height / 4);

    await page.mouse.move(box.x + box.width / 2, box.y - 40);
    await expect(bar).toHaveCount(0);
    await expect(label).toHaveCount(0);
  });
});

// Cells clip to the device's own box, so a caption or field that outgrows it is silently cut off.
// Driven by a real amp payload: its pages mix every knob size with one- and two-line captions.
test('no amp control is cut off by its cell', async ({ page }) => {
  await page.setViewportSize({ width: 1900, height: 1200 });
  await bootWithLayout(page, JSON.parse(readFileSync('src/lib/api/fixtures/blockParams/amp.json', 'utf8')));
  await selectDriveBlock(page);
  const tabs = page.locator('.canvas .tab');
  await expect(tabs.filter({ hasText: 'Speaker' })).toBeVisible();
  for (const tab of await tabs.all()) {
    await tab.click();
    await expect(tab).toHaveClass(/\bon\b/);
    const cut = await page.locator('.canvas .cell').evaluateAll((cells) =>
      cells.flatMap((cell) => {
        const box = cell.getBoundingClientRect();
        return [...cell.querySelectorAll('.lbl, .val, .fv, .mlbl, .mval, .field, .box')]
          .filter((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return [el.getBoundingClientRect(), range.getBoundingClientRect()].some(
              (r) => r.top < box.top - 1 || r.bottom > box.bottom + 1
            );
          })
          .map((el) => `${el.className}: ${el.textContent}`);
      })
    );
    expect(cut, `cut off on ${await tab.textContent()}`).toEqual([]);
  }
});

// The amp's Speaker page shows the curve the DEVICE computes, which no parameter on the page describes.
test.describe('amp speaker curve', () => {
  const amp = () => JSON.parse(readFileSync('src/lib/api/fixtures/blockParams/amp.json', 'utf8'));
  const captured = (): number[] => JSON.parse(readFileSync('src/lib/api/fixtures/speakerCurve-fm3.json', 'utf8')).points;
  const openSpeaker = async (page: Page) => {
    await page.setViewportSize({ width: 1900, height: 1200 });
    await selectDriveBlock(page);
    await page.locator('.canvas .tab').filter({ hasText: 'Speaker' }).click();
  };

  test('draws the device curve, and re-reads it after an edit', async ({ page }) => {
    let points = captured();
    await bootWithLayout(page, amp(), () => points);
    await openSpeaker(page);
    const graph = page.getByRole('application', { name: 'Speaker impedance curve' });
    const curve = graph.locator('path.curve');
    await expect(curve).toHaveAttribute('d', /^M/);
    await expect(graph.locator('.node')).toHaveCount(0);

    // Higher on the plot = smaller y. The captured speaker peaks at point 33 and is lowest near point 15.
    const ys = async () => (await curve.getAttribute('d'))!.slice(1).split(' L').map((p) => Number(p.split(',')[1]));
    const before = await ys();
    expect(before).toHaveLength(128);
    expect(before.indexOf(Math.min(...before))).toBe(points.indexOf(Math.max(...points)));

    points = points.map(() => 0);
    await page.locator('.canvas .cell').filter({ hasText: 'LF Res' }).first().locator('.knob').hover();
    await page.mouse.down();
    await page.mouse.move(0, 0, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => new Set(await ys()).size).toBe(1);
  });

  test('falls back to the parameter graph when the device has no curve', async ({ page }) => {
    await bootWithLayout(page, amp(), () => []);
    await openSpeaker(page);
    await expect(page.getByRole('application', { name: 'EQ response' }).locator('.node').first()).toBeVisible();
  });
});
