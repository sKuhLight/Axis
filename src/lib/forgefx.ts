// Typed client for the ForgeFX HTTP API (resource-oriented, named).
// Dev: Vite proxies /api -> http://localhost:5056 (vite.config.ts strips /api).
// Prod: ForgeFX.Server serves Axis, so /api is same-origin (set VITE_FORGEFX_BASE to override).
import type {
  BlockParams,
  BlockSummary,
  BlockTypeOption,
  CabState,
  BlockCurve,
  ConnPick,
  DetectResult,
  PortList,
  DeviceEvent,
  DeviceInfo,
  Health,
  PresetBlock,
  PresetGrid,
  PresetRef,
  FcModel,
  FcReadState,
  TelemetryStatus,
  TelemetryConfig,
  TelemetryMode,
  DebugReport,
  ModModel,
  MetronomePatch,
  MetronomeState,
  PresetSummary,
  DecodedBlock,
  VersionInfo,
  CloudVersion,
  LocalConfig,
  LocalPresetEntry,
  LocalSyncResult,
  DeviceCacheStatus,
  DeviceCacheImportResult,
  DeviceCacheSources,
  CloudCacheStatus,
  ConverterDeviceId,
  ConvertResponse,
  ConvertExportResponse,
  ConverterPreset,
  CaptureStatus,
  CapturePreflight,
  CaptureStartRequest,
  CaptureStartResult,
  CaptureBundle,
  CaptureUploadRequest,
  CaptureUploadResult
} from './types';
import { checkSaveTarget, saveBlockedText } from './saveTarget';
import { parseBlockState } from './blockState';
import { parseBlockVisuals } from './blockVisuals';
import { parseParamScope } from './paramScope';

const BASE = import.meta.env.VITE_FORGEFX_BASE ?? '/api';

/** Normalize the additive `blockState`, `visuals` and `paramScope` of a block-params response (each absent
 *  when not served or malformed). The layout (and its WP10 `source` / `selection` / `revision` /
 *  page geometry fields) passes through untouched. */
function withParsedBlockState(r: BlockParams): BlockParams {
  if (!r || typeof r !== 'object') return r;
  const blockState = parseBlockState((r as { blockState?: unknown }).blockState);
  const visuals = parseBlockVisuals((r as { visuals?: unknown }).visuals);
  const paramScope = parseParamScope((r as { paramScope?: unknown }).paramScope);
  const out: BlockParams = { ...r };
  if (blockState) out.blockState = blockState;
  else delete out.blockState;
  if (visuals) out.visuals = visuals;
  else delete out.visuals;
  if (paramScope) out.paramScope = paramScope;
  else delete out.paramScope;
  return out;
}

// Per-tab client id, stamped onto config writes (putDoc) so the live cross-UI sync can tell a UI's own echo
// from a genuine change made elsewhere (host↔remote). See editor.applyDeviceEvent('config').
export const CLIENT_ID = Math.random().toString(36).slice(2) + Date.now().toString(36);

class ForgeError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Parsed JSON error body when the server sent one (e.g. `{ error:'busy', what:'capture' }`). Additive. */
    public body?: unknown
  ) {
    super(message);
    this.name = 'ForgeError';
  }
}

/** Client-side guard in front of the destructive slot stores: a target that is not an explicit slot number
 *  (null/undefined/NaN/negative/fractional) is rejected WITHOUT sending a request, so no caller can reach the
 *  device with a missing or defaulted slot. `null` = target is fine, go ahead. */
function refuseBadStoreSlot(target: unknown): Promise<never> | null {
  const check = checkSaveTarget(target);
  return check.ok ? null : Promise.reject(new ForgeError(400, `Refusing to store: ${saveBlockedText(check.reason)}`));
}

/** Fleet-telemetry hook: invoked for every server-side (5xx) or network failure so the store can
 *  auto-report it to Faro with device context. 4xx (expected client errors like a 401 bad password) are
 *  deliberately NOT reported — they're not bugs. Registered by the editor; null until then / in tests. */
let onReqFailure: ((info: { route: string; method: string; status: number; message: string }) => void) | null = null;
export function setRequestFailureReporter(fn: typeof onReqFailure): void { onReqFailure = fn; }
const reportFailure = (route: string, method: string, status: number, message: string) => {
  try { if (status >= 500 || status === 0) onReqFailure?.({ route, method, status, message }); } catch { /* never let reporting break a request */ }
};

// ── Pluggable transport (Axis Cloud Remote) ────────────────────────────────────────────────────────
// The same client can run over HTTP (local ForgeFX) or a relay (a remote browser controlling the user's
// PC via the Supabase Realtime channel). A remote transport takes a request and returns a response
// envelope; req() applies identical parsing + failure reporting either way. null = local HTTP (default,
// unchanged). NOTE: only req()-based calls route through this; the SSE `events()` stream and the few
// direct-fetch helpers (binary upload/restore) get their own relay handling in a later increment.
export type RemoteResponse = { status: number; contentType: string; body: string | ArrayBuffer };
/** Binary bodies (Uint8Array) are only produced/consumed in Browser Direct mode — the Realtime relay
 *  envelope stays string-only (remote.svelte.ts never sends binary). */
export type RemoteTransport = (rq: { method: string; path: string; body?: string | Uint8Array }) => Promise<RemoteResponse>;
let remote: RemoteTransport | null = null;
// Latency layer for remote mode: coalesce identical in-flight GETs into one relay round-trip, and keep a
// session cache for device-static endpoints (catalogs/help/address models) so opening blocks + dropdowns
// doesn't re-hit the relay every time. Cleared whenever the transport changes (connect / reconnect).
const remoteInflight = new Map<string, Promise<unknown>>();
/** GET endpoints whose result is fixed for the connected device — safe to cache for the whole session. */
function remoteCacheable(path: string): boolean {
  const [p = '', q = ''] = path.split('?');
  return (
    p === '/blocks' ||
    (p === '/cab/irs' && !q.includes('refresh=1')) ||
    p === '/mod/model' ||
    p === '/fc/model' ||
    /^\/blocks\/[^/]+\/(types|params|help)$/.test(p) ||
    /^\/help\//.test(p)
  );
}
/** How requests reach ForgeFX: 'local' = HTTP to a local server (desktop/dev), 'remote' = relayed to a
 *  host PC over the Realtime channel, 'direct' = an in-page ForgeFX runtime talking to the device over
 *  Web MIDI / Web Serial (Browser Direct). remote + direct share the transport-function plumbing; the
 *  mode matters for feature gating (session caching + relay latency tricks are remote-only, the local
 *  storage folder exists in local AND direct, SSE only in local). */
export type TransportMode = 'local' | 'remote' | 'direct';
let mode: TransportMode = 'local';
export function setRemoteTransport(fn: RemoteTransport | null, as: Exclude<TransportMode, 'local'> = 'remote'): void {
  remote = fn;
  mode = fn ? as : 'local';
  remoteInflight.clear();
}
export const isRemote = (): boolean => mode === 'remote';
/** True in Browser Direct mode (in-page runtime; no local server, no relay). */
export const isDirect = (): boolean => mode === 'direct';

/** Binary round-trip through the installed transport — Browser Direct only. The four raw-fetch helpers
 *  below (version .syx / preset load / local file / offline decode) use this instead of hitting the
 *  static web host (which has no /api). */
async function transportBinary(path: string, method: string, body?: Uint8Array): Promise<RemoteResponse> {
  const r = await remote!({ method, path, body });
  if (r.status < 200 || r.status >= 300) {
    reportFailure(path, method, r.status, `${method} ${path} → ${r.status}`);
    throw new ForgeError(r.status, `${method} ${path} → ${r.status}`);
  }
  return r;
}
const asArrayBuffer = (b: string | ArrayBuffer): ArrayBuffer =>
  typeof b === 'string' ? (new TextEncoder().encode(b).buffer as ArrayBuffer) : b;

/** One relay round-trip with identical parsing + failure reporting as local mode. */
async function relayReq<T>(path: string, method: string, init?: RequestInit): Promise<T> {
  let r: RemoteResponse;
  try {
    r = await remote!({ method, path, body: typeof init?.body === 'string' ? init.body : undefined });
  } catch (e) {
    reportFailure(path, method, 0, (e as Error)?.message ?? 'relay error');
    throw e;
  }
  if (r.status < 200 || r.status >= 300) {
    reportFailure(path, method, r.status, `${method} ${path} → ${r.status}`); // self-filters to 5xx/0
    let body: unknown;
    try { body = r.contentType.includes('json') && typeof r.body === 'string' ? JSON.parse(r.body) : undefined; } catch { /* non-JSON error body */ }
    throw new ForgeError(r.status, `${method} ${path} → ${r.status}`, body);
  }
  return (r.contentType.includes('json') && typeof r.body === 'string' ? JSON.parse(r.body) : r.body) as T;
}

/** Best-effort JSON body of a failed response — undefined when absent or not JSON. */
async function errorBody(res: Response): Promise<unknown> {
  try { return (res.headers.get('content-type') ?? '').includes('json') ? await res.json() : undefined; } catch { return undefined; }
}

/** `req` options: the usual RequestInit plus a per-call read ceiling (ms) that overrides the 12 s default.
 *  Long operations pass this instead of a `signal: AbortSignal.timeout(…)`, which would otherwise be
 *  combined with (and thus capped by) the default ceiling. */
type RequestOptions = RequestInit & { timeoutMs?: number };

async function req<T>(path: string, init?: RequestOptions): Promise<T> {
  const method = init?.method ?? 'GET';
  // ── remote mode: route the request through the relay transport (with cache + in-flight dedup) ──
  if (remote) {
    if (method === 'GET') {
      const hit = remoteInflight.get(path);
      if (hit) return hit as Promise<T>;
      const p = relayReq<T>(path, method, init);
      const keep = remoteCacheable(path); // session-cache static endpoints; otherwise just dedup in-flight
      remoteInflight.set(path, p);
      p.then(() => { if (!keep) remoteInflight.delete(path); }, () => remoteInflight.delete(path));
      return p;
    }
    return relayReq<T>(path, method, init);
  }
  // ── local mode: HTTP to ForgeFX (default) ──
  // Serial-backed requests are serialized on the server; under load a few can queue.
  // A 12s ceiling means a genuinely hung request surfaces as an error instead of an
  // endless 'loading' spinner. Well above any healthy round-trip (~0.6s worst case).
  const { timeoutMs, ...rest } = init ?? {};
  const caller = rest.signal ?? null;
  // A caller's own signal (a tile leaving the screen) must not replace the ceiling: combine the two, so
  // an aborted read stays bounded and a hung one still times out. `AbortSignal.any` is missing on
  // WebKit before 17.4 (and in some mobile shells), where the caller's signal alone is the old behaviour.
  const ceiling = AbortSignal.timeout(timeoutMs ?? 12000);
  const signal = caller ? (typeof AbortSignal.any === 'function' ? AbortSignal.any([caller, ceiling]) : caller) : ceiling;
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      headers: { 'content-type': 'application/json' },
      ...rest,
      signal
    });
  } catch (e) {
    // the caller's own abort is not a failure — a timeout / network error still is
    if (!caller?.aborted) reportFailure(path, method, 0, (e as Error)?.message ?? 'network error');
    throw e;
  }
  if (!res.ok) {
    reportFailure(path, method, res.status, `${method} ${path} → ${res.status}`);
    throw new ForgeError(res.status, `${method} ${path} → ${res.status}`, await errorBody(res));
  }
  const ct = res.headers.get('content-type') ?? '';
  return (ct.includes('json') ? res.json() : (res.arrayBuffer() as unknown)) as Promise<T>;
}

/** Status codes that mean "the server doesn't have this capability" — an old ForgeFX (no route → 404)
 *  or one that gates the feature off for this device (501 unsupported). Reads wrapped in `capOptional`
 *  degrade to null on these so the device-definitions UI silently falls back to bundled definitions. */
const CAP_ABSENT = new Set([404, 501]);
async function capOptional<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof ForgeError && CAP_ABSENT.has(e.status)) return null;
    throw e;
  }
}

export const forgefx = {
  // ── system ──
  health: () => req<Health>('/healthz'),
  device: () => req<DeviceInfo>('/device'),
  /** Auto-detect the connected Fractal unit (FM3/FM9/Axe-Fx/…) via the handshake. */
  detect: () => req<DetectResult>('/device/detect'),
  /** List all serial + MIDI connections (Fractal flagged) + the chosen one / manual override. */
  listPorts: () => req<PortList>('/ports'),
  /** Manually pick a connection, or null to clear back to auto-detect. */
  // `model` forces a device profile ('auto' clears it); omit to leave the profile override untouched.
  selectPort: (conn: ConnPick | null, model?: string) => req<{ ok: boolean }>('/ports/select', { method: 'POST', body: JSON.stringify({ ...(conn ?? { id: null }), ...(model !== undefined ? { model } : {}) }) }),

  // ── catalog (static) ──
  blocks: () => req<BlockSummary[]>('/blocks'),
  blockTypes: (slug: string) => req<BlockTypeOption[]>(`/blocks/${slug}/types`),

  // ── preset + grid (live) ──
  currentPreset: () => req<PresetRef>('/preset'),
  preset: (n: number) => req<PresetRef>(`/presets/${n}`),
  grid: () => req<PresetGrid>('/preset/grid'),
  // LEGACY /am4/* aliases (deprecated server-side) — kept ONLY for the v1-server fallback paths.
  /** @deprecated legacy v1 fallback — API v2 serves the AM4 through the unified grid(). */
  am4Grid: () => req<PresetGrid>('/am4/grid'),
  /** @deprecated legacy v1 fallback — API v2 serves AM4 params through blockParams(). */
  am4BlockParams: (pidLow: number) => req<BlockParams>(`/am4/blocks/${pidLow}/params`),
  /** @deprecated legacy v1 fallback — API v2 lists stored locations via presetLocations(). */
  am4Presets: () => req<{ count: number; presets: { location: number; code: string; name: string; isEmpty: boolean }[] }>('/am4/presets'),
  /** @deprecated legacy v1 fallback — API v2 loads a location via selectPreset(). */
  am4SwitchPreset: (location: number) =>
    req<{ ok: boolean }>('/am4/preset', { method: 'POST', body: JSON.stringify({ location }) }),
  /** @deprecated legacy v1 fallback — API v2 switches scenes via setScene(). */
  am4SetScene: (index: number) =>
    req<{ ok: boolean }>('/am4/scene', { method: 'POST', body: JSON.stringify({ index }) }),
  /** @deprecated legacy v1 fallback — API v2 writes continuous params via setParam(…, true). */
  am4SetParamNorm: (pidLow: number, pidHigh: number, norm: number) =>
    req<{ ok: boolean }>(`/am4/blocks/${pidLow}/params/${pidHigh}`, { method: 'PUT', body: JSON.stringify({ norm }) }),
  /** @deprecated legacy v1 fallback — API v2 writes discrete params via setParam(…, false). */
  am4SetParamValue: (pidLow: number, pidHigh: number, value: number) =>
    req<{ ok: boolean }>(`/am4/blocks/${pidLow}/params/${pidHigh}`, { method: 'PUT', body: JSON.stringify({ value }) }),
  presetGrid: (n: number) => req<PresetGrid>(`/presets/${n}/grid`),
  /** Placed blocks: position + routing + live bypass/channel. */
  presetBlocks: () => req<PresetBlock[]>('/preset/blocks'),
  /** LIGHTWEIGHT per-block bypass+channel (no preset dump) — for reflecting a scene change without a
   *  full reload. 501 on devices without it (caller falls back to load()). */
  sceneState: () => req<{ effectId: number; bypassed: boolean | null; channel: string | null }[]>('/preset/scene-state'),
  selectPreset: (number: number) =>
    req<{ ok: boolean; number: number }>('/preset/select', {
      method: 'POST',
      body: JSON.stringify({ number })
    }),
  /** Store the edit buffer to a preset slot. DESTRUCTIVE — overwrites that location.
   *  `location`/`code` are ADDITIVE (bank-letter devices report e.g. "C02"). */
  store: (number: number) =>
    refuseBadStoreSlot(number) ??
    req<{ ok: boolean; location?: number; code?: string }>('/preset/store', {
      method: 'POST',
      body: JSON.stringify({ number })
    }),

  // ── live block parameters (addressed by the placed instance's effect id) ──
  /** `blockState` (Scene Ignore + Bypass Mode, cap `blockState`) is normalized: absent on servers / devices
   *  without it, and a malformed tag reads as absent rather than breaking the editor.
   *  `geometry` asks for the served source geometry (cap `layoutGeometry`): `?geometry=1`, combined with
   *  `?observe=0` when both are asked for. */
  blockParams: (eid: number, opts: { observe?: boolean; geometry?: boolean } = {}) => {
    const query = new URLSearchParams();
    if (opts.observe === false) query.set('observe', '0');
    if (opts.geometry) query.set('geometry', '1');
    const qs = query.toString();
    return req<BlockParams>(`/preset/blocks/${eid}/params${qs ? `?${qs}` : ''}`).then(withParsedBlockState);
  },
  /** Device-rendered block-graph trace `slot` (cap `graphCurves`), or null when the device serves none.
   *  `signal` aborts the read when the tile that asked for it leaves the screen; the 12 s ceiling still applies. */
  blockCurve: (eid: number, slot: number, signal?: AbortSignal) =>
    req<BlockCurve | null>(`/preset/blocks/${eid}/curve?slot=${slot}`, signal ? { signal } : undefined),
  /** Set a parameter. continuous=true (knob, value 0..1) by default; false sends an enum ordinal. */
  setParam: (eid: number, paramId: number, value: number, continuous = true) =>
    req<{ ok: boolean }>(`/preset/blocks/${eid}/params/${paramId}`, {
      method: 'PUT',
      body: JSON.stringify({ value, continuous })
    }),
  // ── preset versions / backups ──
  versions: (location?: number) => req<{ versions: VersionInfo[] }>(`/versions${location != null ? `?location=${location}` : ''}`),
  snapshotPreset: (n: number) => req<{ version: VersionInfo }>(`/backup/preset/${n}`, { method: 'POST' }),
  /** Full device backup — snapshots every populated slot into the version store as one backup set. */
  // Full device backup dumps every populated slot — minutes on a full unit. Override the default 12s
  // ceiling with a generous one so the client doesn't abort a backup that's still running.
  backupDevice: (label = 'Full device backup') => req<{ id: string; count: number }>(`/backup/device`, { method: 'POST', body: JSON.stringify({ label }), timeoutMs: 600000 }),
  versionSyx: (id: string) =>
    isDirect()
      ? transportBinary(`/version/${id}/syx`, 'GET').then((r) => new Blob([asArrayBuffer(r.body)]))
      : fetch(`${BASE}/version/${id}/syx`).then((r) => r.blob()),
  loadVersion: (id: string) => req<{ ok: boolean }>(`/version/${id}/load`, { method: 'POST' }),
  /** Restore a snapshot to its origin slot (load + commit to that slot — destructive for the slot). */
  restoreVersion: (id: string) => req<{ ok: boolean; location: number }>(`/version/${id}/restore`, { method: 'POST' }),
  /** Load arbitrary raw .syx bytes (an imported file/folder preset) straight into the edit buffer. */
  loadBytes: (bytes: ArrayBuffer | Uint8Array) =>
    isDirect()
      ? transportBinary('/preset/load', 'POST', bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))
          .then((r) => JSON.parse(typeof r.body === 'string' ? r.body : new TextDecoder().decode(r.body)) as { ok: boolean })
      : fetch(`${BASE}/preset/load`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: bytes as BodyInit, signal: AbortSignal.timeout(12000) })
          .then((r) => { if (!r.ok) throw new ForgeError(r.status, `load → ${r.status}`); return r.json() as Promise<{ ok: boolean }>; }),
  // ── local storage folder (user-configured root: Presets/ library + Sync/ plain-syx mirror) ──
  localConfig: () => req<LocalConfig>('/local/config'),
  setLocalRoot: (root: string | null) => req<LocalConfig>('/local/config', { method: 'PUT', body: JSON.stringify({ root }) }),
  /** Scan the Presets/ folder (server-cached by mtime). First scan of a huge folder decodes every
   *  file — generous timeout; subsequent scans are stat-only. */
  localPresets: (refresh = false) =>
    req<{ root: string; entries: LocalPresetEntry[]; skipped: number; truncated: boolean }>(`/local/presets${refresh ? '?refresh=1' : ''}`, { timeoutMs: 120000 }),
  /** Raw .syx bytes of one local library file — fetched on demand (audition/export), never cached client-side. */
  localPresetFile: (path: string) =>
    isDirect()
      ? transportBinary(`/local/presets/file?path=${encodeURIComponent(path)}`, 'GET').then((r) => asArrayBuffer(r.body))
      : fetch(`${BASE}/local/presets/file?path=${encodeURIComponent(path)}`, { signal: AbortSignal.timeout(12000) })
          .then((r) => { if (!r.ok) throw new ForgeError(r.status, `local file → ${r.status}`); return r.arrayBuffer(); }),
  /** Write a preset .syx INTO the local Presets/ folder (409 {error:'exists'} without overwrite).
   *  `path` addresses an EXACT existing file (save-to-disk write-back); else `name`+`dir` build one. */
  saveLocalPreset: (name: string, bytes: number[], opts?: { dir?: string; path?: string; overwrite?: boolean }) =>
    req<{ ok: boolean; path: string }>('/local/presets', { method: 'POST', body: JSON.stringify({ name, bytes, ...opts }) }),
  /** Mirror the version store → Sync/ (plain .syx + index.json). Incremental; long timeout for big first runs. */
  localSync: () => req<LocalSyncResult>('/local/sync', { method: 'POST', timeoutMs: 600000 }),
  /** Re-import Sync/ versions into the version store (fresh machine / data recovery), sha256-verified. */
  localRestore: () => req<{ ok: boolean; imported: number; skippedExisting: number; skippedBad: number }>('/local/restore', { method: 'POST', timeoutMs: 600000 }),

  // ── cloud sync (gated server-side by AXIS_CLOUD) ──
  cloudStatus: () => req<{
    enabled: boolean;
    url?: string;
    user: { id: string; email: string } | null;
    subscription?: { active: boolean; plan: string | null };
    /** Free-tier quota readout (null when signed out or the server predates the quota migration). */
    quota?: { paid: boolean; usedBytes: number; snapshots: number; backups: number; limits: { maxStoredBytes: number; maxSnapshots: number; maxBackups: number } | null } | null;
  }>('/cloud/status'),
  cloudRegister: (email: string, password: string) => req<{ user: { id: string; email: string } | null; needsConfirmation?: boolean }>('/cloud/register', { method: 'POST', body: JSON.stringify({ email, password }) }),
  cloudLogin: (email: string, password: string) => req<{ user: { id: string; email: string } }>('/cloud/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  cloudLogout: () => req<{ ok: boolean }>('/cloud/logout', { method: 'POST' }),
  cloudDeleteAccount: () => req<{ ok: boolean }>('/cloud/delete-account', { method: 'POST' }),
  // The first sync after a full-device backup uploads 100+ blobs — minutes of work. Long timeout so
  // the client doesn't abort a sync that's still making progress.
  cloudSync: (scopes?: { config?: boolean; presets?: boolean }) => req<{ config: { pushed: number; pulled: number }; versions: { pushed: number; pulled: number } }>('/cloud/sync', { method: 'POST', body: JSON.stringify(scopes ? { scopes } : {}), timeoutMs: 600000 }),
  /** The cloud's view of every backed-up preset version (metadata only) — for computing per-preset sync state. */
  cloudIndex: () => req<{ versions: CloudVersion[] }>('/cloud/index'),
  // ── Axis Cloud Remote (host side): let a remote browser control this device (off by default) ──
  remoteStatus: () => req<{ enabled: boolean; connected: boolean; userId: string | null }>('/remote/status'),
  remoteEnable: (on: boolean) => req<{ enabled: boolean; connected: boolean; userId: string | null; error?: string }>('/remote/enable', { method: 'POST', body: JSON.stringify({ on }) }),
  // ── persistent store (Axis config / metadata) ──
  getDoc: <T>(c: string, id: string) => req<{ data: T } | null>(`/store/${c}/${id}`).catch(() => null),
  putDoc: (c: string, id: string, data: unknown) => req(`/store/${c}/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ data, origin: CLIENT_ID }) }),
  listDocs: <T>(c: string) => req<{ docs: { id: string; data: T; updatedAt: number }[] }>(`/store/${c}`),
  /** Delete one stored doc. Degrades to null on 404/501 (older server / no store) so callers stay quiet. */
  deleteDoc: (c: string, id: string) => capOptional(req<{ ok: boolean }>(`/store/${c}/${encodeURIComponent(id)}`, { method: 'DELETE' })),
  /** Decode a device preset by number (non-disruptive) → library summary (name, scenes, blocks). */
  presetSummary: (n: number, full = false) => req<PresetSummary>(`/presets/${n}/summary${full ? '?full=1' : ''}`),
  /** Full per-block decoded params for a device preset (every family/param) — deep search + detail. */
  presetParams: (n: number) => req<{ blocks: DecodedBlock[] }>(`/presets/${n}/params`),
  /** Decode a preset .syx file (raw bytes) offline → library summary. */
  decodePresetFile: async (bytes: ArrayBuffer | Uint8Array): Promise<PresetSummary> => {
    if (isDirect()) {
      const r = await transportBinary('/preset/decode', 'POST', bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
      return JSON.parse(typeof r.body === 'string' ? r.body : new TextDecoder().decode(r.body)) as PresetSummary;
    }
    const res = await fetch(`${BASE}/preset/decode`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: bytes as BodyInit,
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) throw new ForgeError(res.status, (await res.json().catch(() => ({})))?.error ?? res.statusText);
    return res.json();
  },
  /** Port a preset to another Fractal device (P4a · META-24). `sourceSyx` (base64) converts an imported
   *  file; omit it to convert the CONNECTED device's current preset (501 if the active device can't
   *  provide a source). Conversion decodes + remaps a whole preset — give it a generous timeout. */
  convertPreset: (targetDevice: ConverterDeviceId, sourceSyx?: string) =>
    req<ConvertResponse>('/preset/convert', {
      method: 'POST',
      body: JSON.stringify({ targetDevice, ...(sourceSyx ? { source: { syx: sourceSyx } } : {}) }),
      timeoutMs: 30000
    }),
  /** Author a target-device preset `.syx` from a converted preset by FULL-BODY SYNTHESIS onto the codec's
   *  bundled default FM3 scaffold — NO base needed (one-click). `sourceSyx` (base64) converts an imported
   *  file; omit it to convert the CONNECTED device's current preset. FM3 targets ONLY (server answers 501
   *  otherwise). `baseSyx` is OPTIONAL — supply it (base64) to use your own FM3 preset as the synthesis
   *  scaffold override (must be a valid FM3 dump; 400 otherwise). The returned `syx` is FILE-level valid
   *  only — a hardware load test on a real FM3 is still required. Synthesis re-converts + re-packs a whole
   *  preset → long timeout. */
  exportConvertedSyx: (
    targetDevice: ConverterDeviceId,
    opts: { preset?: ConverterPreset; sourceSyx?: string; baseSyx?: string; name?: string; slot?: number }
  ) =>
    req<ConvertExportResponse>('/preset/convert/export', {
      method: 'POST',
      body: JSON.stringify({
        targetDevice,
        // PREFERRED: the EDITED converter IR (carries the user's grid routing/cables + block/param
        // edits verbatim). The server authors it directly; `source`/`base` become the fallback.
        ...(opts.preset ? { preset: opts.preset } : {}),
        ...(opts.baseSyx ? { base: { syx: opts.baseSyx } } : {}),
        ...(opts.sourceSyx ? { source: { syx: opts.sourceSyx } } : {}),
        ...(opts.name != null ? { name: opts.name } : {}),
        ...(opts.slot != null ? { slot: opts.slot } : {})
      }),
      timeoutMs: 60000
    }),
  /** Foot Controller address model (field bases + config formula + enums); null if not decoded. */
  fcModel: () => req<FcModel | null>(`/fc/model`),
  /** Modifier address model (field → paramId); null if not decoded. */
  modModel: () => req<ModModel | null>(`/mod/model`),
  /** Current FC switch state via the sub-0x01 structured config-selector read. tap/hold each carry a
   *  `present` flag (the device returned a record matching the requested config/side) and the raw 78-byte
   *  response body. config/side are device-confirmed; interior field bytes are not yet decoded. */
  fcState: (layout: number, view: number, sw: number) =>
    req<FcReadState>(`/fc/state?layout=${layout}&view=${view}&switch=${sw}`),
  // ── telemetry / diagnostics ──
  diag: () => req<unknown>('/diag'),
  telemetryStatus: () => req<TelemetryStatus>('/telemetry/status'),
  /** Device-telemetry polling-mode config (META-17). Transport-agnostic — routes through req() so it
   *  works in local/remote/direct automatically. 404/501 on OLD servers → treat as unsupported. */
  telemetryConfig: () => req<TelemetryConfig>('/telemetry/config'),
  /** Set the device-telemetry polling mode. 400 on an unknown mode; 404/501 on servers without the control. */
  setTelemetryMode: (mode: TelemetryMode) =>
    req<TelemetryConfig>('/telemetry/config', { method: 'PUT', body: JSON.stringify({ mode }) }),
  /** Ask the server to run its meter round-robin (on) or stop it (off). Off unless a client asks. */
  setTelemetryMeters: (on: boolean) =>
    req<TelemetryConfig>('/telemetry/config', { method: 'PUT', body: JSON.stringify({ meters: on }) }),
  uploadDebugReport: (report: DebugReport) =>
    req<{ path: string; bytes: number; stored: number }>('/telemetry/report', { method: 'POST', body: JSON.stringify(report) }),

  // ── device diagnostics (Settings → Debug) ──
  // A gated probe run against the connected device that always ends in a redacted result bundle. Errors
  // keep their JSON body on `ForgeError.body` (`{ error:'busy', what }`, `{ error:'too-large', limit }` …) so
  // the caller can word them; see `diagnostics.ts`. Server-gated: 501 (not gen-3) / 404 (old server).
  /** Progress of the current run, or the last finished one. */
  diagnosticCaptureStatus: () => req<CaptureStatus>('/diagnostics/capture'),
  /** Look at the device right before a run: current preset, and whether its edit buffer is clean / dirty / unknown
   *  (one device read). 409 busy like a start, 503 no device; 404/501 on an engine that predates it. */
  diagnosticCapturePreflight: () => req<CapturePreflight>('/diagnostics/capture/preflight'),
  /** Start a run. 202 `{ started, id }`; throws ForgeError 400 (not acknowledged) / 409 (busy) / 503 (no device) /
   *  501 (unsupported). `acknowledged: true` is required by the type — the UI only builds this request after the
   *  user ticked the backup disclaimer AND confirmed the second dialog (see `buildStartRequest`). */
  startDiagnosticCapture: (request: CaptureStartRequest) =>
    req<CaptureStartResult>('/diagnostics/capture', { method: 'POST', body: JSON.stringify(request) }),
  /** Cancel the run (idempotent: fine when nothing is running). */
  cancelDiagnosticCapture: () => req<{ ok: boolean }>('/diagnostics/capture/cancel', { method: 'POST' }),
  /** The redacted bundle of the last finished/failed/cancelled run (404 `no-result` before the first one).
   *  The bundle carries the full wire log, so it can be several MB — a longer ceiling than the 12 s default. */
  diagnosticCaptureResult: () => req<CaptureBundle>('/diagnostics/capture/result', { timeoutMs: 120000 }),
  /** Hand the last bundle to the Axis cloud for analysis (needs a signed-in cloud session on the engine).
   *  `consent: true` is required by the type — the UI sends it only after the explicit consent tick; `axisVersion`
   *  is stamped into the uploaded copy. The engine's own worst case (reserve + storage upload with retries +
   *  finalize + one re-upload) is about 9.5 minutes, so the ceiling sits just above it; the cloud de-duplicates, so
   *  repeating an upload that timed out here is safe. */
  uploadDiagnosticCapture: (request: CaptureUploadRequest) =>
    req<CaptureUploadResult>('/diagnostics/capture/upload', { method: 'POST', body: JSON.stringify(request), timeoutMs: 660000 }),

  // ── device definitions / effect-definition profile cache (A4, AXIS-17/44 · META-22) ──
  // A per-device+firmware definition profile the server can build (self-describe walk), import from an
  // official editor cache file, or pull from the cloud. Every READ degrades to null when the server
  // lacks the capability (404 old server / 501 device-gated) so the UI silently keeps bundled defs.
  /** Status of the connected device's definition profile (exists / building / progress / meta). */
  deviceCache: () => capOptional(req<DeviceCacheStatus>('/device/cache')),
  /** Start a self-describe build. 202 {key} on success. Throws ForgeError 409 (already building) or
   *  501 (no capability) — the caller decides how to surface those. `mode` defaults server-side to
   *  'read-only'; passing 'full' requests the taper/curve sweep (501 {capability:'fullCapture'} when
   *  the device can't). Omitting `mode` sends NO body — identical to the original read-only one-click. */
  buildDeviceCache: (opts: { mode?: 'read-only' | 'full' } = {}) =>
    req<{ key: string }>('/device/cache/build', {
      method: 'POST',
      ...(opts.mode ? { body: JSON.stringify({ mode: opts.mode }) } : {})
    }),
  /** Cancel an in-flight build (no-op / null when absent). */
  cancelDeviceCache: () => capOptional(req<{ ok: boolean }>('/device/cache/cancel', { method: 'POST' })),
  /** Delete the persisted profile → fall back to bundled definitions (null when absent). */
  deleteDeviceCache: () => capOptional(req<{ ok: boolean }>('/device/cache', { method: 'DELETE' })),
  /** Discovered editor-cache candidates on disk + whether a profile is already persisted. Node/Electron
   *  returns candidates; browser sessions get `discovery: 'unavailable'` and none. Null when absent. */
  cacheSources: () => capOptional(req<DeviceCacheSources>('/device/cache/sources')),
  /** Import an official editor `effectDefinitions_*.cache`. Two sources:
   *   - `{ bytes, name }`  → raw octet-stream upload (browser drag-drop / folder pick).
   *   - `{ path }`         → import a server-discovered candidate from disk (Electron).
   *  `opts.force` overrides a firmware mismatch. Throws ForgeError 409 (firmware/model mismatch) or
   *  501 (no capability); resolves to the fresh cache status on success. */
  importEditorCache: (
    source: { bytes: ArrayBuffer | Uint8Array; name: string } | { path: string },
    opts: { force?: boolean } = {}
  ): Promise<DeviceCacheImportResult> => {
    if ('path' in source) {
      return req<DeviceCacheImportResult>(`/device/cache/import${opts.force ? '?force=1' : ''}`, {
        method: 'POST',
        body: JSON.stringify({ path: source.path })
      });
    }
    const qs = `?name=${encodeURIComponent(source.name)}${opts.force ? '&force=1' : ''}`;
    const bytes = source.bytes instanceof Uint8Array ? source.bytes : new Uint8Array(source.bytes);
    if (isDirect()) {
      return transportBinary(`/device/cache/import${qs}`, 'POST', bytes).then(
        (r) => JSON.parse(typeof r.body === 'string' ? r.body : new TextDecoder().decode(r.body)) as DeviceCacheImportResult
      );
    }
    return fetch(`${BASE}/device/cache/import${qs}`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: bytes as BodyInit,
      signal: AbortSignal.timeout(120000)
    }).then((r) => {
      if (!r.ok) { reportFailure(`/device/cache/import`, 'POST', r.status, `import → ${r.status}`); throw new ForgeError(r.status, `import → ${r.status}`); }
      return r.json() as Promise<DeviceCacheImportResult>;
    });
  },
  /** Whether a shared cloud profile exists for this device+firmware (null when cloud absent). */
  cloudCacheCheck: () => capOptional(req<CloudCacheStatus>('/device/cache/cloud')),
  /** Pull the shared cloud profile and persist it locally → fresh cache status. */
  cloudCachePull: () => req<DeviceCacheImportResult>('/device/cache/cloud/pull', { method: 'POST' }),
  /** Publish the local profile to the cloud so others on the same firmware can pull it. Throws
   *  ForgeError 401 when the user isn't signed in; 200 (deduped or stored) on success. */
  cloudCachePublish: () => req<{ ok: boolean; deduped?: boolean }>('/device/cache/cloud/publish', { method: 'POST' }),
  /** Bind a modifier slot to a target parameter (writes targetEffectId + targetParam + source). */
  modBind: (slot: number, targetEffectId: number, targetParam: number, source: number) =>
    req<{ ok: boolean; slotEid?: number; error?: string }>(`/mod/bind`, {
      method: 'POST',
      body: JSON.stringify({ slot, targetEffectId, targetParam, source })
    }),
  /** Raw param values for an effect (FC 199 / Modifier 3), keyed by paramId. */
  rawBlock: (eid: number) => req<{ eid: number; values: Record<string, number> }>(`/preset/blocks/${eid}/raw`),
  /** Read specific paramIds via per-pid GET (FC current state). Returns {pid: value}. */
  readParams: (eid: number, pids: number[]) =>
    req<Record<string, number>>(`/preset/blocks/${eid}/read`, { method: 'POST', body: JSON.stringify({ pids }) }),
  /** Cab IR names per bank — for the cab IR picker. `refresh` also reads the unit's own banks (User, Scratchpad). */
  cabIrs: (opts: { refresh?: boolean } = {}) => req<Record<string, string[]>>(`/cab/irs${opts.refresh ? '?refresh=1' : ''}`),
  /** Current cab block state (mode / per-slot bank + IR + dyna type) for the picker. */
  cabState: (eid: number) => req<CabState>(`/preset/blocks/${eid}/cab`),
  /** Change the block's model/type by ordinal. */
  setType: (eid: number, value: number) =>
    req<{ ok: boolean }>(`/preset/blocks/${eid}/type`, { method: 'POST', body: JSON.stringify({ value }) }),
  setBypass: (eid: number, bypassed: boolean) =>
    req<{ ok: boolean }>(`/preset/blocks/${eid}/bypass`, {
      method: 'POST',
      body: JSON.stringify({ bypassed })
    }),
  setChannel: (eid: number, channel: string) =>
    req<{ ok: boolean }>(`/preset/blocks/${eid}/channel`, {
      method: 'POST',
      body: JSON.stringify({ channel })
    }),

  // ── grid editing (1-indexed row/col) ──
  /** Place a block (by effect id) at a cell, or clear it (blockId 0). */
  placeCell: (row: number, col: number, blockId: number) =>
    req<{ ok: boolean }>('/preset/grid/cell', {
      method: 'PUT',
      body: JSON.stringify({ row, col, blockId })
    }),
  clearCell: (row: number, col: number) =>
    req<{ ok: boolean }>('/preset/grid/cell', {
      method: 'PUT',
      body: JSON.stringify({ row, col, blockId: 0 })
    }),
  /** Cable (srcRow,srcCol)→(destRow,srcCol+1). connect=false removes it. 1-indexed. */
  cable: (srcRow: number, srcCol: number, destRow: number, connect = true) =>
    req<{ ok: boolean }>('/preset/grid/cable', {
      method: 'POST',
      body: JSON.stringify({ srcRow, srcCol, destRow, connect })
    }),
  /** Move the device's edit cursor to a cell so the FM3 screen follows the UI. 1-indexed. */
  selectCell: (row: number, col: number) =>
    req<{ ok: boolean }>('/preset/grid/select', {
      method: 'POST',
      body: JSON.stringify({ row, col })
    }),

  // ── telemetry: tuner · tempo · scene ──
  setTuner: (on: boolean) => req<{ ok: boolean }>('/tuner', { method: 'POST', body: JSON.stringify({ on }) }),
  getTempo: () => req<{ bpm: number }>('/tempo'),
  setTempo: (bpm: number) => req<{ ok: boolean }>('/tempo', { method: 'POST', body: JSON.stringify({ bpm }) }),
  tapTempo: () => req<{ ok: boolean }>('/tempo/tap', { method: 'POST' }),
  /** GLOBAL metronome (toggle + three output levels + tempo/tempo-to-use). 501 on a device without it. */
  metronome: () => req<MetronomeState>('/metronome'),
  /** Partial metronome write; the server writes sequentially and returns the fresh state. */
  setMetronome: (patch: MetronomePatch) => req<MetronomeState>('/metronome', { method: 'PUT', body: JSON.stringify(patch) }),
  getScene: () => req<{ index: number }>('/scene'),
  setScene: (index: number) => req<{ ok: boolean }>('/scene', { method: 'POST', body: JSON.stringify({ index }) }),
  /** Rename a scene (0-based index) in the working buffer. Visible immediately; not yet persisted to flash. */
  setSceneName: (index: number, name: string) =>
    req<{ ok: boolean }>('/scene/name', { method: 'POST', body: JSON.stringify({ index, name }) }),
  /** Rename the working-buffer preset. Visible immediately; not yet persisted to flash (use store to save). */
  setPresetName: (name: string) =>
    req<{ ok: boolean }>('/preset/name', { method: 'POST', body: JSON.stringify({ name }) }),
  /** Per-block meter values (always-on grid level fill + swipe controls). */
  meters: (wants: Record<string, number[]> = {}) =>
    req<import('./types').BlockMeter[]>('/preset/meters', {
      method: 'POST',
      body: JSON.stringify({ wants })
    }),

  /** Subscribe to the live event stream (tuner/tempo/scene/cpu). Returns the EventSource so the
   * caller can close it. Reconnects automatically (EventSource default). */
  events: (onEvent: (e: DeviceEvent) => void): EventSource => {
    const es = new EventSource(`${BASE}/events`);
    es.onmessage = (m) => {
      try {
        onEvent(JSON.parse(m.data) as DeviceEvent);
      } catch {
        /* ignore malformed frame */
      }
    };
    return es;
  },

  // ── backup / restore ──
  // (The scaffold-era backupPreset/backupCurrent/restorePreset here pointed at routes that never
  //  existed on ANY server version — the phantom that silently broke library export-to-disk for
  //  device entries. Raw dump bytes come from presetBackup() below (API v2, caps backupDump); the
  //  v1 fallback snapshots via snapshotPreset() + versionSyx().)

  // ── per-block monitor (meter) table: paramName → {pid, role, dB range} ──
  monitors: () => req<import('./types').MonitorParams>('/preset/monitors'),
  /** Live per-block audio meters: each placed monitored block's normalized level + dB. */
  monitorsLive: (eid?: number) =>
    req<import('./types').LiveMonitor[]>(`/preset/monitors/live${eid != null ? `?eid=${eid}` : ''}`),
  /** Looper page telemetry: live waveform envelope (0..1) + playhead position (0..1) + level. */
  looper: (eid: number) =>
    req<{ wave: number[]; position: number | null; level: number | null }>(`/preset/looper?eid=${eid}`),
  /** Toggle a looper transport control (record/play/stop/overdub/undo/once/reverse/half). */
  looperControl: (eid: number, action: string, on: boolean) =>
    req<{ ok: boolean }>('/preset/looper/control', { method: 'POST', body: JSON.stringify({ eid, action, on }) }),

  // ── unified device tools (API v2, capability-gated server-side → 501 {error:'unsupported'}) ──
  /** Fast stored-location name scan (caps presets.canScanNames) — the library index for devices
   *  without full preset dumps. */
  presetLocations: () => req<import('./types').PresetLocations>('/preset/locations'),
  /** Verbatim .syx dump of one preset (location omitted → active buffer). Caps backupDump. */
  presetBackup: (location?: number) =>
    req<import('./types').PresetBackup>('/preset/backup', { method: 'POST', body: JSON.stringify(location != null ? { location } : {}) }),
  /** Verbatim re-emit of a preset dump (byte array) to its stored location. Caps restoreDump. */
  presetRestore: (bytes: number[]) =>
    req<{ ok: boolean; location: number | null; code: string | null }>('/preset/restore', { method: 'POST', body: JSON.stringify({ bytes }) }),
  /** Validate a firmware .syx envelope (integrity check only — NOT a flasher). Caps firmwareValidate. */
  validateFirmware: (bytes: number[]) =>
    req<import('./types').FirmwareValidateResult>('/firmware/validate', { method: 'POST', body: JSON.stringify({ bytes }) }),
  /** Offline decode of a preset .syx via JSON bytes — model-sniffed server-side (gen-3 → summary;
   *  AM4 → location/name listing). Rides the relay transport, unlike the octet-stream decode. */
  decodeSyxBytes: (bytes: number[]) =>
    req<import('./types').SyxDecodeResult>('/preset/decode', { method: 'POST', body: JSON.stringify({ bytes }) }),

  // ── AM4 (model 0x15) — LEGACY v1 routes (deprecated aliases server-side). Kept ONLY as the
  //    fallback path when the backend doesn't speak API v2; do not add new call sites. ──
  /** @deprecated legacy v1 fallback — API v2 serves the unified model via modModel(). */
  am4ModModel: () => req<import('./types').Am4ModifierModel>('/am4/mod/model'),
  /** @deprecated legacy v1 fallback — API v2 stores via store(). */
  am4StorePreset: (location: number) =>
    refuseBadStoreSlot(location) ??
    req<{ ok: boolean; location: number; code: string }>('/am4/preset/store', { method: 'POST', body: JSON.stringify({ location }) }),
  /** @deprecated legacy v1 fallback — API v2 backs up via presetBackup(). */
  am4BackupPreset: (location?: number) =>
    req<import('./types').Am4Backup>('/am4/preset/backup', { method: 'POST', body: JSON.stringify(location != null ? { location } : {}) }),
  /** @deprecated legacy v1 fallback — API v2 restores via presetRestore(). */
  am4RestorePreset: (bytes: number[]) =>
    req<{ ok: boolean; location: number | null; code: string | null }>('/am4/preset/restore', { method: 'POST', body: JSON.stringify({ bytes }) }),
  /** @deprecated legacy v1 fallback — API v2 decodes via decodeSyxBytes(). */
  am4DecodeSyx: (bytes: number[]) =>
    req<import('./types').Am4Decode>('/am4/preset/decode', { method: 'POST', body: JSON.stringify({ bytes }) }),
  /** @deprecated legacy v1 fallback — API v2 validates via validateFirmware(). */
  am4ValidateFirmware: (bytes: number[]) =>
    req<import('./types').Am4FirmwareResult>('/am4/firmware/validate', { method: 'POST', body: JSON.stringify({ bytes }) })
};

export { ForgeError };
