// Custom-panel tiles: what a widget contributes to the panel's board.
//
// A panel's transport widgets are read into tile info before the board takes them over (M11 B2). This
// module only reads the generic widget record — the block a bound parameter belongs to (the group), the
// parameter's label and the panel's own options. Pure, so it is unit-tested in node.

import type { JsonObject, WidgetInstance } from '../workbench';

/** A widget placed on the panel board. */
export interface CustomPanelTileInfo {
  widgetId: string;
  /** Bound block + parameter (absent for widget types that are not parameter controls). */
  effectId?: number;
  paramId?: number;
  label: string;
  /** The block a quick control belongs to: the group's name and its stable key. */
  blockLabel: string;
  blockKey: string;
  /** The block's accent colour, when the parameter source carried one. */
  color?: string;
  /** Not a parameter control (a tuner widget, a user divider, …). */
  foreign: boolean;
  /** A board control, or a user divider widget (drawn as a labelled band, not a tile). */
  kind: 'control' | 'divider';
  /** A user divider's persisted sort anchor (the control it was added for) and whether it trails it. */
  headId?: string;
  dividerAfter?: boolean;
}

function readString(source: JsonObject | undefined, key: string): string | undefined {
  const value = source?.[key];
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function readNumber(source: JsonObject | undefined, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const value = source?.[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return undefined;
}

export const PANEL_FOREIGN_BLOCK_KEY = 'widgets';

/** Read one widget as a board tile. */
export function customPanelTileInfo(widget: WidgetInstance): CustomPanelTileInfo {
  const target = widget.binding?.target ?? {};
  const effectId = readNumber(target, 'effectId', 'eid');
  const paramId = readNumber(target, 'paramId', 'pid');
  const isParam = widget.type === 'axis.paramControl';
  const blockLabel = readString(target, 'block') ?? readString(target, 'blockLabel') ?? readString(target, 'family') ?? readString(widget.state, 'block') ?? '';
  const label = readString(target, 'param') ?? readString(target, 'label') ?? readString(target, 'paramLabel') ?? readString(widget.state, 'label') ?? '';
  if (widget.type === 'axis.divider') {
    return {
      widgetId: widget.id,
      label: readString(widget.state, 'label') ?? '',
      blockLabel: 'Widgets',
      blockKey: PANEL_FOREIGN_BLOCK_KEY,
      foreign: true,
      kind: 'divider',
      ...(readString(widget.state, 'headId') ? { headId: readString(widget.state, 'headId') } : {}),
      ...(widget.state?.after === true ? { dividerAfter: true } : {})
    };
  }
  if (!isParam) {
    return {
      widgetId: widget.id,
      label: label || widget.type,
      blockLabel: 'Widgets',
      blockKey: PANEL_FOREIGN_BLOCK_KEY,
      color: readString(widget.state, 'color'),
      foreign: true,
      kind: 'control'
    };
  }
  const block = blockLabel || 'Block';
  return {
    widgetId: widget.id,
    effectId,
    paramId,
    label: label || 'Parameter',
    blockLabel: block,
    blockKey: block.toLowerCase(),
    color: readString(widget.state, 'color') ?? readString(target, 'color'),
    foreign: false,
    kind: 'control'
  };
}

/** Every visible widget of a panel zone, in zone order. */
