/**
 * Metronome widget model (pure): capability gate, field → patch/paramId mapping, the optimistic state a
 * control shows while the write runs, and the per-field revert. The widget only renders + calls these.
 */
import type { DeviceCaps, MetronomePatch, MetronomeValues } from '../../types';

export const AXIS_METRONOME_WIDGET_TYPE = 'axis.metronome';
/** Binding kind of the widget host factory (the only module that talks to the HTTP client). */
export const AXIS_METRONOME_BINDING = 'axis.metronome';
/** GLOBAL metronome tempo source (CONTROLLERS_TEMPOTOUSE enum ordinals 0/1). */
export const METRONOME_TEMPO_TO_USE = ['Preset', 'Global'] as const;

export type MetronomeField = 'enabled' | 'tempo' | 'tempoToUse' | `level:${number}`;
/** Fallbacks for an older server that does not send the served ranges. */
export const METRONOME_LEVEL_FALLBACK = { min: -40, max: 20 } as const;
export const METRONOME_TEMPO_FALLBACK = { min: 24, max: 250 } as const;
export type MetronomeWidgetState = MetronomeValues;

/** The widget renders at all (read is enough to show the state read-only). */
export function metronomeSupported(caps: DeviceCaps | null | undefined): boolean {
  return !!caps?.metronome?.read;
}

/** Controls are enabled only when the server advertises the write side too. */
export function metronomeWritable(caps: DeviceCaps | null | undefined): boolean {
  return !!caps?.metronome?.write;
}

/** The param id a level field addresses, or null for the scalar fields (the server resolves their ids). */
export function metronomeParamId(state: MetronomeWidgetState, field: MetronomeField): number | null {
  if (!field.startsWith('level:')) return null;
  const pid = Number(field.slice('level:'.length));
  return state.levels.some((level) => level.paramId === pid) ? pid : null;
}

/** The patch a single control edit sends (null for an unknown field). */
export function metronomeFieldPatch(state: MetronomeWidgetState, field: MetronomeField, value: number | boolean): MetronomePatch | null {
  switch (field) {
    case 'enabled':
      return { enabled: value === true };
    case 'tempo':
      return { tempo: Number(value) };
    case 'tempoToUse':
      return { tempoToUse: value === 1 || value === true ? 1 : 0 };
    default: {
      const pid = metronomeParamId(state, field);
      return pid == null ? null : { levels: [{ paramId: pid, value: Number(value) }] };
    }
  }
}

/** The dB input bounds of a level: the served range, else the device-standard fallback. */
export function metronomeLevelBounds(state: MetronomeWidgetState, paramId: number): { min: number; max: number } {
  const level = state.levels.find((candidate) => candidate.paramId === paramId);
  return level && level.min != null && level.max != null ? { min: level.min, max: level.max } : METRONOME_LEVEL_FALLBACK;
}

/** The BPM input bounds: the served range, else the fallback. */
export function metronomeTempoBounds(state: MetronomeWidgetState): { min: number; max: number } {
  return state.tempoMin != null && state.tempoMax != null ? { min: state.tempoMin, max: state.tempoMax } : METRONOME_TEMPO_FALLBACK;
}

/** The state a control shows immediately: scalar fields replace, levels merge by paramId. */
export function applyMetronomePatch(state: MetronomeWidgetState, patch: MetronomePatch): MetronomeWidgetState {
  const levels = state.levels.map((level) => {
    const next = patch.levels?.find((candidate) => candidate.paramId === level.paramId);
    return next ? { ...level, value: next.value } : level;
  });
  return {
    enabled: patch.enabled ?? state.enabled,
    levels,
    tempo: patch.tempo ?? state.tempo,
    tempoToUse: patch.tempoToUse ?? state.tempoToUse
  };
}

/** Undo exactly the fields `patch` touched, using `previous` (the pre-edit state). */
export function revertMetronomePatch(current: MetronomeWidgetState, previous: MetronomeWidgetState, patch: MetronomePatch): MetronomeWidgetState {
  const levels = current.levels.map((level) => {
    const touched = patch.levels?.some((candidate) => candidate.paramId === level.paramId);
    if (!touched) return level;
    const old = previous.levels.find((candidate) => candidate.paramId === level.paramId);
    return old ? { ...level, value: old.value } : level;
  });
  return {
    enabled: patch.enabled !== undefined ? previous.enabled : current.enabled,
    levels,
    tempo: patch.tempo !== undefined ? previous.tempo : current.tempo,
    tempoToUse: patch.tempoToUse !== undefined ? previous.tempoToUse : current.tempoToUse
  };
}
