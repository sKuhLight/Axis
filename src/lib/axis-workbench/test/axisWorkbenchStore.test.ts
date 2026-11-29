import { describe, expect, it } from 'vitest';
import {
  AXIS_WORKBENCH_CACHE_KEY,
  AXIS_WORKBENCH_CONFIG_DOC,
  axisWorkbenchApplyRemote,
  axisWorkbenchController,
  axisWorkbenchDoc,
  axisWorkbenchRev,
  normalizeAxisWorkbenchDocument
} from '../axisWorkbenchStore.svelte';
import { createAxisWorkbenchDefaultDocument } from '../axisWorkbenchDefaults';
import { workbenchToasts } from '../../workbench/svelte/toasts';

describe('Axis Workbench persistence helpers', () => {
  it('uses the dedicated config document and cache key', () => {
    expect(AXIS_WORKBENCH_CONFIG_DOC).toBe('workbench');
    expect(AXIS_WORKBENCH_CACHE_KEY).toBe('axs.workbench.doc');
  });

  it('falls back to the Axis default document for invalid persisted input', () => {
    const normalized = normalizeAxisWorkbenchDocument(null);
    expect(normalized.metadata?.app).toBe('axis');
    expect(normalized.profiles['axis.profile.desktop']).toBeDefined();
  });

  it('applies remote documents to the singleton controller without dispatching commands', () => {
    const doc = createAxisWorkbenchDefaultDocument();
    doc.metadata = { ...doc.metadata, marker: 'remote' };
    const beforeRev = axisWorkbenchRev();

    axisWorkbenchApplyRemote(doc);

    expect(axisWorkbenchDoc().metadata?.marker).toBe('remote');
    expect(axisWorkbenchController.document.metadata?.marker).toBe('remote');
    expect(axisWorkbenchController.lastResult).toBeNull();
    expect(axisWorkbenchRev()).toBe(beforeRev + 1);
  });

  it('migrates an axis.divider widget into a board divider on load (idempotent)', () => {
    const base = createAxisWorkbenchDefaultDocument();
    base.layouts['axis.layout.default']!.widgets['axis.divider.1'] = {
      id: 'axis.divider.1',
      type: 'axis.divider',
      zone: 'panel:axis.customPanel',
      order: 0,
      size: 'default',
      state: { orientation: 'h', label: 'Lead' }
    };
    const once = normalizeAxisWorkbenchDocument(JSON.parse(JSON.stringify(base)));
    const twice = normalizeAxisWorkbenchDocument(JSON.parse(JSON.stringify(once)));
    const layout = once.layouts['axis.layout.default']!;
    // the widget is gone; the panel's board holds the divider with its label
    expect(layout.widgets['axis.divider.1']).toBeUndefined();
    const panel = layout.panels['axis.customPanel']!;
    const board = panel.state?.board as { boards: Record<string, { id: string; kind?: string; label?: string }[]> };
    expect(board.boards['Page 1']!.find((it) => it.id === 'axis.divider.1')).toMatchObject({ kind: 'hdiv', label: 'Lead' });
    // and a second load changes nothing
    expect(twice).toEqual(once);
  });

  it('migrates an axis.blockFavorite widget into a board action item on load (idempotent)', () => {
    const base = createAxisWorkbenchDefaultDocument();
    base.layouts['axis.layout.default']!.widgets['axis.favorite.1'] = {
      id: 'axis.favorite.1',
      type: 'axis.blockFavorite',
      zone: 'panel:axis.customPanel',
      order: 0,
      size: 'default',
      state: { slug: 'amp', instance: 2, label: 'Amp 2' }
    };
    const once = normalizeAxisWorkbenchDocument(JSON.parse(JSON.stringify(base)));
    const twice = normalizeAxisWorkbenchDocument(JSON.parse(JSON.stringify(once)));
    const layout = once.layouts['axis.layout.default']!;
    expect(layout.widgets['axis.favorite.1']).toBeUndefined();
    const panel = layout.panels['axis.customPanel']!;
    const board = panel.state?.board as { boards: Record<string, { key: string; view?: string }[]> };
    expect(board.boards['Page 1']!.find((it) => it.key === 'samp#2')).toMatchObject({ view: 'action' });
    expect((panel.state?.actions as Record<string, unknown>)['samp#2']).toMatchObject({ slug: 'amp', instance: 2 });
    expect(twice).toEqual(once);
  });

  it('migrates an axis.paramControl widget into a pin item on load (eid fallback, idempotent)', () => {
    const base = createAxisWorkbenchDefaultDocument();
    base.layouts['axis.layout.default']!.widgets['axis.param.100.0'] = {
      id: 'axis.param.100.0',
      type: 'axis.paramControl',
      zone: 'panel:axis.customPanel',
      order: 0,
      size: 'default',
      binding: { kind: 'axis.paramControl', version: 1, target: { effectId: 100, paramId: 0, block: 'Amp 1', param: 'Gain', label: 'Gain' } },
      state: { block: 'Amp 1', label: 'Gain', color: '#d98a2b' }
    };
    const once = normalizeAxisWorkbenchDocument(JSON.parse(JSON.stringify(base)));
    const twice = normalizeAxisWorkbenchDocument(JSON.parse(JSON.stringify(once)));
    const layout = once.layouts['axis.layout.default']!;
    expect(layout.widgets['axis.param.100.0']).toBeUndefined();
    const board = layout.panels['axis.customPanel']!.state?.board as { boards: Record<string, { id: string; key: string; effectId?: number; paramId?: number; view?: string }[]> };
    const item = board.boards['Page 1']!.find((it) => it.id === 'pin:eid:100:0');
    expect(item).toMatchObject({ key: 'keid:100:0', view: 'knob', effectId: 100, paramId: 0 });
    expect(twice).toEqual(once);
    // a second load keeps the pin's identity (and does not re-add the widget)
    expect(twice.layouts['axis.layout.default']!.widgets['axis.param.100.0']).toBeUndefined();
  });

  it('a panel board survives a remote (JSON) round-trip unchanged', () => {
    const base = createAxisWorkbenchDefaultDocument();
    base.layouts['axis.layout.default']!.widgets['axis.param.200.1'] = {
      id: 'axis.param.200.1',
      type: 'axis.paramControl',
      zone: 'panel:axis.customPanel',
      order: 0,
      size: 'default',
      binding: { kind: 'axis.paramControl', version: 1, target: { effectId: 200, paramId: 1, block: 'Drive 1', param: 'Level', label: 'Level' } },
      state: { block: 'Drive 1', label: 'Level' }
    };
    const local = normalizeAxisWorkbenchDocument(JSON.parse(JSON.stringify(base)));
    const board = local.layouts['axis.layout.default']!.panels['axis.customPanel']!.state!.board;
    // the cloud copy is just the same document JSON: what the panel wrote is what comes back
    const remote = normalizeAxisWorkbenchDocument(JSON.parse(JSON.stringify(local)));
    expect(remote.layouts['axis.layout.default']!.panels['axis.customPanel']!.state!.board).toEqual(board);
  });

  it('repairs malformed remote documents before applying them', () => {    axisWorkbenchApplyRemote({ schemaVersion: 1, activeProfileId: 'missing', profiles: {}, layouts: {} });

    expect(axisWorkbenchDoc().metadata?.app).toBe('axis');
    expect(axisWorkbenchController.document.profiles['axis.profile.desktop']).toBeDefined();
  });
});

// NOTE: these describe blocks share the singleton store — they run in file
// order and each block states the revision it leaves behind.
describe('Axis Workbench revision stamping (item 3)', () => {
  it('stamps a monotonic rev + ISO updatedAt on every persisted change', () => {
    const before = axisWorkbenchDoc().rev ?? 0;

    // setDocument with default notify runs the persist path (same as a dispatch).
    axisWorkbenchController.setDocument(createAxisWorkbenchDefaultDocument());
    const first = axisWorkbenchDoc();
    expect(first.rev).toBe(before + 1);
    expect(typeof first.updatedAt).toBe('string');
    expect(Number.isNaN(new Date(first.updatedAt!).getTime())).toBe(false);

    axisWorkbenchController.setDocument(createAxisWorkbenchDefaultDocument());
    expect(axisWorkbenchDoc().rev).toBe(before + 2);
  });

  it('adopts a remote doc whose rev is equal or newer and keeps its rev', () => {
    const currentRev = axisWorkbenchDoc().rev ?? 0;
    const incoming = createAxisWorkbenchDefaultDocument();
    incoming.metadata = { ...incoming.metadata, marker: 'newer-remote' };
    incoming.rev = currentRev + 5;

    const uiBefore = axisWorkbenchRev();
    axisWorkbenchApplyRemote(incoming);

    expect(axisWorkbenchDoc().metadata?.marker).toBe('newer-remote');
    expect(axisWorkbenchDoc().rev).toBe(currentRev + 5);
    expect(axisWorkbenchRev()).toBe(uiBefore + 1);
  });

  it('rejects a stale remote doc (lower rev), keeps the newer one, and toasts', () => {
    const currentRev = axisWorkbenchDoc().rev ?? 0;
    expect(currentRev).toBeGreaterThan(0);
    const keptMarker = axisWorkbenchDoc().metadata?.marker;

    const stale = createAxisWorkbenchDefaultDocument();
    stale.metadata = { ...stale.metadata, marker: 'stale-remote' };
    stale.rev = currentRev - 1;

    let toasts: readonly { text: string; tone: string }[] = [];
    const unsubscribe = workbenchToasts.subscribe((list) => (toasts = list));
    const uiBefore = axisWorkbenchRev();

    axisWorkbenchApplyRemote(stale);

    expect(axisWorkbenchDoc().metadata?.marker).toBe(keptMarker);
    expect(axisWorkbenchDoc().rev).toBe(currentRev);
    expect(axisWorkbenchRev()).toBe(uiBefore);
    expect(toasts.some((toast) => toast.text.includes('Backups') && toast.tone === 'warn')).toBe(true);
    unsubscribe();
  });

  it('treats a remote doc without a rev as revision 0 (never newer)', () => {
    const keptMarker = axisWorkbenchDoc().metadata?.marker;
    const legacy = createAxisWorkbenchDefaultDocument();
    legacy.metadata = { ...legacy.metadata, marker: 'legacy-no-rev' };

    axisWorkbenchApplyRemote(legacy);

    expect(axisWorkbenchDoc().metadata?.marker).toBe(keptMarker);
  });
});
