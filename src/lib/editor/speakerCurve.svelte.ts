// The amp's speaker impedance curve, as the DEVICE computes it.
//
// The curve is a stored shape per speaker that the device bends with the LF/HF knobs, so it cannot be
// worked out from the parameters here: it is read back after every edit. Reads are coalesced (one in
// flight, one queued) so a knob drag never piles requests onto the device link, and the last read always
// starts after the last edit, so the curve settles on the final knob position.
import { forgefx } from '$lib/api/forgefx';

export class SpeakerCurveStore {
  /** The last answer, tagged with the block it belongs to. `points` is null when the block has no curve
   *  or the read failed, so the page falls back to the graph drawn from its parameters. */
  #last = $state.raw<{ eid: number; points: number[] | null } | null>(null);
  #wanted: number | null = null;
  #running = false;

  /** Curve points for a block: undefined = not read yet, null = none to draw. */
  pointsFor = (eid: number | null | undefined): number[] | null | undefined =>
    this.#last && this.#last.eid === eid ? this.#last.points : undefined;

  refresh = async (eid: number): Promise<void> => {
    this.#wanted = eid;
    if (this.#running) return;
    this.#running = true;
    try {
      while (this.#wanted != null) {
        const next: number = this.#wanted;
        this.#wanted = null;
        const points = await forgefx.speakerCurve(next).then((r) => (r.points.length > 1 ? r.points : null)).catch(() => null);
        this.#last = { eid: next, points };
      }
    } finally {
      this.#running = false;
    }
  };
}
