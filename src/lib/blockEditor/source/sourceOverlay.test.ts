// WP10 Stage 7: the SVG overlay of a source board page — coordinate space, outlines, fills and the
// no-hex rule. Pure, node environment, always runs.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { BlockParams } from '../../types';
import { parseBlockVisuals } from '../../blockVisuals';
import { eqStylesFromVisuals } from '../eqStyles';
import { buildCatalog } from '../catalog';
import { buildSourceBoard } from './sourceBoard';
import { sanitizePageId, sourceOverlaySvg } from './sourceOverlay';

const FIXTURES = fileURLToPath(new URL('./__fixtures__/', import.meta.url));
const load = (rel: string): BlockParams => JSON.parse(readFileSync(join(FIXTURES, rel), 'utf8')) as BlockParams;

/** The block's catalog, built the way `BeSurface.svelte` builds it (the pattern of sourceBoard.test.ts). */
function catalogFor(data: BlockParams) {
  const visuals = parseBlockVisuals(data.visuals) ?? [];
  const eqStyles = eqStylesFromVisuals(visuals, data.named, data.enums);
  return buildCatalog({ layout: data.layout, params: data.named, enums: data.enums, eqViews: eqStyles.map((s) => s.view), visuals });
}

const HEX = /#[0-9a-fA-F]{3,8}\b/;

describe('FM3 AMP — source overlay', () => {
  const data = load('fm3/distort-amp-ideal-fw12.json');
  const result = buildSourceBoard(data.layout, catalogFor(data), {
    blockState: data.blockState,
    paramScope: data.paramScope,
    visuals: parseBlockVisuals(data.visuals),
  });

  it('yields one SVG per board page, with a rect per placed occurrence', () => {
    expect(result.pages.length).toBe(10);
    for (const page of result.pages) {
      const svg = sourceOverlaySvg(result, data.layout, page.name);
      expect(svg, page.name).not.toBeNull();
      expect(svg!.startsWith('<svg'), page.name).toBe(true);
      const placed = result.occurrences.filter((o) => o.page === page.name && o.cls === 'placed');
      const rects = svg!.match(/<rect /g) ?? [];
      expect(rects.length, page.name).toBeGreaterThanOrEqual(placed.length);
    }
  });

  it('draws the Ideal page in the served pixel space', () => {
    const svg = sourceOverlaySvg(result, data.layout, 'Ideal');
    expect(svg).not.toBeNull();
    // The Boost toggle's served rect, verified against the fixture JSON: p.1.0, region parameters,
    // { x: 305, y: 162, w: 83, h: 55 }.
    expect(svg).toContain('x="305" y="162" width="83" height="55"');
    // the mixer boundary at the projection's gx0M is drawn
    expect(svg).toContain('gx0M 19');
  });

  it('holds no hex colour', () => {
    for (const page of result.pages) {
      const svg = sourceOverlaySvg(result, data.layout, page.name);
      expect(svg, page.name).not.toBeNull();
      expect(HEX.test(svg!), page.name).toBe(false);
    }
  });

  it('returns null for a page the board does not have', () => {
    expect(sourceOverlaySvg(result, data.layout, 'No Such Page')).toBeNull();
  });
});

describe('sanitizePageId', () => {
  it('produces a filesystem-safe stem', () => {
    expect(sanitizePageId('Ideal')).toBe('ideal');
    expect(sanitizePageId('Power Amp')).toBe('power-amp');
    expect(sanitizePageId('Pwr Tubes + CF')).toBe('pwr-tubes-cf');
    expect(sanitizePageId('')).toBe('page');
  });
});
