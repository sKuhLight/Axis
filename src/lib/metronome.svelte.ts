/**
 * Metronome modal state (M10 E): the compact trigger widget and the modal share this store. It reuses the
 * pure M7b model (`metronomeWidget.ts`) for the field→patch mapping, the optimistic state and the revert;
 * the HTTP edge stays in the widget host factory.
 */
import { editor } from './editor.svelte';
import { createAxisMetronomeHost } from './axis-workbench/widgets/metronomeHost';
import {
  applyMetronomePatch,
  metronomeFieldPatch,
  metronomeSupported,
  metronomeWritable,
  revertMetronomePatch,
  type MetronomeField,
  type MetronomeWidgetState
} from './axis-workbench/widgets/metronomeWidget';

class MetronomeStore {
  /** The modal is open. */
  open = $state(false);
  state = $state<MetronomeWidgetState | null>(null);
  loading = $state(false);
  error = $state<string | null>(null);
  /** The `${conn.state}:${modelId}` the state belongs to (re-latched on connect/reconnect/swap). */
  #loadedFor = '';
  #host = createAxisMetronomeHost();

  get hasCaps(): boolean {
    return metronomeSupported(editor.caps);
  }

  get canWrite(): boolean {
    return metronomeWritable(editor.caps) && editor.conn.state === 'online';
  }

  get online(): boolean {
    return editor.conn.state === 'online';
  }

  /** Re-read when nothing is loaded or the connection/model changed. */
  async ensure(): Promise<void> {
    const signature = `${editor.conn.state}:${editor.detected?.modelId ?? ''}`;
    if (this.state && this.#loadedFor === signature) return;
    this.#loadedFor = signature;
    if (editor.conn.state !== 'online') {
      this.error = null; // keep the last values read-only; the badge says offline
      return;
    }
    await this.load();
  }

  async load(): Promise<void> {
    this.loading = true;
    this.error = null;
    try {
      this.state = await this.#host.load();
    } catch {
      this.error = 'read failed';
    } finally {
      this.loading = false;
    }
  }

  openOverlay(): void {
    this.open = true;
    void this.ensure();
  }

  close(): void {
    this.open = false;
  }

  /** Optimistic per-field write (the pure model decides the patch and the revert). */
  async write(field: MetronomeField, value: number | boolean): Promise<void> {
    if (!this.state || !this.canWrite) return;
    const previous = this.state;
    const patch = metronomeFieldPatch(previous, field, value);
    if (!patch) return;
    this.state = applyMetronomePatch(previous, patch);
    this.error = null;
    try {
      const fresh = await this.#host.apply(patch);
      if (fresh) this.state = fresh;
    } catch {
      this.state = revertMetronomePatch(this.state ?? previous, previous, patch);
      this.error = 'write failed';
    }
  }

  /** Tap tempo: the server's tempo tap, then the fresh state (the readout shows the new integer BPM). */
  async tap(): Promise<void> {
    if (!this.canWrite) return;
    this.error = null;
    try {
      await this.#host.tap();
      await this.load();
    } catch {
      this.error = 'tap failed';
    }
  }

  setEnabled(on: boolean): void {
    void this.write('enabled', on);
  }
}

export const metronome = new MetronomeStore();
