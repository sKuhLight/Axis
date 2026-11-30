import {
  WORKBENCH_PARAMETER_SOURCE_EDGE_DROP_ACTION,
  createCustomPanelFromParameterSourcesCommands,
  createParameterWidgetsForZoneCommands,
  isDockRegionId,
  panelWidgetZoneId,
  parseWorkbenchParameterSource,
  selectActiveLayout,
  selectPanelLocation,
  selectVisibleWidgetsByZone,
  type DockRegionId,
  type JsonObject,
  type WorkbenchActionHandler,
  type WorkbenchCommand,
  type WorkbenchController,
  type WorkbenchDocument,
  type WorkbenchParameterSource
} from '../workbench';
import { axisParameterSourcesFromCurrentEditor } from './axisParameterSources';

export const AXIS_PIN_SELECTED_PARAMETERS_ACTION = 'axis.pinSelectedParameters';
export const AXIS_PARAMETER_SOURCE_EDGE_DROP_ACTION = WORKBENCH_PARAMETER_SOURCE_EDGE_DROP_ACTION;
export const AXIS_CUSTOM_PANEL_TYPE = 'axis.customPanel';
/** The one panel every "add a control" path collects into (renamable like any panel). */
export const AXIS_CONTROLS_PANEL_TITLE = 'Quick Controls';
export type AxisParameterSourceProvider = () => WorkbenchParameterSource[] | Promise<WorkbenchParameterSource[]>;

// A dropped parameter never spawns a tab per param: a fresh panel gets the shared "Quick Controls" name so
// several blocks' key controls collect in ONE panel. An explicit `title` arg (e.g. the "pin this page"
// path) still wins.
function titleForSources(): string {
  return AXIS_CONTROLS_PANEL_TITLE;
}

/** The ONE Quick Controls panel, by title — the identity a plain pin collects into. Null when the
 *  document has none yet (the pin then creates it). Unlike {@link axisCollectPanelId} this never picks a
 *  user's own custom panel: a pin must not append into a foreign panel just because it is docked near. */
export function axisQuickControlsPanelId(doc: WorkbenchDocument): string | null {
  const layout = selectActiveLayout(doc);
  if (!layout) return null;
  const found = Object.values(layout.panels)
    .filter((panel) => panel.type === AXIS_CUSTOM_PANEL_TYPE && (panel.title ?? '').trim() === AXIS_CONTROLS_PANEL_TITLE)
    .sort((x, y) => x.id.localeCompare(y.id));
  return found[0]?.id ?? null;
}

/**
 * The custom panel an edge (empty dock space) drop should COLLECT into, or null
 * to create a fresh "Controls" panel. Prefers a custom panel already sitting in
 * the dropped region (drop near your controls panel → it grows); otherwise, when
 * exactly one custom panel exists anywhere, collect into that; else start fresh.
 * Pure so the collect rule is unit-tested.
 */
export function axisCollectPanelId(doc: WorkbenchDocument, region: DockRegionId): string | null {
  const layout = selectActiveLayout(doc);
  if (!layout) return null;
  const customPanels = Object.values(layout.panels)
    .filter((panel) => panel.type === AXIS_CUSTOM_PANEL_TYPE)
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!customPanels.length) return null;
  const inRegion = customPanels.find((panel) => selectPanelLocation(doc, panel.id)?.region === region);
  if (inRegion) return inRegion.id;
  return customPanels.length === 1 ? customPanels[0].id : null;
}

/** Append parameter-source widgets to a panel, dock it when it is parked and show it. */
function appendSourcesCommands(controller: WorkbenchController, panelId: string, sources: WorkbenchParameterSource[], region: DockRegionId = 'main') {
  const zone = panelWidgetZoneId(panelId);
  const panel = selectActiveLayout(controller.document)?.panels[panelId];
  const startIndex = selectVisibleWidgetsByZone(controller.document, zone).length;
  const commands: WorkbenchCommand[] = [];
  // The first control a never-touched custom panel receives names it "Quick Controls" (there is ONE panel).
  if (panel && startIndex === 0 && (panel.title ?? '') === 'Custom Panel') {
    commands.push({ type: 'panel.rename', panelId, title: AXIS_CONTROLS_PANEL_TITLE });
  }
  commands.push(...createParameterWidgetsForZoneCommands(controller.document, sources, { zone, index: startIndex }));
  // Collecting into a parked panel would leave the controls off-screen: dock it, then show it.
  const docked = selectPanelLocation(controller.document, panelId);
  if (!docked) commands.unshift({ type: 'panel.move', panelId, to: { kind: 'region', region } });
  commands.push({ type: 'panel.activate', panelId });
  return commands;
}

function numericParamId(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function sourceParamId(source: WorkbenchParameterSource): number | null {
  return numericParamId(source.binding.target.paramId);
}

function panelIdFromArgs(args: JsonObject | undefined): string | null {
  const value = args?.panelId;
  return typeof value === 'string' && value.trim() ? value : null;
}

function isAxisCustomPanel(controller: WorkbenchController, panelId: string): boolean {
  const layout = selectActiveLayout(controller.document);
  return layout?.panels[panelId]?.type === AXIS_CUSTOM_PANEL_TYPE;
}

function paramIdsFromArgs(args: JsonObject | undefined): number[] | null {
  const single = numericParamId(args?.paramId);
  if (single != null) return [single];
  const many = args?.paramIds;
  if (!Array.isArray(many)) return null;
  const out = many.map(numericParamId).filter((id): id is number => id != null);
  return out.length ? out : null;
}

function filterSourcesByParamIds(sources: WorkbenchParameterSource[], paramIds: number[] | null): WorkbenchParameterSource[] {
  if (!paramIds) return sources;
  const used = new Set<string>();
  const out: WorkbenchParameterSource[] = [];
  for (const paramId of paramIds) {
    for (const source of sources) {
      if (used.has(source.id) || sourceParamId(source) !== paramId) continue;
      used.add(source.id);
      out.push(source);
    }
  }
  return out;
}

export function createAxisPinSelectedParametersAction(
  getSources: AxisParameterSourceProvider = axisParameterSourcesFromCurrentEditor
): WorkbenchActionHandler {
  return {
    id: AXIS_PIN_SELECTED_PARAMETERS_ACTION,
    run: async ({ controller, args }) => {
      const allSources = await getSources();
      const filteredSources = filterSourcesByParamIds(allSources, paramIdsFromArgs(args));
      const limit = typeof args?.limit === 'number' && Number.isFinite(args.limit) ? Math.max(1, Math.floor(args.limit)) : undefined;
      const sources = limit ? filteredSources.slice(0, limit) : filteredSources;
      if (!sources.length) return;

      // When a target custom panel is named (touch/context-menu path), append the
      // sources into it instead of creating a new panel — mirrors the drag drop
      // onto an existing AxisCustomPanel. Falls back to new-panel creation if the
      // named panel isn't a live custom panel.
      const panelId = panelIdFromArgs(args);
      if (panelId && isAxisCustomPanel(controller, panelId)) {
        controller.dispatchMany(appendSourcesCommands(controller, panelId, sources, 'right'));
        return;
      }

      // No explicit title: a pin collects into the ONE Quick Controls panel, resolved by its title
      // (identity), never by the drop heuristic — a plain pin must not land in a user's foreign panel.
      // When none exists the create path below makes it (named "Quick Controls").
      const explicitTitle = typeof args?.title === 'string' && args.title.trim() ? args.title.trim() : null;
      if (!explicitTitle) {
        const quickId = axisQuickControlsPanelId(controller.document);
        if (quickId) {
          controller.dispatchMany(appendSourcesCommands(controller, quickId, sources, 'right'));
          return;
        }
      }

      controller.dispatchMany(
        createCustomPanelFromParameterSourcesCommands(controller.document, sources, {
          panelType: AXIS_CUSTOM_PANEL_TYPE,
          title: explicitTitle ?? titleForSources(),
          region: 'right'
        })
      );
    }
  };
}

export function createAxisParameterSourceEdgeDropAction(): WorkbenchActionHandler {
  return {
    id: AXIS_PARAMETER_SOURCE_EDGE_DROP_ACTION,
    run: async ({ controller, args }) => {
      const raw = typeof args?.source === 'string' ? args.source : '';
      const source = parseWorkbenchParameterSource(raw);
      if (!source) return;
      const region = typeof args?.region === 'string' && isDockRegionId(args.region) ? args.region : 'right';
      const title = typeof args?.title === 'string' && args.title.trim() ? args.title.trim() : titleForSources();

      // Tab-bar drop (T21 directive #2): a control dropped onto a panel stack's
      // tab bar makes a NEW "Controls" panel as a tab at that spot (rather than
      // collecting into an existing panel) — the design's "drop onto the tabs =
      // new tab" rule, applied to parameters.
      const tabStackId = typeof args?.tabStackId === 'string' && args.tabStackId.trim() ? args.tabStackId : null;
      if (tabStackId) {
        const rawIndex = args?.index;
        const index = typeof rawIndex === 'number' && Number.isFinite(rawIndex) ? Math.max(0, Math.floor(rawIndex)) : undefined;
        controller.dispatchMany(
          createCustomPanelFromParameterSourcesCommands(controller.document, [source], {
            panelType: AXIS_CUSTOM_PANEL_TYPE,
            title,
            target: { kind: 'tab', tabStackId, index }
          })
        );
        return;
      }

      // Collect into an existing controls panel (dropping into empty space near
      // one grows it) instead of spawning a new tab per parameter. Only when no
      // suitable panel exists do we create a fresh, generically-named "Controls"
      // panel that subsequent drops then collect into.
      const collectId = axisCollectPanelId(controller.document, region);
      if (collectId) {
        controller.dispatchMany(appendSourcesCommands(controller, collectId, [source], region));
        return;
      }

      controller.dispatchMany(
        createCustomPanelFromParameterSourcesCommands(controller.document, [source], {
          panelType: AXIS_CUSTOM_PANEL_TYPE,
          title,
          region
        })
      );
    }
  };
}
