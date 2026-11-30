// WP10 Stage 4b sweep: every served fixture → a source board, with the counts the plan asks for (collisions →
// overflow, extras, mixer-shift, min-size clamp, unresolved geometry, placeholders) and the two invariants the
// brief pins for EVERY generated board:
//
//   - `normalizeBoard(board, keys)` is the identity (the board is already a valid, normalized v2 board);
//   - every item's size is its view's `clampSize` (an Arrange resize cannot grow it afterwards).
//
// Logs a markdown table so the counts can be copied into a session / Plane comment.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { BlockParams } from '../../types';
import { parseBlockVisuals } from '../../blockVisuals';
import { eqStylesFromVisuals } from '../eqStyles';
import { buildCatalog } from '../catalog';
import { BE_SPEC, clampSize, isDivider, normalizeBoard, type BeBoard } from '../boardModel';
import { viewsByKey } from '../catalog';
import type { BeView } from '../boardModel';
import { buildSourceBoard, type OccurrenceClass, type SourceBoardResult } from './sourceBoard';

const FIXTURES = fileURLToPath(new URL('./__fixtures__/', import.meta.url));
const load = (rel: string): BlockParams => JSON.parse(readFileSync(join(FIXTURES, rel), 'utf8')) as BlockParams;

function buildFixture(rel: string, monitors: readonly { role: string }[] = []): { data: BlockParams; result: SourceBoardResult; keys: Set<string>; views: Map<string, readonly BeView[]> } {
  const data = load(rel);
  const visuals = parseBlockVisuals(data.visuals) ?? [];
  const eqStyles = eqStylesFromVisuals(visuals, data.named, data.enums);
  const catalog = buildCatalog({ layout: data.layout, params: data.named, enums: data.enums, eqViews: eqStyles.map((s) => s.view), visuals, monitors });
  const result = buildSourceBoard(data.layout, catalog, { blockState: data.blockState, paramScope: data.paramScope, visuals });
  return { data, result, keys: new Set(catalog.map((c) => c.key)), views: viewsByKey(catalog) };
}

/** The monitor every fixture gets a second, "monitored" build with (F5: the block meter is a Fixed item). */
const MONITOR = [{ role: 'level' }] as const;

const ALL = [
  'fm3/distort-amp-ideal-fw12.json',
  'fm3/distort-amp-eq-alternate-fw12.json',
  'fm3/geq.json',
  'fm3/peq.json',
  'fm3/reverb.json',
  'fm3/delay-variant-fw12.json',
  'fm3/pitch-whammy-fw12.json',
  'fm3/cabinet-legacy-fw12.json',
  'fm3/cabinet-dynacab-fw12.json',
  'fm3/cabinet-align-zoom-fw12.json',
  'fm9/distort.json',
  'fm9/reverb.json',
  'axe-fx-iii/chorus.json',
  'axe-fx-iii/distort.json',
  'am4/amp.json',
];

const CLASSES: readonly OccurrenceClass[] = [
  'placed',
  'fixed',
  'represented',
  'header',
  'hidden',
  'foreign',
  'unbound',
  'unresolved-geometry',
  'duplicate',
  'overflow',
  'decoration',
  'spacer',
  'extras',
];

const count = (result: SourceBoardResult, cls: OccurrenceClass): number => result.occurrences.filter((o) => o.cls === cls).length;
const diag = (result: SourceBoardResult, kind: string): number => result.diagnostics.filter((d) => d.kind === kind).length;

interface Row {
  fixture: string;
  status: string;
  pages: number;
  fixed: number;
  placed: number;
  represented: number;
  header: number;
  hidden: number;
  foreign: number;
  unbound: number;
  unresolved: number;
  overflow: number;
  extras: number;
  placeholders: number;
  mixerShift: number;
  sizeClamp: number;
  sideOverflow: number;
  duplicateKey: number;
}

const rows: Row[] = [];

describe('source board sweep', () => {
  for (const fixture of ALL) {
    describe(fixture, () => {
      const { data, result, keys, views } = buildFixture(fixture);

      it('normalizes to itself (test 15)', () => {
        const norm = normalizeBoard(result.board, keys, { viewsByKey: views });
        expect(norm).toEqual(result.board);
        // the fixed area is normalized in its own cell space: it comes back unchanged too (F1's common keys)
        expect(norm.fixed).toEqual(result.board.fixed);
      });

      it('normalizes to itself with the block meter in the Fixed area (F5)', () => {
        // Same fixture, plus a served monitor: the catalog gains its block-level `meter`, which the source board
        // puts in the Fixed area (or, with no mixer column, in an area of its own). It must normalize to itself.
        const mon = buildFixture(fixture, MONITOR);
        const norm = normalizeBoard(mon.result.board, mon.keys, { viewsByKey: mon.views });
        expect(norm).toEqual(mon.result.board);
        expect(norm.fixed).toEqual(mon.result.board.fixed);
      });

      it('keeps every item inside its view spec and the page', () => {
        for (const page of result.board.pageOrder) {
          for (const it of result.board.boards[page] ?? []) {
            const spec = isDivider(it) ? BE_SPEC[it.kind] : BE_SPEC[it.view];
            if (isDivider(it) && (it.h === 0 || it.w === 0)) continue;
            const size = clampSize(spec, it.w, it.h);
            expect({ w: size.w, h: size.h }, `${page}/${it.id}`).toEqual({ w: it.w, h: it.h });
            expect(it.x).toBeGreaterThanOrEqual(0);
            expect(it.x + it.w).toBeLessThanOrEqual(24);
            expect(it.y).toBeGreaterThanOrEqual(0);
          }
        }
        // the Fixed area is its own cell space: 2..8 cells wide, never narrower than an item
        const fixed = result.board.fixed;
        if (!fixed) return;
        expect(fixed.cols).toBeGreaterThanOrEqual(2);
        expect(fixed.cols).toBeLessThanOrEqual(8);
        for (const it of fixed.items) {
          const spec = isDivider(it) ? BE_SPEC[it.kind] : BE_SPEC[it.view];
          if (!isDivider(it)) {
            const size = clampSize(spec, it.w, it.h);
            expect({ w: size.w, h: size.h }, `fixed/${it.id}`).toEqual({ w: it.w, h: it.h });
          }
          expect(it.x).toBeGreaterThanOrEqual(0);
          expect(it.x + it.w, `fixed/${it.id}`).toBeLessThanOrEqual(fixed.cols);
          expect(it.y).toBeGreaterThanOrEqual(0);
        }
      });

      it('has unique ids and one key per page, and no empty page', () => {
        const ids = new Set<string>();
        for (const page of result.board.pageOrder) {
          const items = result.board.boards[page] ?? [];
          // A board with no usable page at all falls back to one empty page (the AM4 fixture: no geometry,
          // no params): every other page must draw at least one control.
          if (items.length) expect(items.some((it) => 'key' in it), page).toBe(true);
          const pageKeys = new Set<string>();
          for (const it of items) {
            expect(ids.has(it.id), `${page}/${it.id}`).toBe(false);
            ids.add(it.id);
            if (!('key' in it)) continue;
            expect(pageKeys.has(it.key), `${page}/${it.key}`).toBe(false);
            pageKeys.add(it.key);
          }
        }
        const fixedKeys = new Set<string>();
        for (const it of result.board.fixed?.items ?? []) {
          expect(ids.has(it.id), `fixed/${it.id}`).toBe(false);
          ids.add(it.id);
          if (!('key' in it)) continue;
          expect(fixedKeys.has(it.key), `fixed/${it.key}`).toBe(false);
          fixedKeys.add(it.key);
        }
      });

      it('classifies every occurrence and never names a page More', () => {
        for (const o of result.occurrences) expect(CLASSES).toContain(o.cls);
        const hasSourceMore = (data.layout?.pages ?? []).some((p) => /^More\b/.test(p.name));
        if (!hasSourceMore) expect(result.board.pageOrder.filter((n) => /^More\b/.test(n))).toEqual([]);
        // Page 1 / Advanced are the only fallback names a generated board may invent.
        for (const name of result.board.pageOrder) expect(name).not.toBe('');
      });

      it('records its counts', () => {
        rows.push({
          fixture,
          status: result.status,
          pages: result.pages.length,
          fixed: result.board.fixed?.items.length ?? 0,
          placed: count(result, 'placed'),
          represented: count(result, 'represented'),
          header: count(result, 'header'),
          hidden: count(result, 'hidden'),
          foreign: count(result, 'foreign'),
          unbound: count(result, 'unbound'),
          unresolved: count(result, 'unresolved-geometry'),
          overflow: count(result, 'overflow'),
          extras: count(result, 'extras'),
          placeholders: result.placeholders.length,
          mixerShift: diag(result, 'mixer-shift'),
          sizeClamp: diag(result, 'size-clamp'),
          sideOverflow: diag(result, 'side-overflow'),
          duplicateKey: diag(result, 'duplicate-key'),
        });
        expect(true).toBe(true);
      });
    });
  }

  it('asserts zero overflow on the FM3 AMP fixtures', () => {
    for (const fixture of ['fm3/distort-amp-ideal-fw12.json', 'fm3/distort-amp-eq-alternate-fw12.json']) {
      const { result } = buildFixture(fixture);
      expect(count(result, 'overflow'), fixture).toBe(0);
      expect(result.status).toBe('source');
      // F1: the mixer keys common to >= ceil(mixerPages / 2) pages — Level and Balance (10/10 pages) and Input
      // Select (9/10) — are in the Fixed area instead of on each page.
      expect(result.board.fixed?.items.map((it) => ('key' in it ? it.key : '')), fixture).toEqual(['k1', 'k2', 'e21']);
    }
  });

  it('puts the block meter in the Fixed area and on no page (F5)', () => {
    for (const fixture of ALL) {
      const { result } = buildFixture(fixture, MONITOR);
      expect(result.catalog.find((c) => c.key === 'meter'), fixture).toBeDefined();
      if (result.status === 'degraded') {
        // Nothing binds without served geometry: the legacy placer owns the (only) page and puts the meter on it.
        expect(result.board.fixed, fixture).toBeUndefined();
        continue;
      }
      expect(result.catalog.find((c) => c.key === 'meter')?.cls, fixture).toBe('fixed');
      expect(result.board.fixed?.items.some((it) => 'key' in it && it.key === 'meter'), fixture).toBe(true);
      for (const page of result.board.pageOrder) {
        const keys = (result.board.boards[page] ?? []).flatMap((it) => ('key' in it ? [it.key] : []));
        expect(keys, `${fixture}/${page}`).not.toContain('meter');
      }
    }
  });

  it('puts the mixer keys common to half the pages in the Fixed area (F1)', () => {
    // Per fixture, verified against the served mixer rects: a key is common when at least ceil(mixerPages / 2)
    // of the pages that show a placed mixer control place it in the mixer. One-page blocks take their whole
    // mixer (GEQ, Pitch); four-page blocks need 2 (CAB Input Mode e42 is on 2), five-page blocks need 3 (DELAY
    // Spread k14 is on 4), ten-page blocks need 5 (AMP Input Select e21 is on 9). A page without a mixer (PEQ,
    // AM4) has no area. Order = the page each winning cell came from.
    const expected: Record<string, string[] | undefined> = {
      'fm3/distort-amp-ideal-fw12.json': ['k1', 'k2', 'e21'],
      'fm3/distort-amp-eq-alternate-fw12.json': ['k1', 'k2', 'e21'],
      'fm3/geq.json': ['k12', 'k11'],
      'fm3/peq.json': undefined,
      'fm3/reverb.json': ['k18', 'k13', 'k14', 'k15', 'k35', 'e47', 'e52'],
      'fm3/delay-variant-fw12.json': ['k23', 'k0', 'k1', 'k2', 'e86', 'k14'],
      'fm3/pitch-whammy-fw12.json': ['k43', 'k38', 'k39', 'k40', 'k102', 'k57', 'e112'],
      'fm3/cabinet-legacy-fw12.json': ['k28', 'k29', 'e42'],
      'fm3/cabinet-dynacab-fw12.json': ['k28', 'k29', 'e42'],
      'fm3/cabinet-align-zoom-fw12.json': ['k28', 'k29', 'e42'],
      'fm9/distort.json': ['k1', 'k2', 'e25'],
      'fm9/reverb.json': ['k23', 'k0', 'k1', 'k2', 'k39', 'e51', 'e7'],
      'axe-fx-iii/chorus.json': ['k10', 'k11', 'k12', 'k22'],
      'axe-fx-iii/distort.json': ['k21', 'k22', 'e15'],
      'am4/amp.json': undefined,
    };
    const lines: string[] = [];
    for (const fixture of ALL) {
      const { result } = buildFixture(fixture);
      const keys = result.board.fixed?.items.flatMap((it) => ('key' in it ? [it.key] : []));
      expect(keys, fixture).toEqual(expected[fixture]);
      lines.push(`${fixture}: ${keys?.join(', ') ?? '—'}`);
    }
    // eslint-disable-next-line no-console
    console.log(`\n${lines.join('\n')}\n`);
  });

  it('has the expected status per device', () => {
    const am4 = buildFixture('am4/amp.json');
    expect(am4.result.status).toBe('degraded');
    expect(am4.result.pages).toEqual([]);
    for (const fixture of ALL.filter((f) => !f.startsWith('am4/'))) {
      expect(buildFixture(fixture).result.status, fixture).toBe('source');
    }
  });

  it('changes the compile key with the served signatures only', () => {
    const base = buildFixture('fm3/distort-amp-ideal-fw12.json');
    expect(buildFixture('fm3/distort-amp-ideal-fw12.json').result.compileKey).toBe(base.result.compileKey);
    const other = buildFixture('fm3/distort-amp-eq-alternate-fw12.json');
    expect(other.result.compileKey).not.toBe(base.result.compileKey); // a different paramScope revision
    const data = load('fm3/cabinet-align-zoom-fw12.json');
    const catalog = buildCatalog({ layout: data.layout, params: data.named, enums: data.enums });
    const plain = buildSourceBoard(data.layout, catalog, {});
    const visuals = parseBlockVisuals(data.visuals);
    const withVisuals = buildSourceBoard(data.layout, catalog, { visuals });
    expect(withVisuals.compileKey).not.toBe(plain.compileKey);
    expect(buildSourceBoard(data.layout, catalog, { variantSuffix: '|hide:3' }).board.variantSig).toContain('|hide:3');
  });

  it('prints the sweep table', () => {
    const cols: (keyof Row)[] = ['fixture', 'status', 'pages', 'fixed', 'placed', 'represented', 'header', 'hidden', 'foreign', 'unbound', 'unresolved', 'overflow', 'extras', 'placeholders', 'mixerShift', 'sizeClamp', 'sideOverflow', 'duplicateKey'];
    const lines = [`| ${cols.join(' | ')} |`, `|${cols.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${cols.map((c) => r[c]).join(' | ')} |`)];
    // eslint-disable-next-line no-console
    console.log(`\n${lines.join('\n')}\n`);
    expect(rows.length).toBe(ALL.length);
  });

  it('leaves no board item with an unknown catalog key', () => {
    for (const fixture of ALL) {
      const { result, keys } = buildFixture(fixture);
      for (const page of result.board.pageOrder) {
        for (const it of result.board.boards[page] ?? []) if ('key' in it) expect(keys.has(it.key), `${fixture}/${it.key}`).toBe(true);
      }
      for (const it of result.board.fixed?.items ?? []) if ('key' in it) expect(keys.has(it.key), `${fixture}/fixed/${it.key}`).toBe(true);
    }
  });

  it('is pure: a second pass is deep-equal and the layout is untouched', () => {
    const data = load('fm3/reverb.json');
    const catalog = buildCatalog({ layout: data.layout, params: data.named, enums: data.enums });
    const before = JSON.stringify(data.layout);
    const a = buildSourceBoard(data.layout, catalog, { blockState: data.blockState, paramScope: data.paramScope, visuals: parseBlockVisuals(data.visuals) });
    const b = buildSourceBoard(data.layout, catalog, { blockState: data.blockState, paramScope: data.paramScope, visuals: parseBlockVisuals(data.visuals) });
    expect(a).toEqual(b);
    expect(JSON.stringify(data.layout)).toBe(before);
    expect(a.board as BeBoard).toEqual(b.board);
  });
});
