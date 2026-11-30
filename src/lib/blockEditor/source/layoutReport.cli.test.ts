// WP10 Stage 7: the dev-only layout report CLI test. SKIPPED unless AXIS_LAYOUT_REPORT is set, so the normal
// suite never boots a server or reads a device.
//
//   AXIS_LAYOUT_REPORT=fm3/distort-amp-ideal-fw12.json \
//   AXIS_LAYOUT_REPORT_OUT="%TEMP%/axis-layout-report" \
//   npx vitest run src/lib/blockEditor/source/layoutReport.cli.test.ts
//
// AXIS_LAYOUT_REPORT is either a fixture path (absolute, or relative to `__fixtures__/`) or an http(s) URL
// serving the same body (a ForgeFX `/preset/blocks/<eid>/params?geometry=1` response). AXIS_LAYOUT_REPORT_OUT
// defaults to `os.tmpdir()/axis-layout-report`. Writes `report.md` + one `<page>.svg` per board page.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { BlockParams } from '../../types';
import { parseBlockVisuals } from '../../blockVisuals';
import { eqStylesFromVisuals } from '../eqStyles';
import { buildCatalog } from '../catalog';
import { buildSourceBoard, type OccurrenceClass } from './sourceBoard';
import { sourceReport } from './sourceReport';
import { sanitizePageId, sourceOverlaySvg } from './sourceOverlay';
import { parseOccurrenceGeometry } from './sourceGeometry';

const FIXTURES = fileURLToPath(new URL('./__fixtures__/', import.meta.url));
const TARGET = process.env.AXIS_LAYOUT_REPORT;
const OUT = process.env.AXIS_LAYOUT_REPORT_OUT || join(tmpdir(), 'axis-layout-report');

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

/** The fixture body, from disk (relative to `__fixtures__/`) or over http(s). Never called without the env. */
async function load(target: string): Promise<{ data: BlockParams; from: string }> {
  if (/^https?:\/\//i.test(target)) {
    const res = await fetch(target);
    if (!res.ok) throw new Error(`${target} → ${res.status} ${res.statusText}`);
    return { data: (await res.json()) as BlockParams, from: target };
  }
  const path = isAbsolute(target) ? target : join(FIXTURES, target);
  return { data: JSON.parse(readFileSync(path, 'utf8')) as BlockParams, from: path };
}

const catalogFor = (data: BlockParams) => {
  const visuals = parseBlockVisuals(data.visuals) ?? [];
  const eqStyles = eqStylesFromVisuals(visuals, data.named, data.enums);
  return buildCatalog({ layout: data.layout, params: data.named, enums: data.enums, eqViews: eqStyles.map((s) => s.view), visuals });
};

describe.skipIf(!TARGET)('layout report (AXIS_LAYOUT_REPORT)', () => {
  it('writes report.md and one SVG per board page, and every occurrence is classified', async () => {
    const { data, from } = await load(TARGET!);
    const result = buildSourceBoard(data.layout, catalogFor(data), {
      blockState: data.blockState,
      paramScope: data.paramScope,
      visuals: parseBlockVisuals(data.visuals),
    });

    // Every active occurrence of the served layout is classified (unclassified = 0).
    const unclassified = result.occurrences.filter((o) => !CLASSES.includes(o.cls));
    expect(unclassified).toEqual([]);
    const classifiedOids = new Set(result.occurrences.map((o) => o.oid));
    for (const page of data.layout?.pages ?? []) {
      for (const ctl of [...(page.rows ?? []).flatMap((row) => row.controls ?? []), ...(page.pageControls ?? [])]) {
        if (!ctl?.oid || !parseOccurrenceGeometry(ctl.geo)) continue;
        expect(classifiedOids.has(ctl.oid), `${page.name}: ${ctl.oid}`).toBe(true);
      }
    }

    mkdirSync(OUT, { recursive: true });
    writeFileSync(
      join(OUT, 'report.md'),
      sourceReport(result, data.layout, { provenance: 'generated' }).replace(
        /^# Source board/m,
        `<!-- ${from} -->\n# Source board`,
      ),
    );

    let written = 0;
    for (const page of result.pages) {
      const svg = sourceOverlaySvg(result, data.layout, page.name);
      expect(svg, page.name).not.toBeNull();
      writeFileSync(join(OUT, `${sanitizePageId(page.name)}.svg`), svg!);
      written++;
    }
    expect(written).toBe(result.pages.length);

    console.log(`layout report written to ${OUT} (${written} SVG pages, ${result.status}, key ${result.compileKey})`);
  });
});
