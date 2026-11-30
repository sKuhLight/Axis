/**
 * Metronome host factory — the only module of the metronome widget that touches the HTTP client. The widget
 * depends on this seam (binding kind `axis.metronome`), never on `forgefx` directly, so the module stays
 * testable and the transport (local/remote/direct) is whatever the client already negotiates.
 */
import { forgefx } from '../../forgefx';
import type { MetronomePatch, MetronomeState } from '../../types';
import type { MetronomeWidgetState } from './metronomeWidget';

export interface AxisMetronomeHost {
  /** The server's state, or null when the GLOBAL read could not be resolved. */
  load(): Promise<MetronomeWidgetState | null>;
  /** Write the patch and return the fresh state (null when the post-write read is unresolved). */
  apply(patch: MetronomePatch): Promise<MetronomeWidgetState | null>;
  /** The server's tempo tap (the device measures the interval; the caller re-reads). */
  tap(): Promise<void>;
}

export function createAxisMetronomeHost(): AxisMetronomeHost {
  const values = (state: MetronomeState): MetronomeWidgetState | null => state.values ?? null;
  return {
    load: async () => values(await forgefx.metronome()),
    apply: async (patch) => values(await forgefx.setMetronome(patch)),
    tap: async () => {
      await forgefx.tapTempo();
    }
  };
}
