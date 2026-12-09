import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { anchor, freeze, hold, normalize, poseAt, resetHeading, setRange, subscribe, turnRate } from './heading';
import type { RotationMode } from './heading';
import * as camera from '../cameraState';
import { effectiveMode, getCamera, isHeld, resetCamera, setCamera } from '../cameraState';
import { maxSpeed } from './view';
import { norm } from './ring';
import { parseManifest } from './manifest';
import { wireManifest } from './manifest.fixture';

const S = 1000;

/** The viewer's choice, at the clock `at` (ms): the one way the mode and the speed reach the view. */
const choose = (mode: RotationMode, speedDegPerS: number, at: number) => setCamera({ mode, speedDegPerS }, at);

/** The bound of a baked place, as `view.ts` `offsetRange` draws it: 100 m round the circle, 200 m forward with the camera on its heading. */
const BACK = 100;
const FORWARD = 200;
const range = (mode: RotationMode, phi: number): [number, number] => [
  -BACK,
  mode !== 'offset' && Math.abs(norm(phi + 180) - 180) < 1e-6 ? FORWARD : BACK,
];

const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
  resetCamera();
  resetHeading();
  setCamera({ mode: 'still', speedDegPerS: 0, offsetM: 0 }, 0);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('turnRate', () => {
  it('is the speed the view direction turns at: the viewer sets, bounded by the place, and nothing while it does not turn', () => {
    anchor('p', 0, 0, (mode) => (mode === 'both' ? 5 : 12));
    expect(turnRate()).toBe(0); // still
    choose('both', 3, 0);
    expect(turnRate()).toBe(3);
    choose('both', -12, 0);
    expect(turnRate()).toBe(5); // the place sustains 5, not the ceiling
    choose('offset', 12, 0);
    expect(turnRate()).toBe(0); // the camera circles: the view direction stays
    choose('both', 3, 0);
    freeze(true, 0);
    expect(turnRate()).toBe(0);
    freeze(false, 0);
    hold(40, 0);
    expect(turnRate()).toBe(0); // held by hand
  });
});

describe('the heading owner', () => {
  it('faces nothing in particular until a place anchors it, and turns nothing while the viewer chose nothing to turn', () => {
    expect(poseAt(5 * S)).toEqual({ h: 0, phi: 0, r: 0 });
  });

  it('anchors a place at its rest azimuth once, and a later anchor of the same place changes nothing', () => {
    anchor('vienna', 214, 0);
    expect(poseAt(0).h).toBe(214);
    choose('both', 0.6, 0);
    expect(poseAt(10 * S).h).toBeCloseTo(220, 9);
    anchor('vienna', 214, 10 * S); // a rebuild for a new sky: the view keeps the direction it has turned to
    expect(poseAt(10 * S).h).toBeCloseTo(220, 9);
    anchor('fuji', 100, 10 * S); // another place faces its own rest azimuth, with the camera on its heading
    expect(poseAt(10 * S)).toMatchObject({ h: 100, phi: 0 });
  });

  it('is unwrapped over several revolutions between normalizations: nothing wraps or clamps it', () => {
    anchor('p', 0, 0);
    choose('both', 6, 0);
    expect(poseAt(60 * S).h).toBeCloseTo(360, 9);
    expect(poseAt(210 * S).h).toBeCloseTo(1260, 9);
    choose('both', -6, 210 * S);
    expect(poseAt(330 * S).h).toBeCloseTo(540, 9);
    expect(poseAt(500 * S).h).toBeLessThan(0);
  });

  it('turns the view direction in both mode, the camera on its circle alone in offset mode, and nothing when still', () => {
    anchor('p', 100, 0);
    choose('both', 2, 0);
    expect(poseAt(10 * S)).toMatchObject({ h: 120, phi: 0 });
    choose('offset', 2, 10 * S); // nothing jumps at the change
    expect(poseAt(10 * S)).toMatchObject({ h: 120, phi: 0 });
    expect(poseAt(20 * S)).toMatchObject({ h: 120, phi: 20 });
    choose('still', 2, 20 * S);
    expect(poseAt(99 * S)).toMatchObject({ h: 120, phi: 20 });
    choose('offset', 2, 99 * S); // the camera keeps the angle it stopped at, and goes on from there
    expect(poseAt(104 * S)).toMatchObject({ h: 120, phi: 30 });
  });

  it('puts the camera directly back on its heading when switching to both, and turns the view direction from there', () => {
    anchor('p', 100, 0);
    choose('offset', 12, 0);
    expect(poseAt(7.5 * S).phi).toBeCloseTo(90, 9);
    choose('both', 12, 7.5 * S);
    expect(poseAt(7.5 * S)).toMatchObject({ h: 100, phi: 0 });
    expect(poseAt(12.5 * S).phi).toBe(0);
    expect(poseAt(12.5 * S).h).toBeCloseTo(100 + 12 * 5, 9);
  });

  it('a speed change takes effect from now, without moving the view', () => {
    anchor('p', 0, 0);
    choose('both', 1, 0);
    choose('both', 3, 10 * S);
    expect(poseAt(10 * S).h).toBe(10);
    expect(poseAt(20 * S).h).toBe(40);
  });

  it('a manual turn sets the view direction in every mode and stops the rotation: the hold is the one fact, the chosen mode is left alone', () => {
    for (const mode of ['still', 'offset', 'both'] as const) {
      resetHeading();
      anchor('p', 0, 0);
      choose(mode, 1, 0);
      hold(300, 10 * S);
      expect(poseAt(10 * S).h).toBe(300);
      expect(getCamera().mode).toBe(mode);
      expect(effectiveMode()).toBe('still');
      expect(poseAt(500 * S).h).toBe(300);
      expect(poseAt(500 * S).phi).toBe(poseAt(10 * S).phi);
      choose('both', 1, 500 * S); // a rotation mode chosen again resumes it
      expect(poseAt(510 * S).h).toBe(310);
    }
  });

  it('a hold outlives a rebuild and not a reload: a reload is a Return, and rotation resumes in the chosen mode', () => {
    anchor('p', 0, 0);
    choose('both', 1, 0);
    hold(100, 10 * S);
    anchor('p', 0, 20 * S); // what every scene build does
    expect(poseAt(60 * S).h).toBe(100);
    expect(isHeld()).toBe(true);
    const stored = getCamera();
    expect(stored.mode).toBe('both'); // what is stored is what the viewer chose
    resetCamera(); // a reload reads the stored choice
    expect(getCamera()).toEqual(stored);
    expect(isHeld()).toBe(false);
    expect(effectiveMode()).toBe('both');
    resetHeading();
    anchor('p', 0, 100 * S); // the new page faces its rest azimuth and turns
    expect(poseAt(110 * S).h).toBe(10);
  });

  it('bounds the speed for the mode and the place and never rewrites the stored one: switching to a mode with room restores it', () => {
    const ring = parseManifest(wireManifest({}, 3, 32), '/d/');
    const slow = maxSpeed(ring, 'both');
    anchor('p', 0, 0, (m) => maxSpeed(ring, m));
    choose('both', 50, 0);
    expect(poseAt(10 * S).h).toBeCloseTo(10 * slow, 9);
    expect(getCamera().speedDegPerS).toBe(50); // the viewer's value
    choose('offset', 50, 10 * S);
    expect(poseAt(11 * S).phi).toBeCloseTo(12, 9); // the ceiling of that mode, not the turning mode's bound
    choose('both', 50, 11 * S);
    expect(poseAt(21 * S).h - poseAt(11 * S).h).toBeCloseTo(10 * slow, 9);
    expect(getCamera().speedDegPerS).toBe(50);
    setCamera({ speedDegPerS: -50 }, 21 * S);
    expect(poseAt(31 * S).h - poseAt(21 * S).h).toBeCloseTo(-10 * slow, 9);
  });

  it('bounds the speed from the anchor, before anything has been told the place is loaded: a stored speed above the bound does not run over the load', () => {
    const ring = parseManifest(wireManifest({}, 3, 32), '/d/');
    const slow = maxSpeed(ring, 'both');
    setCamera({ mode: 'both', speedDegPerS: 12 }, 0);
    anchor('p', 214, 0, (m) => maxSpeed(ring, m)); // what a scene start does, then awaits the first tiles
    expect(poseAt(5 * S).h).toBeCloseTo(214 + 5 * slow, 9);
    expect(slow).toBeLessThan(12);
    anchor('p', 214, 5 * S, (m) => maxSpeed(ring, m)); // a rebuild keeps the heading and the bound
    expect(poseAt(10 * S).h).toBeCloseTo(214 + 10 * slow, 9);
  });

  it('choosing the mode the viewer had before a hold resumes the view: the mode they had is not still any more, so the choice is a change', () => {
    anchor('p', 0, 0);
    choose('both', 1, 0);
    hold(100, 10 * S);
    setCamera({ mode: 'both' }, 20 * S);
    expect(poseAt(30 * S).h).toBe(110);
    expect(getCamera().mode).toBe('both');
  });

  it('keeps the pose when the scene is rebuilt: the module outlives it', () => {
    anchor('p', 50, 0);
    choose('both', 1, 0);
    expect(poseAt(30 * S).h).toBe(80);
    anchor('p', 50, 30 * S);
    expect(poseAt(30 * S).h).toBe(80);
  });

  it('freezes under reduced motion without moving the view, and goes on from where it stopped', () => {
    anchor('p', 0, 0);
    choose('both', 1, 0);
    freeze(true, 10 * S);
    expect(poseAt(10 * S).h).toBe(10);
    expect(poseAt(50 * S).h).toBe(10);
    expect(getCamera().mode).toBe('both'); // the viewer's choice is untouched
    freeze(false, 50 * S);
    expect(poseAt(60 * S).h).toBe(20);
  });

  it('normalizes into [0, 360) without changing the view, so the angles never grow with uptime', () => {
    anchor('p', 0, 0);
    choose('both', 6, 0);
    const day = 24 * 3600 * S;
    normalize(day);
    const h = poseAt(day).h;
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThan(360);
    expect(h).toBeCloseTo((6 * 86400) % 360, 6);
    expect(poseAt(day + 30 * S).h).toBeCloseTo(h + 180, 6);
    choose('offset', 6, day + 30 * S);
    normalize(day + 100 * S);
    expect(poseAt(day + 100 * S).phi).toBeGreaterThanOrEqual(0);
    expect(poseAt(day + 100 * S).phi).toBeLessThan(360);
    setCamera({ speedDegPerS: -6 }, day + 100 * S);
    normalize(day + 101 * S);
    expect(poseAt(day + 101 * S).phi).toBeGreaterThanOrEqual(0); // a turn the other way is brought into range too
  });

  it('tells subscribers of every change of its course: a choice, a hold, a bound, a manual turn while held, a new place; and of nothing that changes nothing', () => {
    const cb = vi.fn();
    const off = subscribe(cb);
    anchor('p', 0, 0);
    expect(cb).toHaveBeenCalledTimes(1);
    anchor('p', 0, 1); // the same place, no new bound: nothing
    expect(cb).toHaveBeenCalledTimes(1);
    setCamera({ mode: 'both', speedDegPerS: 1 }, 2);
    expect(cb).toHaveBeenCalledTimes(2);
    setCamera({ mode: 'both', speedDegPerS: 1 }, 3); // nothing changed
    expect(cb).toHaveBeenCalledTimes(2);
    hold(5, 4); // takes the hold: told once
    expect(cb).toHaveBeenCalledTimes(3);
    hold(6, 5); // turned again by hand while held: told
    expect(cb).toHaveBeenCalledTimes(4);
    setRange(range, 6);
    expect(cb).toHaveBeenCalledTimes(5);
    off();
    anchor('q', 0, 7);
    expect(cb).toHaveBeenCalledTimes(5);
  });

  it('keeps no log of the camera: each change updates the active segment directly', () => {
    expect(Object.keys(camera)).not.toContain('takeChanges');
    anchor('p', 100, 0);
    choose('both', 2, 0);
    choose('both', 4, 3 * S); // 6 degrees by then
    choose('offset', 4, 5 * S); // 14 degrees: the view stops, the camera starts
    choose('both', 1, 7 * S); // the camera went 8 degrees round, and is put back on its heading
    expect(poseAt(9 * S).h).toBeCloseTo(100 + 14 + 2, 9);
  });

  describe('clamped offset and mode switches', () => {
    beforeEach(() => {
      setCamera({ offsetM: 200 }, 0);
      anchor('p', 100, 0);
      setRange(range, 0);
    });

    it('clamps offset directly per mode without rewriting the stored choice', () => {
      choose('both', 0.6, 0);
      expect(poseAt(0)).toMatchObject({ phi: 0, r: FORWARD });
      setCamera({ offsetM: 20 }, 1 * S);
      expect(poseAt(1 * S).r).toBe(20);
      setCamera({ offsetM: 999 }, 5 * S);
      expect(poseAt(5 * S).r).toBe(FORWARD);
      choose('offset', 0.6, 7 * S);
      expect(poseAt(7 * S).r).toBe(BACK); // the viewer's 999 is not rewritten
      expect(getCamera().offsetM).toBe(999);
      choose('both', 0.6, 10 * S);
      expect(poseAt(10 * S)).toMatchObject({ phi: 0, r: FORWARD });
    });

    it('clamps to the new bound on setRange without moving h or phi', () => {
      choose('offset', 12, 0);
      const at = 5 * S;
      const seen = poseAt(at);
      setRange(() => [-50, 50], at);
      expect(poseAt(at)).toMatchObject({ h: seen.h, phi: seen.phi, r: 50 });
    });

    it('stops rotation under reduced motion while clamping the pose immediately', () => {
      choose('offset', 12, 0);
      const at = 7.5 * S;
      freeze(true, at);
      expect(poseAt(at).phi).toBeCloseTo(90, 9);
      expect(poseAt(at + 5 * S).phi).toBeCloseTo(90, 9);
      setCamera({ mode: 'both', speedDegPerS: 12 }, at + 20);
      expect(poseAt(at + 20)).toMatchObject({ phi: 0, r: FORWARD });
      expect(poseAt(at + 5 * S).h).toBe(poseAt(at + 20).h);
    });
  });
});
