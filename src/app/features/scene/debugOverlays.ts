import type { RidgeLook } from './ridge/lightCards';
import type { BackgroundSceneConfig } from './tier';

/**
 * Whether the page URL may switch on the scene's diagnostic overlays (`?probe=1` frame readout, `?tierlabel=1` path
 * label). Only a dev build, a demo preview build (VITE_PREVIEW_DEMO=1), or a config that says `debugOverlays: true`
 * allows it; a production visitor adding a query string gets nothing.
 */
export const debugOverlaysAllowed = (config: BackgroundSceneConfig | undefined): boolean =>
  import.meta.env?.DEV === true ||
  import.meta.env?.VITE_PREVIEW_DEMO === '1' ||
  config?.debugOverlays === true;

/** The page URL asks for this overlay (`?name=1`), and the overlays are allowed. */
export const overlayRequested = (name: 'probe' | 'tierlabel', allowed: boolean): boolean =>
  allowed && new URLSearchParams(window.location.search).get(name) === '1';

/** The lit scale the page URL asks for under `?probe=1` (`?litScale=1.5`), to measure a scale on a device; undefined when it asks for none or the overlays are not allowed. */
export const litScaleRequested = (allowed: boolean): number | undefined => {
  if (!overlayRequested('probe', allowed)) return undefined;
  const v = Number(new URLSearchParams(window.location.search).get('litScale'));
  return Number.isFinite(v) && v > 0 ? v : undefined;
};

/**
 * The look the page URL asks for under the overlay gate (`?relief=0.5&noise=0.35`, each a finite number in 0 to 2): the ground relief and ground noise of `DEFAULT_LOOK`
 * replaced, to pick them by eye on a preview. {} when the overlays are not allowed (a production visitor's query does nothing) and for a value that is not such a number.
 */
export const lookRequested = (allowed: boolean): Partial<Pick<RidgeLook, 'groundRelief' | 'groundNoise'>> => {
  if (!allowed) return {};
  const q = new URLSearchParams(window.location.search);
  const out: Partial<Pick<RidgeLook, 'groundRelief' | 'groundNoise'>> = {};
  const read = (name: string): number | undefined => {
    const raw = q.get(name);
    if (raw === null || raw.trim() === '') return undefined;
    const v = Number(raw);
    return Number.isFinite(v) && v >= 0 && v <= 2 ? v : undefined;
  };
  const relief = read('relief');
  const noise = read('noise');
  if (relief !== undefined) out.groundRelief = relief;
  if (noise !== undefined) out.groundNoise = noise;
  return out;
};
