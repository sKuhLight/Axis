# Layout & positioning parity audit (WS-1)

Scope: does a control sit in the same relative cell on the Axis Block Editor's default board as it does on
the device editor's page — and if not, which stage of the chain is responsible?

Branch `ui-rework-fixes` · worktree `Axis/.wt-ui-rework-fixes` · audited 2026-11-26 · **document only, no
production code was changed.**

Ground truth: **FM3** (the maintainer's unit). FM9 is a cross-check; where the two device editors differ the
difference is recorded, not resolved.

---

## 1. Scope, method, vocabulary

### 1.1 What the audit walks

```
A  the device editor's layout config      __block_layout.xml · __amp_layout*.xml (per device)
   + the page/widget geometry config       __components.xml (PageLayouts: the page grid)
        |
B  codec generator                         forgefx-midi  scripts/gen-editor-layouts.ts
        |
C  codec data + types                      src/gen3/*/layouts.generated.ts · src/editorLayouts.ts
        |
D  ForgeFX DTO                             server/src/devices.ts (layoutFor) -> drivers/gen3.ts (#servedLayout)
                                           -> drivers/types.ts
        |
E  Axis types                              src/lib/types.ts
        |
F  Axis board builder                      blockEditor/deviceLayoutBoardV2.ts
                                             -> blockEditor/layoutPlacement.ts · fixedSeed.ts · catalog.ts
        |
G  render                                  blockEditor/boardGeometry.ts · BeBoard/BeControl
```

The audit is a set of measurements, not a review: every claim about C–F below was produced by executing the
real modules (see §1.5). The one thing that could not be executed is a device.

### 1.2 Measurement fidelity

| Stage | How it was measured | Fidelity |
|---|---|---|
| A | The editor's own XML attributes, verbatim; the page grid from `__components.xml` `PageLayouts` | exact (pixels + attribute names) |
| B | Read; the generator was **not** re-run | exact (source) |
| C | The shipped `*_LAYOUTS` data imported and resolved through `PROFILES[model].layoutFor(family, typeValue)` — the same call the params route makes | exact (codec output) |
| D | Same call chain executed (`layoutFor` -> variant -> `resolveLayoutPages` -> `pruneControlsByFw` -> `stampGraphKeys`). `#servedLayout` (the binding step) is **not** part of this chain — see §1.6 and F-16. | exact for the classic route Axis reads; the generic-only additions are documented, not simulated |
| E | `src/lib/types.ts` read | exact |
| F | The Block Editor's **real** catalog builder executed: `buildCatalog({ params: knobParams(...), enums: enumParams(...), eqBandCount, eqViews, visuals })`, then `buildDeviceLayoutBoardV2(layout, catalog, { effectId, onPage })`. The per-page `PageMode` comes from its `onPage` callback. | exact except the enum **option counts** (see below) and the absence of live values |
| G | `boardGeometry.BE_SPEC` read (cell = view size) | exact |

**The two remaining approximations:**

1. **Enum option counts.** `buildCatalog` renders an enum with two options as a `button` (2x2) and a wider
   one as a `select` (2x2) — the same footprint, so no cell verdict depends on it. The harness feeds
   `range.enumCount` instead of the device's label list.
2. **No live values.** The served `named`/`enums` sets come from the codec's parameter catalog (`knobParams` /
   `enumParams`), which is the same set the route builds from the *connected* device minus params the unit
   does not serve. Where that matters (a control is hidden by a live value, a control is disabled) the audit
   says so instead of guessing (§1.6).

Anything that would need a device is marked `UNABLE (needs device)`.

### 1.3 Verdict vocabulary

| Verdict | Meaning |
|---|---|
| `PASS` | Same relative cell: same line rank (Δ device-line = 0) and the same knob column (|Δ| <= 0.5 slot). |
| `PASS-MEASURED` | The value is carried and used, but Axis re-derives a quantity from it, so the result matches the editor without being read from it. |
| `PASS-note` | Off by one line/column, explained by an inserted divider line or one dropped/added gap — accepted deviation. |
| `PASS (fw-pruned)` / `PASS (title/sep)` | The row exists only to be dropped: a firmware-gated alternate, or a title/separator that is drawn as a divider, not a cell. |
| `FAIL-LOST` | The attribute never reaches the client: the codec drops it (or coerces it), so no consumer can use it. |
| `FAIL-UNUSED` | Served, typed, ignored by both builders. |
| `FAIL-position` | Present and served, lands in a different cell than the editor puts it. |
| `FAIL-gap` | A served control that binds to no catalog entry (no range row, a class the catalog skips, an id from another block). |
| `FAIL-missing` | Served and bindable, but the page does not contain the resulting tile (replaced by a graph, dropped by the EQ rule). |
| `NA` | No consumer by design (spacer), or the construct never occurs. |
| `DELIBERATE` | Axis does something else on purpose; reason recorded in §6. |
| `UNABLE (needs device)` | The verdict needs live parameter values / a connected unit. |

### 1.4 How the six pages are compared

1. For each page, read the editor's controls in document order with their geometry: `positionExact="x,y"`
   (absolute page pixels) or `col` (zero-based column) inside `<Row>`s of `<Parameters>` / `<Mixer>`.
2. Take the served page (`PROFILES[model].layoutFor(...)`) and match its controls to the editor's
   one-by-one, forward, by `parameterName` (or by `rawWidget`+`label` for decorative slots). Where a block's
   file folds one page name into several entries (the cab's `Align` becomes **four** entries in the generated
   data — two firmware siblings × the cab's Legacy/DynaCab mode, from **three** distinct page shapes), the
   sibling with the **same page-level gate and selector value as the served variant** is the editor column,
   and the page section names the siblings that were not used;
   where no sibling carries a distinguishable gate (the amp file's two `Speaker` pages both live in the same
   variant), the first is taken and the page's notes say which one the served page corresponds to.
   Firmware-gated alternates are pruned on the editor side with the same ceiling the codec uses (FM3 12.00,
   FM9 11.00), so the two lists compare; a control the served page no longer contains is still listed.
3. Run the real builder (`buildDeviceLayoutBoardV2`, real catalog), recording each page's mode.
4. Normalise both sides to **slots**:
   * device column = `round((x - parametersX) / parametersSpacingX)` from the page's own template (§8.3),
     or the control's `col` when it has no exact position;
   * device line = ordinal of its `y` band (bands are `|Δy| <= 12 px` apart, per the plan);
   * Axis column = `item.x / 2` (two cells per knob slot), Axis line = ordinal of `item.y`.
5. Verdict per §1.3. A control that shares a device line with another but lands on a different Axis line
   is a split line; an inversion shows as a non-zero line delta.

The `Mixer` section is compared separately: the editor draws it in its own column (`mixerX`, with its own
`mixerSpacingX/Y`), Axis moves a repeated mixer into the fixed rail (§6 D-3). A mixer row is therefore never
judged by line rank.

### 1.5 Reproduce

**Measured state.** The numbers below were produced against three linked checkouts on branch
`ui-rework-fixes`:

| Checkout | Commit | Uncommitted at measurement time |
|---|---|---|
| `Axis/.wt-ui-rework-fixes` | `f8bfbb2` | WS-2 (M1) work in progress: `src/lib/blockEditor/BeGraph.svelte`, `graphTiles.test.ts`, `visuals/graphModel.ts`, `visuals/graphModel.test.ts` |
| `ForgeFX/.wt-ui-rework-fixes` | `a75dbfb` | regenerated `server/test/fixtures/generic-params/*.json` |
| `forgefx-midi/.wt-ui-rework-fixes` | `5e7bc85` (= v0.7.0) | WS-2 (M1): `src/visuals.ts`, `test/visuals.test.ts` |

This matters for two statements: the per-page graph-slot dedupe the audit relies on in §4.2/§6
("`stampGraphKeys` … its per-page dedupe keeps the first") lives in the **uncommitted** codec
`src/visuals.ts`, and the Axis builder that produced the cells is the worktree's `layoutPlacement.ts` /
`deviceLayoutBoardV2.ts` (unchanged by M1). Re-running on clean checkouts may therefore differ in the graph
rows, not in the cell verdicts.

The harness is throwaway and lives outside the repository. It needs nothing but Node and `tsx` (a dev
dependency of `forgefx-midi`), plus the editor's layout config files — the same input set the codec
generator consumes (`__block_layout.xml`, `__amp_layout*.xml`, `__components.xml` per device).

```bash
# 1. one directory per device, holding the editor's own layout/config resources
export EDITOR_XML_DIR_FM3=/path/to/fm3-layout-config
export EDITOR_XML_DIR_FM9=/path/to/fm9-layout-config

# 2. run each step (the scripts live in a scratch directory, never in a repo)
tsx harness/census.ts        # W2  attribute census, widget tokens, col base evidence
tsx harness/attrs.ts         # W2  parameterOffset / controllingParam* / span-attribute scan
tsx harness/buckets.ts       # W2  how many served controls bind to no catalog entry
tsx harness/diag3.ts         # per-page pitch + mode diagnostics
tsx harness/final4.ts        # W5  the six-page matrix pasted below
```

`final4.ts` prints, per device and page, a header (`editor pageNum`, `template`, served variant, Axis mode,
Axis page list), the page grid, the control table and a one-line verdict tally. **Expected output is the
tables in §4 and §8.4.**

Inputs per page:

| Section | Device | Editor block | Variant | Page | pageNum | Template |
|---|---|---|---|---|---|---|
| §4.1 | FM3 / FM9 | `Amp` (`__amp_layout.xml`) | `Amp GTE 1.00 and LT 8.00` / `… LT 6.00` (the file's single variant, which carries both Speaker pages) | `Speaker` | 6 | `LAYOUT_MIXER1` |
| §4.2 | FM3 / FM9 | `Cab` | `Cabinet` (first) | `Align` | 3 | `LAYOUT_MIXER1` |
| §4.3 | FM3 / FM9 | `Drive` | `Drive` (first) | `Basic` | 0 | `LAYOUT_MIXER3` |
| §4.4 | FM3 / FM9 | `Delay` | the `Delay` variant carrying the mixer-3-xtra EQ page | `EQ` | 3 | `LAYOUT_MIXER3_XTRA` |
| §4.5 | FM3 / FM9 | `Controllers` | `Controllers` (single) | `Tempo/Pitch` | 0 | `LAYOUT_MIXER0` |
| §4.6 | FM3 / FM9 | `GraphicEQ` | `10 Band` | `Graphic EQ` | – | `LAYOUT_GEQ` |

Family mapping on the served side: `Amp`->`DISTORT`, `Cab`->`CABINET`, `Drive`->`FUZZ`, `Delay`->`DELAY`,
`Controllers`->`CONTROLLERS`, `GraphicEQ`->`GEQ`.

### 1.6 What could not be measured (recorded as UNABLE, not guessed)

| Item | Why | Where it shows |
|---|---|---|
| Which controls the device *hides* at runtime (`controllingParamName`) | needs the live value of the controlling parameter (`CABINET_ZOOM`, `DELAY_TYPE`, `COMP_TYPE`) | §4.2, §4.4; F-03 |
| Whether a control is disabled (`lock`, `disabledText`) | needs live parameter values | §3 |
| `min_dB` / `max_dB` and the actual meter/graph scale | needs the served range set for the block's family | §3, F-06 |
| The ids the 44 `parameterOffset` rows address | the offset base is in the catalog, but the id the editor means cannot be confirmed without a unit | F-09 |
| The generic (`?generic=1`) layout as Axis would see it | Axis does not request it; the audit records what the classic route serves (§1.2, F-16) | §4.2, §4.5 |
| Real cell-to-pixel parity | Axis is a discrete cell grid by design (`MAXC` = 24 cells = 12 knob slots); only *relative* parity is in scope | whole document |
| `dynaCabControl` rendering | unknown widget token; the DynaCab page is WS-3b | §8.2 |

### 1.7 The two hypotheses this audit settles

| Hypothesis (planning pass) | Result |
|---|---|
| `col` is 1-based and Axis is off by one (A4) | **Disproved.** `col` is 0-based and Axis already multiplies by the slot width. Evidence: the editor's own config documents `col` as *"a zero-based index"*; 17 controls carry both `col` and `positionExact` and their `col` 0..5 maps to x = 70,155,240,325,410,495 — a +1 stride starting at the first column; and on `Tempo/Pitch` the control `Input Source` is `col="4"` while the section title beside it sits at `positionExact="645,29"`, i.e. at `305 + 4*85` on the page's 85 px grid (§8.1). |
| `rowFlowOnly` is a second live builder with a different fidelity | **Disproved.** `rowFlowOnly` is passed only by `boardSeeds.previousSeeds` (recognising a stored *previous* default) and by tests. The live fallback is `fitLayoutPage`'s mode ladder. The real question is "does a page take `positioned*` or `rows*`", and that is what §4 reports. |

---

## 2. Stage map (file:line)

| Stage | File:line | What it does to the layout |
|---|---|---|
| B | `forgefx-midi/scripts/gen-editor-layouts.ts:247-252` | `fwFrom` — `version_gtet/lt` -> `fw` (kept) |
| B | `…:254-288` | `buildControl` — the **only** place control attributes are read: `name`, `parameterName`, `type`, `col`, `offsetX`, `offsetY`, `positionExact`, `effectName`, fw. Every other attribute in the file is dropped here. |
| B | `…:290-304` | `buildPageControl` — page-level control, foreign-family ids nulled |
| B | `…:306-347` | `buildPages` — `<Page>` -> rows (`<Parameters>`/`<Mixer>` -> `<Row>`) + `pageControls`; `layout` is not read |
| B | `…:605-643` / `…:661-694` | `parseBlockLayout` / `parseAmpLayouts` (amp variants + `pinned`) |
| C | `forgefx-midi/src/editorLayouts.ts:50-59` | `EditorControlPlacement` — `col`/`offsetX`/`offsetY`/`positionExact` only |
| C | `…:173-198` | `EditorLayoutControl` — label, paramName, paramId, widget, rawWidget, placement, crossBlock, fw, graphKey |
| C | `…:209-240` | `EditorLayoutPage` — name, pageNum, rows, pageControls, fw, value, selectorParamName (**no page template**) |
| C | `…:291-305` | `normalizeWidget` — prefix table, 91 tokens -> 11 kinds |
| D | `ForgeFX/server/src/devices.ts:66-78` | served control/row/page types (`boundParamId`, `movedFrom`, `unbound` added) |
| D | `…:88-102` | `DeviceLayout` DTO — `pages` verbatim, no template |
| D | `…:173-230` | variant selection (`layoutFirmwareLevel`, gates) |
| D | `…:311-335` | `pruneControlsByFw` — per-control `fw` filtered on the server |
| D | `…:337-342` | `resolveLayoutPages` |
| D | `…:366-386` | `layoutFrom` — variant + `stampGraphKeys` |
| D | `ForgeFX/server/src/drivers/gen3.ts:2027-2079` | `#servedLayout` — binds a control to the param the device serves (`boundParamId`, `movedFrom`, `unbound`) and fills `crossBlock.effectId`. **Generic response only.** |
| D | `…:1781-1875` | `#paramsClassic` — the classic response: layout straight from `layoutFor`, no binding |
| D | `ForgeFX/server/src/drivers/types.ts:369-381` | `BlockParamsDTO.layout` — pass-through of the codec shape |
| E | `Axis/src/lib/types.ts:82-91` | `LayoutPlacement` |
| E | `…:94-107` | `LayoutControl` (**no `boundParamId`, no `movedFrom`/`unbound`**) |
| E | `…:109-128` | `LayoutRow` / `LayoutPage` (`pageControls`) |
| F | `Axis/src/lib/blockEditor/layoutPlacement.ts:153-163` | `readPlacement` — defensive read of `col`/`positionExact`/offsets |
| F | `…:197-208` | `pageRows` — page-level controls become one more row |
| F | `…:217-224` | `isTitleLabel`, `MAX_TITLE_CHARS = 24` |
| F | `…:247-287` | `pageEntries` — every control -> tile / label / sep / gap / gone |
| F | `…:409-415` | `measurePitch` — the slot measured from the page's own exact controls |
| F | `…:486-490` | `isPositionedPage` — >= 2 exact and >= half the tiles |
| F | `…:512-541` | `fitLayoutPage` — the mode ladder (`positioned`, `-compact`, `-plain`, `rows`, `-compact`, `-plain`, `rows-only`) |
| F | `…:994-1072` | `PagePlacer.positioned()` — anchors, alternates, safety net |
| F | `…:1198-1208` | `titleWidth` — title width re-derived from the controls underneath |
| F | `Axis/src/lib/blockEditor/deviceLayoutBoardV2.ts:67-103` | `rowFlowPage` — the rows path |
| F | `…:178-218` | the EQ rule: band faders become `gone` when the block serves a graphic EQ |
| F | `…:219-224` | layout pitch + height budget (`tallest rows-only page` + up to `TITLE_LINES`) |
| F | `…:228-272` | per page `fitLayoutPage` -> mode, then the two-row preference (`PAGE_REFERENCE_ROWS`) and `compactLayoutPage` |
| F | `…:174-175` | `pickFixed` — the fixed rail takes a mixer/controls repeated on every page |
| F | `Axis/src/lib/blockEditor/catalog.ts:77-115` | `buildCatalog` — which served params become controls at all |
| F | `Axis/src/lib/deviceLayoutBoard.ts:118-142` | `resolveControl` — a control with no `k`/`e` entry is a gap |
| G | `Axis/src/lib/blockEditor/boardModel.ts:125-148` | `BE_SPEC` — the cell size of every view |
| G | `…:107-109` | `MAXC = 24`, `MAX_ROWS = 512` |
| G | `Axis/src/lib/blockEditor/boardGeometry.ts:32` | `PAGE_REFERENCE_ROWS = 4` (the two-row preference) |

---

## 3. Attribute matrix

`Editor` counts are occurrences across both audited config files per device (FM3 / FM9, §8.1). "Codec" = what
`gen-editor-layouts.ts` writes into the generated data. "Served" = what the classic
`/preset/blocks/:eid/params` returns (what Axis reads).

**A** = `layoutPlacement` (the positioned/rows flow), **B** = the rows fallback (`rowFlowPage` + rows modes).

| # | Attribute | Editor (FM3/FM9) | Codec | Served | Axis type | A | B | Verdict | Fix |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `name` (caption, `&#10;` newlines) | 10654 / 10029 | `label` (entities decoded) | yes | `label` | titles (`hdiv`), gaps | title line | `PASS` (text) — width is re-derived, see #5/#6 | – |
| 2 | `parameterName` | 9713 / 9166 | `paramName` + joined `paramId` | yes | `paramName`/`paramId` | tile key | tile key | `PASS-MEASURED` (the join is Axis's catalog, not the editor's) | – |
| 3 | `parameterOffset` | 44 / 44 | **dropped** | – | – | – | – | **`FAIL-LOST`** — 12 `GLOBAL_CUSTOM_SHIFT_*` rows collapse onto one `paramId` (§8.7) | **F-09** |
| 4 | `type` / `rawWidget` | 11435 / 10753 (91 / 87 tokens) | `widget` + `rawWidget` | both | `widget`, `rawWidget` | view choice | view choice | `PASS` | – |
| 5 | `sectionLabel_col_count` | 524 / 489 | **dropped** | – | – | title width from neighbours (`titleWidth`) | same | **`FAIL-LOST`** | **F-02** |
| 6 | `sectionLabel_pixel_count` | 173 / 134 | **dropped** | – | – | same | same | **`FAIL-LOST`** | **F-02** |
| 7 | `col` | 3831 / 3631 | `placement.col` | yes | `LayoutPlacement.col` | used only by the rows path; a positioned page ignores it (#10) | `x = col*2` | `PASS` (0-based, verified §1.7) | – |
| 7b | `col=""` (empty value) | 10 / 3 (`DUCKER` titles on Delay `More...`) | `Number('') === 0` -> `col: 0` | `col: 0` | `col: 0` | a title starts at column 0 instead of x=648 | same | **`FAIL-LOST`** (coercion bug) | **F-10** |
| 8 | `offsetX` / `offsetY` | 84+2 / 78+2 | `placement.offsetX/Y` | yes | same | ignored when a position exists | half-knob nudge, capped at one slot, onto a free spot only | `DELIBERATE` (§6 D-5) | – |
| 9 | `positionExact` | 2042 / 1915 | `placement.positionExact` (string) | yes | same | anchor (`round((x-ox)/px)*2`) | ignored (#10) | `PASS` | – |
| 10 | page `layout` template (`LAYOUT_MIXER3_XTRA` …) | 573 / 541 (every page) | **dropped** | – | – | pitch measured, not read (`measurePitch`) | same | **`FAIL-LOST`** — the page grid (origin, spacing, mixer column) is guessed; on `Cab > Align` the guess is 119 px instead of 85 (§4.2) | **F-01** |
| 11 | `pageNum` | 399 / 355 | `pageNum` | yes | `LayoutPage.pageNum` | unused | unused | `FAIL-UNUSED` — not wanted (page order is document order; kept for menus) | – |
| 12 | `<Parameters>` / `<Mixer>` section | every row | `row.section` | yes | `LayoutRow.section` | section divider (`hdiv`) | same | `PASS-MEASURED` — the mixer's own column (`mixerX`) is not carried; Axis relocates it (`DELIBERATE`, §6 D-3) | – |
| 13 | `version_gtet` / `version_lt` (page, control, variant) | 855+232 / 843+163 | `fw` | pruned server-side | `fw?: unknown` | renders as served | same | `PASS` (server filters; Axis must not re-filter) | – |
| 14 | `effectName` (cross-block ref) | 186 / 167 | `crossBlock{effect,family,paramName,paramId}` | `effectId` **null on the classic route** | `LayoutCrossBlock` | `isForeignControl` -> gap | gap | `DELIBERATE` (guard, §6 D-4) + **`FAIL-UNUSED`** for `effectId` (F-16): the whole metronome row disappears (§4.5) | F-16 |
| 15 | `controllingParamName` / `controllingParamValue` / `controllingParamStrValue` | 53 / 41 | **dropped** | – | – | control kept | kept | **`FAIL-LOST`** — the editor *omits* a control unless the controller has the given value; Axis shows all of them. Directly hit: `Cab > Align` (4 graph slots instead of 2, §4.2), `Delay > EQ` (`Spread`), `Comp > Basic` (`Gain`) | **F-03** |
| 16 | `graphIndex` | 101 / 89 | **dropped** | – | – | graphKey only | same | **`FAIL-LOST`** — which display of several a slot shows is guessed from the token | **F-05** |
| 17 | `min_dB` / `max_dB` | 178 / 169 | **dropped** | – | – | – | – | **`FAIL-LOST`** (scale of meters/graphs, not position) | **F-06** |
| 18 | `seperator_height` | 35 / 39 | **dropped** | – | – | `vdiv` height computed from neighbours | – | **`FAIL-LOST`** (approximation) | **F-07** |
| 19 | `lock` (+ `disabledText`) | 215+57 / 217+57 | **dropped** | – | – | – | – | **`FAIL-LOST`** (interaction, not layout) | **F-08** |
| 20 | `secondaryParameterName` | 66 / 66 | **dropped** | – | – | – | – | **`FAIL-LOST`** (a second parameter shown by the control) | F-14 |
| 21 | `dynamicParamInfo` / `dynamicParamId` | 32 / 32 | **dropped** | – | – | – | – | **`FAIL-LOST`** (dynamic MIDI labels) | F-14 |
| 22 | `knobDirection` | 12 / 17 | **dropped** | – | – | – | – | `DELIBERATE` (not wanted: visual arc direction) | – |
| 23 | `graphMarkerX`, `graphOScope`, `useMarker`, `markerColor` | 18+7+2+2 / same | **dropped** | – | – | – | – | **`FAIL-LOST`** (graph decorations; WS-2 territory) | **F-12** |
| 24 | `message`, `ctrl_label_color` | 10 / 10 | **dropped** | – | – | – | – | `DELIBERATE` (not wanted) | – |
| 25 | `<Widget>` / `<Column>` / section geometry in the widget config | skin-level, per widget type | **not read at all** | – | – | `BE_SPEC` defaults only | same | **`FAIL-LOST`** — a `slider` is 6x1 cells although a GEQ band is one slot wide; a `graph` is 8x4 although the Cab curve is ~1 slot tall (§4.2, §4.6) | **F-04** |
| 26 | `PageLayout` grid (`parametersX/Y`, `parametersSpacingX/Y`, `mixerX/Y`, `mixerSpacingX/Y`) | per template (§8.3) | **not read** | – | – | pitch inferred | pitch inferred | **`FAIL-LOST`** (same fix as #10) | **F-01** |
| 27 | `boundParamId` (`<F>_BTN_<X><n>` -> the param the button presses) | 2 resolvable targets on `Cab > Align` (`CABINET_BTN_MUTE1/2` -> `CABINET_MUTE1/2`, pid 24/25); `…_SOLO1/2` has none | n/a (a codec *symbol*) | **both routes** (M3, F-16) | `LayoutControl.boundParamId` (read by `resolveControl`) | bound button | bound button | **fixed in M3** — the 2 `M` buttons of `Cab > Align` bind. The 4 `Controllers > Tempo/Pitch` rows are cross-eid (owner GLOBAL=1) and stay gaps: WS-4a | **F-16** |
| 28 | editor pseudo ids / float-row selectors (no catalog entry) | 373 controls (FM3) / 368 (FM9) | `paramId` pointing at a non-param | yes | – | gap | gap | **`FAIL-UNUSED`** — 268 ids have no range row, 84 are float rows with labels the enum list does not admit (`CABINET_ZOOM`, …), 16 are meter params, 4 stepper params, 1 type selector (§8.6) | **F-17** |
| 29 | widget `dynaCabControl` | 2 / 2 | `widget: 'unknown'` (rawWidget kept) | yes | no case | gap | gap | `NA` here — the DynaCab page is WS-3b | F-04 |

### 3.1 What the matrix says in one sentence

The chain carries **every attribute that gives a control a *coordinate*** (`positionExact`, `col`,
`offsetX/Y`) and **none of the attributes that describe the *grid* it is placed on** (the page template, the
per-widget geometry, the spans), plus none of the attributes that decide *whether* a control exists or
*which param it presses*. So the parity failure is not "Axis mismeasures the data": it is "the data does not
contain the page, so Axis infers it — and infers it wrong on every page that is not a plain knob grid".

---

## 4. Page matrix (FM3 ground truth)

Row numbers are the editor's document positions; a missing number is a firmware-gated alternate pruned on
the editor side (§1.4). `Axis cell` is `x,y,w x h` in cells (2 cells = 1 knob slot).

### 4.1 Amp › "Speaker" — `LAYOUT_MIXER1`, pageNum 6

Editor: 4 rows / 26 controls (24 kept after fw pruning) · served: 4 rows / 25 controls · Axis page: 21 items ·
**mode `positioned`**. Axis pages: Authentic · Ideal · Preamp · Power Amp · Pwr Tubes + CF · Power Supply ·
**Speaker** · Input EQ · Output EQ · Dynamics · More · More 2 · fixed(4 cols).

| # | device control | editor widget | editor geometry | served | device line,col | Axis cell | d(line,col) | verdict |
|---|---|---|---|---|---|---|---|---|
| 1 | "Low Freq" (DISTORT_SPKRLFREQ) | knobMiniReadout | pos 305,30 | knob (knobMiniReadout) pos 305,30 | 0,0 | 0,0,2x2 | 0,0 | PASS |
| 2 | "LF Reso" (DISTORT_SPKRLFGAIN) | knobMini | pos 305,128 | knob (knobMini) pos 305,128 | 1,0 | 0,3,2x2 | 0,0 | PASS |
| 3 | "LF Q" (DISTORT_SPKRLFQ) | knobMini | pos 305,206 | knob (knobMini) pos 305,206 | 3,0 | 0,5,2x2 | 1,0 | PASS-note |
| 4 | "XFormer Low Freq" (DISTORT_XFHPF) | knobMiniReadout2 | pos 305,284 | knob (knobMiniReadout2) pos 305,284 | 4,0 | 0,7,2x2 | 1,0 | PASS-note |
| 5 | "Graph" | graph4 | pos 395,24 | graph (graph4) pos 395,24 | 0,1 | 2,0,8x4 | 0,0 | PASS |
| 8 | "Speaker Imp. Curve" (DISTORT_SPKRMODEL) | dropdown1p5Mini | pos 405,284 fw gtet 5,4 | dropdown (dropdown1p5ThinTight1Line) pos 405,284 | 4,1 | 2,7,2x2 | 1,0 | PASS-note |
| 9 | "Cab Resonance" (DISTORT_CABRESONANCE) | knobMiniReadout2 | pos 542,284 fw gtet 5,4 | knob (knobMiniReadout2) pos 542,284 | 4,3 | 6,7,2x2 | 1,0 | PASS-note |
| 10 | "Speaker Breakup" (DISTORT_SPKRBREAKUP) | dropdown1Tight | pos 640,294 fw gtet 5,4 | dropdown (dropdown1Tight) pos 640,284 | 4,4 | 8,7,2x2 | 1,0 | PASS-note |
| 11 | "High Freq" (DISTORT_SPKRHFREQ) | knobMiniReadout | pos 745,30 | knob (knobMiniReadout) pos 745,30 | 0,5 | 10,0,2x2 | 0,0 | PASS |
| 12 | "HF Reso" (DISTORT_SPKRHFGAIN) | knobMini | pos 745,128 | knob (knobMini) pos 745,128 | 1,5 | 10,3,2x2 | 0,0 | PASS |
| 13 | "HF Slope" (DISTORT_SPKRHFQ) | knobMini | pos 745,206 | knob (knobMini) pos 745,206 | 3,5 | 10,5,2x2 | 1,0 | PASS-note |
| 14 | "XFormer Hi Freq" (DISTORT_XFLPF) | knobMiniReadout2 | pos 745,284 | knob (knobMiniReadout2) pos 745,284 | 4,5 | 10,7,2x2 | 1,0 | PASS-note |
| 15 | "Seperator" | labelSeperator | pos 860,25 | label (labelSeperator) pos 860,25 | 0,7 | – | – | PASS (title/sep) |
| 16 | "Speaker\nDrive" (DISTORT_SPKRDRIVE) | knobMiniReadout2 | pos 900,30 | knob (knobMiniReadout2) pos 900,30 | 0,7 | 14,0,2x2 | 0,0 | PASS |
| 17 | "Speaker\nCompress." (DISTORT_MOTORDRIVE) | knobMiniReadout2 | pos 985,30 | knob (knobMiniReadout2) pos 985,30 | 0,8 | 16,0,2x2 | 0,0 | PASS |
| 18 | "Speaker\nCompliance" (DISTORT_SPKRDYNAMICS) | knobMiniReadout2 | pos 900,157 | knob (knobMiniReadout2) pos 900,157 | 2,7 | 14,3,2x2 | 1,0 | PASS-note |
| 19 | "Speaker\nTime Const" (DISTORT_MDTIME) | knobMiniReadout2 | pos 985,157 | knob (knobMiniReadout2) pos 985,157 | 2,8 | 16,3,2x2 | 1,0 | PASS-note |
| 20 | "Speaker\nThump" (DISTORT_SPKRTHUMP) | knobMiniReadout2 | pos 900,284 fw gtet 5,4 | knob (knobMiniReadout2) pos 900,284 | 4,7 | 14,7,2x2 | 1,0 | PASS-note |
| 21 | "Output Mode" (DISTORT_OUTPUTTYPE) | dropdown1p5Mini | pos 1025,294 | dropdown (dropdown1p5Mini) pos 1025,294 | 4,8 | 17,7,2x2 | 1,-0.5 | PASS-note |
| 22 | "Gain" (DISTORT_MDMON) | meterGainVertShort | pos 1071,25 | meter (meterGainVertShort) pos 1071,25 | 0,9 | 18,0,2x4 | 0,0 | PASS |
| 23 | "Level" (DISTORT_LEVEL) | knobCompact | flow | knob (knobCompact) | M,– | fixed | – | DELIBERATE (fixed rail) |
| 24 | "Balance" (DISTORT_PAN) | knobCompact | pos 1179,185 | knob (knobCompact) pos 1179,185 | M,– | fixed | – | DELIBERATE (fixed rail) |
| 25 | "Bypass" (DISTORT_BYPASS) | btnBypass | flow | button (btnBypass) | M,– | header | – | DELIBERATE (header) |
| 26 | "Scene\nIgnore" (DISTORT_SCENEIGNORE) | btnIgnoreScene | flow fw gtet 5,3 | button (btnIgnoreScene) | M,– | header | – | DELIBERATE (header) |

PASS 8 · PASS-note 11 · PASS(fw/deco) 1 · DELIBERATE 4 · **FAIL 0** · 19 of 19 parameter tiles placed
(the 20th row of the page is its separator).

**Page verdict: `PASS-MEASURED`.** The proof that the pipeline works when a page *is* a positioned knob grid:
the measured pitch equals the template (85 x 78 px, the four stacked rows of a column), the columns land
exactly, and every delta comes from a title line the placer inserts above a knob group (`Speaker Drive`,
`Speaker Compliance`, …) — the ±1 lines the plan accepts.

Notes:
* the served page carries one control this editor page does not list: `DISTORT_AUTO_SPKR_Z` (pid 142), from
  the file's *other* `Speaker` page under the same page number (the two speaker-modelling generations are
  separate pages there). It is placed at (4,8) and is the reason the tally shows 19 placed of 19.
* the graph at 395,24 is seeded 8 cells wide, **wider than the editor's slot run** for it: `slotSpanCells`
  looks for the next exact control on that line and there is none, so it takes the page's right edge. Here
  that is harmless (the controls under it start at y=284); on `Cab > Align` the same rule collides (§4.2) —
  F-04/F-12, not a Speaker bug.
* the older (`lt 5,4`) `Speaker Imp. Curve` / `Cab Resonance` / `Speaker Breakup` coords differ from the
  current ones by up to 51 px; the server prunes them correctly (§3 #13).
* `Seperator` becomes a `vdiv` spanning the page (`x=12, h=10` in the board dump) — the declared
  `seperator_height` would have bounded it (F-07).

### 4.2 Cab › "Align" — `LAYOUT_MIXER1`, pageNum 3

**Which sibling is compared.** The cab file holds one `Align` page per generation, and the generator folds it
into **four entries** in `layouts.generated.ts` (lines 189 / 221 / 420 / 452): two firmware siblings
(`lt 6,03`, `gtet 6,03`) × the cab's Legacy/DynaCab mode. The `lt 6,03` shape carries no mode selector, so it
appears in both modes — the four entries are therefore **three distinct page shapes**: (1) `lt 6,03`, the
historical 24-control page (`graph_cab`/`graph_cabZoom`, knobs labelled *Distance 1/2*), dropped at FM3 12.00;
(2) `gtet 6,03` + `CABINET_MODE value="0"` — the **Legacy** page, which is what the server serves for a cab in
Legacy mode (`graph_cab`/`graph_cabZoom` for `lt 12,00`, `graph_cab_mm`/`graph_cabZoom_mm` for `gtet 12,00`,
knobs labelled *Delay 1/2*); (3) `gtet 6,03` + `CABINET_MODE value="1"` — the **DynaCab** page (`CAB 1`/`Mic`/
`CAB 2` pills, `AUTO_ALIGN` for `gtet 12,00`), which is WS-3b and appears only in DynaCab mode.
**Shape 2 is the editor column below**; every coordinate it shares with shape 1 is identical
(Zoom 196,230 · graph 305,18 · Bank 311,223 · Type 430,223 · Name 311,253 · Picker 326,305 · M 330,344 ·
S 366,344 · Delay 416/631,282), so the measured slot and the page verdict do not depend on which of the two is
read — only the graph tokens and two labels differ. Shape 2 at 12.00 keeps 23 of its 27 controls
(4 fw-pruned); the served page has those same 23 minus `graph_cabZoom_mm`, which the per-page slot dedupe
drops (22).

Editor: 3 rows / 27 controls (4 fw-pruned) · served: 3 rows / 22 controls · Axis page: **7 items** ·
**mode `rows`** (the positioned board is rejected by the safety net). Axis pages: Cab · Preamp · Room/Air ·
**Align** · More · fixed(2 cols).

| # | device control | editor widget | editor geometry | served | device line,col | Axis cell | d(line,col) | verdict |
|---|---|---|---|---|---|---|---|---|
| 1 | "Zoom" (CABINET_ZOOM) | toggle | pos 196,230 | toggle pos 196,230 | 1,-1 | – | – | FAIL-gap (no catalog entry) |
| 2 | "Graph" | graph_cab | pos 305,18 fw lt 12,00 | **pruned** | 0,0 | – | – | PASS (fw-pruned) |
| 3 | "Graph" | graph_cabZoom | pos 305,18 fw lt 12,00 | **pruned** | 0,0 | – | – | PASS (fw-pruned) |
| 4 | "Graph" | graph_cab_mm | pos 305,18 fw gtet 12,00 | graph (graph_cab_mm) pos 305,18 graphKey cabAlign | 0,0 | 0,0,8x4 | 0,0 | PASS |
| 5 | "Graph" | graph_cabZoom_mm | pos 305,18 fw gtet 12,00 | graph (graph_cabZoom_mm) pos 305,18 | 0,0 | – | – | DELIBERATE (duplicate slot) |
| 6 | "Bank" (CABINET_BANK1) | dropdownCabBank | pos 311,223 | dropdown (dropdownCabBank) pos 311,223 | 1,0 | 8,0,2x2 | 1,-4 | FAIL-position |
| 7 | "Type" (CABINET_TYPE1) | readoutCabNumber | pos 430,223 | readout (readoutCabNumber) pos 430,223 | 1,1 | 10,0,2x2 | 1,-4 | FAIL-position |
| 8 | "Name" (CABINET_NAME1) | labelCabName | pos 311,253 | label (labelCabName) pos 311,253 | 2,0 | – | – | FAIL-gap (pseudo id) |
| 9 | "Picker" (CABINET_PICKER1) | btnRectangle | pos 326,305 | button (btnRectangle) pos 326,305 | 4,0 | – | – | FAIL-gap (pseudo id) |
| 10 | "M" (CABINET_BTN_MUTE1) | btnSquare | pos 330,344 | button (btnSquare) pos 330,344 | 5,0 | – | – | FAIL-gap (boundParamId not served) |
| 11 | "S" (CABINET_BTN_SOLO1) | btnSquare | pos 366,344 | button (btnSquare) pos 366,344 | 5,1 | – | – | FAIL-gap (no target param) |
| 12 | "Distance 1" (CABINET_DELAY1) | knobMiniReadout | pos 416,282 fw lt 12,00 | **pruned** | 3,1 | – | – | PASS (fw-pruned) |
| 13 | "Delay 1" (CABINET_DELAY1) | knobMiniReadout | pos 416,282 fw gtet 12,00 | knob (knobMiniReadout) pos 416,282 | 3,1 | 12,0,2x2 | 3,-5 | FAIL-position |
| 14 | "Seperator" | labelSeperator | pos 518,245 | label (labelSeperator) pos 518,245 | 2,3 | – | – | PASS (title/sep) |
| 15 | "Bank" (CABINET_BANK2) | dropdownCabBank | pos 526,223 | dropdown (dropdownCabBank) pos 526,223 | 1,3 | 14,0,2x2 | 1,-4 | FAIL-position |
| 16 | "Type" (CABINET_TYPE2) | readoutCabNumber | pos 645,223 | readout (readoutCabNumber) pos 645,223 | 1,4 | 16,0,2x2 | 1,-4 | FAIL-position |
| 17 | "Name" (CABINET_NAME2) | labelCabName | pos 526,253 | label (labelCabName) pos 526,253 | 2,3 | – | – | FAIL-gap (pseudo id) |
| 18 | "Picker" (CABINET_PICKER2) | btnRectangle | pos 541,305 | button (btnRectangle) pos 541,305 | 4,3 | – | – | FAIL-gap (pseudo id) |
| 19 | "M" (CABINET_BTN_MUTE2) | btnSquare | pos 545,344 | button (btnSquare) pos 545,344 | 5,3 | – | – | FAIL-gap (boundParamId not served) |
| 20 | "S" (CABINET_BTN_SOLO2) | btnSquare | pos 581,344 | button (btnSquare) pos 581,344 | 5,3 | – | – | FAIL-gap (no target param) |
| 21 | "Distance 2" (CABINET_DELAY2) | knobMiniReadout | pos 631,282 fw lt 12,00 | **pruned** | 3,4 | – | – | PASS (fw-pruned) |
| 22 | "Delay 2" (CABINET_DELAY2) | knobMiniReadout | pos 631,282 fw gtet 12,00 | knob (knobMiniReadout) pos 631,282 | 3,4 | 18,0,2x2 | 3,-5 | FAIL-position |
| 23 | "Seperator" | labelSeperator | pos 733,245 | label (labelSeperator) pos 733,245 | 2,5 | – | – | PASS (title/sep) |
| 24 | "Level" (CABINET_LEVEL) | knobCompact | flow | knob (knobCompact) | M,– | fixed | – | DELIBERATE (fixed rail) |
| 25 | "Balance" (CABINET_PAN) | knobCompact | pos 1179,185 | knob (knobCompact) pos 1179,185 | M,– | fixed | – | DELIBERATE (fixed rail) |
| 26 | "Bypass" (CABINET_BYPASS) | btnBypass | flow | button (btnBypass) | M,– | header | – | DELIBERATE (header) |
| 27 | "Scene\nIgnore" (CABINET_SCENEIGNORE) | btnIgnoreScene | flow fw gtet 5,3 | button (btnIgnoreScene) | M,– | header | – | DELIBERATE (header) |

PASS 1 · PASS(fw-pruned) 4 · PASS(title/sep) 2 · **FAIL-position 6** · **FAIL-gap 9** · DELIBERATE 5 ·
**7 of 17 parameter tiles placed** (the graph + the six bindable knobs); the page is one line of 20 cells.

**Page verdict: `FAIL-position` — the worst page in the audit.** Three independent causes:

1. **The measured slot does not match the page's grid.** `measurePitch` reads the smallest *recurring*
   distance between standard-size controls: on this page the surviving tiles are the two cab groups of
   `Bank`/`Type`/`Delay`, whose x values give **119 px** (the editor's `parametersSpacingX` is **85**).
   The vertical slot is then derived (`verticalSlot`, 143 px). A 143 px vertical slot for 2-cell knobs means
   every second device line lands *inside* the previous one, so the placed anchors collide, more than 15 % of
   the standard controls get displaced and `PagePlacer.positioned()` returns null — the page falls to
   `rows` (§6 D-7's two-row preference is not even reached).
2. **The rows flow cannot express a two-column cab page.** With everything on one flow line the six knobs
   follow the graph on one 20-cell line: `graph` at 0..8, then `Bank 1`/`Type 1`/`Delay 1`/`Bank 2`/`Type 2`/
   `Delay 2` at x=8,10,12,14,16,18. The editor stacks them (two cab groups side by side, M/S/Picker
   underneath each). `Delay 2` is 5 slots away from where the editor puts it, `Delay 1` five slots as well.
3. **Nine controls cannot be drawn at all** (`FAIL-gap`): the cab slot's `Name`, `Picker`, `M` and `S`
   (×2) plus `Zoom`. `CABINET_NAME1/2` and `CABINET_PICKER1/2` are editor pseudo ids with **no range row** in
   the catalog, so `buildCatalog` never offers them. Of the four mute/solo buttons only **`M` ×2 is
   restorable**: `CABINET_BTN_MUTE1/2` bind to the real `CABINET_MUTE1/2` (enum rows, pid 24/25), a binding
   the server fills as `boundParamId` on the `?generic=1` route only (F-16); `CABINET_BTN_SOLO1/2` has no
   target parameter in the catalog at all. `Zoom` is a real device param (pid 40) whose range is a **0..1
   float row with a two-entry label list**, which `isKnobParam` rejects (unit `enum`) and `enumParams` only
   admits for the narrow `*_GLOBALMIX` class — so a plain OFF/ON switch the editor shows is invisible (F-17).

4. The **four graph slots become one**. Two are firmware alternates (`graph_cab`/`graph_cabZoom` for
   `lt 12,00`, pruned by the server); `graph_cab_mm` is drawn; `graph_cabZoom_mm` is dropped because
   `stampGraphKeys` stamps both `_mm` slots `cabAlign` and its per-page dedupe keeps the first. The editor
   itself gates the pair by `CABINET_ZOOM` (`controllingParamName`), which the codec does not carry —
   **this is the origin of the "two identical cabAlign slots" symptom** recorded in the master plan (§1.3).
   The real defect is the missing conditional gate (F-03), not the stamping.

Fixes: **F-01** (template: 85/180 instead of 119/143 and a real two-column mixer), **F-16** (the two `M`
buttons), **F-17** (`Zoom`), **F-03** (the zoom-gated graph pair), F-04/F-12 (the graph's size).

### 4.3 Drive › "Basic" — `LAYOUT_MIXER3`, pageNum 0

Editor: 3 rows / 9 controls (0 exact, 0 col — the editor flows this page too) · served: 4 rows / 11 controls ·
Axis page: 2 items · **mode `rows`** (correct: the editor has nothing to position either). Axis pages:
Basic · Tone · Graphic EQ · More · fixed(4 cols).

| # | device control | editor widget | editor geometry | served | device line,col | Axis cell | d(line,col) | verdict |
|---|---|---|---|---|---|---|---|---|
| 1 | "Drive" (FUZZ_DRIVE) | knob | flow | knob | r0,0 | 0,0,2x2 | 0,0 | PASS |
| 2 | "Tone" (FUZZ_TONE) | knob | flow | knob | r0,1 | 2,0,2x2 | 0,0 | PASS |
| 3 | "Mix" (FUZZ_MIX) | knob | flow | knob | M,– | fixed | – | DELIBERATE (fixed rail) |
| 4 | "Level" (FUZZ_LEVEL) | knob | flow | knob | M,– | fixed | – | DELIBERATE (fixed rail) |
| 5 | "Balance" (FUZZ_PAN) | knob | flow | knob | M,– | fixed | – | DELIBERATE (fixed rail) |
| 6 | "Input\nSelect" (FUZZ_INPUTSELECT) | dropdown1Tight | flow | dropdown (dropdown1Tight) | M,– | fixed | – | DELIBERATE (fixed rail) |
| 7 | "" | spacer | flow | spacer | M,– | – | – | NA (spacer) |
| 8 | "Bypass\nMode" (FUZZ_BYPASSMODE) | dropdown1Tight | flow | dropdown (dropdown1Tight) | M,– | header | – | DELIBERATE (header) |
| 9 | "Bypass" (FUZZ_BYPASS) | btnBypass | flow | button (btnBypass) | M,– | header | – | DELIBERATE (header) |

PASS 2 · NA 1 · DELIBERATE 6 · **FAIL 0** · 2 of 2 parameter tiles placed.

**Page verdict: `PASS` (mode `rows`, matching the editor).** The clearest picture of the deliberate
difference: the editor shows Drive/Tone *plus* a 4-knob mixer tail; Axis shows Drive/Tone on the page and
the tail in the fixed rail (§6 D-3). The page looks emptier than the editor's, by design.

### 4.4 Delay › "EQ" — `LAYOUT_MIXER3_XTRA`, pageNum 3

Editor: 6 rows / 25 controls (8 exact, 14 col) · served: 6 rows / 25 controls · Axis page: 15 items ·
**mode `compact`** (rows -> the mixer moves beside the page). Axis pages: Modulation · **EQ** · Stack/Hold ·
More · More 2 · More 3 · fixed(6 cols).

| # | device control | editor widget | editor geometry | served | device line,col | Axis cell | d(line,col) | verdict |
|---|---|---|---|---|---|---|---|---|
| 1 | "LOW" | sectionLabel | pos 308,29 | label (sectionLabel) pos 308,29 | 0,0 | – | – | PASS (title/sep) |
| 2 | "Low Cut\nFrequency" (DELAY_LOCUT) | knob | col "0" | knob col 0 | r0,0 | 0,0,2x2 | 0,0 | PASS |
| 3 | "BAND 1" | sectionLabel | pos 391,29 | label (sectionLabel) pos 391,29 | 0,1 | – | – | PASS (title/sep) |
| 4 | "Freq 1" (DELAY_FREQ1) | knob | col "1" | knob col 1 | r0,1 | 2,0,2x2 | 0,0 | PASS |
| 5 | "Q 1" (DELAY_Q1) | knob | col "2" | knob col 2 | r0,2 | 4,0,2x2 | 0,0 | PASS |
| 6 | "Gain 1" (DELAY_GAIN1) | knob | col "3" | knob col 3 | r0,3 | 6,0,2x2 | 0,0 | PASS |
| 7 | "BAND 2" | sectionLabel | pos 646,29 | label (sectionLabel) pos 646,29 | 0,4 | – | – | PASS (title/sep) |
| 8 | "Freq 2" (DELAY_FREQ2) | knob | col "4" | knob col 4 | r0,4 | 8,0,2x2 | 0,0 | PASS |
| 9 | "Q 2" (DELAY_Q2) | knob | col "5" | knob col 5 | r0,5 | 10,0,2x2 | 0,0 | PASS |
| 10 | "Gain 2" (DELAY_GAIN2) | knob | col "6" | knob col 6 | r0,6 | 12,0,2x2 | 0,0 | PASS |
| 11 | "HIGH" | sectionLabel | pos 903,29 | label (sectionLabel) pos 903,29 | 0,7 | – | – | PASS (title/sep) |
| 12 | "High Cut\nFrequency" (DELAY_HICUT) | knob | col "7" | knob col 7 | r0,7 | 14,0,2x2 | 0,0 | PASS |
| 13 | "Low Cut\nSlope" (DELAY_HPF_ORDER) | dropdown1Tight | pos 305,195 | dropdown (dropdown1Tight) pos 305,195 | 1,0 | 0,2,2x2 | -1,0 | PASS-note |
| 14 | "Graph" | graph_eq | pos 390,190 | graph (graph_eq) pos 390,190 graphKey delayEq | 1,1 | 16,1,8x4 | 0,-7 | FAIL-position |
| 15 | "High Cut\nSlope" (DELAY_LPF_ORDER) | dropdown1Tight | pos 900,195 | dropdown (dropdown1Tight) pos 900,195 | 1,7 | 2,2,2x2 | -1,6 | FAIL-position |
| 16 | "Q\n(High+Low)" (DELAY_FILTERQ) | knobMiniReadout2 | pos 900,283 | knob (knobMiniReadout2) pos 900,283 | 2,7 | 4,2,2x2 | 0,5 | FAIL-position |
| 17 | "Input Gain" (DELAY_GAIN) | knobCompact | col "0" | knob (knobCompact) col 0 | M,– | fixed | – | DELIBERATE (fixed rail) |
| 18 | "Mix" (DELAY_MIX) | knobCompact | col "1" | knob (knobCompact) col 1 | M,– | fixed | – | DELIBERATE (fixed rail) |
| 19 | "Level" (DELAY_LEVEL) | knobCompact | col "2" | knob (knobCompact) col 2 | M,– | fixed | – | DELIBERATE (fixed rail) |
| 20 | "Balance" (DELAY_PAN) | knobCompact | col "0" | knob (knobCompact) col 0 | M,– | fixed | – | DELIBERATE (fixed rail) |
| 21 | "Spread" (DELAY_SPREAD) | knobCompact | col "1" | knob (knobCompact) col 1 | M,– | fixed | – | DELIBERATE (fixed rail) + gate missing (F-03) |
| 22 | "Bypass\nMode" (DELAY_BYPASSMODE) | dropdown1TightXtra | col "2" | dropdown (dropdown1TightXtra) col 2 | M,– | header | – | DELIBERATE (header) |
| 23 | "Kill Dry" (DELAY_KILLDRY) | btnKillDry | flow fw gtet 8,00 | button (btnKillDry) | M,– | fixed | – | DELIBERATE (fixed rail) |
| 24 | "Scene\nIgnore" (DELAY_SCENEIGNORE) | btnIgnoreScene | flow fw gtet 5,03 | button (btnIgnoreScene) | M,– | header | – | DELIBERATE (header) |
| 25 | "Bypass" (DELAY_BYPASS) | btnBypass | flow | button (btnBypass) | M,– | header | – | DELIBERATE (header) |

PASS 8 · PASS-note 1 · PASS(fw/deco) 4 · **FAIL-position 3** · DELIBERATE 9 · 12 of 12 parameter tiles
placed (the four section titles are dividers, not cells).

**Page verdict: `FAIL-position` (the page is not positioned; the rows flow moves the two right-hand
controls, and the graph is pushed to the far right). Fixes: F-01 (the template makes `col` a position, so
the page is positioned); F-04/F-12 bound the graph's width once it is.**

1. **Only 4 of the page's 12 parameter controls carry `positionExact`** (the graph, the two slopes and `Q`);
   the other eight (the band knobs) carry `col` only, and the five mixer controls carry `col` too.
   `isPositionedPage` counts exact tiles against all tiles (`4*2 >= 12` is false), so the page takes the rows
   path — although with the page template all twelve would be positions and the page would qualify (F-01).
2. The band row (`col 0..7`) is reproduced **exactly** — 8 knobs, columns 0..7, four section titles above
   them at the same x. This is the strongest confirmation that `col` and its 0 base are right, and that a
   cols-only row needs no template.
3. The visible price of the rows path is the second row: `High Cut Slope` (device slot 7) lands in slot 1 and
   `Q (High+Low)` (slot 7) in slot 2, and the `graph_eq` slot is pushed to x=16 — 7 slots right of where the
   editor draws it. In the editor those three sit at the right edge of the parameter area, under `HIGH`.
4. `Spread` is gated by `DELAY_TYPE` in the editor (`controllingParamName`), served unconditionally, and
   lands in the fixed rail on every Delay type (F-03).

### 4.5 Controllers › "Tempo/Pitch" — `LAYOUT_MIXER0`, pageNum 0

Editor: 2 rows / 13 controls (3 exact, 10 col; fw-pruned 4) · served: 2 rows / 9 controls · Axis page: 4
items · **mode `rows`** (correct: no `positionExact` knob grid — `col` only). Axis pages: **Tempo/Pitch** ·
LFO 1 + 2 · ADSR 1 · ADSR 2 · Sequencer · Envelope/Manual · Scene Ctrl 1+2 · Scene Ctrl 3+4.

| # | device control | editor widget | editor geometry | served | device line,col | Axis cell | d(line,col) | verdict |
|---|---|---|---|---|---|---|---|---|
| 1 | "Tempo" (CONTROLLERS_TEMPO) | knob | col "0" | knob col 0 | r0,0 | 0,0,2x2 | 0,0 | PASS |
| 2 | "Tempo To Use" (CONTROLLERS_TEMPOTOUSE) | dropdown1 | col "1" | dropdown (dropdown1) col 1 | r0,1 | 2,0,2x2 | 0,0 | PASS |
| 3 | "PITCH" | sectionLabel | pos 645,29 | label (sectionLabel) pos 645,29 | 0,4 | – | – | PASS (title/sep) |
| 4 | "Input Source" (CONTROLLERS_PITCH_SOURCE) | dropdown1 | col "4" | dropdown (dropdown1) col 4 | r0,4 | 8,0,2x2 | 0,0 | PASS |
| 9 | "METRONOME" | sectionLabel | pos 305,209 fw gtet 12,00 | label (sectionLabel) pos 305,209 | 1,0 | – | – | PASS (title/sep) |
| 10 | "Metronome" (GLOBAL_METRONOME) | toggle | col "0" fw gtet 12,00 | toggle col 0 cross ID_GLOBAL | r1,0 | – | – | DELIBERATE (cross-block) |
| 11 | "Output 1" (GLOBAL_METLEVEL1) | knob | col "1" fw gtet 12,00 | knob col 1 cross ID_GLOBAL | r1,1 | – | – | DELIBERATE (cross-block) |
| 12 | "Output 2" (GLOBAL_METLEVEL2) | knob | col "2" fw gtet 12,00 | knob col 2 cross ID_GLOBAL | r1,2 | – | – | DELIBERATE (cross-block) |
| 13 | "USB / Digital" (GLOBAL_METLEVEL3) | knob | col "3" fw gtet 12,00 | knob col 3 cross ID_GLOBAL | r1,3 | – | – | DELIBERATE (cross-block) |

PASS 3 · PASS(fw/deco) 2 · DELIBERATE 4 · **FAIL 0** · 3 of 7 parameter tiles placed (the rest are the
cross-block metronome row).

**Page verdict: `PASS` for what is drawn, `DELIBERATE` for the missing half.** The three page controls land
in the editor's columns (`col 0/1/4`, with `PITCH` heading the third group at x=645) — the second
independent confirmation that `col` is 0-based and that the flow spends one gap per skipped column.

The **entire metronome row is invisible** (toggle + three levels). Every one of them is a cross-block
reference to `ID_GLOBAL` (owner `eid` 1, not the open block). M3's F-16 does serve `crossBlock.effectId` on
both routes now, but a row owned by another block still needs the *owner's* values and a write to that `eid`,
so it stays a gap and the feature is **deferred to WS-4a** (not an F-16 gap) — recorded here so this audit
does not double-count it.

### 4.6 Graphic EQ › "Graphic EQ" — `LAYOUT_GEQ`, no pageNum

Editor: 3 rows / 18 controls (2 exact — both page-level) · served: 3 rows / 18 controls · Axis page: 2 items
· **mode `compact`**. Axis pages: **Graphic EQ** · fixed(2 cols).

| # | device control | editor widget | editor geometry | served | device line,col | Axis cell | d(line,col) | verdict |
|---|---|---|---|---|---|---|---|---|
| 1 | "31" (GEQ_GAIN1) | slider | flow | slider | r0,0 | – | – | FAIL-missing (the EQ tile draws it) |
| 2 | "63" (GEQ_GAIN2) | slider | flow | slider | r0,1 | – | – | FAIL-missing |
| 3 | "125" (GEQ_GAIN3) | slider | flow | slider | r0,2 | – | – | FAIL-missing |
| 4 | "250" (GEQ_GAIN4) | slider | flow | slider | r0,3 | – | – | FAIL-missing |
| 5 | "500" (GEQ_GAIN5) | slider | flow | slider | r0,4 | – | – | FAIL-missing |
| 6 | "1k" (GEQ_GAIN6) | slider | flow | slider | r0,5 | – | – | FAIL-missing |
| 7 | "2k" (GEQ_GAIN7) | slider | flow | slider | r0,6 | – | – | FAIL-missing |
| 8 | "4k" (GEQ_GAIN8) | slider | flow | slider | r0,7 | – | – | FAIL-missing |
| 9 | "8k" (GEQ_GAIN9) | slider | flow | slider | r0,8 | – | – | FAIL-missing |
| 10 | "16k" (GEQ_GAIN10) | slider | flow | slider | r0,9 | – | – | FAIL-missing |
| 11 | "Balance" (GEQ_PAN) | knob | flow | knob | M,– | fixed | – | DELIBERATE (fixed rail) |
| 12 | "Level" (GEQ_LEVEL) | knob | flow | knob | M,– | fixed | – | DELIBERATE (fixed rail) |
| 13 | "" | spacer | flow | spacer | M,– | – | – | NA (spacer) |
| 14 | "Bypass\nMode" (GEQ_BYPASSMODE) | dropdown1Tight | flow | dropdown (dropdown1Tight) | M,– | header | – | DELIBERATE (header) |
| 15 | "Bypass" (GEQ_BYPASS) | btnBypass | flow | button (btnBypass) | M,– | header | – | DELIBERATE (header) |
| 16 | "Scene\nIgnore" (GEQ_SCENEIGNORE) | btnIgnoreScene | flow fw gtet 5,3 | button (btnIgnoreScene) | M,– | header | – | DELIBERATE (header) |
| 17 | "Master Q" (GEQ_MASTERQ) | knob | pos 196,128 | knob pos 196,128 | 0,-1 | 0,0,2x2 | 0,-1 | PASS-note |
| 18 | "Zero All" (GEQ_ZEROEQ) | btnRectangle | pos 202,275 | button (btnRectangle) pos 202,275 | 1,-1 | – | – | FAIL-gap (pseudo id) |

PASS-note 1 · **FAIL-gap 1** · **FAIL-missing 10** · NA 1 · DELIBERATE 5 · 1 of 12 parameter tiles placed.

**Page verdict: `FAIL-missing` — the editor's fader bank is replaced by one graph tile. Fixes: F-04 (declared
widget size) + D-9 for the faders, F-13 (the left column) for `Zero All`, F-16/F-17 for its missing binding.**

1. **The ten band sliders never reach the board.** The block serves a graphic-EQ visual, so the builder's EQ
   rule (`deviceLayoutBoardV2.ts:178-218`) marks every band-gain fader `gone` and drops **one** `eq` tile in
   the first fader's place. The editor's GEQ page has **no graph element at all** — ten faders *are* the page
   — so the result is one 8x4 curve where the editor shows ten 1-slot sliders. Even without that rule the
   faders could not look right: `BE_SPEC.slider` is 6x1 cells (3 slots) and `LAYOUT_GEQ`'s
   `parametersSpacingX` is **77 px** (one slot per band), so ten bands would need four rows (F-04).
2. **`Master Q` and `Zero All` sit left of the parameter grid** (`x=196`/`202` < `parametersX=305`): the
   page's own left column. `Master Q` lands at 0,0 by luck (it is the first page-level control, one slot left
   of the grid); `Zero All` resolves to no catalog entry (pseudo id) and disappears. A negative column is not
   expressible on the grid (F-13).
3. The six mixer/header rows behave exactly like the other pages (fixed rail / header).

The GEQ page is the one place where the "graph instead of faders" rule is a *parity* failure rather than an
improvement: it is deliberate in the code (§6 D-9), and it is the strongest argument for carrying the page
template (a `LAYOUT_GEQ` page with ten one-slot bands is not a `LAYOUT_MIXER*` page).

### 4.7 Six pages in one table

| Page | Editor page | Mode (Axis) | Page verdict | Controls | PASS | PASS-note | PASS(fw/deco) | FAIL-position | FAIL-gap | FAIL-missing | NA | DELIBERATE | Placed tiles |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Amp Speaker | `LAYOUT_MIXER1` p6 | `positioned` | `PASS-MEASURED` | 24 | 8 | 11 | 1 | 0 | 0 | 0 | 0 | 4 | 19/19 |
| Cab Align | `LAYOUT_MIXER1` p3 (sibling 2 of 3) | `rows` (safety net) | `FAIL-position` | 27 | 1 | 0 | 6 | **6** | **9** | 0 | 0 | 5 | 7/17 |
| Drive Basic | `LAYOUT_MIXER3` p0 | `rows` | `PASS` | 9 | 2 | 0 | 0 | 0 | 0 | 0 | 1 | 6 | 2/2 |
| Delay EQ | `LAYOUT_MIXER3_XTRA` p3 | `compact` (rows) | `FAIL-position` | 25 | 8 | 1 | 4 | **3** | 0 | 0 | 0 | 9 | 12/12 |
| Controllers Tempo/Pitch | `LAYOUT_MIXER0` p0 | `rows` | `PASS` + `DELIBERATE` | 9 | 3 | 0 | 2 | 0 | 0 | 0 | 0 | 4 | 3/7 |
| GraphicEQ | `LAYOUT_GEQ` – | `compact` | `FAIL-missing` | 18 | 0 | 1 | 0 | 0 | **1** | **10** | 1 | 5 | 1/12 |
| **FM3 total** | | | **2 pass · 1 pass-with-notes · 3 fail** | **112** | 22 | 13 | 13 | **9** | **10** | **10** | 2 | 33 | |

### 4.8 FM9 cross-check

FM9 reproduces the FM3 result structurally — the same root causes, the same six pages, no page that behaves
in a way the FM3 explanation does not cover. Divergences:

| Page | Difference | Why |
|---|---|---|
| Amp Speaker | none | identical control set and cells |
| Cab Align | no `Zoom` control on the FM9 page; its served sibling is `graph_cab_mm` (gte 11,00) with 24 rows / 3 fw-pruned; 8 instead of 9 unbound rows | the FM9 cab page has no zoom gating and one editor-only control fewer |
| Drive Basic | labels differ (`Distortion`/`Filter` instead of `Drive`/`Tone`), plus a `Scene Ignore` row | the FM9 Drive block names its knobs differently and exposes scene ignore in the mixer |
| Delay EQ | identical except `Kill Dry`: FM3 binds it in the fixed rail, FM9 cannot draw it at all | same control, two catalog shapes: on FM3 `DELAY_KILLDRY` is pid 86 on an **enum** range (2 options) so it resolves; on FM9 it is pid 7 on a **0..1 float** row with a two-entry label list, which neither `knobParams` nor `enumParams` claims (§8.6, F-17) — so `resolveControl` returns a gap |
| Controllers Tempo/Pitch | none | identical |
| Graphic EQ | none | identical |

FM9 per-page counts: Speaker 24 (PASS 8 / note 11 / fw-deco 1 / DELIB 4) · Align 24 (PASS 1 / fw-deco 5 /
FAIL-pos 6 / FAIL-gap 8 / DELIB 4) · Basic 10 (2 / NA 1 / DELIB 7) · EQ 25 (8 / 1 / 4 / FAIL-pos 3 /
FAIL-gap 1 / DELIB 8) · Tempo 9 (3 / 0 / 2 / DELIB 4) · GEQ 18 (note 1 / FAIL-gap 1 / FAIL-missing 10 / NA 1 /
DELIB 5).

**No cross-device divergence needs resolving**: the FM9 differences are source differences (a control the
FM9 editor does not have, a label the FM9 catalog uses), not consumer differences.

---

## 5. Fix list

Not implemented here. Owner per the decision rule: protocol/layout facts → `forgefx-midi`, device logic and
serving → `ForgeFX`, rendering → `Axis`. Size: XS (< half a day), S (about a day), M (a few days), L (needs a
design step). Seed impact: what a user's persisted Default board does. **no re-seed** = nothing visible
changes. **one-time Default re-seed** = the stored board is recognised as an untouched old default and
rebuilt once — and that is never automatic: every such fix must add the *current* default to
`boardSeeds.previousSeeds` (a new build path with its own option flag, plus its entry in the
`boardPersistence.test.ts` migration matrix), otherwise users keep the old board forever. **layout shape
change** = pages get different cells *and* the recogniser must be taught every intermediate shape, or a user
who never arranged anything still sees the old layout.

| ID | Finding | Owner | Change sketch | Size | Seed impact | Depends on | Acceptance test |
|---|---|---|---|---|---|---|---|
| **F-01** | The page grid template (`layout` name + `PageLayout` metrics: `parametersX/Y`, `parametersSpacingX/Y`, `mixerX/Y`, `mixerSpacingX/Y`) never reaches the client, so Axis infers the slot: 119 px instead of 85 on `Cab > Align` (§4.2), and the mixed `col`+`positionExact` page (`Delay > EQ`) never qualifies as positioned (§4.4). | `forgefx-midi` (+ Axis) | 1. Generator: read the page's `layout` attribute and resolve it against the `PageLayouts` table in the widget config; emit `EditorLayoutPage.template = { name, parameters: {x,y,dx,dy}, mixer?: {x,y,dx,dy} }`. 2. ForgeFX: nothing but the DTO type (the data passes through verbatim). 3. Axis: `PlacePageOptions.template` — use `template.parameters.dx/dy` as the page pitch when present, measurement only as a fallback; count `col` + row index as an anchor when the page has a template (so `isPositionedPage` sees a mixed page as positioned); place mixer rows in a second column from `template.mixer.x` instead of below. | M | one-time Default re-seed | – | `layoutPlacement.test.ts` > "page template pitch wins over the measured pitch" · "a col-only page with a template is positioned" · generator fixture: "every page carries its template" |
| **F-02** | `sectionLabel_col_count` / `sectionLabel_pixel_count` are dropped; a title's width is re-derived from the neighbours under it and capped at 24 characters (`MAX_TITLE_CHARS`). | `forgefx-midi` (+ Axis) | Generator: `structure: { spanCols?: number; spanPx?: number }`; Axis: `titleWidth` takes the declared span (clamped to `MAXC`) before the contiguous-run heuristic. | S | one-time Default re-seed | F-01 | `layoutPlacement.test.ts` > "a title takes the span the source declares" |
| **F-03** | `controllingParamName` / `controllingParamValue` / `controllingParamStrValue` are dropped: the editor omits controls conditionally, the client shows them all. Produces four Cab graph slots instead of two (§4.2) and an unconditional `Spread` (§4.4). | `forgefx-midi` + `ForgeFX` | Generator: carry `visibleIf?: { paramName, paramId, anyValue?: number[], pattern?: string }`. ForgeFX: filter the page controls against the *served* selector values (the `SelectorValues` plumbing `resolveLayoutPages` already uses) before returning — the client never sees a hidden control, exactly like `pruneControlsByFw`. | L (needs the selector plumbing) | layout shape change | F-01 (positions of the survivors) | `forgefx-midi` `test/editorLayouts.test.ts` > "visibleIf gates a control" · `ForgeFX server/test/devices.test.ts` > "cabinet align serves one graph slot per zoom state" |
| **F-04** | Per-widget geometry is not carried: a `slider` is 3 slots wide (a GEQ band is 1), a `graph` is 8x4 (the Cab curve is ~1 slot tall). | `forgefx-midi` + `Axis` | Generator: carry the editor's widget size in slots (`size?: { w, h }`, from the widget config's pixel size / the page spacing). Axis: `BE_SPEC` stays the default; `catalog.ts` takes the declared size when it fits `minW..maxW`. | L | layout shape change | F-01 | `catalog.test.ts` > "a declared widget size overrides the view default" · e2e GEQ: ten bands on one row |
| **F-05** | `graphIndex` is dropped: which display of several a slot shows is guessed from its token. | `forgefx-midi` (+ ForgeFX) | Carry `graphIndex`; `graphSlotKey` prefers it to index the block's visual list. Hand-off to WS-2. | S | no re-seed | – | `visuals.test.ts` > "graphIndex selects the visual" |
| **F-06** | `min_dB` / `max_dB` are dropped (meter and graph ranges). | `forgefx-midi` (+ Axis) | Carry `range?: { minDb, maxDb }`; Axis uses it for the meter/graph scale and captions. Not a position fix. | S | no re-seed | – | `graphModel.test.ts` > "the served dB range sets the plot scale" |
| **F-07** | `seperator_height` is dropped; a `vdiv` height is computed from the controls beside it (Speaker's separator spans the page). | `forgefx-midi` (+ Axis) | Carry `separatorHeight?: number` (px) -> convert with the page pitch to cells. | S | one-time Default re-seed | F-01 | `layoutPlacement.test.ts` > "a separator uses the height the source declares" |
| **F-08** | `lock` / `disabledText` are dropped: a control the editor disables (an LFO rate while its tempo switch is on) stays editable. | `forgefx-midi` (+ Axis) | Carry `locks?: { paramId, nonZero?: boolean }[]` + `disabledText`; Axis disables the tile and shows the hint. Not a position fix. | M | no re-seed | – | `catalog.test.ts` > "a locked control is disabled"; e2e LFO page |
| **F-09** | `parameterOffset` is dropped: 12 GLOBAL custom-shift rows all resolve to paramId 902, so the client collapses them to one tile (§8.7). | `forgefx-midi` | Generator: after the name join, apply `parameterOffset` to the joined id when present and keep the symbol for display. **The arithmetic is pending a read-only unit check**: the attribute documents "added to the parameterName enum value", but only a unit (or a read-back of the served ids) can confirm the twelve GLOBAL ids really are contiguous from the base — until then this is a hypothesis, not a spec (§1.6). | S | one-time Default re-seed (GLOBAL only) | – (needs the unit check) | `test/editorLayouts.test.ts` > "parameterOffset shifts the joined id" · ForgeFX golden for GLOBAL |
| **F-10** | An empty numeric attribute is coerced to 0 (`col=""` -> `col: 0`) instead of being treated as absent (10 `DUCKER` titles). | `forgefx-midi` | Parse numerics with a rejecting helper (`/^-?\d+$/`) and drop the field when it does not match. | XS | no re-seed | – | `test/editorLayouts.test.ts` > "an empty attribute is not a zero" |
| **F-11** | A page whose only recurring distance is a small button pair can get a sub-60 px slot, which compresses the page and forces the rows path. | `Axis` | `measurePitch`: apply `MIN_SLOT_PX` to the *fallback* too — a slot below 60 px is credible only when a knob-backed distance backs it; otherwise fall through to the layout pitch, then to `xLoose`. Superseded by F-01 where a template exists; kept as the guard for older servers. | S | one-time Default re-seed | F-01 (optional) | `layoutPlacement.test.ts` > "small square buttons do not set the slot" |
| **F-12** | Large views are seeded 8 cells wide and 4 tall regardless of the room the editor gives them, so they block the columns under them (the Cab curve). | `Axis` (+ `forgefx-midi` for F-04) | `seedLargeWidth` already narrows to `slotSpanCells`; add the vertical counterpart (a graph's height from its slot's row span, minimum 3) and let a large view sit *behind* controls whose device position overlaps it instead of displacing them. | M | layout shape change | F-04 | `layoutPlacement.test.ts` > "a wide graph keeps the page's lines" |
| **F-13** | Page-level controls outside the parameter grid (`Master Q`/`Zero All` at x=196/202, `Zoom` at x=196) become "one more row" below the grid. | `Axis` | Allow a leading gutter of up to 2 slots on a page (a negative column band) and place `pageControls` by their exact x there; fall back to the extra row only when the target line has no room. | S | one-time Default re-seed | F-01 | `layoutPlacement.test.ts` > "page-level controls keep their left column" |
| **F-14** | `secondaryParameterName`, `dynamicParamInfo`/`dynamicParamId` are dropped (a control showing a second parameter; the MIDI block's dynamic labels). | `forgefx-midi` | Carry as `secondary?: { paramName, paramId }` and `dynamicLabel?: { info, paramId }`; Axis renders the readout. | M | no re-seed | – | `catalog.test.ts` > "a secondary parameter reaches the tile" |
| **F-15** | `graphMarkerX` / `graphOScope` / `useMarker` / `markerColor` are dropped (graph decorations). | `forgefx-midi` | Carry verbatim; WS-2 consumes. | S | no re-seed | – | `visuals.test.ts` > "marker options reach the display" |
| **F-16** | **The classic `GET /preset/blocks/:eid/params` serves the unbound editor layout.** `boundParamId` (editor pseudo-buttons: `CABINET_BTN_MUTE1` -> `CABINET_MUTE1`), `crossBlock.effectId` (metronome, modifiers) and `movedFrom`/`unbound` (a param whose row moved on the device — a *write-correctness* risk) are applied only in `#servedLayout` on the `?generic=1` path (`gen3.ts:2027-2079`), and Axis reads the classic path (`forgefx.ts:296`). Restorable rows on this audit: **2 per device, both on `Cab > Align`** (`M` ×2 -> `CABINET_MUTE1/2`; the `S`, `Name` and `Picker` buttons have no catalog target and stay gaps). The 4 `Controllers > Tempo/Pitch` rows (metronome toggle + three levels) are cross-eid — their values live in the GLOBAL block (owner eid 1) and a write addresses `eid` — so they stay gaps in M3 and are deferred to **WS-4a**. | `ForgeFX` (+ `Axis` types) | Run the classic layout through the same binding step: `#paramsClassic` calls `#servedLayout` (the classic response keeps its shape; the added fields are additive and already typed in `devices.ts:66-78`) and `mapLayoutControls` also maps `pageControls`. Then teach Axis `LayoutControl.boundParamId` in `resolveControl` (a pseudo `paramId` that does not resolve falls back to `boundParamId`), `unbound` → gap. Alternatively switch Axis to the generic response, which is a much larger change. | S (server) + S (Axis) | one-time Default re-seed (**2** controls appear on the Cab page; the 4 Tempo/Pitch rows wait for WS-4a; needs the `previousSeeds` entry and the `admitted` marker, §5 intro) | – | `ForgeFX server/test/drivers/block-params-v2.test.ts:356` > §13 "layout buttons point at the param they press" (and §26, the classic F-16a golden) · `deviceLayoutBoard.test.ts` > "a pseudo-button binds the param it presses, with the TARGET entry view" |
| **F-17** | Float-row selectors are in neither catalog list: a param whose range is a 0..1 `float` row with a device label list is rejected by `isKnobParam` (unit `enum`) and admitted by `enumParams` only for the `*_GLOBALMIX` class — so `CABINET_ZOOM` never appears. **Blast radius: 84 (FM3) / 91 (FM9) served controls across all families**, not just the Cab block (§8.6) — among them `DELAY_KILLDRY` on FM9 — so the fix changes many blocks' default board at once and needs a page-by-page review before it ships. | `ForgeFX` (+ `forgefx-midi`) | Widen the admitted class from the single `_GLOBALMIX$` name to "float row spanning exactly 0..1 with exactly 2 device labels and unit `enum`", behind the same structural guards (`isFloatRowSelector`, gen3.ts:474-480); exclude the known write-only flags (`*_BYPASS`, which the header already shows) explicitly instead of by name pattern. | S (plus the review) | layout shape change (many pages gain controls; needs the `previousSeeds` entry) | – | `ForgeFX server/test/devices.test.ts` > "a 0..1 float row with two labels is a selector" · `cabinet.test.ts` > "Zoom reaches the block editor" |
| **F-18** | Meter params that are not in `knobParams` (unit `db` / `knob_0_10` / `unverified`, 16 controls) never reach the catalog, so a layout meter widget with such a param renders only if the block's `monitors` list happens to name it. | `ForgeFX` | Add the layout's meter params to `named` (a meter is display-only: no range needed for rendering, and `buildCatalog` already turns a layout meter into a `meter` tile when the id is present). | S | no re-seed | – | `catalog.test.ts` > "a layout meter param becomes a meter tile" |

Explicitly **not** proposed (recorded so nobody re-opens them): `knobDirection`, `message`,
`ctrl_label_color`, `markerColor` — visual styling Axis does not mirror; `pageNum` — kept for menus, unused
by the builder; `dynaCabControl` rendering — WS-3b owns that page.

---

## 6. Deliberate differences register

| ID | Difference | Where | Why |
|---|---|---|---|
| D-1 | **Titles and separators are not grid items.** The editor gives a section title a position and a declared span; Axis turns it into a `hdiv` on the line above the controls it heads (inserting a line when needed) and a separator into a `vdiv` in a free column between the controls on both sides. | `layoutPlacement.placeTitles` (1118-1152), `placeSeparators` (1154-1195), `compactDividers` (707-735) | A divider must not consume a grid cell, or every title would shift the page by a row. The price: the ±1 line deltas in §4.1 and the lost declared span (F-02). |
| D-2 | **Only the *first* exact section of a positioned page is anchored.** Controls of later sections, alternates and position-less controls flow below. | `PagePlacer.positioned()` (994-1072) + `flowRows(skip, true, …)` | A page mixes one positioned block with a flowed tail; anchoring everything at once breaks the reading order. `Delay > EQ`'s right-hand controls are the visible cost when the page takes the rows path (F-01). |
| D-3 | **The mixer moves to the fixed rail.** A mixer (or any control) that appears on every page of the variant is lifted into the persistent column beside the pages; the page keeps its parameters, and a section change that stays on the page becomes a labelled divider. | `fixedSeed.pickFixed` (43-75), `deviceLayoutBoardV2` (174-175) | Structure, not parity: the editor repeats the tail on every page, Axis shows it once, always. Why `Drive > Basic` looks emptier (§4.3) and why no mixer row is judged by line rank. `withoutFixed` exists only for recognising an older seed. |
| D-4 | **A control of another block is a gap** unless the server names the open block as its owner. | `deviceLayoutBoard.isForeignControl` (94-101) | The id space is the owner's; binding by number would write some other parameter. The metronome row (§4.5) is the price; F-16 closes it from the serving side. |
| D-5 | **`offsetX`/`offsetY` are quantised** to half-knob steps, at most one slot, onto a free spot only. | `PagePlacer.placeRow` (863-866, 916-926) | A pixel nudge has no meaning on a cell grid. |
| D-6 | **Firmware gating is server-side.** Axis never drops a control by `fw`; it renders what the server resolved. | `ForgeFX devices.ts:311-335,337-342`; Axis `LayoutControl.fw` is `unknown` | One place to get the version comparison right — and the answer depends on the connected device. |
| D-7 | **A page taller than two rows is re-flowed** (`PAGE_REFERENCE_ROWS = 4`), even a positioned one. | `deviceLayoutBoardV2` (242-265), `boardGeometry:32` | The board is read on a screen, not printed. |
| D-8 | **Long label text is not a title.** More than 24 characters becomes a gap. | `layoutPlacement.ts:224, 262-265` | The editor itself uses long labels as notes ("The authentic layout will be provided in an upcoming editor release."), which must not become dividers. |
| D-9 | **A block's graphic EQ replaces its band faders.** When the block serves an EQ visual, every band-gain fader is dropped and one `eq` tile takes the first fader's place. | `deviceLayoutBoardV2.ts:178-218` | One interactive curve instead of ten faders. On `LAYOUT_GEQ` — a page that *is* ten faders and has no graph — this is a parity failure (§4.6); on the Amp/PEQ pages the layout stamps an EQ graph slot anyway. |

---

## 7. Out of scope

| Area | Why | Tracked at |
|---|---|---|
| Graph anchoring (which visual a slot draws) | WS-2. This audit records only the slot/visual effects it ran into: the four Cab Align slots collapse (§4.2), the Delay EQ slot resolves (§4.4). | WS-2 |
| Speaker impedance curve, DynaCab page | WS-3a / WS-3b. §4.1 judges the page's layout; the graph's content is not audited. | WS-3a/3b |
| Metronome read/write | WS-4a. §4.5 records only why the row is absent. | WS-4a |
| Which parameters a block exposes (catalog contents) | ForgeFX/codec concern; the audit records the *consequence* where it empties a page (F-17/F-18) but does not audit the catalog itself. | ForgeFX |
| Cell-to-pixel parity, fonts, label overlap | Not the goal (relative cell parity only). | – |
| The device editor's own auto-flow for pages without positions | Not documented in the config resources; Axis's rows flow is compared against `col` + document order only. | – |

---

## 8. Appendix

### 8.1 Attribute census (both devices, both layout config files)

| Attribute | FM3 | FM9 | Read by the codec? |
|---|---|---|---|
| `type` | 11435 | 10753 | yes -> `widget` + `rawWidget` |
| `name` | 10654 | 10029 | yes -> `label` |
| `parameterName` | 9713 | 9166 | yes -> `paramName`/`paramId` |
| `col` | 3831 | 3631 | yes -> `placement.col` |
| `positionExact` | 2042 | 1915 | yes -> `placement.positionExact` |
| `version_gtet` | 855 | 843 | yes -> `fw.gtet` |
| `sectionLabel_col_count` | 524 | 489 | **no** |
| `version_lt` | 232 | 163 | yes -> `fw.lt` |
| `lock` | 215 | 217 | **no** |
| `effectName` | 186 | 167 | yes -> `crossBlock.effect` |
| `min_dB` | 178 | 169 | **no** |
| `max_dB` | 178 | 169 | **no** |
| `sectionLabel_pixel_count` | 173 | 134 | **no** |
| `graphIndex` | 101 | 89 | **no** |
| `offsetX` | 84 | 78 | yes -> `placement.offsetX` |
| `secondaryParameterName` | 66 | 66 | **no** |
| `disabledText` | 57 | 57 | **no** |
| `controllingParamName` | 53 | 41 | **no** |
| `controllingParamValue` | 53 | 41 | **no** |
| `parameterOffset` | 44 | 44 | **no** |
| `seperator_height` | 35 | 39 | **no** |
| `dynamicParamInfo` / `dynamicParamId` | 32 / 32 | 32 / 32 | **no** |
| `graphMarkerX` | 18 | 18 | **no** |
| `knobDirection` | 12 | 17 | **no** |
| `ctrl_label_color` / `message` | 10 / 10 | 10 / 10 | **no** |
| `graphOScope` | 7 | 7 | **no** |
| `offsetY` | 2 | 2 | yes -> `placement.offsetY` |
| `useMarker` / `markerColor` | 2 / 2 | 2 / 2 | **no** |

Pages: 573 (FM3) / 541 (FM9); rows: 2603 / 2474. Page attributes: `name`, `layout` (every page — **not
read**), `pageNum` (399 / 355), `parameterName`+`value` (238 / 223, the type-selector pages),
`version_gtet`/`version_lt` (118+101 / 74+60). `<Row>` carries **no** attributes; the section is expressed by
the enclosing `<Parameters>` / `<Mixer>` element only.

`col` base, empirically: 17 controls carry both `col` and `positionExact`, and a run of six consecutive ones
(`Use Offsets`, `E 1`, `B 2`, `G 3`, `D 4`, `A 5`) has `col` 0..5 at x = 70,155,240,325,410,495 — a constant
+85 stride whose first member is `col 0`. Second, independent confirmation: on `Tempo/Pitch` `Input Source`
is `col="4"` and the section title beside it is `positionExact="645,29"` = `305 + 4*85`. `col` is
**zero-based**; the codec stores it verbatim (`Number()`), Axis multiplies by the slot (`col * SLOT`), so
there is no off-by-one anywhere in the chain.

Edge cases found while proving it: `col="9"`/`col="10"` occur on `LAYOUT_MIXER0` pages (a page without a
mixer column can run 12 slots = 24 cells — exactly `MAXC`), and `col=""` occurs 10 (FM3) / 3 (FM9) times on
`DUCKER` titles in `Delay > More...`, where `Number('')` silently produces column 0 (F-10).

### 8.2 Widget tokens

91 (FM3) / 87 (FM9) distinct `type` tokens; `normalizeWidget` maps all but one family to a known kind. The
only token that normalises to `unknown` is **`dynaCabControl`** (2 occurrences per device, on the Cab block's
DynaCab page) — the WS-3b page. The rest collapse onto their base kind by prefix (`knobMiniReadout2` ->
`knob`, `dropdown1p5ThinTight1Line` -> `dropdown`, `btnIgnoreScene` -> `button`, `meterGainVertShort` ->
`meter`, `labelCabName` -> `label`, …) and the raw token stays on `rawWidget`, which is what Axis's
`isTitleLabel` / `isSeparator` / `isBypassControl` rules key off.

### 8.3 The page grid (`PageLayouts`, per device)

| Template | parametersX/Y | spacingX/Y | mixerX/Y | mixerSpacingX/Y | Used by |
|---|---|---|---|---|---|
| `LAYOUT_MIXER0` | 305 / 50 | 85 / 180 | – | – | no mixer column (`Controllers` Tempo/Pitch, Global pages) |
| `LAYOUT_MIXER1` | 305 / 50 | 85 / 180 | 1179 / 50 | 85 / 180 | `Amp > Speaker`, `Cab > Align` |
| `LAYOUT_MIXER2` | 305 / 50 | 85 / 180 | 1094 / 50 | 85 / 180 | `Comp > Basic`, legacy `Delay > EQ` |
| `LAYOUT_MIXER2_XTRA` | 305 / 50 | 85 / 180 | 1089 / 22 | 85 / **218** | wide two-column pages |
| `LAYOUT_MIXER3` | 305 / 50 | 85 / 180 | 1014 / 50 | 85 / 180 | `Drive > Basic` |
| `LAYOUT_MIXER3_XTRA` | 305 / 50 | 85 / 180 | 1014 / 22 | 85 / **127** | `Delay > EQ` |
| `LAYOUT_GEQ` | 305 / 50 | **77** / 180 | 1094 / 50 | 85 / 180 | `GraphicEQ` |
| `LAYOUT_GEQ_MIXER1` | 305 / 50 | **77** / 180 | 1179 / 50 | 85 / 180 | Global output EQ pages |
| `LAYOUT_AMP_GEQ` | 305 / 50 | **80** / 180 | 1094 / 50 | 85 / 180 | Amp output EQ |
| `LAYOUT_AMP_MIXER2` | 305 / **22** | 85 / **210** | 1094 / 22 | 85 / 210 | Amp pages with a taller pitch |
| `LAYOUT_MBC` | 305 / 50 | 85 / 180 | 1159 / 50 | 85 / 180 | multiband comp |
| `LAYOUT_LOOPER_MIXER1` | 305 / **35** | 85 / **195** | 1179 / 35 | 85 / 195 | looper |

Four horizontal pitches (77, 80, 85 …) and five vertical ones (127, 180, 195, 210, 218) exist in the source.
Axis infers one pitch per page from that page's own exact positions, so it can reproduce none of these
numbers on a page that is short of exact positions — F-01.

### 8.4 FM9 tables

Structure and root causes are identical to §4 (§4.8 lists the divergences). Per-page verdicts:

| Page | Mode | Controls | PASS | PASS-note | PASS(fw/deco) | FAIL-position | FAIL-gap | FAIL-missing | NA | DELIBERATE |
|---|---|---|---|---|---|---|---|---|---|---|
| Amp Speaker | `positioned` | 24 | 8 | 11 | 1 | 0 | 0 | 0 | 0 | 4 |
| Cab Align | `rows` | 24 | 1 | 0 | 5 | 6 | 8 | 0 | 0 | 4 |
| Drive Basic | `rows` | 10 | 2 | 0 | 0 | 0 | 0 | 0 | 1 | 7 |
| Delay EQ | `compact` | 25 | 8 | 1 | 4 | 3 | 1 | 0 | 0 | 8 |
| Controllers Tempo/Pitch | `rows` | 9 | 3 | 0 | 2 | 0 | 0 | 0 | 0 | 4 |
| GraphicEQ | `compact` | 18 | 0 | 1 | 0 | 0 | 1 | 10 | 1 | 5 |

### 8.5 Harness files (throwaway, not committed)

| File | Role |
|---|---|
| `xmlutil.ts` | Minimally-strict XML reader (quote-aware tag end, entity decoding) — the same semantics as the codec generator's parser |
| `editorpages.ts` | Editor page reader: `__block_layout`/`__amp_layout*` -> blocks -> variants -> pages -> sections -> rows -> controls (with geometry); `__components.xml` -> `PageLayouts` table |
| `census.ts` | W2: attribute census, widget-token inventory, `col` base evidence |
| `attrs.ts` | W2: `parameterOffset` / `controllingParam*` / span-attribute scan, per page |
| `buckets.ts` | W2: served controls that bind to no catalog entry, bucketed by cause |
| `diag3.ts` | Per-page pitch/mode diagnostics with the real catalog (`measurePitch`, `measureLayoutPitch`, `isPositionedPage`, `fitLayoutPage`) |
| `matrix.ts` / `final4.ts` | W3/W4/W5: the per-control comparison printed in §4 (final4 = real `buildCatalog`) |
| `devdiff.ts` | FM3 <-> FM9 divergence per page (§4.8) |

### 8.6 Catalog-bindability census (FM3 / FM9)

Every layout control that carries a `paramId`, checked against the block's `knobParams` / `enumParams` — i.e.
against what `buildCatalog` would turn into a tile:

| Bucket | FM3 | FM9 | Example |
|---|---|---|---|
| served controls with a `paramId` | 1797 | 1820 | |
| bindable (a knob or an enum) | 1424 | 1452 | |
| **no range row** (editor pseudo ids) | 268 | 256 | `CABINET_NAME1` (65282), `CABINET_PICKER1` (65280), `CABINET_BTN_MUTE1` (65286) |
| **float row, not a knob** (unit `enum`) | 84 | 91 | `CABINET_BYPASS` (header), `CABINET_ZOOM` (40) |
| float row, not a knob (a `db`/`knob_0_10`/`unverified` meter) | 16 | 16 | `CABINET_VUMETER` (61) |
| float row, not a knob (unit `count`/`numeric`) | 4 | 4 | `CHORUS_VOICES`, `REVERB_DENSITY`, `MOD_MIN`, `MOD_MAX` |
| header type/variant selector (by design) | 1 | 1 | `INPUT_TYPE` |

The 268 pseudo ids are the editor's own controls. Only the `<F>_BTN_<X><n>` ones that name a real catalog
param can be restored — `CABINET_BTN_MUTE1/2` -> `CABINET_MUTE1/2` (pid 24/25) via the server's
`boundParamId` (F-16); `…_SOLO1/2` has no target, and the name/picker/label ids have neither a device
parameter nor a catalog range. The 84 float-row selectors are the largest *fixable* group (F-17): a 0..1 row
with a two-entry device label list that neither `knobParams` (unit `enum`) nor `enumParams` (only the
`*_GLOBALMIX` class) admits.

**Measured when F-17 shipped (M3):** the two-entry label list is the rare half of that group. On the shipped
FM3/FM9/III catalogs only the kill-dry rows carry it (`DELAY_KILLDRY`, `REVERB_KILLDRY` on FM9; those plus
`MEGATAP_KILLDRY` / `MULTITAP_KILLDRY` / `PITCH_KILLDRY` on the III); on FM3 every 0..1 float row — **including
`CABINET_ZOOM` (pid 40)** — has **no label list**, so the structural rule does not admit it (labels are the
evidence that the row is discrete, and the write path is `float32(ordinal)`). Zoom therefore needs its OFF/ON
labels mined into the enum tables first; F-17 on FM3 is a no-op until then.

### 8.7 One worked example of the `parameterOffset` loss (F-09)

The Global block's `Scales` page holds twelve `GLOBAL_CUSTOM_SHIFT_*` rows, each with
`parameterName="GLOBAL_CUSTOM_SHIFT_BEGIN"` and `parameterOffset="0"` … `"11"`. The codec joins by name, so
all twelve come out with `paramId: 902`; `pageEntries` keeps the first and turns the other eleven into gaps —
one control where the editor shows twelve. Everything needed is in the source file; only the attribute read
is missing.
