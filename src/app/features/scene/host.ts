import { startBackgroundScene } from './index';
import type { StartedScene } from './index';
import type { FixedSkyState } from './ridge/skyMoment';
import type { BackgroundSceneConfig, Capabilities } from './tier';

export type HostOptions = {
  /** The scene is running: the host may now let it show through, over the sky it draws. Not called when there is none. */
  onActive?: (sky?: FixedSkyState) => void;
  /** The scene stopped or rebuilt with no scene: put the CSS ground back. */
  onInactive?: () => void;
  /** The chunk failed to load, or starting threw. The CSS ground stays. */
  onFail?: (e: Error) => void;
};

/**
 * Start the background scene on `canvas` and return the function that ends it. The start is async,
 * so a dispose that arrives first wins: the scene is disposed the moment it resolves. A null scene
 * (tier off, no 2D context, load failure) leaves the canvas untouched and the ground showing.
 */
export function mountBackgroundScene(
  config: BackgroundSceneConfig | undefined,
  capabilities: Capabilities,
  canvas: HTMLCanvasElement,
  { onActive, onInactive, onFail }: HostOptions
): () => void {
  let cancelled = false;
  let scene: StartedScene | null = null;

  startBackgroundScene(config, capabilities, {
    canvas,
    onCompileFail: onFail,
    onInactive,
    onActive,
  }).then(
    (started) => {
      if (cancelled) {
        started?.dispose();
        return;
      }
      scene = started;
      if (!scene) return;
      onActive?.(scene.drawnSky);
    },
    (e) => {
      if (!cancelled) onFail?.(e instanceof Error ? e : new Error(String(e)));
    }
  );

  return () => {
    cancelled = true;
    scene?.dispose();
    scene = null;
  };
}
