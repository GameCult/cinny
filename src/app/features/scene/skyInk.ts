// The one owner of ink for a sky state: whether a scene runs behind the page and what scrim
// high-contrast notice lines wear over it. Pure: `useSkyInk` / `hooks/useTheme.ts` hand values here.
import { baked } from '../../../sky/baked';
import type { FixedSkyState } from './ridge/skyMoment';
import type { SkyThemeId } from './skyTheme';

export interface SkyInk {
  readonly state: FixedSkyState;
  /** At or under the repo's mobile breakpoint (ScreenSize.Mobile, hooks/useScreenSize.ts); tablets read as desktop. */
  readonly phone: boolean;
}

/**
 * The ink in force: only while the page wears the sky's theme (`themeId`, from sceneThemeId, defined only while a
 * scene is on) and a scene runs behind it. With no scene the person's theme and its own ink stand: undefined.
 */
export const sceneInk = (
  themeId: SkyThemeId | undefined,
  sceneOn: boolean,
  state: FixedSkyState | undefined,
  phone: boolean
): SkyInk | undefined => (themeId && sceneOn && state ? { state, phone } : undefined);

/**
 * The training-notice line above the composer and the desk's recorded rulings carry their own ground:
 * light ink on a dark scrim, in every sky state, on every viewport, whatever the scene is behind them.
 */
export const SCRIM_INK = baked.midnight.tokens.SurfaceVariant.OnContainer;
export const SCRIM_GROUND = 'rgba(10, 14, 24, 0.82)';

/**
 * The style of a line of text that must be read whatever the scene draws behind it (the training notice, the desk's
 * recorded rulings): its own ground and ink while a scene runs, or undefined without one.
 */
export const scrimStyle = (ink: SkyInk | undefined) =>
  ink
    ? { color: SCRIM_INK, backgroundColor: SCRIM_GROUND, borderRadius: 4, paddingInline: 6 }
    : undefined;
