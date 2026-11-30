// WP10 source geometry: the served editor geometry (codec `editorGeometry.ts`) as Axis sees it.
//
// The server already resolved every rect with the codec's page resolver — its offsetX rule is
// "set-and-carry", and a control left of the parameter field is region `side`. Axis NEVER re-derives that
// geometry; it only validates what arrived and projects the served rects onto the board (sourceProjection).
//
// Tolerant by design: unknown fields are ignored, and a shape that cannot be used (no schema, no grid, a
// zero pitch) parses to null so the caller builds the page degraded instead. Pure (sourceProjection.test.ts).

import type {
  DeviceLayoutSource,
  EditorGeometryIssue,
  EditorOccurrenceGeometry,
  EditorPageGeometry,
  EditorRect,
  LayoutControlSpan,
  LayoutPage,
  LayoutPageGrid,
} from '../../types';

/** Cells per source slot horizontally (one knob slot = UX cells wide). */
export const UX = 2;
/** Cells per source slot vertically (one control row = UY cells tall). */
export const UY = 3;
/** Version of the projection contract: part of the board compile key (T7). 5 = F1's half-of-the-pages rule (a
 *  mixer key common to `ceil(mixerPages / 2)` pages goes to Fixed at its most frequent cell); 4 = F5 (the block
 *  meter is a Fixed item at the right of the area; 3 was F4, the Fixed area as the UNION of the mixer column; 2
 *  was the every-page intersection). A stored board of an older version is rebuilt. */
export const PROJECTION_VERSION = 5;

const REGIONS = ['parameters', 'mixer', 'page', 'side'] as const;
const HOWS = ['exact', 'col', 'cursor', 'fixed-anchor', 'none'] as const;
const KINDS = [
  'knob',
  'toggle',
  'slider',
  'dropdown',
  'graph',
  'spacer',
  'button',
  'meter',
  'label',
  'readout',
  'unknown',
  'sectionLabel',
  'separator',
  'fixedButton',
] as const;
const ISSUES = [
  'unknown-widget',
  'no-template',
  'no-mixer-region',
  'no-anchor',
  'cursor-after-conditional',
  'outside-canvas',
  'zero-extent',
  'synthetic',
] as const;
const STATUSES = ['complete', 'partial', 'none'] as const;
const ORIENTATIONS = ['vertical', 'horizontal'] as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const isOneOf = <T extends string>(v: unknown, list: readonly T[]): v is T =>
  typeof v === 'string' && (list as readonly string[]).includes(v);

/** A finite px rectangle, or null. Unknown fields are dropped. */
export function parseRect(raw: unknown): EditorRect | null {
  if (!isObj(raw)) return null;
  const x = num(raw.x);
  const y = num(raw.y);
  const w = num(raw.w);
  const h = num(raw.h);
  return x === null || y === null || w === null || h === null ? null : { x, y, w, h };
}

/** A page grid (origin + pitch) with its resolved column/row counts; null when unusable. */
export function parsePageGrid(raw: unknown): (LayoutPageGrid & { cols: number; rows: number }) | null {
  if (!isObj(raw)) return null;
  const x = num(raw.x);
  const y = num(raw.y);
  const dx = num(raw.dx);
  const dy = num(raw.dy);
  const cols = num(raw.cols);
  const rows = num(raw.rows);
  if (x === null || y === null || dx === null || dy === null || cols === null || rows === null) return null;
  if (!(dx > 0) || !(dy > 0)) return null;
  return { x, y, dx, dy, cols: Math.max(0, Math.trunc(cols)), rows: Math.max(0, Math.trunc(rows)) };
}

/** One control's occurrence geometry; null when the shape cannot be used (the caller keeps the control
 *  unresolvable rather than guessing a rect). */
export function parseOccurrenceGeometry(raw: unknown): EditorOccurrenceGeometry | null {
  if (!isObj(raw) || !isOneOf(raw.region, REGIONS) || !isOneOf(raw.how, HOWS) || !isOneOf(raw.kind, KINDS)) {
    return null;
  }
  const rect = raw.rect == null ? null : parseRect(raw.rect);
  if (raw.rect != null && !rect) return null;
  const out: EditorOccurrenceGeometry = {
    rect,
    region: raw.region,
    how: raw.how,
    kind: raw.kind,
    compact: raw.compact === true,
  };
  const col = num(raw.col);
  if (col !== null) out.col = col;
  const row = num(raw.row);
  if (row !== null) out.row = row;
  if (isOneOf(raw.orientation, ORIENTATIONS)) out.orientation = raw.orientation;
  if (isOneOf(raw.issue, ISSUES)) out.issue = raw.issue;
  return out;
}

/** The data-driven extent of a label / separator, when the server sent one. */
export function parseControlSpan(raw: unknown): LayoutControlSpan | undefined {
  if (!isObj(raw)) return undefined;
  const out: LayoutControlSpan = {};
  const cols = num(raw.cols);
  const px = num(raw.px);
  const height = num(raw.height);
  if (cols !== null) out.cols = cols;
  if (px !== null) out.px = px;
  if (height !== null) out.height = height;
  return Object.keys(out).length ? out : undefined;
}

/** One page's served geometry; null when the payload cannot be projected (unknown schema, no grid, a
 *  zero pitch) — the page is then built degraded. */
export function parsePageGeometry(raw: unknown): EditorPageGeometry | null {
  if (!isObj(raw) || raw.schema !== 1 || !isOneOf(raw.status, STATUSES)) return null;
  const canvas = parseRect(raw.canvas);
  const parameters = parsePageGrid(raw.parameters);
  if (!canvas || !parameters) return null;
  const issues: EditorPageGeometry['issues'] = [];
  if (Array.isArray(raw.issues)) {
    for (const entry of raw.issues) {
      if (!isObj(entry) || typeof entry.oid !== 'string' || !isOneOf(entry.issue, ISSUES)) continue;
      issues.push({ oid: entry.oid, issue: entry.issue });
    }
  }
  const mixer = raw.mixer == null ? null : parsePageGrid(raw.mixer);
  if (raw.mixer != null && !mixer) return null;
  const divider = mixer && isObj(raw.mixer) && raw.mixer.divider != null ? parseRect(raw.mixer.divider) : null;
  if (mixer && isObj(raw.mixer) && raw.mixer.divider != null && !divider) return null;
  const side = raw.side == null ? null : parseRect(raw.side);
  if (raw.side != null && !side) return null;
  return {
    schema: 1,
    status: raw.status,
    canvas,
    parameters,
    ...(mixer ? { mixer: { ...mixer, ...(divider ? { divider } : {}) } } : {}),
    ...(side ? { side } : {}),
    issues,
  };
}

/** The served layout provenance (`layout.source`); null when absent or malformed. */
export function parseLayoutSource(raw: unknown): DeviceLayoutSource | null {
  if (!isObj(raw)) return null;
  const device = raw.device;
  if (!isOneOf(device, ['fm3', 'fm9', 'axe-fx-iii', 'am4'])) return null;
  if (typeof raw.editor !== 'string' || typeof raw.revision !== 'string' || typeof raw.codecVersion !== 'string') {
    return null;
  }
  const schema = num(raw.schema);
  if (schema === null) return null;
  return {
    device,
    editor: raw.editor,
    editorVersion: typeof raw.editorVersion === 'string' ? raw.editorVersion : null,
    schema,
    revision: raw.revision,
    codecVersion: raw.codecVersion,
  };
}

/** `complete` per the WP10 contract: schema 1 and the resolver found a rect for every rendered control. */
export function isCompletePage(page: Pick<LayoutPage, 'geometry'> | null | undefined): boolean {
  return page?.geometry?.schema === 1 && page.geometry.status === 'complete';
}
