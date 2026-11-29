import {
  createEmptyDockLayout,
  createDefaultWidgetZoneLayout,
  createWorkbenchId,
  type DockLayout,
  type DockNode,
  type JsonObject,
  type WidgetInstance,
  type WidgetSize,
  type WidgetZoneLayout,
  type WorkbenchLayout
} from '../workbench/core';
import { createAxisWorkbenchPanels } from './axisWorkbenchDefaults';
import { buildAxisSeedPages, createAxisSeedNavigation } from './axisWorkbenchPages';

/**
 * Axis layout presets — the production port of the design shell's `preset(kind)`
 * (`docs/workbench-dc-parity/01-shell.md` §3). Six kinds:
 *
 *   - `default` / `stage` / `studio` / `compact` — user-selectable LAYOUT tabs
 *     in the edit ribbon (applied to the *active* profile, preserving `rightW`).
 *   - `tablet` / `mobile` — seed the tablet / mobile profiles' initial layouts.
 *
 * Each preset composes the *existing* Axis panel roster (`createAxisWorkbenchPanels`)
 * and widget/navigation types (see `axisWorkbenchRegistryManifest.ts`) — presets
 * never introduce new panel/widget types, so validation + the render registry
 * cover them automatically. Node ids are minted through `createWorkbenchId` so a
 * preset applied into a live document can never collide with persisted ids.
 *
 * Design → Axis conventions:
 *   - Zones: `tl→top.left`, `tc→top.center`, `tr→top.right`, `rail→rail`,
 *     `bottom→bottom`, `gridbar→gridbar`, `right→right`, `hidden→hidden`.
 *   - Widget kinds → types: preset→axis.preset, scenes→axis.scenes, view→axis.view,
 *     add→axis.addBlock, tuner→axis.tuner, tempo→axis.tempo, cpu→axis.cpu,
 *     save→axis.save, search→axis.search, history→axis.history, map→axis.gridMap,
 *     undo→axis.undoRedo, account→axis.account, gridmode→axis.gridMode,
 *     blocksize→axis.blockSize.
 *   - Density: design `expanded→default`, `compact→compact`, `mini→mini`.
 */

export const AXIS_LAYOUT_PRESET_KINDS = ['default', 'stage', 'studio', 'compact', 'tablet', 'mobile'] as const;
export type AxisLayoutPresetKind = (typeof AXIS_LAYOUT_PRESET_KINDS)[number];

/** LAYOUT-tab presets (applied to the active profile from the edit ribbon). */
export const AXIS_LAYOUT_TAB_KINDS = ['default', 'stage', 'studio', 'compact'] as const;
export type AxisLayoutTabKind = (typeof AXIS_LAYOUT_TAB_KINDS)[number];

/** PROFILE-seed presets (one per non-desktop profile). */
export const AXIS_PROFILE_SEED_KINDS = ['tablet', 'mobile'] as const;

const PRESET_LABELS: Record<AxisLayoutPresetKind, string> = {
  default: 'Default',
  stage: 'Stage',
  studio: 'Studio',
  compact: 'Compact',
  tablet: 'Tablet',
  mobile: 'Mobile'
};

export const axisLayoutPresetLabel = (kind: AxisLayoutPresetKind): string => PRESET_LABELS[kind] ?? PRESET_LABELS.default;

/** Zone-id map: design zone token → Axis widget-zone id. */
const ZONE: Record<string, string> = {
  tl: 'top.left',
  tc: 'top.center',
  tr: 'top.right',
  rail: 'rail',
  bottom: 'bottom',
  bc: 'bottom.center',
  br: 'bottom.right',
  gridbar: 'gridbar',
  right: 'right',
  left: 'left',
  float: 'floating',
  hidden: 'hidden'
};

/** Widget-kind map: design widget id → Axis widget type. */
const WIDGET_TYPE: Record<string, string> = {
  preset: 'axis.preset',
  scenes: 'axis.scenes',
  view: 'axis.view',
  add: 'axis.addBlock',
  tuner: 'axis.tuner',
  tempo: 'axis.tempo',
  cpu: 'axis.cpu',
  save: 'axis.save',
  search: 'axis.search',
  history: 'axis.history',
  map: 'axis.gridMap',
  undo: 'axis.undoRedo',
  account: 'axis.account',
  meter: 'axis.meterToggle',
  gridmode: 'axis.gridMode',
  blocksize: 'axis.blockSize',
  hint: 'axis.hint',
  legal: 'axis.legal',
  telemetry: 'axis.telemetry',
  metronome: 'axis.metronome',
  quickbuild: 'axis.quickBuild'
};

type Density = 'expanded' | 'compact' | 'mini';

interface PresetWidget {
  zone: string;
  order: number;
  density: Density;
  group: string | null;
}

interface AxisPresetSpec {
  navMode: 'side' | 'bottom';
  contentMode: 'fixed' | 'pages';
  presetMode: 'flyout' | 'page';
  editorMode: 'drawer' | 'floating' | 'right' | 'left';
  rightW: number;
  widgets: Record<string, PresetWidget>;
}

const W = (zone: string, order: number, density: Density = 'expanded', group: string | null = null): PresetWidget => ({
  zone,
  order,
  density,
  group
});

/**
 * The six preset specs, quoted verbatim (kind → keys) from `01-shell.md` §3.
 * Widget keys are the design ids; zones/densities are translated below.
 */
const PRESET_SPECS: Record<AxisLayoutPresetKind, AxisPresetSpec> = {
  default: {
    navMode: 'side',
    contentMode: 'fixed',
    presetMode: 'flyout',
    editorMode: 'drawer',
    rightW: 340,
    widgets: {
      preset: W('tl', 0),
      scenes: W('tl', 1),
      view: W('tr', 0),
      add: W('tr', 1),
      tuner: W('tr', 2, 'expanded', 'status'),
      tempo: W('tr', 3, 'expanded', 'status'),
      cpu: W('tr', 4, 'expanded', 'status'),
      save: W('tr', 5),
      quickbuild: W('tr', 6),
      gridmode: W('gridbar', 0),
      blocksize: W('gridbar', 1),
      // Telemetry monitor (META-17) — capability-gated in the widget; only the default preset seeds it
      // (design keeps the other five presets minimal).
      telemetry: W('gridbar', 2),
      history: W('rail', 0, 'compact'),
      account: W('rail', 1, 'compact'),
      search: W('hidden', 0),
      map: W('hidden', 0),
      undo: W('hidden', 0)
    }
  },
  stage: {
    navMode: 'bottom',
    contentMode: 'pages',
    presetMode: 'page',
    editorMode: 'floating',
    rightW: 340,
    widgets: {
      preset: W('tl', 0),
      tuner: W('tl', 1),
      scenes: W('tc', 0),
      tempo: W('tr', 0),
      save: W('tr', 1),
      quickbuild: W('tr', 2),
      view: W('hidden', 0),
      add: W('hidden', 0),
      cpu: W('hidden', 0),
      search: W('hidden', 0),
      history: W('hidden', 0),
      map: W('hidden', 0),
      undo: W('hidden', 0),
      account: W('hidden', 0)
    }
  },
  studio: {
    navMode: 'side',
    contentMode: 'fixed',
    presetMode: 'flyout',
    editorMode: 'right',
    rightW: 400,
    widgets: {
      preset: W('tl', 0),
      search: W('tl', 1),
      scenes: W('tl', 2),
      view: W('tr', 0),
      add: W('tr', 1),
      cpu: W('tr', 2),
      save: W('tr', 3),
      quickbuild: W('tr', 4),
      gridmode: W('gridbar', 0),
      blocksize: W('gridbar', 1),
      // The studio used to park these in the `right` zone, which is never
      // rendered as a widget bar; they belong in the top-right group.
      tuner: W('tr', 5),
      tempo: W('tr', 6),
      map: W('tr', 7),
      history: W('rail', 0, 'compact'),
      account: W('rail', 1, 'compact'),
      undo: W('hidden', 0)
    }
  },
  compact: {
    navMode: 'side',
    contentMode: 'fixed',
    presetMode: 'flyout',
    editorMode: 'drawer',
    rightW: 320,
    widgets: {
      preset: W('tl', 0, 'compact'),
      scenes: W('tl', 1, 'compact'),
      add: W('tr', 0, 'compact'),
      save: W('tr', 1, 'compact'),
      quickbuild: W('tr', 2, 'compact'),
      view: W('hidden', 0),
      tuner: W('hidden', 0),
      tempo: W('hidden', 0),
      cpu: W('hidden', 0),
      search: W('hidden', 0),
      history: W('hidden', 0),
      map: W('hidden', 0),
      undo: W('hidden', 0),
      account: W('rail', 0, 'compact')
    }
  },
  tablet: {
    navMode: 'bottom',
    contentMode: 'pages',
    presetMode: 'page',
    editorMode: 'drawer',
    rightW: 320,
    widgets: {
      preset: W('tl', 0),
      scenes: W('tc', 0),
      tuner: W('tr', 0),
      save: W('tr', 1),
      add: W('bottom', 0, 'compact'),
      quickbuild: W('bottom', 1, 'mini'),
      view: W('hidden', 0),
      tempo: W('hidden', 0),
      cpu: W('hidden', 0),
      search: W('hidden', 0),
      history: W('hidden', 0),
      map: W('hidden', 0),
      undo: W('hidden', 0),
      account: W('hidden', 0)
    }
  },
  mobile: {
    // V14d: phones get the persistent bottom nav bar by default — the hamburger
    // + drawer is a side-mode affordance and the wrong default at phone width.
    navMode: 'bottom',
    contentMode: 'pages',
    presetMode: 'page',
    editorMode: 'drawer',
    rightW: 300,
    widgets: {
      preset: W('tl', 0, 'compact'),
      save: W('tr', 0, 'mini'),
      scenes: W('bottom', 0, 'compact'),
      add: W('bottom', 1, 'mini'),
      quickbuild: W('bottom', 2, 'mini'),
      view: W('hidden', 0),
      tuner: W('hidden', 0),
      tempo: W('hidden', 0),
      cpu: W('hidden', 0),
      search: W('hidden', 0),
      history: W('hidden', 0),
      map: W('hidden', 0),
      undo: W('hidden', 0),
      account: W('hidden', 0),
      gridmode: W('hidden', 0),
      blocksize: W('hidden', 0)
    }
  }
};

const densityToSize = (density: Density): WidgetSize =>
  density === 'mini' ? 'mini' : density === 'compact' ? 'compact' : 'default';

/** Stable widget instance id per design widget kind (matches the default doc). */
const WIDGET_INSTANCE_ID: Record<string, string> = {
  preset: 'axis.widget.preset',
  scenes: 'axis.widget.scenes',
  view: 'axis.widget.view',
  add: 'axis.widget.addBlock',
  tuner: 'axis.widget.tuner',
  tempo: 'axis.widget.tempo',
  cpu: 'axis.widget.cpu',
  save: 'axis.widget.save',
  search: 'axis.widget.search',
  history: 'axis.widget.history',
  map: 'axis.widget.gridMap',
  undo: 'axis.widget.undoRedo',
  account: 'axis.widget.account',
  meter: 'axis.widget.meterToggle',
  gridmode: 'axis.widget.gridMode',
  blocksize: 'axis.widget.blockSize',
  hint: 'axis.widget.hint',
  legal: 'axis.widget.legal',
  telemetry: 'axis.widget.telemetry',
  metronome: 'axis.widget.metronome',
  quickbuild: 'axis.widget.quickBuild'
};

/** Widgets that carry a fixed rail-footer slot / lock in every preset. */
const RAIL_FOOTER_KINDS = new Set(['account']);

/**
 * Persistent zones on top of the default set: the legacy `right`/`left` dock
 * zones (kept addressable for saved layouts) and the custom-panel zone.
 */
function createAxisPresetZones(): WidgetZoneLayout {
  const zones = createDefaultWidgetZoneLayout();
  zones.left = { id: 'left', orientation: 'vertical', acceptsGroups: true };
  zones.right = { id: 'right', orientation: 'vertical', acceptsGroups: true };
  zones['panel:axis.customPanel'] = {
    id: 'panel:axis.customPanel',
    label: 'Custom Panel',
    orientation: 'horizontal',
    acceptsGroups: true
  };
  return zones;
}

function buildWidgets(spec: AxisPresetSpec): {
  widgets: Record<string, WidgetInstance>;
  groups: WorkbenchLayout['widgetGroups'];
} {
  const widgets: Record<string, WidgetInstance> = {};
  const groupMembers: Record<string, string[]> = {};

  for (const [kind, w] of Object.entries(spec.widgets)) {
    const type = WIDGET_TYPE[kind];
    const id = WIDGET_INSTANCE_ID[kind];
    if (!type || !id) continue;
    const zone = ZONE[w.zone] ?? w.zone;
    const state: JsonObject = {};
    if (RAIL_FOOTER_KINDS.has(kind)) state.fixedSlot = 'rail.footer';
    if (kind === 'gridmode') state.mode = 'auto';
    if (kind === 'blocksize') state.size = 'M';

    const instance: WidgetInstance = {
      id,
      type,
      zone,
      order: w.order,
      size: densityToSize(w.density)
    };
    if (w.group) {
      const groupId = `axis.group.${w.group}`;
      instance.groupId = groupId;
      (groupMembers[groupId] ??= []).push(id);
    }
    if (RAIL_FOOTER_KINDS.has(kind)) instance.locked = true;
    if (Object.keys(state).length) instance.state = state;
    widgets[id] = instance;
  }

  const groups: WorkbenchLayout['widgetGroups'] = {};
  for (const [groupId, widgetIds] of Object.entries(groupMembers)) {
    // A widget group needs at least two members to be meaningful; a lone member
    // is repaired away, so drop the group ref instead of leaving a dangling one.
    if (widgetIds.length < 2) {
      for (const wid of widgetIds) widgets[wid].groupId = null;
      continue;
    }
    groups[groupId] = { id: groupId, widgetIds };
  }
  return { widgets, groups };
}

/**
 * Build the GRID page's dock for a preset (ROUND 15). The Grid page is signal-grid
 * centric: Signal Grid in `main`, the Block Editor placed per `editorMode` (bottom
 * drawer / right / left dock), and History docked right. The FC and Preset Browser
 * panels are NOT docked here — each owns its own seed page now
 * (`buildAxisSeedPages`), so they never appear on the Grid page. Editor placement
 * still follows `editorMode` (e.g. studio docks the editor right).
 */
function buildGridPageDock(spec: AxisPresetSpec): DockLayout {
  const dock = createEmptyDockLayout();
  const tabs = (panelIds: string[], active = panelIds[0]): DockNode => ({
    kind: 'tabs',
    id: createWorkbenchId('tabs'),
    panelIds,
    activePanelId: active
  });

  dock.root.main = tabs(['axis.signalGrid']);

  const editorRegion =
    spec.editorMode === 'right' ? 'right' : spec.editorMode === 'left' ? 'left' : 'bottom';
  dock.root[editorRegion] = tabs(['axis.blockEditor']);

  // History docks right (unless the editor already claimed right — then tab in).
  if (editorRegion === 'right') {
    const right = dock.root.right as Extract<DockNode, { kind: 'tabs' }>;
    right.panelIds.push('axis.history');
  } else {
    dock.root.right = tabs(['axis.history']);
  }

  dock.regions.left.sizePx = 320;
  dock.regions.right.sizePx = spec.rightW;
  dock.regions.bottom.sizePx = 360;
  return dock;
}

/**
 * The Grid page dock a preset kind seeds (fresh node ids) — what "Restore
 * default pages" / "Reset to default" rebuild the Grid page from. `rightW`
 * overrides the preset's right-dock width (keep the layout's current one).
 */
export function buildAxisPresetGridDock(kind: AxisLayoutPresetKind, options: { rightW?: number } = {}): DockLayout {
  const spec = PRESET_SPECS[kind] ?? PRESET_SPECS.default;
  return buildGridPageDock({ ...spec, rightW: options.rightW ?? spec.rightW });
}

export const isAxisLayoutPresetKind = (value: unknown): value is AxisLayoutPresetKind =>
  typeof value === 'string' && (AXIS_LAYOUT_PRESET_KINDS as readonly string[]).includes(value);

export interface CreateAxisLayoutPresetOptions {
  /** Layout id to use. Defaults to a freshly minted `layout-*` id. */
  layoutId?: string;
  /** Layout label. Defaults to `Axis <Kind>`. */
  label?: string;
  /** Override `rightW` (e.g. preserve the current profile's width on re-apply). */
  rightW?: number;
}

/**
 * Build a complete `WorkbenchLayout` for one preset kind. The layout composes
 * the shared panel roster + preset widget/dock/nav layout. Design flags
 * (`navMode`/`contentMode`/`presetMode`/`editorMode`/`rightW`/`activePreset`)
 * are stored in `layout.settings`.
 */
export function createAxisLayoutPreset(
  kind: AxisLayoutPresetKind,
  options: CreateAxisLayoutPresetOptions = {}
): WorkbenchLayout {
  const spec = PRESET_SPECS[kind] ?? PRESET_SPECS.default;
  const rightW = options.rightW ?? spec.rightW;
  const { widgets, groups } = buildWidgets(spec);
  // Pages (ROUND 15): every preset ships the full seed page set — the preset's
  // signal-grid dock becomes the Grid page, and Preset Browser / FC / Setup /
  // Controllers / Scenes / Live each get their own page. Pages are the same across
  // profiles (operator: "same seeds"); the preset only varies the Grid page dock,
  // widgets, and nav mode.
  const seeded = buildAxisSeedPages(buildGridPageDock({ ...spec, rightW }), {
    mintNodeId: () => createWorkbenchId('tabs')
  });
  const layout: WorkbenchLayout = {
    id: options.layoutId ?? createWorkbenchId('layout'),
    label: options.label ?? `Axis ${axisLayoutPresetLabel(kind)}`,
    pages: seeded.pages,
    pageOrder: seeded.pageOrder,
    activePageId: seeded.activePageId,
    panels: createAxisWorkbenchPanels(),
    widgets,
    widgetGroups: groups,
    navigation: createAxisSeedNavigation(spec.navMode),
    zones: createAxisPresetZones(),
    settings: {
      presetKind: kind,
      activePreset: AXIS_LAYOUT_TAB_KINDS.includes(kind as AxisLayoutTabKind) ? kind : 'default',
      navMode: spec.navMode,
      contentMode: spec.contentMode,
      presetMode: spec.presetMode,
      editorMode: spec.editorMode,
      rightW
    }
  };
  return layout;
}
