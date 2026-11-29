// WP10 Stage 4b: a dev report of a source board — what the served geometry became.
//
// Markdown, meant to be pasted into a session log or a Plane comment: the source identity (device, editor,
// revision, firmware, selectors, compile key), one table per page with every occurrence (id, caption, symbol,
// owner, widget, how the source anchored it, its px rect, its cell rect, the residual and its class), the
// counts by class, and the catalog's own classification. Pure (sourceReport.test.ts).

import type { DeviceLayout } from '../../types';
import type { SourceBoardResult, SourceCatalogClass, SourceOccurrence } from './sourceBoard';

const rect = (r: { x: number; y: number; w: number; h: number } | undefined): string =>
  r ? `${r.x},${r.y},${r.w},${r.h}` : '—';

const residual = (r: { x: number; y: number } | undefined): string => (r ? `${r.x.toFixed(2)},${r.y.toFixed(2)}` : '—');

const cell = (v: string | number | null | undefined): string => {
  const text = v == null ? '' : String(v);
  return text.replace(/\|/g, '\\|') || '—';
};

const firmware = (layout: DeviceLayout | null | undefined, sourceOverride?: string): string => {
  const selection = layout?.selection;
  if (!selection && !sourceOverride) return '—';
  const fw = selection?.firmware ? `${selection.firmware.major}.${selection.firmware.minor}` : 'unknown';
  return `${fw} (${sourceOverride ?? selection?.firmwareSource ?? 'unknown'})`;
};

/** The extra header facts a caller can supply (provenance, storage, a firmware source override). */
export interface SourceReportOptions {
  /** Where the layout came from: `generated` / `custom` (or any label the caller wants shown). */
  provenance?: string;
  /** The persistence key the layout is stored under. */
  storageKey?: string;
  /** Prints this instead of `layout.selection.firmwareSource` (e.g. `running` vs an assumed one). */
  firmwareSource?: string;
}

const selectors = (layout: DeviceLayout | null | undefined): string => {
  const entries = Object.entries(layout?.selection?.selectors ?? {});
  return entries.length ? entries.map(([name, value]) => `${name}=${value ?? '—'}`).join(' · ') : '—';
};

/** Counts of one page's occurrences by class, in a stable order. */
export function classCounts(occurrences: readonly SourceOccurrence[]): Map<string, number> {
  const order = ['placed', 'fixed', 'represented', 'header', 'hidden', 'foreign', 'unbound', 'unresolved-geometry', 'duplicate', 'overflow', 'decoration', 'spacer', 'extras'];
  const out = new Map<string, number>();
  for (const cls of order) {
    const n = occurrences.filter((o) => o.cls === cls).length;
    if (n) out.set(cls, n);
  }
  return out;
}

const countsLine = (counts: Map<string, number>): string =>
  [...counts].map(([cls, n]) => `${cls} ${n}`).join(' · ') || 'none';

/** The catalog's counts by class. */
function catalogCounts(result: SourceBoardResult): string {
  const classes: SourceCatalogClass[] = ['fixed', 'placed', 'represented', 'header', 'hidden', 'inactive', 'extra', 'library'];
  return classes.map((cls) => `${cls} ${result.catalog.filter((c) => c.cls === cls).length}`).join(' · ');
}

/** Render the report of one built source board. */
export function sourceReport(
  result: SourceBoardResult,
  layout: DeviceLayout | null | undefined,
  options: SourceReportOptions = {},
): string {
  const source = layout?.source;
  const out: string[] = [];
  out.push(`# Source board — ${layout?.family ?? '?'}${layout?.variantName ? ` / ${layout.variantName}` : ''}`);
  out.push('');
  out.push('| | |');
  out.push('|---|---|');
  out.push(`| Status | ${result.status} |`);
  out.push(`| Compile key | ${result.compileKey} |`);
  out.push(`| Device | ${source?.device ?? '—'} |`);
  out.push(`| Editor | ${source ? `${source.editor}${source.editorVersion ? ` ${source.editorVersion}` : ''}` : '—'} |`);
  out.push(`| Editor version | ${source?.editorVersion ?? '—'} |`);
  out.push(`| Codec version | ${source?.codecVersion ?? '—'} |`);
  out.push(`| Geometry schema | ${source?.schema ?? '—'} |`);
  out.push(`| Source revision | ${source?.revision ?? '—'} |`);
  out.push(`| Layout revision | ${layout?.revision ?? '—'} |`);
  out.push(`| Selection | ${layout?.selection?.id ?? '—'} |`);
  out.push(`| Firmware | ${firmware(layout, options.firmwareSource)} |`);
  out.push(`| Selectors | ${selectors(layout)} |`);
  out.push(`| Provenance | ${options.provenance ?? '_not served yet (Stage 5)_'} |`);
  if (options.storageKey != null) out.push(`| Storage key | ${options.storageKey} |`);
  out.push(`| Pages | ${result.pages.length} |`);
  out.push(`| Page names | ${result.pages.map((p) => `${p.name} (${p.mode}, ${p.canvas.cols}×${p.canvas.rows})`).join(' · ') || '—'} |`);
  const fixed = result.board.fixed;
  if (fixed?.items.length) {
    const items = fixed.items.map((it) => ('key' in it ? `${it.key} ${it.x},${it.y} ${it.w}×${it.h}` : it.kind));
    out.push(`| Fixed area (union of the mixer column) | ${fixed.cols} cells · ${items.join(' · ')} |`);
  } else {
    out.push('| Fixed area (union of the mixer column) | — (no page shows a mixer) |');
  }
  out.push(`| Placeholders | ${result.placeholders.length} |`);
  out.push('');

  for (const info of result.pages) {
    // Group by the BOARD page: a layout that repeats a served name gets made-unique board names, and the
    // served one would merge two pages' rows.
    const rows = result.occurrences.filter((o) => o.page === info.name);
    const source = info.sourceName && info.sourceName !== info.name ? ` · source: ${info.sourceName}` : '';
    out.push(`## ${info.name} — ${info.canvas.cols} × ${info.canvas.rows} cells (${info.mode})${source}`);
    out.push('');
    out.push('| oid | label | symbol/id | owner | rawWidget | placement | src rect | grid rect | residual | class/reason |');
    out.push('|---|---|---|---|---|---|---|---|---|---|');
    for (const o of rows) {
      out.push(
        `| ${cell(o.oid)} | ${cell(o.label)} | ${cell(o.symbol ? `${o.symbol}/${o.paramId ?? '—'}` : o.paramId)} | ${cell(o.owner == null ? 'self' : o.owner)} | ${cell(o.rawWidget)} | ${cell(o.how)} | ${rect(o.src)} | ${rect(o.grid)} | ${residual(o.residual)} | ${cell(o.reason ? `${o.cls}: ${o.reason}` : o.cls)} |`,
      );
    }
    out.push('');
    out.push(`**Counts:** ${countsLine(classCounts(rows))}`);
    out.push('');
  }

  const unplaced = result.catalog.filter((c) => c.cls === 'library');
  out.push('## Catalog');
  out.push('');
  out.push(catalogCounts(result));
  if (unplaced.length) {
    out.push('');
    out.push(`Library only (no page shows them): ${unplaced.map((c) => c.key).join(', ')}`);
  }
  const diagnostics = result.diagnostics.filter((d) => d.kind !== 'active-without-occurrence');
  if (diagnostics.length) {
    out.push('');
    out.push('## Diagnostics');
    out.push('');
    for (const d of diagnostics) {
      const where = d.page ? `${d.page}: ` : '';
      const what = d.from != null || d.to != null ? ` (${d.from ?? '—'} → ${d.to ?? '—'})` : '';
      out.push(`- ${where}${d.kind}${d.key ? ` \`${d.key}\`` : ''}${d.oid ? ` \`${d.oid}\`` : ''}${what}`);
    }
  }
  out.push('');
  return out.join('\n');
}
