<script lang="ts">
  // The Quick Controls panel is a real board (M11 B2): the same ParamBoard/BeArrange/BeHost the Block Editor
  // uses, over one page stored in `panel.state.board`. Transport widgets (pinned parameters, Quick Build
  // favourites, old user dividers) are converted into board items once (idempotent) and hidden; every control
  // write goes through the pin registry, never through a synthetic numeric id.
  import WidgetHost from '../../workbench/svelte/WidgetHost.svelte';
  import { getWorkbenchContext } from '../../workbench/svelte/context';
  import { enqueueToast } from '../../workbench/svelte/toasts';
  import {
    WORKBENCH_PARAMETER_SOURCE_MIME,
    customPanelGridSettings,
    panelWidgetZoneId,
    parseWorkbenchParameterSource,
    selectVisibleWidgetsByZone,
    type JsonObject,
    type PanelInstance,
    type WidgetInstance,
    type WorkbenchCommand,
    type WorkbenchMenuItem
  } from '../../workbench';
  import { favoriteDropPlan, QUICK_BUILD_DRAG_MIME } from '../quickBuild/favorites';
  import { quickBuild } from '../../quickBuild.svelte';
  import { editor } from '../../editor.svelte';
  import { tick, untrack } from 'svelte';
  import { BeState } from '../../blockEditor/beState.svelte';
  import { BeArrange } from '../../blockEditor/beArrange.svelte';
  import { createBeBoardApi } from '../../blockEditor/beBoardApi';
  import { setBeHost, type BeHost } from '../../blockEditor/beHost';
  import ParamBoard from '../../blockEditor/ParamBoard.svelte';
  import BeArrangeBar from '../../blockEditor/BeArrangeBar.svelte';
  import BeMenu from '../../blockEditor/BeMenu.svelte';
  import { arrangeSelection, buildBarOverflow, type BarActions, type BarPart } from '../../blockEditor/arrangeBar';
  import { isControl, isDivider, locate, pageItems, type BeItem } from '../../blockEditor/boardModel';
  import type { BeCtl } from '../../blockEditor/catalog';
  import { buildPanelPageLayout } from '../../blockEditor/boardLayout';
  import { FIXED_DEFAULT, FIXED_MAX, panelColumnsForWidth, panelRowsForHeight } from '../../blockEditor/boardMetrics';
  import { formatCentre, parseTyped } from '../../blockEditor/valueFormat';
  import {
    buildPanelCatalog,
    groupBoardByBlock,
    PANEL_BOARD_PAGE,
    rekeyPanelBoard,
    rekeyPanelPins,
    sanitizePanelActions,
    sanitizePanelPins,
    type PanelPinKind
  } from '../panelBoardModel';
  import { createPanelBoardStorage, panelBoardSource, type PanelStatePort } from '../panelBoardStorage';
  import {
    clampPanelDrag,
    groupDropIndex,
    movePanelGroup,
    panelGroupName,
    panelItemStaysInBand,
    syncPanelGroups,
    userDividerRowAllowed
  } from '../panelGroups';
  import { convertPanelWidgets, isPanelTransportWidget } from '../panelTransport';
  import type { EnumParam, NamedParam } from '../../types';
  import type { Axis } from '../../blockEditor/touchGesture';

  let { panel, editMode = false }: { panel: PanelInstance; editMode?: boolean } = $props();
  /** The panel id is stable for the panel's life (the storage/source/catalog below close over it). */
  // svelte-ignore state_referenced_locally
  const panelId = panel.id;
  const { controller, registry } = getWorkbenchContext();
  const zone = $derived(panelWidgetZoneId(panelId));
  const widgets = $derived(selectVisibleWidgetsByZone($controller.document, zone));
  /** Widgets the board takes over (hidden once converted) and the ones that stay widgets (a tuner, …). */
  const transportWidgets = $derived(widgets.filter(isPanelTransportWidget));
  const foreignWidgets = $derived(widgets.filter((widget) => !isPanelTransportWidget(widget)));
  const settings = $derived(customPanelGridSettings(panel.state));
  const cell = $derived(settings.rowHeight);
  const gap = $derived(Math.max(2, settings.gap));

  // ── the panel board: registry + synthetic catalog + state ────────────────────────────────────────
  const pins = $derived(sanitizePanelPins(panel.state?.pins));
  const actions = $derived(sanitizePanelActions(panel.state?.actions));
  const cat = $derived(buildPanelCatalog(pins, actions));
  const port: PanelStatePort = {
    read: () => panel.state,
    write: (next) => controller.dispatch({ type: 'panel.state', panelId: panelId, state: next as unknown as JsonObject })
  };
  const store = createPanelBoardStorage(port, panelId);
  const be = new BeState(store.storage, undefined, { ready: () => true });
  $effect(() => {
    be.sync(panelBoardSource(panelId, cat.catalog, 0));
  });

  // ── "Group by block" (M16, the panel's default mode) ────────────────────────────────────────────
  /** Grouped (default ON): the groups are real board items; OFF keeps the board as it is, free to arrange. */
  const grouped = $derived(panel.state?.boardGrouped !== false);
  function setGrouped(on: boolean): void {
    if (grouped === on) return;
    controller.dispatch({ type: 'panel.state', panelId: panelId, state: { ...(panel.state ?? {}), boardGrouped: on } as unknown as JsonObject });
  }
  const groupName = (key: string): string => panelGroupName(key, pins, actions);
  /** The first reflow of a panel stored before `boardGrouped` existed: its grouping is written down and
   *  announced once (the default stays ON for everyone; this only makes the first reflow honest). */
  let groupingChecked = false;
  /** Materialize the block groups on the panel page (one labelled auto divider per block). */
  function syncGroups(): void {
    const b = be.board;
    if (!b || !grouped) return;
    // a drag owns the board: a dock resize / a pin arriving elsewhere must not re-pack under the pointer
    if (arr.busy) return;
    const firstReflow = !groupingChecked && panel.state?.boardGrouped === undefined && pageItems(b, PANEL_BOARD_PAGE).some((it) => isControl(it));
    if (!groupingChecked) groupingChecked = true;
    const next = syncPanelGroups(b, pins, actions, groupName, layout.cols);
    if (next !== b) be.commit(next);
    if (firstReflow) {
      controller.dispatch({ type: 'panel.state', panelId: panelId, state: { boardGrouped: true } as unknown as JsonObject });
      enqueueToast({ text: 'Quick Controls: grouped by block — turn it off in Arrange', tone: 'accent' });
    }
  }
  // Sync when the pin / favourite registry changes (a new pin joins its block's band, the last one leaving
  // takes its divider), when grouping is turned back on, and when the panel's width changes. Plain board
  // edits never re-sync: while arranging the user's own placement is left alone. `arr.busy` is REACTIVE (it
  // reads the engine's `$state` gesture fields), so the bail-out below is woken by the gesture's own end: a
  // sig that arrived mid-drag (a dock resize → `cols`, a late Quick Build rekey) is synced right after it.
  let syncSig: string | null = null;
  $effect(() => {
    const b = be.board; // read: a load (or a profile change) is a sync point too
    const sig = `${grouped}|${layout.cols}|${Object.keys(pins).sort().join(',')}|${Object.keys(actions).sort().join(',')}`;
    if (!b || sig === syncSig) return;
    // a gesture is running: leave `syncSig` alone so the sync runs once it ends
    if (arr.busy) return;
    syncSig = sig;
    untrack(syncGroups);
  });

  // ── measured dock → columns (the cell is the panel's own row height) ──────────────────────────────
  let panelEl = $state<HTMLElement | null>(null);
  let measured = $state({ w: 0, h: 0 });
  $effect(() => {
    const el = panelEl;
    if (!el) return;
    const read = () => {
      measured = { w: el.clientWidth, h: el.clientHeight };
    };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  });
  const contentW = $derived(Math.max(0, measured.w - 24));
  const cols = $derived(panelColumnsForWidth(contentW, cell, gap, FIXED_DEFAULT, FIXED_MAX));

  const board = $derived(be.board);
  const drawn = (it: BeItem): boolean => isDivider(it) || cat.byKey.has(it.key);
  const drawnItems = $derived((board ? pageItems(board, PANEL_BOARD_PAGE) : []).filter(drawn));
  const pages = $derived([{ page: PANEL_BOARD_PAGE, items: drawnItems }]);
  const contentH = $derived(Math.max(0, measured.h - 40));
  const dockRows = $derived(panelRowsForHeight(contentH, 0, cell, gap));
  const layout = $derived(buildPanelPageLayout({ cell, gap, cols, items: drawnItems, editMode: be.editMode, minRows: dockRows }));
  const layouts = $derived({ [PANEL_BOARD_PAGE]: layout });
  const boardApi = createBeBoardApi();

  // ── the live values of a pin (the block may not be open: pinned-view hydration) ───────────────────
  const pinnedEids = $derived([...new Set([...cat.pinsById.values()].map((pin) => pin.effectId))].filter((eid) => eid >= 0));
  /** A primitive key: it only notifies when the id list really changes, so a workbench dispatch (which
   *  deep-clones the document) no longer unregisters and re-registers every pinned block. */
  const pinnedKey = $derived(pinnedEids.join(','));
  const views = $derived(new Map(pinnedEids.map((eid) => [eid, editor.pinnedView(eid)])));
  $effect(() => {
    const eids = pinnedKey ? pinnedKey.split(',').map(Number) : [];
    const stops = eids.map((eid) => editor.registerPinnedBlock(eid));
    return () => stops.forEach((stop) => stop());
  });
  const pinOf = (ctlId: number) => cat.pinsById.get(ctlId);
  const namedOf = (ctlId: number): NamedParam | undefined => {
    const pin = pinOf(ctlId);
    if (!pin) return undefined;
    return views.get(pin.effectId)?.named.find((param) => param.id === pin.paramId);
  };
  const enumOf = (ctlId: number): EnumParam | undefined => {
    const pin = pinOf(ctlId);
    if (!pin) return undefined;
    return views.get(pin.effectId)?.enums.find((param) => param.id === pin.paramId);
  };
  const setNorm = (ctlId: number, norm: number): void => {
    const pin = pinOf(ctlId);
    const named = namedOf(ctlId);
    if (pin && named) editor.setPinnedParam(pin.effectId, named, Math.max(0, Math.min(1, norm)));
  };
  const cycle = (ctlId: number): void => {
    const pin = pinOf(ctlId);
    const enm = enumOf(ctlId);
    if (!pin || !enm || !enm.options.length) return;
    const index = enm.options.findIndex((option) => option.value === enm.value);
    const next = enm.options[(index + 1) % enm.options.length];
    if (next) editor.setPinnedEnum(pin.effectId, enm, next.value);
  };

  // ── the panel's one host ────────────────────────────────────────────────────────────────────────
  let editingId = $state<string | null>(null);
  let editBuf = $state('');
  let editInit = '';
  let drag: { pointerId: number; startY: number; norm: number; itemId: string } | null = null;

  function startType(itemId: string, ctlId: number): void {
    const named = namedOf(ctlId);
    if (!named) return;
    editBuf = formatCentre(named);
    editInit = editBuf;
    editingId = itemId;
  }
  function commitType(itemId: string, ctlId: number): void {
    if (editingId !== itemId) return;
    const text = editBuf.trim();
    editingId = null;
    const named = namedOf(ctlId);
    if (!named || text === editInit.trim()) return;
    const norm = parseTyped(named, text);
    if (norm != null) setNorm(ctlId, norm);
  }

  const favouriteOf = (ctlId: number) => cat.actionsById.get(ctlId);
  function armFavourite(ctlId: number, at?: { x: number; y: number }): void {
    const action = favouriteOf(ctlId);
    if (!action) return;
    void quickBuild.armBlock({ slug: action.slug, instance: action.instance, label: action.label }, at);
  }

  const host: BeHost = {
    get editMode() {
      return be.editMode;
    },
    flashId: null,
    isPhone: false,
    get accent() {
      return '';
    },
    accentFor: (item) => {
      if (isDivider(item)) return '';
      const ctl = cat.byKey.get(item.key);
      const pin = ctl ? pinOf(ctl.id) : undefined;
      const action = ctl ? favouriteOf(ctl.id) : undefined;
      return pin?.color ?? action?.color ?? '';
    },
    get editingId() {
      return editingId;
    },
    get editBuf() {
      return editBuf;
    },
    set editBuf(value: string) {
      editBuf = value;
    },
    get openSelectId() {
      return null;
    },
    selectMenuId: 'qc-select-menu',
    get dragId() {
      return arr.drag?.id ?? null;
    },
    get selectedId() {
      return be.editMode ? arr.sel : null;
    },
    get resizingId() {
      return arr.resizing;
    },
    touchArrange: false,
    touchTargets: false,
    get scrollAxis(): Axis {
      return 'y';
    },
    get fixedScrollAxis(): Axis {
      return 'y';
    },
    canPin: false,
    hideHoverActions: true,
    eqBands: [],
    eqGainRange: 12,
    get bypassed() {
      return false;
    },
    mons: [],
    wave: [],
    wavePos: 0,
    waveLevel: null,
    knob: (id) => namedOf(id),
    enm: (id) => enumOf(id),
    loopOn: () => false,
    bpm: 0,
    hasTempo: false,
    typeName: null,
    clock: 0,
    animate: false,
    playhead: () => {},
    meteringOn: false,
    isLiveMeter: () => false,
    observeTileTelemetry: () => undefined,
    tileDown: (event, item, ctl, page, tile) => {
      if (be.editMode) {
        // dividers have no catalog entry, but they are draggable too (a group divider drags its band)
        arr.tileDown(event, item, page, tile);
        return;
      }
      if (!ctl) return;
      const named = namedOf(ctl.id);
      if (!named || event.button !== 0 || editingId === item.id) return;
      event.stopPropagation();
      drag = { pointerId: event.pointerId, startY: event.clientY, norm: named.norm ?? 0, itemId: item.id };
      const move = (e: PointerEvent): void => {
        if (drag?.pointerId !== e.pointerId) return;
        e.preventDefault();
        setNorm(ctl.id, drag.norm + (drag.startY - e.clientY) / 180);
      };
      const up = (e: PointerEvent): void => {
        if (drag?.pointerId !== e.pointerId) return;
        drag = null;
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    },
    trackDown: (event, ctl, vertical) => {
      if (be.editMode || event.button !== 0) return;
      const named = namedOf(ctl.id);
      if (!named) return;
      event.stopPropagation();
      const el = event.currentTarget as HTMLElement;
      const rect = el.getBoundingClientRect();
      const move = (e: PointerEvent): void => {
        const norm = vertical ? 1 - (e.clientY - rect.top) / rect.height : (e.clientX - rect.left) / rect.width;
        setNorm(ctl.id, norm);
      };
      move(event);
      const up = (): void => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    },
    valueKey: (event, ctl, itemId) => {
      if (be.editMode || (event.target as HTMLElement | null)?.tagName === 'INPUT') return;
      const named = namedOf(ctl.id);
      const norm = named?.norm ?? 0;
      const step = event.shiftKey ? 0.1 : 0.01;
      let next: number | null = null;
      if (event.key === 'ArrowUp' || event.key === 'ArrowRight') next = norm + step;
      else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') next = norm - step;
      else if (event.key === 'PageUp') next = norm + 0.1;
      else if (event.key === 'PageDown') next = norm - 0.1;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = 1;
      else if (event.key === 'Enter') {
        event.preventDefault();
        startType(itemId, ctl.id);
        return;
      }
      if (next == null) return;
      event.preventDefault();
      setNorm(ctl.id, next);
    },
    startType: (itemId, ctl) => startType(itemId, ctl.id),
    commitType: (itemId, ctl) => commitType(itemId, ctl.id),
    cancelType: () => (editingId = null),
    nudge: (ctl, dir) => {
      if (namedOf(ctl.id)) setNorm(ctl.id, (namedOf(ctl.id)?.norm ?? 0) + dir * 0.01);
      else if (dir > 0) cycle(ctl.id);
    },
    toggle: (ctl) => cycle(ctl.id),
    openSelect: (_event, _itemId, ctl) => cycle(ctl.id),
    bypass: () => {},
    actionPress: (item, ctl) => {
      const action = favouriteOf(ctl.id);
      if (action) armFavourite(ctl.id);
    },
    tileDrag: (item, ctl) => {
      const action = favouriteOf(ctl.id);
      if (!action) return null;
      return { mime: QUICK_BUILD_DRAG_MIME, data: JSON.stringify({ slug: action.slug, instance: action.instance, label: action.label }), start: () => quickBuild.startFavoriteDrag({ slug: action.slug, instance: action.instance, label: action.label }) };
    },
    cabPicker: () => {},
    loop: () => {},
    eqSet: () => {},
    hover: () => {},
    unhover: () => {},
    openMod: () => {},
    pinArm: () => {},
    pinPress: () => {},
    pinClick: () => {},
    pinnable: () => false,
    ctxMenu: (event, item) => {
      event.preventDefault();
      if (!be.editMode) return;
      arr.select(item.id);
    },
    ctxLongPress: (item) => {
      if (be.editMode) arr.select(item.id);
    },
    ctxKey: (_e, item) => {
      if (be.editMode) arr.select(item.id);
    },
    resizeDown: (event, id, tile) => {
      if (be.editMode) arr.resizeDown(event, id, tile);
    }
  };
  setBeHost(host);

  // ── arrange (the Block Editor's session, without pages/fixed area) ───────────────────────────────
  let barMenu = $state<'page' | 'more' | null>(null);
  let moreAnchor = $state<HTMLElement | null>(null);
  let barOverflow = $state<BarPart[]>([]);
  const arr = new BeArrange({
    be,
    root: () => panelEl,
    layer: () => panelEl,
    isDrawn: (it) => isDivider(it) || cat.byKey.has(it.key),
    ctl: (key) => cat.byKey.get(key),
    autoScroll: (px, py) => {
      const el = panelEl;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const pad = 28;
      if (py < r.top + pad) el.scrollTop -= 14;
      else if (py > r.bottom - pad) el.scrollTop += 14;
      if (px < r.left + pad) el.scrollLeft -= 14;
      else if (px > r.right - pad) el.scrollLeft += 14;
    },
    holdPage: () => {},
    showPage: () => {},
    setPage: () => {},
    focusBoard: () => panelEl?.focus({ preventScroll: true }),
    reveal: (id) => {
      const el = panelEl?.querySelector<HTMLElement>(`[data-be-item="${CSS.escape(id)}"]`);
      el?.scrollIntoView({ block: 'nearest' });
    },
    toast: (text, tone) => enqueueToast({ text, tone: tone === 'bad' ? 'danger' : 'accent' }),
    leave: () => setEdit(false),
    // Grouped Arrange (M16): a control stays inside its band; an auto divider drags its whole group.
    groups: {
      clamp: (b, id, x, y, w, h) => (grouped ? clampPanelDrag(b, id, x, y, w, h) : { x, y }),
      groupOf: (it) => (grouped && isDivider(it) ? (it.group ?? null) : null),
      moveGroup: (b, id, y) => {
        const it = locate(b, id)?.item;
        const key = it && isDivider(it) ? (it.group ?? null) : null;
        return key ? movePanelGroup(b, key, groupDropIndex(b, y)) : b;
      },
      // size / view presets resolve collisions over the whole page: refuse one that would jump the band —
      // and one on a band with no room left (the degenerate "cannot move" cell says nothing about the
      // preset's own position)
      stays: (b, id, next) => !grouped || panelItemStaysInBand(b, id, next),
      // a user divider may not land on a block band's first row
      dividerRow: (b, id, y) => (grouped ? (userDividerRowAllowed(b, y) ? y : null) : y),
      // the ghost line of a group divider is the row its whole band will land on
      dropY: (b, id, y) => {
        const it = locate(b, id)?.item;
        const key = it && isDivider(it) ? (it.group ?? null) : null;
        if (!key) return y;
        const moved = locate(movePanelGroup(b, key, groupDropIndex(b, y)), id)?.item;
        return moved?.y ?? y;
      }
    }
  });
  $effect(() => {
    if (!be.editMode) return;
    return arr.attach();
  });
  // Arrange is a Customize affordance: leaving Customize leaves it (and clears the hidden selection).
  $effect(() => {
    if (!editMode && be.editMode) be.setEditMode(false);
  });
  function setEdit(on: boolean): void {
    if (on === be.editMode) return;
    be.setEditMode(on, on ? cell : null);
    arr.reset();
    barMenu = null;
  }
  const arrSel = $derived.by(() => {
    const id = arr.sel;
    const b = board;
    if (!be.editMode || !id || !b) return null;
    const it = locate(b, id)?.item ?? null;
    const ctl = it && !isDivider(it) ? cat.byKey.get(it.key) : undefined;
    return arrangeSelection({ item: it, ctl, canPin: false, canSwipe: false, swipe: false });
  });
  function tidyByBlock(): void {
    const b = be.board;
    if (!b) return;
    be.commit(groupBoardByBlock(b, pins, layout.cols));
  }
  const barActions: BarActions = {
    view: (v) => arr.view(v),
    style: () => {}, // a panel tile is never an eq tile
    size: (w, h) => arr.size(w, h),
    pin: () => {},
    swipe: () => {},
    remove: () => {
      // Removing an auto group divider would leave its controls headerless while "Group by block" still
      // reads ON. The divider is the block's header (id stable): re-run the grouping synchronously instead,
      // so the header stays (one step, nothing to undo) and the affordance is not hidden.
      const b = be.board;
      const id = arr.sel;
      const f = b && id ? locate(b, id) : null;
      if (grouped && b && id && f && isDivider(f.item) && f.item.group) {
        syncGroups();
        enqueueToast({ text: 'A block’s header stays while it still has controls', tone: 'accent' });
        return;
      }
      arr.remove();
    },
    label: (id, text) => arr.label(id, text),
    rotate: () => arr.rotate(),
    undo: () => arr.undo(),
    add: () => openAdd(),
    divider: (kind) => arr.addDivider(kind),
    closeGaps: () => arr.closeGaps(),
    tidy: () => tidyByBlock(),
    autoPack: () => {},
    group: (on) => setGrouped(on),
    addFixed: () => {}
  };
  const barMore = $derived(
    barMenu === 'more' && be.editMode
      ? buildBarOverflow(barOverflow, { sel: arrSel, canUndo: be.canUndo, autoPack: be.autoPack, pageItems: [], page: PANEL_BOARD_PAGE, target: PANEL_BOARD_PAGE, selFixed: false, grouped }, barActions)
      : []
  );

  // ── transport: pinned parameters / favourites / user dividers become board items once ────────────
  /** effectId -> slug#instance from the grid (null while the block is not on it). */
  function blockOf(effectId: number): { slug: string; instance: number } | null {
    // the Quick Build catalog carries every block's first effect id + instance (effectId = page + instance - 1)
    const card = quickBuild.cards.find((c) => c.page + c.instance - 1 === effectId);
    if (card) return { slug: card.slug, instance: card.instance };
    const cells = editor.layout?.cells ?? [];
    const cellOf = cells.find((c) => c.effectId === effectId);
    if (!cellOf) return null;
    // the grid cell names the block by its pack / display name; slugs are lower-kebab ('Amp 1' -> 'amp')
    const slugOf = (c: { pack: string | null; display: string }) => (c.pack ?? c.display.replace(/\s+\d+$/, '')).toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const slug = slugOf(cellOf);
    const siblings = cells.filter((c) => slugOf(c) === slug).map((c) => c.effectId).sort((a, b) => a - b);
    return { slug, instance: Math.max(1, siblings.indexOf(effectId) + 1) };
  }
  // load the block catalog once so pins can name their block exactly (see blockOf)
  $effect(() => {
    void quickBuild.ensure();
  });
  function liveParam(effectId: number, paramId: number): { kind?: PanelPinKind; label?: string } {
    const view = views.get(effectId) ?? editor.pinnedView(effectId);
    const named = view.named.find((p) => p.id === paramId);
    if (named) return { kind: 'cont', label: named.name };
    const enm = view.enums.find((p) => p.id === paramId);
    if (enm) return { kind: enm.options.length <= 2 ? 'toggle' : 'select', label: enm.name };
    return {};
  }
  $effect(() => {
    const list = transportWidgets;
    if (!list.length) return;
    const result = convertPanelWidgets({
      state: panel.state,
      widgets: list,
      resolve: (widget, effectId, paramId) => {
        const block = blockOf(effectId);
        if (!block) return null;
        const info = customPanelInfo(widget);
        const live = liveParam(effectId, paramId);
        return { ...block, ...live, ...(info.blockLabel ? { blockLabel: info.blockLabel } : {}), ...(info.color ? { color: info.color } : {}) };
      }
    });
    const batch: WorkbenchCommand[] = [
      { type: 'panel.state', panelId: panelId, state: { board: result.board, pins: result.pins, actions: result.actions } as unknown as JsonObject }
    ];
    if (result.removeWidgetIds.length) batch.push({ type: 'widget.hide', widgetIds: result.removeWidgetIds });
    controller.dispatchMany(batch);
  });
  function customPanelInfo(widget: WidgetInstance): { blockLabel: string; color?: string } {
    const state = widget.state as Record<string, unknown> | undefined;
    const target = widget.binding?.target as Record<string, unknown> | undefined;
    const blockLabel = [target?.block, target?.blockLabel, state?.block].find((v): v is string => typeof v === 'string' && !!v.trim()) ?? '';
    const color = [state?.color, target?.color].find((v): v is string => typeof v === 'string' && !!v.trim());
    return { blockLabel, ...(color ? { color } : {}) };
  }
  // Once the grid knows a block, an `eid:` pin moves to its slug#instance key (items rewritten in place).
  $effect(() => {
    void quickBuild.cards.length; // a late catalog load re-resolves eid: pins exactly (blockOf)
    const r = rekeyPanelPins(pins, (pin) => {
      const block = blockOf(pin.effectId);
      if (!block) return null;
      const live = liveParam(pin.effectId, pin.paramId);
      return { ...block, ...live };
    });
    if (!r.changed) return;
    const raw = panel.state?.board;
    const nextBoard = raw && typeof raw === 'object' ? rekeyPanelBoard(raw as never, r.keyMap) : raw;
    controller.dispatch({ type: 'panel.state', panelId: panelId, state: { board: nextBoard, pins: r.pins } as unknown as JsonObject });
  });
  // Remove tile (the bar's ✕ / a divider) also drops its registry entry, so a later conversion cannot restore
  // it. Only a key that WAS on the board and then disappeared counts: the first observation (a load, a
  // conversion) must never prune the registry it just arrived with.
  let seenKeys: Set<string> | null = null;
  $effect(() => {
    const b = be.board;
    if (!b || be.editMode) return; // during Arrange a removal may still be Undone: keep the registry until Done
    const keys = new Set(pageItems(b, PANEL_BOARD_PAGE).flatMap((it) => (isDivider(it) ? [] : [it.key])));
    const previous = seenKeys;
    seenKeys = keys;
    if (!previous) return;
    const removed = new Set([...previous].filter((key) => !keys.has(key)));
    if (!removed.size) return;
    const nextPins = Object.fromEntries(Object.entries(pins).filter(([key]) => !removed.has(key)));
    const nextActions = Object.fromEntries(Object.entries(actions).filter(([key]) => !removed.has(key)));
    if (Object.keys(nextPins).length !== Object.keys(pins).length || Object.keys(nextActions).length !== Object.keys(actions).length) {
      controller.dispatch({ type: 'panel.state', panelId: panelId, state: { pins: nextPins, actions: nextActions } as unknown as JsonObject });
    }
  });

  // ── drops onto the panel: a parameter source or a Quick Build card becomes a transport widget ────
  let parameterDragHover = $state(false);
  const dropTarget = $derived($controller.drag?.kind === 'widget' && !$controller.drag?.groupInsert && $controller.drag?.zoneInsert?.zone === zone);
  function hasType(event: DragEvent, mime: string): boolean {
    return Array.from(event.dataTransfer?.types ?? []).includes(mime);
  }
  function onDragOver(event: DragEvent): void {
    if (!hasType(event, QUICK_BUILD_DRAG_MIME) && !hasType(event, WORKBENCH_PARAMETER_SOURCE_MIME)) return;
    event.preventDefault();
    event.stopPropagation();
    parameterDragHover = true;
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  }
  function onDragLeave(event: DragEvent): void {
    if (event.currentTarget instanceof HTMLElement && event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    parameterDragHover = false;
  }
  function onDrop(event: DragEvent): void {
    const card = hasType(event, QUICK_BUILD_DRAG_MIME) ? event.dataTransfer?.getData(QUICK_BUILD_DRAG_MIME) : undefined;
    if (card) {
      event.preventDefault();
      event.stopPropagation();
      parameterDragHover = false;
      const plan = favoriteDropPlan(card, Object.values(widgetsById() ?? {}), zone);
      if (!plan) return;
      if (plan.kind === 'focus') {
        if (plan.move) controller.dispatch({ type: 'widget.move', widgetIds: [plan.id], zone, index: widgets.length });
        return;
      }
      // a NEW favourite: add the transport widget; the board takes it over in the same flush
      controller.dispatch({
        type: 'widget.add',
        zone,
        index: widgets.length,
        widget: { id: favouriteWidgetId(widgetsById()), type: 'axis.blockFavorite', zone, order: widgets.length, size: 'default', state: { ...plan.state } }
      });
      return;
    }
    const raw = event.dataTransfer?.getData(WORKBENCH_PARAMETER_SOURCE_MIME);
    const source = raw ? parseWorkbenchParameterSource(raw) : null;
    if (!source) return;
    event.preventDefault();
    event.stopPropagation();
    parameterDragHover = false;
    const widgetId = `qc.${Date.now().toString(36)}.${Math.floor(Math.random() * 1e6).toString(36)}`;
    const kind = source.state?.kind;
    controller.dispatch({
      type: 'widget.add',
      zone,
      index: widgets.length,
      widget: {
        id: widgetId,
        type: 'axis.paramControl',
        zone,
        order: widgets.length,
        size: 'default',
        binding: source.binding,
        state: { ...(source.state ?? {}), label: source.label, ...(typeof kind === 'string' ? { kind } : {}) }
      }
    });
  }
  /** Every widget of the active profile layout (the favourite duplicate rule). */
  function widgetsById(): Record<string, { id: string; type: string; zone: string; order: number; size: string; state?: Record<string, unknown> }> | undefined {
    const profileId = $controller.document.activeProfileId;
    const layoutId = profileId ? $controller.document.profiles[profileId]?.layoutId : undefined;
    return layoutId ? $controller.document.layouts[layoutId]?.widgets : undefined;
  }
  /** A collision-free id for a new favourite transport widget (the conversion hides it right after). */
  function favouriteWidgetId(usedIds: Record<string, unknown> | undefined): string {
    const used = new Set(Object.keys(usedIds ?? {}));
    let n = 1;
    while (used.has(`axis.favorite.${n}`)) n += 1;
    return `axis.favorite.${n}`;
  }

  function openAdd(): void {
    if (!registry.addPalette) return;
    controller.openAddPalette({ filter: 'widgets', target: { kind: 'widget', zone, label: `Into ${panel.title ?? 'Quick Controls'}` } });
  }
  function openMenu(): void {
    menuOpen = !menuOpen;
  }
  let menuOpen = $state(false);
</script>

<svelte:window onpointerdown={(event) => {
  if (!menuOpen) return;
  const target = event.target as HTMLElement | null;
  if (!target?.closest('[data-quick-controls-menu]') && !target?.closest('.qc-menu')) menuOpen = false;
}} />

<section
  bind:this={panelEl}
  tabindex="-1"
  class="custom-panel"
  class:parameter-drag-hover={parameterDragHover}
  class:drop-target={dropTarget}
  class:editing={editMode}
  class:arranging={be.editMode}
  data-zone={zone}
  data-quick-controls={panelId}
  role="group"
  aria-label={panel.title ?? 'Custom panel'}
  ondragover={onDragOver}
  ondragleave={onDragLeave}
  ondrop={onDrop}
>
  <div class="qc-toolbar">
    {#if editMode && !be.editMode}
      <button type="button" data-quick-controls-arrange onclick={() => setEdit(true)}>Arrange</button>
    {/if}
    {#if editMode && be.editMode}
      <button type="button" data-quick-controls-done onclick={() => setEdit(false)}>Done</button>
    {/if}
    <span class="qc-label mono">{layout.cols} × {layout.rows}</span>
    <button
      class="qc-menu-btn"
      type="button"
      data-quick-controls-menu
      title="Quick Controls options"
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      onclick={openMenu}
    >⋯</button>
  </div>

  {#if menuOpen}
    <div class="qc-menu" role="menu">
      {#if editMode}
        <button class="qc-action" type="button" data-quick-controls-add-divider onclick={() => {
          menuOpen = false;
          arr.addDivider('hdiv');
        }}>Add divider</button>
        {#if !grouped}
          <button class="qc-action" type="button" data-quick-controls-tidy onclick={() => {
            menuOpen = false;
            tidyByBlock();
          }}>Tidy</button>
        {/if}
      {/if}
      <button class="qc-action" type="button" onclick={() => {
          menuOpen = false;
          openAdd();
        }}>Add a control…</button>
    </div>
  {/if}

  {#if be.editMode}
    <div class="qc-arrange">
      <BeArrangeBar
        sel={arrSel}
        canUndo={be.canUndo}
        autoPack={false}
        page={PANEL_BOARD_PAGE}
        target={PANEL_BOARD_PAGE}
        group
        {grouped}
        hide={['page', 'fixed', 'autopack', ...(grouped ? ['tidy'] : [])] as BarPart[]}
        libOpen={false}
        labelFocus={arr.labelFocus}
        actions={barActions}
        onDone={() => setEdit(false)}
        bind:menu={barMenu}
        bind:moreAnchor={moreAnchor}
        bind:overflow={barOverflow}
      />
      <BeMenu open={barMenu === 'more'} items={barMore} anchor={moreAnchor} touch={false} label="More arrange tools" onClose={() => (barMenu = null)} />
    </div>
  {/if}

  {#if !drawnItems.length && !foreignWidgets.length && !be.editMode && registry.addPalette}
    <button
      class="aw-widget-zone aw-zone-empty aw-zone-add-empty body"
      class:ins={dropTarget || parameterDragHover}
      type="button"
      data-zone-add={zone}
      title="Add a control to {panel.title ?? 'Quick Controls'}"
      aria-label="Add a control to {panel.title ?? 'Quick Controls'}"
      onclick={openAdd}
    >
      <b>+ Widget</b>
      <i>or drop widgets or parameters here</i>
    </button>
  {/if}

  <div class="qc-board">
    <ParamBoard
      state={be}
      {pages}
      {layouts}
      nav="side"
      phone={false}
      highlight={new Set([PANEL_BOARD_PAGE])}
      active={PANEL_BOARD_PAGE}
      flashPage={null}
      endPad={0}
      catalog={cat.byKey}
      ghost={arr.drag?.target ?? null}
      dragging={!!arr.drag || !!arr.resizing}
      canArrange
      api={boardApi}
      host={host}
      onMeasure={() => {}}
      onVisible={() => {}}
      onScroll={() => {}}
      onBackgroundDown={() => {
        if (be.editMode) arr.select(null);
      }}
      onArrange={() => setEdit(true)}
    />
  </div>

  {#if foreignWidgets.length}
    <div class="qc-foreign" data-quick-controls-foreign>
      {#each foreignWidgets as widget (widget.id)}
        <div class="qc-foreign-item" data-widget={widget.type} data-widget-host>
          <WidgetHost {widget} />
        </div>
      {/each}
    </div>
  {/if}
</section>

<style>
  .custom-panel {
    position: absolute;
    inset: 0;
    min-width: 0;
    min-height: 0;
    padding: 10px 12px 14px;
    padding-top: 26px;
    overflow: auto;
    background:
      linear-gradient(rgba(255, 255, 255, 0.018), transparent 110px),
      var(--bg);
  }
  .custom-panel:focus {
    outline: none;
  }
  .custom-panel.parameter-drag-hover {
    outline: 1px solid color-mix(in srgb, var(--accent) 58%, transparent);
    outline-offset: -8px;
  }
  .custom-panel.drop-target {
    background: color-mix(in srgb, var(--accent) 7%, var(--bg));
  }
  /* the page has no name of its own in the panel: the section head would only repeat "Page 1" */
  .custom-panel :global(.be-sechead) {
    display: none;
  }
  /* the panel's own "+ Widget" hint replaces the board's empty-page hint */
  .custom-panel :global([data-be-empty]) {
    display: none;
  }
  .custom-panel :global(.be-sec) {
    min-height: 0;
  }
  .qc-toolbar {
    position: absolute;
    top: 3px;
    right: 6px;
    z-index: 8;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .qc-toolbar button {
    height: 20px;
    padding: 0 8px;
    border: 1px solid var(--border2);
    border-radius: 6px;
    background: var(--surface);
    color: var(--textdim);
    font: 600 10px/1 var(--font-ui);
    cursor: pointer;
  }
  .qc-toolbar button:hover {
    color: var(--text);
  }
  .qc-label {
    color: var(--textfaint, var(--aw-text-faint, var(--textdim)));
    font: 600 9px/1 var(--font-mono);
    letter-spacing: 0.08em;
  }
  .qc-menu-btn {
    width: 20px;
    padding: 0 !important;
    display: flex;
    align-items: center;
    justify-content: center;
    font: 700 13px/1 var(--font-ui) !important;
  }
  .qc-menu {
    position: absolute;
    top: 26px;
    right: 8px;
    z-index: 20;
    width: 216px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px;
    border: 1px solid var(--border2);
    border-radius: 10px;
    background: var(--surface);
    box-shadow: 0 12px 32px color-mix(in srgb, var(--bg) 65%, transparent);
  }
  .qc-action {
    height: 28px;
    padding: 0 8px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: var(--text);
    text-align: left;
    font: 600 11px/1 var(--font-ui);
    cursor: pointer;
  }
  .qc-action:hover {
    background: var(--bg2);
  }
  .qc-arrange {
    position: sticky;
    top: 0;
    z-index: 12;
  }
  .qc-board {
    position: relative;
    min-height: 0;
  }
  .qc-foreign {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 10px;
  }
  .qc-foreign-item {
    position: relative;
    min-width: 0;
  }
</style>
