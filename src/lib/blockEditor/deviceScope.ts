// The device-scoped persistence slug (`be2` keys): the same four ids the served layout provenance uses.
// Pure and node-tested (deviceScope.test.ts). The live adopted unit's model byte (`GET /device` modelId) is the
// primary source — it is stable before and after the server serves geometry and follows a swapped unit; the
// one-shot detect and the served provenance are fallbacks. An unknown unit returns undefined, which keeps
// today's `be1` persistence.

import type { DeviceLayoutSource } from '../types';

/** The device scope of the `be2` keys: exactly the served provenance's `device` union. */
export type DeviceScope = DeviceLayoutSource['device'];

/** Fractal model byte (`GET /device/detect` `modelId`) → device scope. */
const BY_MODEL: Readonly<Record<number, DeviceScope>> = {
  0x10: 'axe-fx-iii',
  0x11: 'fm3',
  0x12: 'fm9',
  0x15: 'am4'
};

/** Detect `short` / `name` without a model id → device scope (`VP4`, gen-2 and gen-1 units stay unknown). */
const BY_NAME: Readonly<Record<string, DeviceScope>> = {
  FM3: 'fm3',
  FM9: 'fm9',
  AXEFXIII: 'axe-fx-iii',
  AM4: 'am4'
};

const normalise = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Map what the editor knows about the connected unit to a `be2` device scope. Undefined = unknown. */
export function deviceScopeFromDetect(
  detect: { modelId?: number | null; short?: string | null; name?: string | null } | null | undefined
): DeviceScope | undefined {
  if (!detect) return undefined;
  if (detect.modelId != null) {
    const byModel = BY_MODEL[detect.modelId];
    if (byModel) return byModel;
  }
  for (const raw of [detect.short, detect.name]) {
    if (!raw) continue;
    const byName = BY_NAME[normalise(raw)];
    if (byName) return byName;
  }
  return undefined;
}

const SCOPES: readonly DeviceScope[] = ['axe-fx-iii', 'fm3', 'fm9', 'am4'];

/** A served `layout.source.device`, accepted only when it is one of the four scopes. */
const sourceScope = (raw: string | null | undefined): DeviceScope | undefined => {
  const value = raw?.trim() as DeviceScope | undefined;
  return value && SCOPES.includes(value) ? value : undefined;
};

export interface DeviceScopeInput {
  /** The adopted `/device` payload's model byte: the LIVE unit, unlike the one-shot detect below. */
  liveModelId?: number | null;
  /** `editor.detected`: set once at init / port / profile pick, so it can be missing (Axis started before
   *  the unit was on) or stale (the unit was swapped). Used only while it reports a connection. */
  detected?: { connected?: boolean; modelId?: number | null; short?: string | null; name?: string | null } | null;
  /** The served geometry's provenance (`layout.source.device`): the last resort for a payload without a model. */
  sourceDevice?: string | null;
}

/** The device scope of the `be2` keys, resolved from what the editor knows right now: the live adopted model
 *  byte first, then a connected detect, then the served provenance. Undefined = unknown (keeps `be1`). */
export function resolveDeviceScope(input: DeviceScopeInput): DeviceScope | undefined {
  if (input.liveModelId != null) {
    const live = BY_MODEL[input.liveModelId];
    if (live) return live;
  }
  if (input.detected?.connected) {
    const byDetect = deviceScopeFromDetect(input.detected);
    if (byDetect) return byDetect;
  }
  return sourceScope(input.sourceDevice);
}
