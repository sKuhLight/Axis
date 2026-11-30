import { describe, expect, it } from 'vitest';
import { packFor } from './blocks';

// Every Quick Build card label (codec EDITOR_BLOCK_LABELS) must resolve a definition pack, so the flyout's
// 1x1 tile gets the same family tint as the grid cell it becomes.
const QUICK_BUILD_LABELS = [
  'Input', 'Input USB', 'Output', 'Amp', 'Cab', 'Chorus', 'Compressor', 'Delay', 'Drive', 'Enhancer',
  'Filter', 'Flanger', 'Formant', 'Gate Expander', 'Graphic EQ', 'Looper', 'Megatap Delay', 'Mixer',
  'Multiband Comp', 'Multiplexer', 'Multitap Delay', 'Parametric EQ', 'Phaser', 'Pitch', 'Plex Delay',
  'Resonator', 'Reverb', 'Ring Modulator', 'Rotary', 'Synth', 'Ten-Tap Delay', 'Tremolo/Panner',
  'Volume/Pan', 'Wah', 'Return', 'Send'
];

describe('Quick Build card tint (M9 fix)', () => {
  it('every card label resolves a block pack for the family tint', () => {
    for (const label of QUICK_BUILD_LABELS) expect(packFor(label), label).not.toBeNull();
  });
});
