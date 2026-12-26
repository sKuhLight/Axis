import { describe, expect, it } from 'vitest';
import {
  buildPresetBrowserOramaIndex,
  presetBrowserOramaDocs,
  presetBrowserOramaTolerance,
  rankPresetBrowserOramaMatches
} from '../presetBrowser/presetBrowserWorkbenchOrama';

// Haystack-shaped docs, mirroring the prepared `entryHaystack` strings the workbench index builds.
const docs = [
  { id: 'dev:1', name: 'studio clean', text: 'studio clean deluxe verb amp' },
  { id: 'dev:2', name: 'hendrix tones', text: 'hendrix tones lead amp 5153' },
  { id: 'dev:3', name: 'ambient wash', text: 'ambient wash reverb plex delay' }
];

describe('Preset Browser Orama search', () => {
  it('returns an empty rank map for a blank term', async () => {
    const db = await buildPresetBrowserOramaIndex(docs);
    expect(await rankPresetBrowserOramaMatches(db, '   ')).toEqual(new Map());
  });

  it('ranks an exact term to its entry', async () => {
    const db = await buildPresetBrowserOramaIndex(docs);
    const rank = await rankPresetBrowserOramaMatches(db, 'ambient');
    expect([...rank.keys()]).toEqual(['dev:3']);
    expect(rank.get('dev:3')).toBe(0);
  });

  it('is typo-tolerant: a one-edit miss still resolves', async () => {
    const db = await buildPresetBrowserOramaIndex(docs);
    const rank = await rankPresetBrowserOramaMatches(db, 'hendrx');
    expect(rank.has('dev:2')).toBe(true);
  });

  it('returns no hits for an unrelated term', async () => {
    const db = await buildPresetBrowserOramaIndex(docs);
    expect((await rankPresetBrowserOramaMatches(db, 'banjo')).size).toBe(0);
  });
});

describe('Preset Browser Orama search scope', () => {
  it('never matches on the entry id: slot numbers near the term are not hits', async () => {
    const db = await buildPresetBrowserOramaIndex([
      { id: 'dev:21', name: '', text: 'brit 800 amp cab' },
      { id: 'dev:80', name: '', text: 'clean amp' },
      { id: 'dev:200', name: '', text: 'deluxe vibrato amp' },
      { id: 'dev:800', name: '', text: 'ambient pad' }
    ]);
    const rank = await rankPresetBrowserOramaMatches(db, '800');
    expect([...rank.keys()]).toEqual(['dev:21']);
  });
});

describe('Preset Browser Orama typo tolerance', () => {
  it('allows one typo only when every word is long and digit-free', () => {
    expect(presetBrowserOramaTolerance('hendrx')).toBe(1);
    expect(presetBrowserOramaTolerance('hendrix plexi')).toBe(1); // "plexi" is 5 chars: still fuzzy-eligible
    expect(presetBrowserOramaTolerance('800')).toBe(0);
    expect(presetBrowserOramaTolerance('lead')).toBe(0);
    expect(presetBrowserOramaTolerance('jcm800')).toBe(0);
    expect(presetBrowserOramaTolerance('hendrx 800')).toBe(0);
  });

  it('a short number matches exactly: "800" no longer hits "80s" or "100"', async () => {
    const db = await buildPresetBrowserOramaIndex([
      { id: 'dev:21', name: '', text: 'brit 800 amp cab' },
      { id: 'dev:266', name: '', text: '80s hrm metal amp' },
      { id: 'dev:81', name: '', text: 'slo 100 rhythm soldano amp' },
      { id: 'dev:7', name: '', text: 'clean 810 amp' }
    ]);
    expect([...(await rankPresetBrowserOramaMatches(db, '800')).keys()]).toEqual(['dev:21']);
  });
});

describe('Preset Browser Orama multi-word search', () => {
  it('requires every word to match (AND), like the substring fallback', async () => {
    const db = await buildPresetBrowserOramaIndex([
      { id: 'dev:5', name: 'marshall clean', text: 'marshall clean brit 800 amp' },
      { id: 'dev:21', name: 'brit 800', text: 'brit 800 amp cab' },
      { id: 'dev:9', name: 'hendrix tones', text: 'hendrix tones plexi amp' }
    ]);
    expect([...(await rankPresetBrowserOramaMatches(db, 'marshall 800')).keys()]).toEqual(['dev:5']);
    expect((await rankPresetBrowserOramaMatches(db, 'marshall plexi')).size).toBe(0);
    expect([...(await rankPresetBrowserOramaMatches(db, 'hendrx plexi')).keys()]).toEqual(['dev:9']);
  });
});

describe('Preset Browser Orama name ranking', () => {
  // Many blocks/models make a long haystack, which BM25 scores low; the boosted name field must win.
  const manyBlocks = ' amp 1 cab 1 drive 1 reverb 1 delay 1 chorus 1 comp 1 wah 1 enhancer 1 peq 1 volume 1 filter 1 tremolo 1';
  it('ranks a preset whose NAME matches above presets that only match via a model', async () => {
    const db = await buildPresetBrowserOramaIndex([
      { id: 'dev:5', name: 'marshall clean', text: 'marshall clean brit 800 amp' },
      { id: 'dev:271', name: 'rich h lead 3 legacy', text: 'rich h lead 3 legacy brit 800 amp cab' },
      { id: 'dev:21', name: 'brit 800', text: 'brit 800' + manyBlocks + manyBlocks }
    ]);
    const rank = await rankPresetBrowserOramaMatches(db, '800');
    expect(rank.get('dev:21')).toBe(0);
    expect(rank.size).toBe(3);
  });

  it('indexes the entry name, lowercased, as its own field', () => {
    const { docs } = presetBrowserOramaDocs(new Map([['dev:21', { hay: 'brit 800 amp', match: { name: 'Brit 800' } }]]));
    expect(docs).toEqual([{ id: 'dev:21', name: 'brit 800', text: 'brit 800 amp' }]);
  });
});

describe('presetBrowserOramaDocs (index rebuild key)', () => {
  const prepared = (names: Record<string, string>) =>
    new Map(
      Object.entries(names).map(
        ([id, hay]) => [id, { hay, match: { name: hay } }] as [string, { hay: string; match: { name: string } }]
      )
    );

  it('changes signature on an in-place rename at the same entry count', () => {
    const before = presetBrowserOramaDocs(prepared({ 'dev:21': 'old name amp', 'dev:22': 'clean amp' }));
    const after = presetBrowserOramaDocs(prepared({ 'dev:21': 'brit 800 amp', 'dev:22': 'clean amp' }));
    expect(after.signature).not.toBe(before.signature);
  });

  it('keeps the signature stable for identical content, so no needless rebuild', () => {
    const a = presetBrowserOramaDocs(prepared({ 'dev:1': 'x amp', 'dev:2': 'y cab' }));
    const b = presetBrowserOramaDocs(prepared({ 'dev:1': 'x amp', 'dev:2': 'y cab' }));
    expect(b.signature).toBe(a.signature);
  });

  it('an index rebuilt from the renamed docs finds the new name and drops the old one', async () => {
    const { docs } = presetBrowserOramaDocs(prepared({ 'dev:21': 'brit 800 amp', 'dev:22': 'clean amp' }));
    const db = await buildPresetBrowserOramaIndex(docs);
    expect((await rankPresetBrowserOramaMatches(db, '800')).has('dev:21')).toBe(true);
    expect((await rankPresetBrowserOramaMatches(db, 'old')).has('dev:21')).toBe(false);
  });
});
