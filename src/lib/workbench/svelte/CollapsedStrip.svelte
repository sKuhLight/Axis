<script lang="ts">
  /**
   * The ONE collapsed "strip" surface, shared by both collapse kinds:
   *   - a tab stack whose active panel is collapsed (`variant="pane"`), and
   *   - a dock region the user collapsed (`variant="region"`).
   * A strip is a full-length button labelled `+ <what it hides>` — rotated in a
   * vertical (side) strip — and clicking it expands what it collapsed. Sharing
   * the markup AND the styles here is what keeps the two collapse kinds looking
   * identical (feedback F3).
   */
  import type { DockRegionId } from '../core';

  let {
    label,
    variant = 'pane',
    vertical = false,
    highlight = false,
    region = null,
    onElement,
    onclick,
    oncontextmenu,
    ondragover,
    ondragleave,
    ondrop
  }: {
    /** What the strip hides: the panel titles it expands to (never empty). */
    label: string;
    /** `pane` = a collapsed tab stack, `region` = a collapsed dock region. */
    variant?: 'pane' | 'region';
    /** Rotate the label: a strip in a horizontal split / in a side region. */
    vertical?: boolean;
    /** Accepting a parameter-control drag (pane strips are drop targets). */
    highlight?: boolean;
    /** Region strips only: the region, rendered as `data-region-strip`. */
    region?: DockRegionId | null;
    /** Hands the button element to the owner (focus moves, drag rects). */
    onElement?: (el: HTMLElement | null) => void;
    onclick?: (event: MouseEvent) => void;
    oncontextmenu?: (event: MouseEvent) => void;
    ondragover?: (event: DragEvent) => void;
    ondragleave?: (event: DragEvent) => void;
    ondrop?: (event: DragEvent) => void;
  } = $props();

  const pane = $derived(variant === 'pane');
  let el = $state<HTMLButtonElement | null>(null);
  // The owner keeps a reference to the button: for focus after a collapse and for
  // the strip's own rect during drags.
  $effect(() => {
    onElement?.(el ?? null);
    return () => onElement?.(null);
  });
</script>

<button
  class="aw-strip"
  class:aw-pane-strip={pane}
  class:aw-region-strip={!pane}
  class:vertical
  class:param-tab-hover={highlight}
  type="button"
  data-pane-strip={pane ? '' : undefined}
  data-region-strip={region ?? undefined}
  title={`Expand ${label}`}
  aria-label={`Expand ${label}`}
  bind:this={el}
  {onclick}
  {oncontextmenu}
  {ondragover}
  {ondragleave}
  {ondrop}
>
  <span class="aw-strip-text"><span class="aw-strip-icon" aria-hidden="true">+</span> {label}</span>
</button>

<style>
  /* A collapsed strip fills its slot (a 36px-wide column strip or a 36px-high
     band) and centres `+ <label>`. The old pane-strip rule set, shared as-is. */
  .aw-strip {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 0;
    min-height: 0;
    padding: 0;
    border: 0;
    background: var(--aw-bg-2);
    color: var(--aw-text-2);
    cursor: pointer;
    overflow: hidden;
    white-space: nowrap;
    font: 600 11px/1 var(--aw-font-mono);
    letter-spacing: 0.08em;
  }
  .aw-strip:hover {
    background: color-mix(in srgb, var(--aw-surface) 60%, var(--aw-bg-2));
    color: var(--aw-text);
  }
  .aw-strip:focus-visible {
    outline: 2px solid var(--aw-accent);
    outline-offset: -2px;
  }
  .aw-strip-text {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    max-width: 100%;
    max-height: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .aw-strip.vertical .aw-strip-text {
    writing-mode: vertical-rl;
    transform: rotate(180deg);
  }
  .aw-strip-icon {
    color: var(--aw-accent);
  }
  /* A parameter control over a collapsed strip: the strip is the drop target. */
  .aw-strip.param-tab-hover {
    background: color-mix(in srgb, var(--aw-accent) 16%, var(--aw-bg-2));
    box-shadow: inset 0 0 0 2px var(--aw-accent);
  }
</style>
