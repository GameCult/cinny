import chroma from 'chroma-js';
import { describe, expect, it } from 'vitest';
import { AA, luminance } from '../../../sky/skyTokens.js';
import type { FixedSkyState } from './ridge/skyMoment';
import { SCRIM_INK, SCRIM_GROUND, scrimStyle, sceneInk } from './skyInk';
import { sceneThemeId } from './skyTheme';

describe('sceneInk: the drawn sky decides the ink', () => {
  it('is the sky state and viewport while a scene runs, and nothing without one', () => {
    expect(sceneInk(sceneThemeId('dusk', true), true, 'dusk', true)).toEqual({
      state: 'dusk',
      phone: true,
    });
    expect(sceneInk(sceneThemeId('night', true), true, 'night', false)).toEqual({
      state: 'night',
      phone: false,
    });
    // no scene behind the page: the person's theme and its ink stand.
    expect(sceneInk(sceneThemeId('day', false), false, 'day', false)).toBeUndefined();
  });
});

describe('scrimStyle', () => {
  // The scrim over the lightest possible ground (white) is the worst case the ink can meet.
  const [r, g, b, a] = (SCRIM_GROUND.match(/[\d.]+/g) ?? []).map(Number);
  const worst = chroma.rgb(
    ...([r, g, b].map((c) => c * a + 255 * (1 - a)) as [number, number, number])
  );
  const ratio = (x: number, y: number) => (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);

  it('clears AA for its ink over its scrim even on a white ground', () => {
    expect(ratio(luminance(SCRIM_INK), luminance(worst.hex()))).toBeGreaterThanOrEqual(AA);
  });

  it('is the same in every sky state and viewport while a scene runs, and absent without one', () => {
    const styles = (['day', 'dusk', 'night'] as FixedSkyState[]).flatMap((state) =>
      [true, false].map((phone) => scrimStyle({ state, phone }))
    );
    styles.forEach((x) => expect(x).toEqual(styles[0]));
    expect(styles[0]).toMatchObject({ color: SCRIM_INK, backgroundColor: SCRIM_GROUND });
    expect(scrimStyle(undefined)).toBeUndefined();
  });
});
