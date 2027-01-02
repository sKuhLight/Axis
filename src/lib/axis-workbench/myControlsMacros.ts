import { selectActiveLayout, selectVisibleWidgetsByZone, type WidgetInstance, type WorkbenchCommand, type WorkbenchDocument } from '../workbench';
import { AXIS_MY_CONTROLS_ZONE } from './myControlsPanel';
import { axisSectionHeaderLabel, isAxisSectionHeader } from './myControlsSections';

/**
 * Where macro buttons sit in Pinned Controls.
 *
 * A macro is either in the strip at the top of the panel or placed among the pinned controls as an
 * `axis.macro` widget. The widget only points at the macro (`state.macroId`), so having no visible
 * widget IS being in the strip: removing the widget, or the whole section around it, sends the
 * button back to the strip instead of losing the macro.
 */
export const AXIS_MACRO_WIDGET_TYPE = 'axis.macro';

/** `strip`, `start`, `end`, `section:<header widget id>` or `after:<widget id>`. */
export type AxisMacroPlace = string;
export interface AxisMacroPlaceOption { value: AxisMacroPlace; label: string }

const macroWidgetId = (macroId: string) => `${AXIS_MACRO_WIDGET_TYPE}.${macroId}`;
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

export function axisWidgetMacroId(widget: Pick<WidgetInstance, 'type' | 'state'>): string | null {
  return widget.type === AXIS_MACRO_WIDGET_TYPE ? text(widget.state?.macroId) || null : null;
}

/** Ids of the macros placed among the controls. Every other macro belongs in the strip. */
export function axisPlacedMacroIds(doc: WorkbenchDocument): Set<string> {
  return new Set(selectVisibleWidgetsByZone(doc, AXIS_MY_CONTROLS_ZONE).flatMap((widget) => axisWidgetMacroId(widget) ?? []));
}

/** The panel's widgets without the macro being placed, which must not count as its own neighbour. */
function neighbours(doc: WorkbenchDocument, macroId: string | null): WidgetInstance[] {
  return selectVisibleWidgetsByZone(doc, AXIS_MY_CONTROLS_ZONE).filter((widget) => !macroId || axisWidgetMacroId(widget) !== macroId);
}

/**
 * Every place a macro button can go, in panel order. Unlike a pin, a macro can also go below a bare
 * divider, which is told apart by the item that follows it.
 */
export function axisMacroPlaceOptions(
  doc: WorkbenchDocument,
  macroId: string | null,
  macroName: (id: string) => string | undefined
): { sections: AxisMacroPlaceOption[]; after: AxisMacroPlaceOption[] } {
  const widgets = neighbours(doc, macroId);
  const nameOf = (widget: WidgetInstance): string => {
    const placed = axisWidgetMacroId(widget);
    if (placed) return `${macroName(placed) ?? 'Deleted'} (macro)`;
    const block = text(widget.state?.block);
    return `${text(widget.state?.label) || 'Control'}${block ? ` (${block})` : ''}`;
  };
  const sections: AxisMacroPlaceOption[] = [];
  const after: AxisMacroPlaceOption[] = [];
  widgets.forEach((widget, index) => {
    if (!isAxisSectionHeader(widget)) {
      after.push({ value: `after:${widget.id}`, label: nameOf(widget) });
      return;
    }
    const next = widgets[index + 1];
    const label = axisSectionHeaderLabel(widget)
      || (next && !isAxisSectionHeader(next) ? `Divider above ${nameOf(next)}` : 'Empty divider');
    sections.push({ value: `section:${widget.id}`, label });
  });
  return { sections, after };
}

/** Commands that put a macro's button at `place`. A neighbour that is gone by now means the end. */
export function axisPlaceMacroCommands(doc: WorkbenchDocument, macroId: string, place: AxisMacroPlace): WorkbenchCommand[] {
  const id = macroWidgetId(macroId);
  const existing = selectActiveLayout(doc)?.widgets[id];
  if (place === 'strip') return existing && existing.zone !== 'hidden' ? [{ type: 'widget.hide', widgetIds: [id] }] : [];
  const index = placeIndex(neighbours(doc, macroId), place);
  if (existing) return [{ type: 'widget.move', widgetIds: [id], zone: AXIS_MY_CONTROLS_ZONE, index }];
  const widget: WidgetInstance = { id, type: AXIS_MACRO_WIDGET_TYPE, zone: AXIS_MY_CONTROLS_ZONE, order: 0, size: 'default', state: { macroId } };
  return [{ type: 'widget.add', widget, zone: AXIS_MY_CONTROLS_ZONE, index }];
}

function placeIndex(widgets: WidgetInstance[], place: AxisMacroPlace): number {
  if (place === 'start') return 0;
  const split = place.indexOf(':');
  const anchor = split < 0 ? -1 : widgets.findIndex((widget) => widget.id === place.slice(split + 1));
  if (anchor < 0) return widgets.length;
  if (place.startsWith('after:')) return anchor + 1;
  const nextHeader = widgets.findIndex((widget, index) => index > anchor && isAxisSectionHeader(widget));
  return nextHeader < 0 ? widgets.length : nextHeader;
}
