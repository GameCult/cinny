// The heading owner: the one place that knows where the view faces (`h`), where the camera stands on its circle against that (`phi`) and how far from the
// centre (`r`), at any clock. Module-level state, so a sky change that makes a new scene keeps the pose. Angles are unwrapped compass degrees between two
// `normalize` calls (the rig makes one before each stretch of motion); `ring.ts` is the one place that reasons about 0 / 360.
//
// The state is one SEGMENT: the pose at its start `t0` and the mode and bounded speed in force. `poseAt(t)` is a pure function of the segment and `t`.
// Every change of an input (a mode pick, a hold, the speed, the offset, a bound, reduced motion, a place) starts a new segment from `poseAt(now)` with
// `phi` and `r` clamped directly to what the mode and bound allow.
import { getCamera, holdCamera, isHeld, subscribe as subscribeCamera } from '../cameraState';
import type { RotationMode } from '../cameraState';

export type { RotationMode };

/** Where the view faces, where the camera stands on its circle against that, and its offset (m, signed): the pose the rig lays the cards out from. */
export interface Pose {
  h: number;
  phi: number;
  r: number;
}

/** What the baked place and the viewport allow: the speed (degrees per second, either way) a mode may turn at, and the offsets the camera may take at an angle in a mode. */
type Speed = (mode: RotationMode) => number;
type Range = (mode: RotationMode, phiDeg: number) => [number, number];

interface Segment extends Pose {
  /** The clock (ms) at which `h`, `phi` and `r` hold. */
  t0: number;
  /** Degrees per second of whatever turns, signed and bounded. */
  rate: number;
  /** What turns: the view direction ('both'), the camera on its circle ('offset'), or nothing. */
  turns: 'h' | 'phi' | undefined;
}

let seg: Segment | undefined;
let frozen = false;
let anchored: string | undefined;
let speed: Speed | undefined;
let range: Range | undefined;
let offCamera: (() => void) | undefined;
const listeners = new Set<() => void>();

const free: [number, number] = [-Infinity, Infinity];
/** What each mode turns: the view direction, the camera on its circle, or nothing. */
const TURNS: Record<RotationMode, Segment['turns']> = { both: 'h', offset: 'phi', still: undefined };
const rangeOf = (mode: RotationMode, phi: number): [number, number] => range?.(mode, phi) ?? free;

function pose(s: Segment, t: number): Pose {
  const sec = (t - s.t0) / 1000;
  return {
    h: s.h + (s.turns === 'h' ? s.rate * sec : 0),
    phi: s.phi + (s.turns === 'phi' ? s.rate * sec : 0),
    r: s.r,
  };
}

/** Start a segment at `now` from `from`, with `phi` and `r` clamped to the mode and bound in force. */
function begin(now: number, from: Pose): void {
  const cam = getCamera();
  const held = isHeld();
  const kin: RotationMode = frozen || held ? 'still' : cam.mode;
  const toHeading = cam.mode === 'both' && !held;
  const limit = speed?.(cam.mode) ?? Infinity;
  const phi = toHeading ? 0 : from.phi;
  const [lo, hi] = rangeOf(cam.mode, phi);
  const r = Math.min(hi, Math.max(lo, cam.offsetM));
  seg = {
    t0: now,
    h: from.h,
    phi,
    r,
    rate: Math.sign(cam.speedDegPerS) * Math.min(Math.abs(cam.speedDegPerS), limit),
    turns: TURNS[kin],
  };
}

const current = (now: number): Segment => {
  if (!seg) begin(now, { h: 0, phi: 0, r: 0 });
  return seg as Segment;
};

/** The pose at `now` (ms): unwrapped degrees, bounded by the last `normalize` and the stretch since. */
export function poseAt(now: number): Pose {
  return pose(current(now), now);
}

const emit = () => [...listeners].forEach((cb) => cb());

/** A new segment at `now` from the pose the view has, told to the subscribers. */
function restart(now: number, over: Partial<Pose> = {}): void {
  begin(now, { ...poseAt(now), ...over });
  emit();
}

function ensureSync(): void {
  offCamera ??= subscribeCamera((_next, _prev, at) => restart(Math.max(at, seg?.t0 ?? at)));
}

/**
 * Degrees per second the view direction turns at under the inputs in force: the viewer's speed bounded by what the place sustains in the mode picked (`anchor`'s
 * limit), and nothing while the view does not turn (a mode that turns the camera on its circle, a hold, reduced motion).
 */
export const turnRate = (): number => (seg?.turns === 'h' ? Math.abs(seg.rate) : 0);

/**
 * Bound the speed in each mode to what the baked place sustains (`view.ts` `maxSpeed`), from this moment, before anything awaits the place's tiles, and point
 * the view at a place: a place not shown before faces its rest azimuth, the camera on its heading; the same place again keeps the pose.
 */
export function anchor(key: string, restDeg: number, now: number, limit?: Speed): void {
  ensureSync();
  if (limit) speed = limit;
  if (anchored === key) {
    if (limit) restart(now);
    return;
  }
  anchored = key;
  range = undefined; // the bound belongs to the place before
  restart(now, { h: restDeg, phi: 0 });
}

/** The offsets the scene's place and viewport allow (`view.ts` `offsetRange`), clamped at once. */
export function setRange(limit: Range, now: number): void {
  ensureSync();
  range = limit;
  restart(now);
}

/**
 * A manual turn: the view direction becomes `h` now, in every mode, and the rotation stops where the viewer left it (ruling ridge-view-turn-handback): the view
 * is held in cameraState, which leaves the chosen mode as it is; a rebuild keeps the hold, and picking a mode, the one already chosen included, resumes it.
 */
export function hold(h: number, now: number): void {
  ensureSync();
  begin(now, { ...poseAt(now), h });
  if (isHeld()) emit();
  else holdCamera(now);
}

/** Nothing turns while `on` (reduced motion), whatever the viewer chose; the view takes the pose owed at once and stays there. */
export function freeze(on: boolean, now: number): void {
  ensureSync();
  if (on === frozen) return;
  frozen = on;
  restart(now);
}

/** Bring `h` and `phi` into [0, 360) at `now`, so the transforms stay small however long the page has been open. Silent: the caller lays out again. */
export function normalize(now: number): void {
  const s = current(now);
  const p = pose(s, now);
  s.h -= 360 * Math.floor(p.h / 360);
  s.phi -= 360 * Math.floor(p.phi / 360);
}

/** Hear every change of the pose's course: the viewer's choice or hold, a bound, reduced motion, a manual turn, a new place; returns the way to stop. */
export function subscribe(cb: () => void): () => void {
  ensureSync();
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** For tests: the state of a fresh page. */
export function resetHeading(): void {
  offCamera?.();
  offCamera = undefined;
  seg = undefined;
  frozen = false;
  anchored = undefined;
  speed = undefined;
  range = undefined;
  listeners.clear();
}
