import { describe, expect, it } from 'vitest';
import type { DeviceCaps } from '../../types';
import {
  METRONOME_TEMPO_TO_USE,
  applyMetronomePatch,
  metronomeFieldPatch,
  metronomeLevelBounds,
  metronomeParamId,
  metronomeTempoBounds,
  metronomeSupported,
  metronomeWritable,
  revertMetronomePatch,
  type MetronomeWidgetState
} from '../widgets/metronomeWidget';

const caps = (metronome?: { read: boolean; write: boolean }): DeviceCaps => ({ slotModel: 'grid', hasScenes: true, sceneCount: 8, hasChannels: true, channelNames: [], channelBlocks: [], supportsSave: true, metronome });

const STATE: MetronomeWidgetState = {
  enabled: true,
  levels: [
    { paramId: 119, label: 'Output 1', value: -3 },
    { paramId: 120, label: 'Output 2', value: -6 },
    { paramId: 121, label: 'USB / Digital', value: -12 }
  ],
  tempo: 120,
  tempoToUse: 1
};

describe('metronome widget model (M7b)', () => {
  it('gates on the caps: hidden without read, read-only without write', () => {
    expect(metronomeSupported(undefined)).toBe(false);
    expect(metronomeSupported(caps())).toBe(false);
    expect(metronomeSupported(caps({ read: true, write: false }))).toBe(true);
    expect(metronomeWritable(caps({ read: true, write: false }))).toBe(false);
    expect(metronomeWritable(caps({ read: true, write: true }))).toBe(true);
  });

  it('maps the scalar fields and a level row to their patch', () => {
    expect(metronomeFieldPatch(STATE, 'enabled', false)).toEqual({ enabled: false });
    expect(metronomeFieldPatch(STATE, 'tempo', 140)).toEqual({ tempo: 140 });
    expect(metronomeFieldPatch(STATE, 'tempoToUse', 0)).toEqual({ tempoToUse: 0 });
    expect(metronomeFieldPatch(STATE, 'tempoToUse', 1)).toEqual({ tempoToUse: 1 });
    expect(metronomeFieldPatch(STATE, 'level:120', -9)).toEqual({ levels: [{ paramId: 120, value: -9 }] });
    expect(metronomeFieldPatch(STATE, 'level:999', 0)).toBeNull();
  });

  it('exposes the level param id (field -> paramId) and nothing for scalars/unknown rows', () => {
    expect(metronomeParamId(STATE, 'level:121')).toBe(121);
    expect(metronomeParamId(STATE, 'level:999')).toBeNull();
    expect(metronomeParamId(STATE, 'enabled')).toBeNull();
    expect(metronomeParamId(STATE, 'tempoToUse')).toBeNull();
  });

  it('applies an optimistic patch: scalars replace, levels merge by paramId', () => {
    const next = applyMetronomePatch(STATE, { enabled: false, tempo: 140, levels: [{ paramId: 120, value: -9 }] });
    expect(next.enabled).toBe(false);
    expect(next.tempo).toBe(140);
    expect(next.levels.map((l) => l.value)).toEqual([-3, -9, -12]);
    expect(next.tempoToUse).toBe(1); // untouched
    expect(STATE.tempo).toBe(120); // the previous state is not mutated
  });

  it('reverts exactly the fields the patch touched', () => {
    const patch = { tempo: 140, levels: [{ paramId: 119, value: 3 }] };
    const optimistic = applyMetronomePatch(STATE, patch);
    const reverted = revertMetronomePatch(optimistic, STATE, patch);
    expect(reverted.tempo).toBe(120);
    expect(reverted.levels.map((l) => l.value)).toEqual([-3, -6, -12]);
    // a field another edit changed meanwhile is NOT reverted
    const later = { ...optimistic, tempoToUse: 0 };
    expect(revertMetronomePatch(later, STATE, patch).tempoToUse).toBe(0);
  });

  it('uses the served input ranges, falling back for an older server', () => {
    const served: MetronomeWidgetState = {
      ...STATE,
      levels: STATE.levels.map((level) => ({ ...level, min: -30, max: 10 })),
      tempoMin: 40,
      tempoMax: 200
    };
    expect(metronomeLevelBounds(served, 120)).toEqual({ min: -30, max: 10 });
    expect(metronomeTempoBounds(served)).toEqual({ min: 40, max: 200 });
    // older server: no min/max on the rows -> the device-standard fallbacks
    expect(metronomeLevelBounds(STATE, 120)).toEqual({ min: -40, max: 20 });
    expect(metronomeLevelBounds(STATE, 999)).toEqual({ min: -40, max: 20 });
    expect(metronomeTempoBounds(STATE)).toEqual({ min: 24, max: 250 });
  });

  it('labels the tempo-to-use selector for both device ordinals', () => {
    expect(METRONOME_TEMPO_TO_USE).toEqual(['Preset', 'Global']);
  });
});
