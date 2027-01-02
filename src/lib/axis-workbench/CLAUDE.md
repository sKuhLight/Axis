# Workbench framework guide

This file applies when working under `src/lib/axis-workbench/` or `src/lib/workbench/`.

## Two-layer architecture

- `src/lib/workbench/` — the **generic dockable-workbench framework**. Pure mechanism:
  documents, layouts, panels, widgets, docking, drag, navigation. It imports **nothing**
  from the app and knows nothing about audio devices, presets, or MIDI.
- `src/lib/axis-workbench/` — the **Axis binding**. Everything that maps Axis concepts
  (signal grid, block editor, foot controller, preset browser, device state) onto the
  generic framework lives here.

**Rule for new code:** if it is a reusable layout/docking mechanism, it belongs in
`workbench/`. If it mentions any Axis concept, it belongs in `axis-workbench/`. When in
doubt, start in `axis-workbench/` and promote later — never the reverse.

### Generic layer (`src/lib/workbench/`)

- `core/schema.ts` — `WorkbenchDocument` (profiles, layouts, panelLibrary, widgetLibrary);
  `WorkbenchLayout` (dock, panels, widgets, widgetGroups, navigation, zones, settings);
  `WidgetInstance { id, type, zone, order, size, groupId?, locked?, binding?, state?, floatingRect? }`
  with `WidgetSize = 'default' | 'compact' | 'mini'`;
  `PanelInstance { id, type, title?, singletonKey?, locked?, closable?, collapsible?, collapsed?, state? }`;
  `BindingRef { kind, version, target }`.
- `core/` — reducer, commands, selectors, invariants, ids, migrations, defaults,
  profiles, widgetFit. All pure and unit-tested.
- `svelte/renderRegistry.ts` — `WorkbenchRenderRegistry`: maps type strings to Svelte
  components for panels/widgets/navigation; also `registerAction`, `registerWidgetSizing`,
  `registerNavigationState`.
- `svelte/controller.svelte.ts` — `createWorkbenchController(doc, { onChange })`: runes
  store with `dispatch` / `dispatchMany`, subscribable.
- `svelte/` components — `WorkbenchHost.svelte`, `DockWorkspace`, `TabStack`, `PanelHost`,
  `WidgetZone`, `EditRibbon`, `DragLayer`, etc.
- `context.ts` — `getWorkbenchContext()` returns `{ controller, registry, … }`.
- `bindings.ts` — `WorkbenchBindingRegistry` resolves a `BindingRef.kind` to a live value.

### Axis binding layer (`src/lib/axis-workbench/`)

- `axisWorkbenchRegistryManifest.ts` — **the source of truth for every type string**:
  `AXIS_WORKBENCH_BASE_PANEL_TYPES`, `AXIS_WORKBENCH_WIDGET_TYPES`,
  `AXIS_WORKBENCH_NAVIGATION_IDS`, `AXIS_WORKBENCH_ACTION_IDS`, plus derived part-panel
  types from `blockEditor/types.ts`, `fc/types.ts`, `presetBrowser/types.ts`.
- `axisWorkbenchRegistry.ts` — the ONE file wiring every manifest type to a component or
  handler; also calls `registerWidgetSizing({ estWidth, isKeep })` and
  `registerNavigationState`.
- `axisWorkbenchStore.svelte.ts` — singleton controller + persistence (localStorage key
  `axs.workbench.doc`, 150 ms debounce; ForgeFX store `putDoc`, 1500 ms) and the normalization
  chain (migrate → ensureGridControls → pruneRetiredRail).
- `axisWorkbenchBindings.ts` — binding kind `axis.paramControl`, resolved from the editor
  store.
- `AxisWorkbenchShell.svelte` — seeds profiles, initializes, renders `WorkbenchHost` with
  the Axis theme and ribbon extras. It is the app's only shell. `featureGate.ts` holds the
  remaining build gate `VITE_AXIS_LAYOUT_EDIT` (**off** unless `'1'`).
- **Layout editing is off by default.** `axisWorkbenchStore.svelte.ts` passes
  `layoutEditable: isAxisLayoutEditingEnabled(import.meta.env)` to
  `createWorkbenchController` — the ONE construction site. `workbench/` must keep
  zero app imports, so the framework never reads the gate itself; it takes the
  boolean as a construction option (defaulting to `true`) and clamps `editMode`
  in `setEditMode`/`toggleEditMode`. That single clamp is what retires floating
  widgets, widget groups, layout import/export, page/panel/dock customization,
  profiles and layout presets — every one of them is gated on `editMode`.
  Components read it as `$controller.layoutEditable` from the existing context;
  do NOT widen `WorkbenchContext` for it. Nothing is deleted, and
  `playwright.config.ts` sets both flags so the code stays e2e-covered.
- `panels/` — one component per panel type.
- **`myControlsPanel.ts` — the single pin destination.** Every pin path resolves to
  the one `axis.myControls` panel instance, docked as a tab beside History on the
  Grid page; `createAxisPinSelectedParametersAction` appends into
  `AXIS_MY_CONTROLS_ZONE` and ignores any `panelId`/`title` args, so no caller can
  reintroduce a second target. Drag-to-pin is retired at one choke point: the
  generic `WORKBENCH_PARAMETER_SOURCE_EDGE_DROP_ACTION` is deliberately NOT
  registered in `axisWorkbenchRegistry.ts`, and `DockWorkspace`/`TabStack` gate
  their parameter-drop handlers on `registry.hasAction(...)` — do not register it
  to "fix" a dead drop target. `ensureAxisMyControlsPanel` in the normalization
  chain self-heals the panel/zone/dock slot and must stay idempotent.
  `axis.customPanel` is a SEPARATE, still-live type: the flag-gated edit-mode
  "＋ Panel" affordance rendering `panels/AxisCustomPanel.svelte`. My Controls has
  its own `panels/AxisMyControlsPanel.svelte` — same widget grid, plus the section
  toolbar and the resting empty state.
- **`myControlsSections.ts` — sections inside My Controls.** A section is NOT a
  container: `axis.sectionHeader` is a marker widget in the same zone that claims a
  full grid row via `state.grid.colSpan: 'full'` (read by `WidgetZone.gridCellStyle`
  — the only generic-layer support this needed). Controls after a marker merely read
  as belonging to it, so ordering and persistence are unchanged. One type covers both
  affordances: a labelled header renders a titled rule, a blank one a bare divider.
  The label is edited INLINE in the widget. `args.sectionId` on the pin action names a
  header widget and only moves the INSERT INDEX inside the one panel; it is not a
  second pin target and must not become one. `axisMyControlsWidgetCount` excludes
  headers, or the pin menu's hint inflates by one per section.
  Removing a **named** header cascades: `axisMyControlsSectionRemovalIds` collects the
  header plus every control up to the next marker, and `axisWorkbenchRegistry.ts`
  supplies that as the `registerWidgetMenu` provider's only action for a pinned
  widget (`renderRegistry.ts`). The generic layout menu is retired, so Pinned
  Controls is the only widget with a context menu at all. A **blank divider** is not
  a section — it cascades nothing, same as removing an ordinary control.
- **`myControlsMacros.ts` — macro buttons inside My Controls.** A macro (`editor/macros.svelte.ts`)
  shows in the strip at the top of the panel unless an `axis.macro` widget in the zone
  points at it (`state.macroId`). There is no separate placement flag: no visible widget
  means strip, so removing the widget or its whole section never loses a macro.
- `widgets/` — one component per widget type (`AxisLogoWidget.svelte`,
  `AxisPresetWidget.svelte`, …), each registered directly against its own type in
  `axisWorkbenchRegistry.ts` — no switch. Each widget owns its own scoped `<style>`;
  `widgets/widgets.css` (imported once from `AxisWorkbenchShell.svelte`) holds only the
  handful of primitives genuinely shared by several widgets (`.axis-widget` base chrome
  and size variants, `.mono`/`.token`/`.strong`, the `.chip-row`/`.num-chip`/`.pill-chip`
  family). Small logic genuinely shared by a few widgets gets its own module
  (`widgetControls.ts`, `fcWidgetSnapshot.svelte.ts` for the three top-bar FC widgets) —
  don't reach for the shared stylesheet or a shared module for something only one widget
  uses. `widgets/widgetEstWidths.ts` holds `AXIS_WIDGET_EST_WIDTHS` and
  `AXIS_WIDGET_KEEP_TYPES`.
- `axisWorkbenchDefaults.ts` — default document, `createAxisWorkbenchPanels()`,
  `ensureAxisGridControlWidgets`, panelLibrary/widgetLibrary entries.
- `axisWorkbenchLayoutPresets.ts` — a single data-only `default` preset, used to seed every
  profile (desktop/tablet/mobile) so all screen widths render identically: `PRESET_SPECS`
  with `WIDGET_TYPE` / `WIDGET_INSTANCE_ID` maps, `buildDock()`, `buildNavigation()`. The
  Stage/Studio/Compact LAYOUT tabs and the distinct tablet/mobile preset specs were
  retired on `feature-deletion`.
- `axisWorkbenchLayoutActions.ts` — `seedAxisProfiles`, `AXIS_MOBILE_PROFILE_ID`.
- `axisWorkbenchNavigationActions.ts` — `createAxisNavigationPanelAction({ actionId,
  panelId, panelType, title, region, state? })`, an add-or-focus helper;
  `axisNavigationActiveState.ts` computes nav tinting.
- Runtime adapters: `blockEditor/`, `fc/`, `presetBrowser/` — each has `types.ts` (parts
  array + `panelType(part)` helper) and a controller; `fc/` and `presetBrowser/` add
  runtime/host/data modules. See "Runtime adapters" below.

## Registration flow

Manifest → registry → render. A type string that is not in
`axisWorkbenchRegistryManifest.ts` does not exist; a manifest entry that is not wired in
`axisWorkbenchRegistry.ts` renders nothing. Never register a literal type string that
bypasses the manifest.

## Recipe: add a widget

1. `axisWorkbenchRegistryManifest.ts`: append `'axis.X'` to `AXIS_WORKBENCH_WIDGET_TYPES`.
2. New file `widgets/AxisXWidget.svelte` (mirror an existing one, e.g.
   `AxisTempoWidget.svelte`), destructuring only the props it needs from
   `AxisWorkbenchWidgetProps` (`widgetProps.ts`). Design tokens only — no hex. Wire it
   into `AXIS_WIDGET_COMPONENTS` in `axisWorkbenchRegistry.ts` — a
   `Record<string, WorkbenchWidgetComponent>` literal, one entry per type, no switch.
3. `widgets/widgetEstWidths.ts`: add `AXIS_WIDGET_EST_WIDTHS['axis.X']` (and add to
   `AXIS_WIDGET_KEEP_TYPES` if the widget must survive overflow trimming). A missing
   estWidth entry silently breaks widget-fit math.
4. Live device data? Reuse binding kind `axis.paramControl`, or add a new kind and
   resolver in `axisWorkbenchBindings.ts`.
5. Non-trivial pure logic goes in a new `widgets/<x>.ts` with `test/<x>.test.ts`.
6. Placement: seed in `axisWorkbenchDefaults.ts` and/or add a widgetLibrary entry; update
   `axisWorkbenchLayoutPresets.ts` (`WIDGET_TYPE` + `WIDGET_INSTANCE_ID` maps + the default
   preset's widget list).
7. Visible chrome? Add an e2e assertion (mirror `e2e/05-widgets.spec.ts`).

## Recipe: add a panel

1. `panels/AxisXPanel.svelte` with `let { panel }: { panel: PanelInstance } = $props()`;
   use `getWorkbenchContext()` for controller/registry; read params from `panel.state`.
2. Manifest: add `'axis.x'` to `AXIS_WORKBENCH_BASE_PANEL_TYPES` (or a new subsystem
   `types.ts` with a parts array for multi-part panels). Multi-part panels get one
   component per part (mirror `panels/fc/` / `panels/preset-browser/`) with shared
   reactive setup factored into a `<subsystem>/<x>PartView.svelte.ts` factory — never a
   single component switching on a `part` prop; that just re-inverts the registry M5
   undid. Share markup/CSS across 2+ parts via a small subcomponent under
   `panels/<subsystem>/parts/`, not a switch.
3. `axisWorkbenchRegistry.ts`: import the component and map it directly to its type in a
   `Record<string, WorkbenchPanelComponent>` (no ternary/switch chain).
4. `axisWorkbenchDefaults.ts`: `createAxisWorkbenchPanels()` entry with `singletonKey`
   (plus `locked` / `closable` as appropriate) and an optional panelLibrary entry.
5. Navigation (optional): nav id in the manifest; nav entry/order in defaults AND in every
   preset's `buildNavigation`; register a `createAxisNavigationPanelAction` in
   `axisWorkbenchRegistry.ts`; add an `axisNavigationActiveState.ts` tint if applicable.
6. Preset docks: add to `buildDock()` in the presets if the panel is docked by default.
7. Runtime-hosting panels: build the types/controller/runtime/host/data quintet
   (see next section).
8. Tests: pure modules unit-tested; e2e for dock/navigation behavior.

## Runtime adapters

An adapter is a filesystem convention, not a registry entry: create the directory
`<x>/` under `axis-workbench/` holding the quintet `<x>/types.ts` +
`<x>Controller.ts` + `<x>Runtime.ts` + `<x>Host.ts` + `<x>Data.ts`, following the
`fc/` template. The host factory (e.g. `createAxisFcWorkbenchHost()`) is the
**single file allowed to import app modules** (editor/device runtime); controllers,
runtimes, and data modules stay pure and unit-tested. The panel is wired the normal
way in `axisWorkbenchRegistry.ts` (its part types come from `<x>/types.ts`); it then
mounts via `bindAxisRuntimeHost({ runtime, host, onSnapshot, start })` from
`runtimeBinding.ts`. `runtimeHostStack.ts` is a LIFO stack so multiple panels can
bind concurrently.

## Testing convention

Vitest runs in the node environment — **no DOM**. `.svelte` components are never
unit-mounted. Extract pure logic into `.ts` modules with a co-located
`test/<name>.test.ts` (examples: `widgetEstWidths.test.ts`, `paramWidgetState.test.ts`).
Interaction and rendering coverage is Playwright e2e: `e2e/*.spec.ts` with
`bootCleanWorkbench` from `e2e/support/workbench.ts`,
viewport width ≥ 1366, and stable selectors/data-attributes.

Rune STORES (`*.svelte.ts`) are testable despite the above: name the file
`*.runes.test.ts` and it runs in the `runes` vitest project, which compiles runes
against the client runtime. See `src/lib/CLAUDE.md` → Testing reality for the
constraint that makes the naming load-bearing.

## Theming

- `workbench/` components use `--aw-*` tokens ONLY. A unit test fails on hex color
  literals in `workbench/svelte/*.svelte`.
- `axis-workbench/` components may use app tokens (`--accent`, `--bg2`, `--text`,
  `--danger`, `--ok`, `--amber`, `--font-mono`) and `--aw-*` tokens, but **never hex
  literals**.

## Persistence and normalization

The normalization chain in `axisWorkbenchStore.svelte.ts` (migrate → ensureGridControls →
pruneRetiredRail → ensureMobileBottomNav) runs on every load over previously-normalized
documents. It MUST stay idempotent: running it twice must equal running it once,
otherwise stored user layouts corrupt incrementally on each app start. Any change to a
normalization step needs an idempotence check in its unit test.

## App coupling and the extraction seam

`workbench/` is extraction-ready today (zero app imports — keep it that way).
`axis-workbench/` intentionally couples to the app; the honest list of coupling edges:

- `../../editor.svelte` — the central coupling (about a dozen importing files).
- `../../forgefx` — device runtime hosts + store persistence.
- `../../history.svelte`, `../../types`.
- `$lib/overlay/overlays.svelte` — modal open-state + Escape priority
  (`axisWorkbenchRegistry.ts` reads/writes the Axis-hub overlay here; the Theme/appearance
  controls live inside the Axis hub's Theme tab, so there is no separate theme nav entry;
  `AxisPresetBrowserSearchOverlay.svelte` renders through `$lib/ui/Dialog.svelte`).
- Directly embedded app components: `SignalGrid`, `BlockEditor`, `FcEditor`,
  `VirtualScreen`, `ModifierEditorCore`, `library.svelte`.

The host-factory seam is the decoupling model: push all editor/device-runtime access into
the host factories, keep runtimes/controllers/data pure. If a future extraction moves
`workbench/` (and possibly the binding skeleton) to its own repository, the host
factories and embedded app components are exactly what stays behind.

## Tooling and process

- Scaffolding: `/new-widget`, `/new-panel`, `/new-runtime-adapter` walk the recipes above
  as checklists.
- Review: run the `workbench-reviewer` agent over the diff before committing framework
  changes.
- Framework changes are tracked in Plane (see root `CLAUDE.md`, Task tracking section).
