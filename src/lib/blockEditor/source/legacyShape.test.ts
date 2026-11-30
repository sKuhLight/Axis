// WP10 M1 — the frozen legacy heuristics keep their PRE-WP10 board shapes.
//
// Stage 4b lowered `BE_SPEC.minH` for the source path (knob 2→1, graph 4→2, eq* 3→2). The legacy placer and
// the catalog sizing must NOT follow: `previousSeeds` recognises a stored Default board by its exact shape,
// so a legacy board that changed shape would silently stop matching and every untouched user board would
// show as "Custom" (or be re-seeded). `legacyMinimums.ts` freezes the old minimums; this test pins the result.
//
// The digests were produced ONCE, offline, from the PRE-WP10 tree:
//   git archive 2d02bacdd9c7327f6c1b6ea9c36187deb34f3bd8 | tar -x -C %TEMP%/axis-pre-wp10
//   <copy the current src/lib/blockEditor/source/__fixtures__ into that tree>
//   a scratch vitest there built, for every fixture, `builtInSeed` (source path absent in that tree) and every
//   `previousSeeds`, hashed `boardShape(board)` with sha256 and kept the first 16 hex characters.
// The same inputs are rebuilt here with the source path OFF (`sourceGeometry` absent). Never re-derive the
// pins from this checkout: they are the PRE-WP10 truth.

import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { BlockParams, DeviceLayout } from '../../types';
import { parseBlockVisuals } from '../../blockVisuals';
import { eqStylesFromVisuals } from '../eqStyles';
import { buildCatalog, type BeCtl } from '../catalog';
import { boardShape } from '../boardPersistence';
import { builtInSeed, previousSeeds, type SeedInput } from '../boardSeeds';

const FIXTURES = fileURLToPath(new URL('./__fixtures__/', import.meta.url));
const load = (rel: string): BlockParams => JSON.parse(readFileSync(join(FIXTURES, rel), 'utf8')) as BlockParams;
const digest = (board: Parameters<typeof boardShape>[0]): string =>
  createHash('sha256').update(boardShape(board), 'utf8').digest('hex').slice(0, 16);

/** The seed inputs of one fixture: the layout path (mainParamIds only feeds the curated fallback). */
function inputFor(data: BlockParams): SeedInput {
  const visuals = parseBlockVisuals(data.visuals) ?? [];
  const catalog: BeCtl[] = buildCatalog({
    layout: data.layout as DeviceLayout | undefined,
    params: data.named,
    enums: data.enums,
    eqViews: eqStylesFromVisuals(visuals, data.named, data.enums).map((s) => s.view),
    visuals,
  });
  return {
    layout: data.layout,
    catalog,
    blockState: data.blockState,
    paramScope: data.paramScope,
    mainParamIds: new Set(data.named.flatMap((p) => (p.id == null ? [] : [p.id]))),
  };
}

/** The PRE-WP10 `sha256(boardShape(board))[0..16]` values (see the header for how they were produced). */
const PRE_WP10: Readonly<Record<string, { seed: string; prev: readonly string[] }>> = {
  'am4/amp.json': { seed: 'e6e5d59a32a67ee3', prev: ['682445301c195f98', '37114ae04f142fdc', 'e6e5d59a32a67ee3'] },
  'axe-fx-iii/chorus.json': {
    seed: 'd3fcceadff137305',
    prev: ['b2eaef3862d8bf47', 'e676ee6701b210a3', 'a1d798cd0f2eda77', 'a1d798cd0f2eda77', '6afa27914dafc130', '6afa27914dafc130', '6afa27914dafc130', '95387e2039354491']
  },
  'axe-fx-iii/distort.json': {
    seed: 'd3abefdb0b437f32',
    prev: ['4bfab92df667997b', 'cb51543a70bb86c8', '7d2f7d5242e073bb', '6abe2af3b458c029', '4fff8328071e3146', '4d48569468a3faf2', '286fbeb002698382', '73dee98cd4130703', 'c40ab1f62de8aef2', '62032ee21c24bca2']
  },
  'fm3/cabinet-align-zoom-fw12.json': {
    seed: 'b20e9344d885442a',
    prev: ['43cdc02222a86bfe', 'f87b9a20e1a54ded', 'cbccea28f757b4a5', '4a0d58f23c5fbf7b', 'eadbda890f340285', '63218688724ede83', '6c09bcae30937da1', '652792026c5594cf', '3d47de917703a726']
  },
  'fm3/cabinet-dynacab-fw12.json': {
    seed: '00453113e6e65225',
    prev: ['d815136ddda1a80e', '85632dc549f6fa81', '0743a6fdfbc7b6c6', '0743a6fdfbc7b6c6', '9200eb0b9afa4e0a', 'fcd98f0d66383e45', '11b9ca1dc38b865f', '11b9ca1dc38b865f', 'ec12157f2066de88']
  },
  'fm3/cabinet-legacy-fw12.json': {
    seed: 'b20e9344d885442a',
    prev: ['43cdc02222a86bfe', 'f87b9a20e1a54ded', 'cbccea28f757b4a5', '4a0d58f23c5fbf7b', 'eadbda890f340285', '63218688724ede83', '6c09bcae30937da1', '652792026c5594cf', '3d47de917703a726']
  },
  'fm3/delay-variant-fw12.json': {
    seed: 'f85e083397938c86',
    prev: ['fb26157c7441f3a4', '77ca664dfc9d170f', 'b89864616769f15f', '8c47867f6e3c5a32', '641f16b6c2877d80', '8d964775a2771264', 'ace0a4ab3b17eb7d', '1a86baa33db4d4a6', '552ee624e8fd2851']
  },
  'fm3/distort-amp-eq-alternate-fw12.json': {
    seed: 'e0e483a7fa1ed30b',
    prev: ['3de255a2297bea50', 'ef6afc22004d0a3f', '5eedb8b39dfb4960', '3856a39a9140c9bb', 'e51535a1a4cda0ba', '86d453d91c0f51c3', '6a477ca41c7305f8', '91bd85011413c765', '1acd0f7d5d0ed502', '0df186a18946fb0e']
  },
  'fm3/distort-amp-ideal-fw12.json': {
    seed: 'e0e483a7fa1ed30b',
    prev: ['a98d0fe6f9024175', '3f685da5c5eead53', '31fbbb3357a0cbd5', 'ea7af76bc3046870', '6d37d9d63530cd07', '743dba1dd94b7b97', '31dfd602b7e180e8', '763152a3781396f4', 'b1eaaf28ac21b3dc', '0df186a18946fb0e']
  },
  'fm3/geq.json': {
    seed: '59be8921eec56086',
    prev: ['cc124112d38768b9', 'eda62b3c10b3e5af', 'a0e8b4b601938f73', 'a0e8b4b601938f73', 'd8aea8642596054e', 'd8aea8642596054e', 'd8aea8642596054e', '54541c30cca747ae', '54541c30cca747ae']
  },
  'fm3/peq.json': { seed: '7059691693484d37', prev: ['4d0d6d2eaaf852bd', 'f946f35833023903', '4768672a0f74c8f0', '4768672a0f74c8f0', '210536dfaaab1d5c', '210536dfaaab1d5c'] },
  'fm3/pitch-whammy-fw12.json': { seed: '3f270b6ebd5355fb', prev: ['05351ed742f63cce', '8b741774df0efd04', 'c2b5bc5c0842a1f1', '8c8cbb7c101f6d8f', '3b5f814013a2b95a'] },
  'fm3/reverb.json': {
    seed: '121f8eeb1ac93662',
    prev: ['f6b40b9c13c17bb5', '54e2fd01fa4e80d6', 'e21614e047b670f3', '95279f9aa0eb9a5a', '130037b43fef707b', '3b0ca364b25e50d9', 'aeb76a03d7c5dbbe', '84cead89ea91159c', '25642da82ca59074']
  },
  'fm9/distort.json': {
    seed: '11e3da7efb73d3bc',
    prev: ['f8e83463f7d1658c', '29131f71dc9ef928', '98d58ba46edac7dc', '2db753a9b3a25982', '91f4cc1be99defdb', '9b677bd5786ae0f0', '8f8c5cd5f00db761', '943b178b9dd74d34', '0c23d555f5b5b520', '291566eaad76b23f']
  },
  'fm9/reverb.json': {
    seed: '2dd8339309d17fc1',
    prev: ['bf97ad6a09c9a96e', '189dd3ccfdb336c6', 'a3fcb7b799b9a5dc', 'e3eb01f1a5b0ee8c', '3221a1786495a3bf', 'fefe7b0634df3b64', '8fb2797b0a1f6cf1', 'bbd05c513347d02a', 'd2e0df9c0cdd97dc']
  }
};

describe('the frozen legacy seeds keep their PRE-WP10 shape (M1)', () => {
  for (const [rel, expected] of Object.entries(PRE_WP10)) {
    it(rel, () => {
      const input = inputFor(load(rel));
      // sourceGeometry is absent: the legacy builder, exactly as before WP10 existed
      expect(digest(builtInSeed(input))).toBe(expected.seed);
      expect(previousSeeds(input).map(digest)).toEqual(expected.prev);
    });
  }
});
