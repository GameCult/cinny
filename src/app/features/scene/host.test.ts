import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scene } from './index';
import { mountBackgroundScene } from './host';

const { startBackgroundScene } = vi.hoisted(() => ({ startBackgroundScene: vi.fn() }));
vi.mock('./index', () => ({ startBackgroundScene }));

let canvas: HTMLCanvasElement;
const config = { tier: 'low' as const };
const caps = { hardwareConcurrency: 8 };

function fakeScene(): Scene & {
  dispose: ReturnType<typeof vi.fn>;
} {
  return { dispose: vi.fn() };
}
const flush = () =>
  new Promise<void>((r) => {
    setTimeout(r, 0);
  });

beforeEach(() => {
  canvas = new EventTarget() as HTMLCanvasElement;
});

afterEach(() => {
  startBackgroundScene.mockReset();
});

describe('mountBackgroundScene', () => {
  it('starts the scene on the canvas with the config and capabilities', async () => {
    const scene = fakeScene();
    startBackgroundScene.mockResolvedValue(scene);
    const onActive = vi.fn();
    mountBackgroundScene(config, caps, canvas, { onActive });
    await flush();
    expect(startBackgroundScene).toHaveBeenCalledWith(
      config,
      caps,
      expect.objectContaining({ canvas })
    );
    expect(onActive).toHaveBeenCalledOnce();
  });

  it('tells onActive the sky the started scene draws', async () => {
    startBackgroundScene.mockResolvedValue({ ...fakeScene(), drawnSky: 'dusk' });
    const onActive = vi.fn();
    mountBackgroundScene(config, caps, canvas, { onActive });
    await flush();
    expect(onActive).toHaveBeenCalledWith('dusk');
  });

  it('disposes the scene on unmount, once', async () => {
    const scene = fakeScene();
    startBackgroundScene.mockResolvedValue(scene);
    const dispose = mountBackgroundScene(config, caps, canvas, {});
    await flush();
    dispose();
    dispose();
    expect(scene.dispose).toHaveBeenCalledOnce();
  });

  it('disposes a scene that resolves after unmount, without activating', async () => {
    const scene = fakeScene();
    let resolve!: (s: Scene) => void;
    startBackgroundScene.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    const onActive = vi.fn();
    const dispose = mountBackgroundScene(config, caps, canvas, { onActive });
    dispose();
    resolve(scene);
    await flush();
    expect(scene.dispose).toHaveBeenCalledOnce();
    expect(onActive).not.toHaveBeenCalled();
  });

  it('leaves the ground alone when there is no scene', async () => {
    startBackgroundScene.mockResolvedValue(null);
    const onActive = vi.fn();
    const dispose = mountBackgroundScene(config, caps, canvas, { onActive });
    await flush();
    expect(onActive).not.toHaveBeenCalled();
    expect(dispose).not.toThrow();
  });

  it('reports a failed start instead of throwing', async () => {
    startBackgroundScene.mockRejectedValue(new Error('boom'));
    const onFail = vi.fn();
    mountBackgroundScene(config, caps, canvas, { onFail });
    await flush();
    expect(onFail).toHaveBeenCalledWith(expect.objectContaining({ message: 'boom' }));
  });

  it('forwards the scene own compile failure to onFail', async () => {
    startBackgroundScene.mockImplementation(async (_c, _k, o) => {
      o.onCompileFail(new Error('shader'));
      return null;
    });
    const onFail = vi.fn();
    mountBackgroundScene(config, caps, canvas, { onFail });
    await flush();
    expect(onFail).toHaveBeenCalledWith(expect.objectContaining({ message: 'shader' }));
  });

  it('hands the door its onInactive and onActive, for a sky-state rebuild that makes no scene', async () => {
    startBackgroundScene.mockResolvedValue(fakeScene());
    const onInactive = vi.fn();
    const onActive = vi.fn();
    mountBackgroundScene(config, caps, canvas, { onInactive, onActive });
    await flush();
    const given = startBackgroundScene.mock.calls[0][2];
    onActive.mockClear();
    given.onInactive();
    given.onActive();
    expect(onInactive).toHaveBeenCalledOnce();
    expect(onActive).toHaveBeenCalledOnce();
  });
});
