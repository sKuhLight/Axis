import { describe, expect, it } from 'vitest';
import {
  buildPresetBrowserOramaIndex,
  presetBrowserOramaDocs,
  presetBrowserOramaTolerance,
  rankPresetBrowserOramaMatches
} from '../presetBrowser/presetBrowserWorkbenchOrama';

// Haystack-shaped docs, mirroring the prepared `entryHaystack` strings the workbench index builds.
const docs = [
  { id: 'dev:1', text: 'studio clean deluxe verb amp' },
  { id: 'dev:2', text: 'hendrix tones lead amp 5153' },
  { id: 'dev:3', text: 'ambient wash reverb plex delay' }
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
      { id: 'dev:21', text: 'brit 800 amp cab' },
      { id: 'dev:80', text: 'clean amp' },
      { id: 'dev:200', text: 'deluxe vibrato amp' },
      { id: 'dev:800', text: 'ambient pad' }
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
      { id: 'dev:21', text: 'brit 800 amp cab' },
      { id: 'dev:266', text: '80s hrm metal amp' },
      { id: 'dev:81', text: 'slo 100 rhythm soldano amp' },
      { id: 'dev:7', text: 'clean 810 amp' }
    ]);
    expect([...(await rankPresetBrowserOramaMatches(db, '800')).keys()]).toEqual(['dev:21']);
  });
});

describe('presetBrowserOramaDocs (index rebuild key)', () => {
  const prepared = (names: Record<string, string>) =>
    new Map(Object.entries(names).map(([id, hay]) => [id, { hay }] as [string, { hay: string }]));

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
