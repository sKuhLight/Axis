/**
 * Quick Build card order (M8a, data only) — the *-Edit order reproduced from the labels the codec roster
 * carries.
 *
 * Shape: Inputs first (instance order; the last input is the USB one), then Outputs, then the FX blocks
 * sorted by their locale-independent `sortKey`. The FX-loop pair (Return/Send) travels as one group — the
 * codec prefixes its key with `feedback` (the editor's own component names) so it sits between Enhancer and
 * Filter — and keeps Return before Send. Instances expand in id order; a single-instance block is unnumbered.
 *
 * Pure: no app/store imports. The caller passes the roster rows (codec `effectRoster()` through the API),
 * the model's input/output counts and its REQUIRED per-slug instance caps, and a placeable predicate.
 */
export type QuickBuildGroup = 'in' | 'out' | 'loop' | 'block';

/** The subset of a roster row this module needs (the codec row's additive Quick Build fields). */
export interface QuickBuildRosterRow {
  slug: string;
  name: string;
  /** Base effect id of the family. */
  page: number;
  /** The *-Edit Quick Build label (falls back to `name`). */
  label?: string;
  /** Locale-independent sort key (falls back to a key derived from the label). */
  sortKey?: string;
  group?: QuickBuildGroup;
  labelSource?: 'editor' | 'roster';
  /** The family's max addressable instances (the model cap still wins). */
  instances?: number;
}

/** The device the order is built for. */
export interface QuickBuildModel {
  /** Total inputs INCLUDING the USB input (it is always the last one). */
  inputs: number;
  outputs: number;
  /** REQUIRED per-slug instance cap, derived from the profile's `instanceLimits`. An omitted slug expands
   *  to ONE card — never the roster family maximum (which defaults to 4 for an unknown family). */
  instances: Record<string, number>;
}

export interface QuickBuildCard {
  slug: string;
  /** The editor block label (e.g. "Multiband Comp"). */
  label: string;
  /** The card name including the instance where the family has more than one ("Amp 1", "Input USB"). */
  name: string;
  group: QuickBuildGroup;
  /** 1-based instance id. */
  instance: number;
  /** Base effect id of the family. */
  page: number;
}

/** Locale-independent sort key: lowercase, punctuation/spaces stripped (stable across machines). */
export function quickBuildSortKey(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

const rowLabel = (row: QuickBuildRosterRow): string => row.label ?? row.name;
const rowGroup = (row: QuickBuildRosterRow): QuickBuildGroup => row.group ?? 'block';
const rowSortKey = (row: QuickBuildRosterRow): string => {
  const key = row.sortKey ?? quickBuildSortKey(rowLabel(row));
  // The FX loop pair sorts as the editor's Feedback* group even without the codec's prefix.
  return rowGroup(row) === 'loop' && !key.startsWith('feedback') ? `feedback${key}` : key;
};

/**
 * The ordered card list: `roster` filtered by `placeable`, grouped and expanded. Deterministic for a given
 * roster/model (unique sort keys; instance order otherwise).
 */
export function quickBuildOrder(
  roster: readonly QuickBuildRosterRow[],
  model: QuickBuildModel,
  placeable: (slug: string) => boolean = () => true
): QuickBuildCard[] {
  const cards: QuickBuildCard[] = [];
  const visible = (row: QuickBuildRosterRow): boolean => placeable(row.slug);

  const input = roster.find((row) => rowGroup(row) === 'in' && visible(row));
  if (input) {
    for (let instance = 1; instance <= Math.max(0, model.inputs); instance += 1) {
      const usb = instance === model.inputs;
      cards.push({
        slug: input.slug,
        label: rowLabel(input),
        name: usb ? `${rowLabel(input)} USB` : `${rowLabel(input)} ${instance}`,
        group: 'in',
        instance,
        page: input.page
      });
    }
  }

  const output = roster.find((row) => rowGroup(row) === 'out' && visible(row));
  if (output) {
    for (let instance = 1; instance <= Math.max(0, model.outputs); instance += 1) {
      cards.push({
        slug: output.slug,
        label: rowLabel(output),
        name: `${rowLabel(output)} ${instance}`,
        group: 'out',
        instance,
        page: output.page
      });
    }
  }

  const grouped = roster
    .filter((row) => {
      const group = rowGroup(row);
      return (group === 'block' || group === 'loop') && visible(row);
    })
    .map((row) => ({ row, key: rowSortKey(row) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  for (const { row } of grouped) {
    const label = rowLabel(row);
    const count = Math.max(0, model.instances[row.slug] ?? 1);
    for (let instance = 1; instance <= count; instance += 1) {
      cards.push({
        slug: row.slug,
        label,
        name: count > 1 ? `${label} ${instance}` : label,
        group: rowGroup(row),
        instance,
        page: row.page
      });
    }
  }

  return cards;
}
