// The `be2` device slug from the connected unit. The served layouts' provenance (`layout.source.device`) is
// the cross-check: for one device the detect mapping must return the same slug before and after geometry
// is served (the model byte never depends on it).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { BlockParams } from '../types';
import { deviceScopeFromDetect, resolveDeviceScope, type DeviceScope } from './deviceScope';

const FIXTURES = fileURLToPath(new URL('./source/__fixtures__/', import.meta.url));
const load = (rel: string): BlockParams => JSON.parse(readFileSync(join(FIXTURES, rel), 'utf8')) as BlockParams;

const MODELS: readonly [string, number, DeviceScope][] = [
  ['axe-fx-iii/chorus.json', 0x10, 'axe-fx-iii'],
  ['fm3/distort-amp-ideal-fw12.json', 0x11, 'fm3'],
  ['fm9/distort.json', 0x12, 'fm9']
];

describe('deviceScopeFromDetect', () => {
  it('maps the model byte to the served provenance device', () => {
    for (const [file, modelId, scope] of MODELS) {
      const data = load(file);
      expect(data.layout?.source?.device, file).toBe(scope); // cross-check against the served geometry
      expect(deviceScopeFromDetect({ modelId }), file).toBe(scope);
    }
    // AM4 serves no geometry (its layouts are degraded), but its slug must still map
    expect(load('am4/amp.json').layout?.source).toBeUndefined();
    expect(deviceScopeFromDetect({ modelId: 0x15 })).toBe('am4');
  });

  it('falls back to the detect name when no model byte is known, and returns undefined for other units', () => {
    expect(deviceScopeFromDetect({ short: 'FM3' })).toBe('fm3');
    expect(deviceScopeFromDetect({ name: 'Axe-Fx III' })).toBe('axe-fx-iii');
    expect(deviceScopeFromDetect({ name: 'AM4' })).toBe('am4');
    expect(deviceScopeFromDetect({ modelId: 0x0a, short: 'VP4', name: 'VP4' })).toBeUndefined();
    expect(deviceScopeFromDetect({ modelId: 0x03, name: 'Axe-Fx II' })).toBeUndefined();
    expect(deviceScopeFromDetect(null)).toBeUndefined();
    expect(deviceScopeFromDetect({})).toBeUndefined();
  });

  it('returns the same slug with and without geometry (the model byte is the only source)', () => {
    for (const [file, modelId, scope] of MODELS) {
      const withGeometry = load(file).layout!.source!.device;
      expect(deviceScopeFromDetect({ modelId })).toBe(withGeometry);
      expect(deviceScopeFromDetect({ modelId: null, short: scope === 'axe-fx-iii' ? 'Axe-Fx III' : scope.toUpperCase() })).toBe(withGeometry);
    }
  });
});

describe('resolveDeviceScope', () => {
  it('uses the live adopted model byte even when the one-shot detect said "No device"', () => {
    // Axis started before the unit was on: the detect is the disconnected placeholder
    expect(resolveDeviceScope({ liveModelId: 0x11, detected: { connected: false, modelId: -1, name: 'No device', short: 'No device' } })).toBe('fm3');
    // and it wins over a stale detect from the previously attached unit
    expect(resolveDeviceScope({ liveModelId: 0x12, detected: { connected: true, modelId: 0x11, name: 'FM3', short: 'FM3' } })).toBe('fm9');
  });

  it('falls back to a connected detect, then to the served layout source', () => {
    // no adopted model byte yet (the /device pull has not landed): the detect decides
    expect(resolveDeviceScope({ liveModelId: null, detected: { connected: true, modelId: 0x11, name: 'FM3', short: 'FM3' } })).toBe('fm3');
    // a disconnected placeholder is not evidence (its modelId -1 / name "No device")
    expect(resolveDeviceScope({ detected: { connected: false, modelId: -1, name: 'No device', short: 'No device' } })).toBeUndefined();
    // only the served provenance is left
    expect(resolveDeviceScope({ sourceDevice: 'axe-fx-iii' })).toBe('axe-fx-iii');
    expect(resolveDeviceScope({ liveModelId: 0x0a, detected: null, sourceDevice: 'fm9' })).toBe('fm9');
    // a payload with nothing to identify the unit keeps `be1`
    expect(resolveDeviceScope({})).toBeUndefined();
    expect(resolveDeviceScope({ sourceDevice: 'vp4' })).toBeUndefined();
  });

  it('never contradicts the served provenance for one device', () => {
    for (const [file, modelId, scope] of MODELS) {
      const served = load(file).layout?.source?.device;
      expect(resolveDeviceScope({ liveModelId: modelId }), file).toBe(scope);
      // with geometry the provenance agrees with the model byte (the FM3/FM9/Axe-Fx III fixtures serve one)
      if (served) expect(resolveDeviceScope({ sourceDevice: served })).toBe(scope);
    }
  });
});
