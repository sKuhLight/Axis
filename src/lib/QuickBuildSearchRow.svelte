<script lang="ts">
  import type { QuickBuildFilter } from './axis-workbench/quickBuild/filter';

  /**
   * The Quick Build search + filter row (the docked panel's own chrome). It is the sidecar's palette row
   * (`PaletteShell`): the SAME metrics and tokens — 19 px magnifier, 17 px field, 12 px mono count, chips at
   * 12 px / 6 px 12 px, the same paddings and gaps — so the panel and the flyout read as one surface (the
   * panel wraps its chips instead of scrolling them; its dock is narrower). With `filterQuickBuildCards` both
   * list the same cards. The panel supplies its own chrome (no `PaletteShell`), so it wires the shell's key
   * rule (`paletteKeyAction`) through `onKey` and resets the highlight through `onInput`.
   */
  let {
    query = $bindable(''),
    filters,
    filter,
    onFilter,
    count,
    placeholder = 'Search blocks…',
    onKey,
    onInput
  }: {
    query?: string;
    filters: readonly QuickBuildFilter[];
    filter: string;
    onFilter: (id: string) => void;
    /** Hit count text ("12 blocks"). */
    count: string;
    placeholder?: string;
    /** The palette key rule (arrows / Enter / Esc): same as `PaletteShell`'s search field. */
    onKey?: (e: KeyboardEvent) => void;
    /** The query changed (the caller resets its highlighted index). */
    onInput?: () => void;
  } = $props();
</script>

<div class="qb-search">
  <svg width="19" height="19" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5.2" fill="none" style="stroke:var(--textfaint)" stroke-width="1.5" /><path d="M10.8 10.8 L14.5 14.5" style="stroke:var(--textfaint)" stroke-width="1.5" stroke-linecap="round" /></svg>
  <input
    bind:value={query}
    {placeholder}
    aria-label="Search Quick Build"
    data-quick-build-search
    oninput={() => onInput?.()}
    onkeydown={(e) => onKey?.(e)}
  />
  <span class="qb-count mono">{count}</span>
</div>

<div class="qb-filters" data-quick-build-filters>
  {#each filters as f (f.id)}
    <button class="qb-cat" class:on={filter === f.id} type="button" data-quick-build-filter={f.id} onclick={() => onFilter(f.id)}>{f.label}</button>
  {/each}
</div>

<style>
  /* Same numbers as PaletteShell's `.search` / `.count` / `.cats` / `.cat` — keep them in step. */
  .qb-search {
    display: flex;
    align-items: center;
    gap: 13px;
    padding: 18px 20px;
    border-bottom: 1px solid var(--surface2);
    flex: none;
  }
  .qb-search input {
    flex: 1;
    min-width: 0;
    background: transparent;
    border: none;
    outline: none;
    color: var(--text);
    font-family: inherit;
    font-size: 17px;
    font-weight: 500;
  }
  .qb-count {
    font-size: 12px;
    color: var(--textmuted);
    white-space: nowrap;
  }
  .qb-filters {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 10px 16px;
    border-bottom: 1px solid var(--surface2);
    flex: none;
  }
  .qb-cat {
    flex: none;
    padding: 6px 12px;
    border-radius: 8px;
    border: 1px solid var(--surface-3);
    background: var(--panel-2);
    color: var(--textdim);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    outline: none;
  }
  .qb-cat:focus-visible {
    border-color: var(--accent);
  }
  .qb-cat.on {
    background: var(--accent-tint);
    border-color: var(--accent-border);
    color: var(--accent);
  }
</style>
