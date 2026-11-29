// The one lighting pass of the ridge cards (ruling ridge-cards-runtime-lit): each baked G-buffer card tile (surface: height, wall flag and coverage; geometry:
// the normal and the log-distance; `scripts/ridge-bake/export.py`) is lit once, for the sky this scene build was made for, in one WebGL2 context on a
// canvas of its own (a lighter, one per sky and lit scale), and copied into a 2D canvas of the tile's interior plus one overlap column each side. The sun
// and the sky's haze are tables over the whole ring in absolute azimuth, so a tile is lit from its own files alone and the apron (the neighbours' real
// columns, read by the filter and dropped) makes its edges equal what a lit neighbour would give. There is no per-frame WebGL, and the host canvas stays 2D
// (`Ridge.ts`). A sky change rebuilds the scene and makes a new lighter; nothing patches the lit canvases.
//
// Lighting is per OUTPUT pixel at the lit scale S (`view.ts` `litScale`, the one owner of it): the canvas is S output pixels per bake texel, and each output pixel
// takes the value of the card at its own sub-texel point, `sampleCard` in the shader (the one owner of that value). A texel is a sample of the card, not a unit
// of lighting: normals, log-distance and height are filtered from the taps around the point (cubic B-spline within a class of surface, bilinear for alpha),
// the place's material colours the filtered height and normal at the output pixel (`material` in the shader: no texel holds a colour), and the material's
// edges, the band edges and the ink are edges one output pixel wide (`fwidth`), so nothing between the taps is a texel staircase.
//
// Per pixel: the normal from the geometry card in the column's frame (r along the ray, t across it, up), the sun brought into that frame per column;
// radiance = albedo x (sun transmittance x max(n.s, 0) + ambient irradiance) / pi; aerial perspective L T(d) + Lsky (1 - T(d)) with d from the
// geometry's log-distance and the sky's own extinction at the ground; contours; then the sky's own display (exposure, ACES with `toneMap.ts`'s
// constants written into the shader, the sky's fitted curve, sRGB), so terrain and sky share one exposure. Wall pixels (B 255 in the surface file) are the
// extruded face under a ridge: their normal is the face up, they take the material's flat colour and wear no crease ink.
import { extinctionAt } from './earthAtmosphere';
import type { Vec3 } from './earthAtmosphere';
import { MATERIAL_RAMPS_MAX } from './manifest';
import type { Material, Rgb, RidgeManifest } from './manifest';
import type { PhysicalSky } from './physicalSky';
import { addNightRadiance, airglow } from './nightSky';
import { ACES_FIT, ACES_IN, ACES_OUT, KNOTS, SCOTOPIC } from './toneMap';
import type { Curve } from './toneMap';
import type { View } from './view';


/** The log-distance's bit depth in the geometry file's B and A: one for every place (ruling distance-bits-fit-the-cap; export.py DIST_BITS, which the manifest does not carry). */
export const DIST_BITS = 11;
/** The lookup of the sky's radiance for the haze: azimuth columns over the whole ring (the angular density of 64 over a 72 degree window) by plane rows, filtered in the shader. */
export const SKY_LUT = { w: 320, h: 64 } as const;

/**
 * The look: every number of the art pass (ratatoskr:follow_up:ridge-art-quality-rework), the one owner of them. None is a rule of the machine.
 * The shader reads them as uniforms, so one compiled program serves every look.
 */
export interface RidgeLook {
  /** A normal turning past this cosine between two non-wall pixels draws crease ink. */
  creaseCos: number;
  /** How much each ink keeps of the radiance it falls on (1 = no ink). */
  inkKeep: { edge: number; occlude: number; crease: number };
  /** Below this sun elevation (degrees) no direct sun reaches the ground (the atmosphere's own cut-off, `earthAtmosphere.ts` irradiance). */
  sunCutoffDeg: number;
  /** Multiplies the optical depth of the aerial perspective: 1 is the sky's own extinction, 0 no haze. */
  hazeScale: number;
  /** Multiplies the ambient irradiance the terrain is lit by. */
  ambientScale: number;
  /** 0 = no normal shading (the flat card tone, as a horizontal surface), 1 = shaded by the normals. */
  reliefWeight: number;
  /** The relief light: `mix` 0 is the sun, 1 a fixed light; `azimuthDeg` is clockwise of the view ray (-45 = upper left, behind the ridge), `elevationDeg` above the horizon. */
  reliefLight: { mix: number; azimuthDeg: number; elevationDeg: number };
  /** Added to the sky radiance used for the haze, rgb in units of that radiance's own luminance (so it holds at every sky): positive blue = cool far. */
  hazeTint: readonly [number, number, number];
  /** Strength (0..1) of a warm tint on the near, fading out with the log-distance across the baked range. */
  nearWarm: number;
  /** The relief's contrast about the pixel's flat tone scales by exp(c (1 - 2 d)), d the log-distance across the baked range: c > 0 near contrasty, far flat. */
  contrastByDistance: number;
  /** Value of each card multiplies by 1 + step (index - centre); the nearest card is index 0, so a positive step makes near darkest. */
  cardToneStep: number;
  /** Value ramp inside each card: 1 + g (y - 1/2), y the fraction down the card; positive lightens toward the foot. */
  cardGradient: number;
  /** Multiplies each ink's darkening: 0 = no lines. */
  inkScale: number;
  /** Procedural albedo variation (a stand-in for land cover we do not bake): value noise in metres on the ground (`groundDetail`), so its screen frequency follows distance. 0 = none. */
  groundNoise: number;
  /**
   * Tilt of the normal the cel bands read by the same ground noise's slope, per output pixel (`groundDetail`): 0 = no tilt. Shading only: no height, silhouette or ink
   * reads it.
   */
  groundRelief: number;
  /** Low-frequency noise darkening of the direct sun (static). 0 = none. */
  cloudShadows: number;
  /** Cel shading: the lit side of the relief (n.s) in this many flat bands instead of Lambert's ramp (0 = Lambert; at most `CEL_MAX`). */
  celBands: number;
  /** Width of each band edge in n.s units (0 = hard). */
  celSoftness: number;
  /** The level of each band, 0..1, darkest first (default: evenly from 0 to 1). Length `celBands`. */
  celBandLevels?: readonly number[];
  /** The ambient is coarse too: surfaces facing the sky (the normal's up component past `celAmbientEdge`) keep it whole, the rest keep this fraction (1 = no step). */
  celAmbientAway: number;
  celAmbientEdge: number;
}

/** The first art pass's look: Lambert relief, no procedural variation, the sky's own haze, full ink. Kept for comparison in the look sheet. */
export const PHYSICAL_LOOK: RidgeLook = {
  creaseCos: 0.85,
  inkKeep: { edge: 0.45, occlude: 0.55, crease: 0.8 },
  sunCutoffDeg: -1,
  hazeScale: 1,
  ambientScale: 1,
  reliefWeight: 1,
  reliefLight: { mix: 0, azimuthDeg: -45, elevationDeg: 40 },
  hazeTint: [0, 0, 0],
  nearWarm: 0,
  contrastByDistance: 0,
  cardToneStep: 0,
  cardGradient: 0,
  inkScale: 1,
  groundNoise: 0,
  groundRelief: 0,
  cloudShadows: 0,
  celBands: 0,
  celSoftness: 0,
  celAmbientAway: 1,
  celAmbientEdge: 0.7,
};

/** The default: painterly (ground variation, cloud shadows, warm near, moderate haze, light ink) with cel-shaded relief. */
export const DEFAULT_LOOK: RidgeLook = {
  ...PHYSICAL_LOOK,
  groundNoise: 0.35,
  groundRelief: 0.05, // by eye, golden Fuji left hill of cut-ridge-near-micro-relief (ruling ground-relief-0-05)
  cloudShadows: 0.5,
  nearWarm: 0.6,
  hazeScale: 2,
  inkScale: 0.4,
  celBands: 3,
  celSoftness: 0.05,
  celAmbientAway: 0.7,
};

/** Most bands the shader's uniform holds. */
export const CEL_MAX = 6;

/** The level of each of `bands` cel bands, darkest first: `custom` where given, else evenly 0..1 (one band is fully lit). Padded to `CEL_MAX`. */
export function celLevels(bands: number, custom?: readonly number[]): number[] {
  const n = Math.min(CEL_MAX, Math.max(1, Math.round(bands)));
  return Array.from({ length: CEL_MAX }, (_, i) => {
    const k = Math.min(i, n - 1);
    return custom?.[k] ?? (n === 1 ? 1 : k / (n - 1));
  });
}

const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * The cel ramp: the light of a surface whose normal makes `ndl` with the sun, in `bands` flat bands, edges at i / bands (i = 1..bands-1), each
 * edge `softness` wide. The lowest band holds the unlit side too (its level is what ambient light alone leaves). The shader writes the same.
 */
export function celShade(ndl: number, bands: number, softness: number, levels?: readonly number[]): number {
  const n = Math.min(CEL_MAX, Math.max(1, Math.round(bands)));
  const lv = celLevels(n, levels);
  let out = lv[0];
  for (let i = 1; i < n; i += 1) {
    const e = i / n;
    const w = softness / 2;
    out += (lv[i] - lv[i - 1]) * (w > 0 ? smooth(e - w, e + w, ndl) : ndl >= e ? 1 : 0);
  }
  return out;
}

/** The ground noise: its first wavelength (m), the factor between octaves, the cap on octaves, and the relief gain per octave (a look constant). */
export const GROUND_WAVELENGTH_M = 250;
export const GROUND_LACUNARITY = 2.03;
export const GROUND_OCTAVES_MAX = 14;
export const RELIEF_GAIN = 0.8;
/** The tilt reads only octaves of a wavelength under this (m): the bake's own finest content is 10.7 m, so ground it carries is not tilted again. */
export const RELIEF_WAVELENGTH_MAX_M = 10;
/** The first octave the tilt reads: the first o whose wavelength 250 / 2.03^o is under RELIEF_WAVELENGTH_MAX_M (o = 5, 7.25 m). */
export const RELIEF_OCTAVE_FIRST = (() => {
  let o = 0;
  while (GROUND_WAVELENGTH_M / GROUND_LACUNARITY ** o >= RELIEF_WAVELENGTH_MAX_M) o += 1;
  return o;
})();
/** The albedo lattice's offset (cells of the first octave): off every lattice line of every octave, so the bake centre's cell is an ordinary one. */
export const LATTICE_OFFSET = [3.325, 7.578] as const;

/**
 * The weights of the ground noise's live octaves for a pixel whose footprint on the ground is `fp` metres: octave o (wavelength 250 / 2.03^o) weighs
 * smoothstep(2 fp, 4 fp, wavelength): whole while a period spans four pixels, gone at two (frequency clamping, Norton, Rockwood and Skolmoski 1982). The list stops at the
 * first zero weight or at `GROUND_OCTAVES_MAX`. The shader's `groundDetail` is the same loop; this is its test oracle.
 */
export function groundOctaveWeights(fp: number): number[] {
  const f = Math.max(fp, 1e-4);
  const out: number[] = [];
  for (let o = 0; o < GROUND_OCTAVES_MAX; o += 1) {
    const w = smooth(2 * f, 4 * f, GROUND_WAVELENGTH_M / GROUND_LACUNARITY ** o);
    if (w <= 0) break;
    out.push(w);
  }
  return out;
}

/** The weights of the octaves the tilt reads (RELIEF_OCTAVE_FIRST on), for a pixel footprint `fp`: the clamp's own weights, the first octaves dropped. The shader's relief loop is this. */
export function reliefOctaveWeights(fp: number): number[] {
  return groundOctaveWeights(fp).slice(RELIEF_OCTAVE_FIRST);
}

const RAD = Math.PI / 180;

/** The sun in the frame of a column looking at azimuth `columnAzDeg`: along the ray, across it (clockwise, +90 degrees), up. Unit length. */
export function sunInColumn(
  sun: { azimuth: number; elevation: number },
  columnAzDeg: number
): [number, number, number] {
  const el = sun.elevation * RAD;
  const d = (sun.azimuth - columnAzDeg) * RAD;
  return [Math.cos(el) * Math.cos(d), Math.cos(el) * Math.sin(d), Math.sin(el)];
}

/** The compass azimuth of ring column `col` of `w` columns (column 0 = north), taken at the column's centre. */
export const ringAzimuth = (col: number, w: number): number => ((col + 0.5) / w) * 360;

/** A geometry texel's red and green bytes as the shader reads them: the unit normal (along the ray, across it, up). A wall texel holds the face up. */
export function decodeNormal(r8: number, g8: number): [number, number, number] {
  const r = (r8 / 255) * 2 - 1;
  const t = (g8 / 255) * 2 - 1;
  return [r, t, Math.sqrt(Math.max(0, 1 - r * r - t * t))];
}

/** A geometry texel's blue and alpha bytes as ln metres, as the shader reads them: v = 128 B + A - 128 over 2^DIST_BITS - 1, across the encoding's span. */
export function decodeLogD(b8: number, a8: number, e: { logDMin: number; logDMax: number }): number {
  return e.logDMin + ((128 * b8 + a8 - 128) / (2 ** DIST_BITS - 1)) * (e.logDMax - e.logDMin);
}

/** Surface B as the shader reads it: bit 7 the wall flag, the low 7 bits the class-edge share code (0: the texel holds no class edge, share 1; else 1 + round(15 share)). */
export function decodeSurfaceB(b8: number): { wall: boolean; share: number } {
  const code = Math.round(b8);
  const low = code % 128;
  return { wall: code >= 128, share: low === 0 ? 1 : (low - 1) / 15 };
}

/** One tap of the 2x2 the class split reads: coverage, log-distance, and the baked front share of its texel. */
export interface ClassTap {
  alpha: number;
  logD: number;
  share: number;
}

/**
 * The shader's m over a 2x2 of taps (order j * 2 + i, i along x, j along y) at the fractions (fx, fy): the nearest covered tap is the reference, a tap is front when
 * it is no more than occludeLogD behind it, and m is the bilinear sum of the front taps' shares over the covered weight. The oracle the GLSL is pinned to by text.
 */
export function classShare(taps: ClassTap[], fx: number, fy: number, occludeLogD: number): number {
  const ref = Math.min(...taps.filter((t) => t.alpha > 0).map((t) => t.logD));
  let mFront = 0;
  let mAll = 0;
  taps.forEach((t, k) => {
    if (t.alpha <= 0) return;
    const w = (k % 2 === 0 ? 1 - fx : fx) * (k < 2 ? 1 - fy : fy);
    mAll += w;
    if (t.logD - ref <= occludeLogD) mFront += w * t.share;
  });
  return mAll > 1e-6 ? mFront / mAll : 1;
}

/** A surface texel's red and green bytes as metres, as the shader reads them: 16 bits, red high, across the encoding's height range. */
export function decodeHeight(r8: number, g8: number, e: { hMinM: number; hMaxM: number }): number {
  return e.hMinM + ((256 * r8 + g8) / 65535) * (e.hMaxM - e.hMinM);
}

/** A ramp from `from` to `to`, at least `aa` wider on each side (the shader's edge: one output pixel at least, so a ramp narrower than a pixel is an antialiased line). */
const edge = (v: number, from: number, to: number, aa: number): number =>
  Math.min(1, Math.max(0, (v - from + aa) / (to - from + 2 * aa)));
const mix3 = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * The TS reference of the shader's `material()` and of `ridge.albedo` (scripts/ridge-bake/ridge.py): the straight sRGB colour of the ground at height `h` whose face
 * has up-component `nUp` (a wall is 1): the base, each ramp by height in order, the steep colour by nUp (0.93 down to 0.68), the snow colour by height times nUp
 * (0.55 up to 0.85). `aa` widens every edge by that much on each side (the shader passes half the screen derivative): zero is ridge.albedo exactly.
 * A test reference; the shader owns the pixel.
 */
export function materialAlbedo(h: number, nUp: number, m: Material, aa: { h: number; n: number } = { h: 0, n: 0 }): Rgb {
  let c: Rgb = m.base;
  m.ramps.forEach((r) => {
    c = mix3(c, r.colour, edge(h, r.fromM, r.toM, aa.h));
  });
  if (m.steep) c = mix3(c, m.steep.colour, edge(-nUp, -0.93, -0.68, aa.n));
  if (m.snow) c = mix3(c, m.snow.colour, edge(h, m.snow.fromM, m.snow.toM, aa.h) * edge(nUp, 0.55, 0.85, aa.n));
  return c;
}

/** Everything the lighting reads of the sky and the manifest, as the numbers the shader's uniforms hold. */
export interface Lighting {
  ringW: number;
  planeH: number;
  /** The class threshold the bake was cut with (nats): a tap farther than the nearest of its 2x2 by more than this is another surface (encoding.occlude_log_d). A neighbour farther by more draws occluding ink. */
  occludeLogD: number;
  logDMin: number;
  logDSpan: number;
  hMinM: number;
  hSpanM: number;
  /** Per km of horizontal path, per channel. */
  extinction: Vec3;
  /** Where the key light is (the sun by day and dusk, the moon at night) and what of it reaches the ground. */
  key: KeyLight;
  exposure: number;
  /** The sky's fitted curve (`toneMap.ts`), applied per channel after ACES. */
  curve: Curve;
  /** Weight of the scotopic grade (`toneMap.ts`), applied to the radiance before exposure. */
  grade: number;
}

/**
 * The key light of the ground and what it brings. Day and dusk: the sun, by its transmittance to the ground, cut off below `look.sunCutoffDeg`.
 * Night: the moon, by its transmittance times its irradiance relative to the sun's (phase and distance, `nightSky.ts`), faded out over the
 * horizon; it is the direction the cel bands are cut by, and what is left of it, the sun's twilight and the airglow, is the ambient.
 * `direct` is per unit of sun irradiance, `ambient` the irradiance the sky and the airglow give a horizontal surface.
 */
export interface KeyLight {
  azimuth: number;
  elevation: number;
  direct: Vec3;
  ambient: Vec3;
}

export function keyLight(sky: PhysicalSky, look: RidgeLook = DEFAULT_LOOK): KeyLight {
  const ambient = scale3(sky.atm.irradiance.ambient, look.ambientScale);
  const glow = [0, 0, 0];
  airglow(0.6, glow);
  const base = add3(ambient, scale3([glow[0], glow[1], glow[2]], Math.PI));
  const trans = [0, 0, 0];
  if (sky.state === 'night') {
    const m = sky.night.moon;
    if (!m) return { azimuth: sky.moon.azimuth, elevation: sky.moon.elevation, direct: [0, 0, 0], ambient: base };
    m.atm.transmittanceToSpace(Math.max(Math.sin(m.elevation * RAD), 0), trans);
    const fade = smooth(-0.5, 1.5, m.elevation) * m.ratio;
    return {
      azimuth: m.azimuth,
      elevation: m.elevation,
      direct: [trans[0] * fade, trans[1] * fade, trans[2] * fade],
      ambient: add3(base, scale3(scale3(m.atm.irradiance.ambient, look.ambientScale), m.ratio)),
    };
  }
  sky.atm.transmittanceToSpace(Math.max(Math.sin(sky.sun.elevation * RAD), 0), trans);
  const lit = sky.sun.elevation > look.sunCutoffDeg;
  return {
    azimuth: sky.sun.azimuth,
    elevation: sky.sun.elevation,
    direct: lit ? [trans[0], trans[1], trans[2]] : [0, 0, 0],
    ambient: base,
  };
}

const scale3 = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k];
const add3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

export function lightingOf(
  manifest: RidgeManifest,
  sky: PhysicalSky,
  look: RidgeLook = DEFAULT_LOOK
): Lighting {
  return {
    ringW: manifest.view.ringW,
    planeH: manifest.view.planeH,
    occludeLogD: manifest.encoding.occludeLogD,
    logDMin: manifest.encoding.logDMin,
    logDSpan: manifest.encoding.logDMax - manifest.encoding.logDMin,
    hMinM: manifest.encoding.hMinM,
    hSpanM: manifest.encoding.hMaxM - manifest.encoding.hMinM,
    extinction: scale3(extinctionAt(sky.atm.observerKm, sky.atm.mieScale), look.hazeScale),
    key: keyLight(sky, look),
    exposure: sky.fit.display.exposure,
    curve: sky.fit.display.curve,
    grade: sky.fit.display.grade ?? 0,
  };
}

/** The sun in every column's frame, RGBA32F texels (a, b, c, 0), one row of `ringW`: absolute azimuth, so every tile reads the same table. */
export function sunColumns(view: View, sun: { azimuth: number; elevation: number }): Float32Array {
  const out = new Float32Array(view.ringW * 4);
  for (let x = 0; x < view.ringW; x += 1) {
    const [r, t, u] = sunInColumn(sun, ringAzimuth(x, view.ringW));
    out.set([r, t, u, 0], x * 4);
  }
  return out;
}

/**
 * The sky's radiance (per unit of sun irradiance) as the haze needs it: a small grid over the ring's azimuths and the plane's rows, the view
 * direction of each texel's centre. Rows below the horizon take the horizon's radiance (the haze in front of a ridge is the air at its foot).
 */
export function skyLut(sky: PhysicalSky, view: View, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h * 4);
  const rgb = [0, 0, 0];
  for (let j = 0; j < h; j += 1) {
    const elDeg = Math.max(0, (view.horizonRow - ((j + 0.5) / h) * view.planeH) / view.pxPerDegV);
    for (let i = 0; i < w; i += 1) {
      const az = ((i + 0.5) / w) * 360;
      sky.atm.radiance(Math.sin(elDeg * RAD), Math.cos((az - sky.sun.azimuth) * RAD), rgb);
      addNightRadiance(sky.night, Math.sin(elDeg * RAD), az * RAD, rgb);
      out.set([rgb[0], rgb[1], rgb[2], 0], (j * w + i) * 4);
    }
  }
  return out;
}

const glsl = (n: number): string => (Number.isInteger(n) ? `${n}.0` : String(n));

/** The fragment shader. `ACES_IN` and `ACES_OUT` are written as rows and applied with `dot`, so no transposition is in play. */
export const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uSurface; // R G the height (16 bits), B the wall flag, A the coverage
uniform sampler2D uGeo; // R G the normal, B A the log-distance (DIST_BITS bits)
uniform sampler2D uSun;
uniform sampler2D uSky;
uniform ivec2 uSize; // the file's texels
uniform float uScale; // output pixels per file texel (the lit scale)
uniform ivec2 uSkySize;
uniform int uTop;
uniform int uCol0; // the ring column of the file's first texel (a tile's first column less its apron; may be below 0)
uniform int uRingW;
uniform float uPlaneH;
uniform vec2 uLogD;
uniform vec2 uHeight; // hMin, hSpan (m)
uniform vec3 uMatBase; // the place's material, straight sRGB
uniform int uMatN;
uniform vec2 uMatSpan[${MATERIAL_RAMPS_MAX}]; // each ramp: from, to (m)
uniform vec3 uMatColour[${MATERIAL_RAMPS_MAX}];
uniform vec4 uMatSteep; // colour, 1 where the material has a steep colour
uniform vec4 uMatSnow; // colour, 1 where it has snow
uniform vec2 uMatSnowSpan; // from, to (m)
uniform vec3 uExt;
uniform vec3 uTSun;
uniform vec3 uAmbient;
uniform float uExposure;
uniform float uGrade;
uniform vec3 uScotTint;
uniform float uCx[${KNOTS}];
uniform float uCy[${KNOTS}];
uniform float uCm[${KNOTS}];
uniform vec2 uInkGeometry; // occludeLogD (the bake's), creaseCos
uniform vec3 uInkKeep; // edge, occlude, crease
uniform float uInkScale;
uniform vec2 uRelief; // weight, mix toward the fixed light
uniform vec3 uFixedLight; // in the column frame
uniform vec3 uHazeTint;
uniform vec2 uDist; // nearWarm, contrastByDistance
uniform vec2 uCard; // value of this card, gradient
uniform vec2 uGround; // groundNoise, cloudShadows
uniform float uGroundRelief; // the tilt of the normal the light reads by the ground noise's slope (0 = none)
uniform vec4 uCel; // bands (0 = Lambert), softness, ambientAway, ambientEdge
uniform float uBandLevels[${CEL_MAX}];
out vec4 outColor;

const float PI = 3.14159265358979;
const vec3 NEAR_WARM = vec3(1.0, 0.82, 0.62);
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
const float DIST_MAX = ${glsl(2 ** DIST_BITS - 1)};
const float GROUND_L0 = ${glsl(GROUND_WAVELENGTH_M)};
const float GROUND_LAC = ${glsl(GROUND_LACUNARITY)};
const float RELIEF_GAIN = ${glsl(RELIEF_GAIN)};
const int RELIEF_OCTAVE_FIRST = ${RELIEF_OCTAVE_FIRST};
const vec2 LATTICE_OFFSET = vec2(${LATTICE_OFFSET.map(glsl).join(', ')});
const mat2 RELIEF_ROT = mat2(0.8, 0.6, -0.6, 0.8); // R = (0.8, -0.6; 0.6, 0.8)
${[0, 1, 2]
  .map((i) => `const vec3 IN_R${i} = vec3(${ACES_IN[i].map(glsl).join(', ')});`)
  .join('\n')}
${[0, 1, 2]
  .map((i) => `const vec3 OUT_R${i} = vec3(${ACES_OUT[i].map(glsl).join(', ')});`)
  .join('\n')}
const vec3 FIT_AB = vec3(${glsl(ACES_FIT[0])}, ${glsl(ACES_FIT[1])}, 0.0);
const vec3 FIT_CDE = vec3(${glsl(ACES_FIT[2])}, ${glsl(ACES_FIT[3])}, ${glsl(ACES_FIT[4])});

// toneMap.ts scotopic: toward the rods' luminance (Jensen et al. 2001) in a blue-shifted grey, at weight w.
float scotLum(vec3 c) {
  float X = dot(vec3(0.4124, 0.3576, 0.1805), c);
  float Y = dot(vec3(0.2126, 0.7152, 0.0722), c);
  float Z = dot(vec3(0.0193, 0.1192, 0.9505), c);
  return max(0.0, Y * (1.33 * (1.0 + (Y + Z) / max(X, 1e-30)) - 1.68));
}
vec3 scotopic(vec3 c, float w) {
  if (w <= 0.0) return c;
  float k = scotLum(c) / scotLum(vec3(1.0));
  return mix(c, k * uScotTint, w);
}

vec3 toLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
vec3 fit(vec3 v) {
  return (v * (v + FIT_AB.x) - FIT_AB.y) / (v * (FIT_CDE.x * v + FIT_CDE.y) + FIT_CDE.z);
}
vec3 aces(vec3 x) {
  vec3 p = fit(max(vec3(dot(IN_R0, x), dot(IN_R1, x), dot(IN_R2, x)), 0.0));
  return clamp(vec3(dot(OUT_R0, p), dot(OUT_R1, p), dot(OUT_R2, p)), 0.0, 1.0);
}

// toneMap.ts applyCurve: the monotone cubic Hermite through the sky's five knots.
float curve1(float v) {
  float x = clamp(v, 0.0, 1.0);
  int k = 0;
  for (int i = 1; i < ${KNOTS - 1}; i++) if (x > uCx[i]) k = i;
  float h = uCx[k + 1] - uCx[k];
  float t = (x - uCx[k]) / h;
  float t2 = t * t;
  float t3 = t2 * t;
  return (2.0 * t3 - 3.0 * t2 + 1.0) * uCy[k] + (t3 - 2.0 * t2 + t) * h * uCm[k]
    + (-2.0 * t3 + 3.0 * t2) * uCy[k + 1] + (t3 - t2) * h * uCm[k + 1];
}
vec3 curve(vec3 c) { return vec3(curve1(c.r), curve1(c.g), curve1(c.b)); }

// lightCards.ts celShade: flat bands of n.s, edges at i / bands, each at least one output pixel wide (fwidth), so no edge is a staircase.
float cel(float x) {
  int n = int(uCel.x);
  float w = max(uCel.y * 0.5, 0.5 * fwidth(x));
  float l = uBandLevels[0];
  for (int i = 1; i < ${CEL_MAX}; i++) {
    if (i >= n) break;
    float e = float(i) / float(n);
    l += (uBandLevels[i] - uBandLevels[i - 1]) * (w > 0.0 ? smoothstep(e - w, e + w, x) : step(e, x));
  }
  return l;
}

// The sky's table spans the ring: it wraps in azimuth (x) and clamps in elevation (y).
vec3 skyAt(vec2 uv) {
  vec2 f = uv * vec2(uSkySize) - 0.5;
  vec2 b = floor(f);
  vec2 t = f - b;
  int w = uSkySize.x;
  ivec2 lo = ivec2((int(b.x) % w + w) % w, clamp(int(b.y), 0, uSkySize.y - 1));
  ivec2 hi = ivec2((int(b.x) + 1) % w, clamp(int(b.y) + 1, 0, uSkySize.y - 1));
  vec3 a = mix(texelFetch(uSky, ivec2(lo.x, lo.y), 0).rgb, texelFetch(uSky, ivec2(hi.x, lo.y), 0).rgb, t.x);
  vec3 c = mix(texelFetch(uSky, ivec2(lo.x, hi.y), 0).rgb, texelFetch(uSky, ivec2(hi.x, hi.y), 0).rgb, t.x);
  return mix(a, c, t.y);
}

float hash2(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
// Value noise. wrap > 0 wraps each lattice corner (not the cell alone: the far corner of the last cell is the first cell's near corner, no seam) so hash2 keeps its
// precision at the fine octaves (a repeat of wrap cells of the octave's own wavelength).
float vnoise(vec2 p, float wrap) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 c0 = i;
  vec2 c1 = i + 1.0;
  if (wrap > 0.0) { c0 = mod(c0, wrap); c1 = mod(c1, wrap); }
  float a = hash2(c0);
  float b = hash2(vec2(c1.x, c0.y));
  float c = hash2(vec2(c0.x, c1.y));
  float d = hash2(c1);
  return a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y;
}
// 2D gradient noise (Perlin 2002) and its derivative, the quintic fade so the slope is continuous across lattice lines (Quilez, gradient noise derivatives): xyz is the value
// and the slope with respect to p. The corner gradient is the unit vector at angle 2 pi hash2(corner); wrap as vnoise.
vec3 gnoiseD(vec2 p, float wrap) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f - 1.0) * (f - 1.0);
  vec2 c0 = i;
  vec2 c1 = i + 1.0;
  if (wrap > 0.0) { c0 = mod(c0, wrap); c1 = mod(c1, wrap); }
  float h00 = 6.28318530718 * hash2(c0);
  float h10 = 6.28318530718 * hash2(vec2(c1.x, c0.y));
  float h01 = 6.28318530718 * hash2(vec2(c0.x, c1.y));
  float h11 = 6.28318530718 * hash2(c1);
  vec2 ga = vec2(cos(h00), sin(h00));
  vec2 gb = vec2(cos(h10), sin(h10));
  vec2 gc = vec2(cos(h01), sin(h01));
  vec2 gd = vec2(cos(h11), sin(h11));
  float va = dot(ga, f);
  float vb = dot(gb, f - vec2(1.0, 0.0));
  float vc = dot(gc, f - vec2(0.0, 1.0));
  float vd = dot(gd, f - vec2(1.0, 1.0));
  float k = va - vb - vc + vd;
  vec2 gk = ga - gb - gc + gd;
  return vec3(va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * k,
              ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * gk + du * (u.yx * k + vec2(vb - va, vc - va)));
}
// The cloud shadows' four octaves of the same noise.
float cloudNoise(vec2 p) {
  float a = 0.5;
  float sum = 0.0;
  for (int i = 0; i < 4; i++) { sum += a * vnoise(p, 0.0); p *= GROUND_LAC; a *= 0.5; }
  return sum / 0.9375;
}
// The ground's texture at a ground point (metres east and north) seen by a pixel whose footprint there is fp metres (lightCards.ts groundOctaveWeights): octaves of value
// noise from 250 m down on a lattice off the origin, each weighed out as its period shrinks to four pixels. x is the albedo factor (a zero-mean deviation, so a lost
// octave never darkens the ground), yz the slope of the tilt in world axes (east, north): gradient noise over the octaves under RELIEF_WAVELENGTH_MAX_M only (the bake
// carries the longer ones), each octave's domain rotated once more than the last so no two share lattice lines, gain RELIEF_GAIN per octave, times groundRelief.
vec3 groundDetail(vec2 world, float fp) {
  fp = max(fp, 1e-4);
  vec2 p = world / GROUND_L0 + LATTICE_OFFSET;
  vec2 pr = world / GROUND_L0;
  mat2 rot = RELIEF_ROT;
  float l = GROUND_L0;
  float a = 0.5 / 0.9375;
  float rg = 1.0;
  float dev = 0.0;
  vec2 g = vec2(0.0);
  for (int o = 0; o < ${GROUND_OCTAVES_MAX}; o++) {
    float w = smoothstep(2.0 * fp, 4.0 * fp, l);
    if (w <= 0.0) break;
    dev += a * w * (vnoise(p, o < 4 ? 0.0 : 512.0) - 0.5);
    if (uGroundRelief > 0.0 && o >= RELIEF_OCTAVE_FIRST) {
      vec3 n = gnoiseD(rot * pr + vec2(5.31, 8.77) * float(o), 512.0);
      g += rg * w * (n.yz * rot);
      rg *= RELIEF_GAIN;
      rot = RELIEF_ROT * rot;
    }
    p *= GROUND_LAC;
    pr *= GROUND_LAC;
    l /= GROUND_LAC;
    a *= 0.5;
  }
  return vec3(uGround.x > 0.0 ? max(1.0 + uGround.x * 2.0 * dev, 0.0) : 1.0, uGroundRelief * g);
}
// The normal the light reads: the field normal tilted by the ground noise's slope in the column frame (r along the ray, t across it towards increasing azimuth).
// Walls keep their face; no relief leaves n exactly. The crease ink reads the field normal, never this.
vec3 groundNormal(vec3 n, bool wall, vec2 slope, float psi) {
  if (uGroundRelief <= 0.0 || wall) return n;
  vec2 r = vec2(sin(psi), cos(psi));
  vec2 t = vec2(cos(psi), -sin(psi));
  return normalize(n / max(n.z, 0.2) - vec3(dot(slope, r), dot(slope, t), 0.0));
}

// The ambient is coarse too: surfaces facing the sky keep it whole, the rest keep a fraction; the step's edge is one output pixel at least.
float ambientStep(vec3 n) {
  float w = max(uCel.y * 0.5, 0.5 * fwidth(n.z));
  return mix(uCel.z, 1.0, smoothstep(uCel.w - w, uCel.w + w + 1e-4, n.z));
}

// ridge.py albedo and lightCards.ts materialAlbedo: the straight sRGB colour of the ground at height h, face up-component nUp. Every edge is at least one output
// pixel wide (ah, an: half the screen derivative), so a ramp narrower than a pixel is a one-pixel antialiased line of constant height.
float matEdge(float v, float from, float to, float a) {
  return clamp((v - from + a) / (to - from + 2.0 * a), 0.0, 1.0);
}
vec3 material(float h, float nUp, float ah, float an) {
  vec3 c = uMatBase;
  for (int i = 0; i < ${MATERIAL_RAMPS_MAX}; i++) {
    if (i >= uMatN) break;
    c = mix(c, uMatColour[i], matEdge(h, uMatSpan[i].x, uMatSpan[i].y, ah));
  }
  if (uMatSteep.w > 0.5) c = mix(c, uMatSteep.rgb, matEdge(-nUp, -0.93, -0.68, an));
  if (uMatSnow.w > 0.5) c = mix(c, uMatSnow.rgb, matEdge(h, uMatSnowSpan.x, uMatSnowSpan.y, ah) * matEdge(nUp, 0.55, 0.85, an));
  return c;
}

// ---- sampleCard: the value of a card at a sub-texel point u (file texels, texel centres at k + 0.5) ----------------------------------------------------
// The 4x4 taps around the point are fetched by hand (the geometry file's channels are data: the sampler cannot filter them or mask them).
// Class split: over the 2x2 footprint the nearest tap is the reference and a tap is front when it is no more than occludeLogD behind it (the bake's threshold); m is the
// bilinear sum of the front taps' baked front shares (surface B: the part of the texel the front surface holds, 1 where the texel holds no class edge; a back tap adds 0), so its 0.5 contour is a sub-texel line. Within a class, cubic B-spline weights over the 4x4 (C2, so a band edge is a smooth curve, and the approximating kernel
// averages out the 8-bit quantisation of the normal); taps of the other class and alpha-0 taps weigh nothing, the rest are renormalised by their sum. The wall
// is the bilinear share of wall taps (a wall texel's normal is the face up, so the normal filter needs no wall mask). The height is filtered like the distance.
struct Cls { vec3 n; float logD; float h; bool wall; bool has; };

float gA[16];
float gH[16];
vec3 gN[16];
float gD[16];
float gWall[16];
float gShare[16];
vec2 gF;
vec4 gWx;
vec4 gWy;
float gRef;

// Cubic B-spline weights of the taps at -1, 0, +1, +2 texels from the one at or before the point, f in [0, 1).
vec4 bspline(float f) {
  float f2 = f * f;
  float f3 = f2 * f;
  return vec4(1.0 - 3.0 * f + 3.0 * f2 - f3, 4.0 - 6.0 * f2 + 3.0 * f3, 1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3, f3) / 6.0;
}

void fetchTaps(ivec2 b) {
  for (int j = 0; j < 4; j++) {
    for (int i = 0; i < 4; i++) {
      int k = j * 4 + i;
      ivec2 p = clamp(b + ivec2(i - 1, j - 1), ivec2(0), uSize - ivec2(1));
      vec4 c = texelFetch(uSurface, p, 0);
      vec4 g = texelFetch(uGeo, p, 0);
      vec2 rt = g.rg * 2.0 - 1.0;
      gA[k] = c.a;
      gH[k] = uHeight.x + (round(c.r * 255.0) * 256.0 + round(c.g * 255.0)) / 65535.0 * uHeight.y;
      int code = int(round(c.b * 255.0));
      gWall[k] = code >= 128 ? 1.0 : 0.0;
      gShare[k] = (code & 127) == 0 ? 1.0 : float((code & 127) - 1) / 15.0;
      gN[k] = vec3(rt, sqrt(max(0.0, 1.0 - dot(rt, rt))));
      gD[k] = uLogD.x + (128.0 * round(g.b * 255.0) + round(g.a * 255.0) - 128.0) / DIST_MAX * uLogD.y;
    }
  }
}

// The bilinear weight of tap (i, j), i and j in 1..2: the 2x2 around the point.
float bil(int i, int j) {
  return (i == 1 ? 1.0 - gF.x : gF.x) * (j == 1 ? 1.0 - gF.y : gF.y);
}

bool frontTap(int k) {
  return gD[k] - gRef <= uInkGeometry.x;
}

Cls classOf(bool front) {
  Cls o;
  o.n = vec3(0.0, 0.0, 1.0);
  o.logD = uLogD.x;
  o.h = uHeight.x;
  o.wall = false;
  o.has = false;
  float sw = 0.0;
  float sd = 0.0;
  float sh = 0.0;
  float sWall = 0.0;
  vec3 nSum = vec3(0.0);
  for (int j = 0; j < 4; j++) {
    for (int i = 0; i < 4; i++) {
      int k = j * 4 + i;
      if (gA[k] <= 0.0 || frontTap(k) != front) continue;
      float w = gWx[i] * gWy[j];
      sw += w;
      sd += w * gD[k];
      sh += w * gH[k];
      sWall += w * gWall[k];
      nSum += w * gN[k];
    }
  }
  if (sw <= 1e-6) return o;
  o.has = true;
  o.logD = sd / sw;
  o.h = sh / sw;
  float bw = 0.0;
  float wallW = 0.0;
  for (int j = 1; j < 3; j++) {
    for (int i = 1; i < 3; i++) {
      int k = j * 4 + i;
      if (gA[k] <= 0.0 || frontTap(k) != front) continue;
      float w = bil(i, j);
      bw += w;
      wallW += w * gWall[k];
    }
  }
  o.wall = bw > 1e-6 ? wallW >= 0.5 * bw : sWall >= 0.5 * sw;
  // The normal of the class: the normalised average of the unit normals, not an average of the bytes (inferred, not sourced).
  o.n = (o.wall || dot(nSum, nSum) < 1e-8) ? vec3(0.0, 0.0, 1.0) : normalize(nSum);
  return o;
}

// The light of a surface (before the ink): its material colour at this output pixel and its noise, the relief, the card's own tone, the haze in front of it.
// fwh and fwn are the screen derivatives of the class's height and up-component, taken by the caller where the flow is uniform; gAlb is its ground-noise albedo factor.
vec3 shade(Cls k, float fwh, float fwn, float gAlb, float lit, float amb, vec3 s, vec3 haze, float psi, float rowFrac) {
  float dist = exp(k.logD);
  // The ground point is dist x (sin psi, cos psi) for the absolute azimuth psi, so the ground's noise is periodic over the wrap.
  vec2 world = vec2(sin(psi), cos(psi)) * dist;
  vec3 albedo = toLinear(material(k.h, k.n.z, 0.5 * fwh, 0.5 * fwn)) * gAlb;
  float cloud = uGround.y > 0.0 ? 1.0 - uGround.y * smoothstep(0.5, 0.72, cloudNoise(world / 4000.0 + 17.0)) : 1.0;
  float ndl = mix(max(s.z, 0.0), lit, uRelief.x);
  vec3 radiance = albedo * (uTSun * ndl * cloud + uAmbient * mix(1.0, amb, uRelief.x)) / PI;
  float dn = clamp((k.logD - uLogD.x) / uLogD.y, 0.0, 1.0);
  if (uDist.y != 0.0) {
    vec3 flatTone = albedo * (uTSun * max(s.z, 0.0) * cloud + uAmbient) / PI;
    radiance = flatTone + (radiance - flatTone) * exp(uDist.y * (1.0 - 2.0 * dn));
  }
  radiance *= mix(vec3(1.0), NEAR_WARM, uDist.x * (1.0 - dn));
  vec3 T = exp(-uExt * (dist / 1000.0));
  radiance = radiance * T + haze * (1.0 - T);
  return radiance * max(uCard.x * (1.0 + uCard.y * (rowFrac - 0.5)), 0.0);
}

float creaseGrad(vec3 n) {
  return max(length(dFdx(n)), length(dFdy(n))) * uScale; // the change of the normal per texel
}

// One output pixel's antialiased band of a distance d (texels) inside [0, 1] texels; px is one output pixel in texels.
float band(float d, float px) {
  return smoothstep(-0.5 * px, 0.5 * px, d) * (1.0 - smoothstep(1.0 - 0.5 * px, 1.0 + 0.5 * px, d));
}

void main() {
  vec2 u = vec2(gl_FragCoord.x / uScale, float(uSize.y) - gl_FragCoord.y / uScale);
  vec2 q = u - 0.5;
  ivec2 b = ivec2(floor(q));
  gF = q - vec2(b);
  gWx = bspline(gF.x);
  gWy = bspline(gF.y);
  fetchTaps(b);

  gRef = 1e9;
  for (int j = 1; j < 3; j++) {
    for (int i = 1; i < 3; i++) {
      int k = j * 4 + i;
      if (gA[k] > 0.0) gRef = min(gRef, gD[k]);
    }
  }
  float mFront = 0.0;
  float mAll = 0.0;
  for (int j = 1; j < 3; j++) {
    for (int i = 1; i < 3; i++) {
      int k = j * 4 + i;
      if (gA[k] <= 0.0) continue;
      float w = bil(i, j);
      mAll += w;
      if (frontTap(k)) mFront += w * gShare[k];
    }
  }
  float m = mAll > 1e-6 ? mFront / mAll : 1.0;
  Cls F = classOf(true);
  Cls B = classOf(false);
  bool splitB = B.has;
  if (!B.has) B = F;
  float a = texture(uSurface, u / vec2(uSize)).a;

  int col = ((uCol0 + int(floor(u.x))) % uRingW + uRingW) % uRingW;
  vec3 s = texelFetch(uSun, ivec2(col, 0), 0).xyz;
  if (uRelief.y > 0.0) s = normalize(mix(s, uFixedLight, uRelief.y));
  float ringX = float(uCol0) + u.x;
  float psi = ringX / float(uRingW) * 2.0 * PI;
  vec3 haze = skyAt(vec2(ringX / float(uRingW), (float(uTop) + u.y) / uPlaneH));
  haze += uHazeTint * dot(haze, LUMA);
  float rowFrac = u.y / float(uSize.y);

  // Everything that takes a screen derivative is read here, before the first branch that differs between pixels.
  bool celOn = uCel.x > 0.5;
  // The ground's texture per output pixel: the ground point of each class from its filtered distance, its footprint from the screen derivative of that point.
  vec2 worldF = vec2(sin(psi), cos(psi)) * exp(F.logD);
  vec2 worldB = vec2(sin(psi), cos(psi)) * exp(B.logD);
  float fpF = max(length(dFdx(worldF)), length(dFdy(worldF)));
  float fpB = max(length(dFdx(worldB)), length(dFdy(worldB)));
  vec3 gdF = groundDetail(worldF, fpF);
  vec3 gdB = splitB ? groundDetail(worldB, fpB) : gdF;
  vec3 nF = groundNormal(F.n, F.wall, gdF.yz, psi);
  vec3 nB = splitB ? groundNormal(B.n, B.wall, gdB.yz, psi) : nF;
  float litF = celOn ? cel(dot(nF, s)) : max(dot(nF, s), 0.0);
  float litB = celOn ? cel(dot(nB, s)) : max(dot(nB, s), 0.0);
  float ambF = celOn ? ambientStep(nF) : 1.0;
  float ambB = celOn ? ambientStep(nB) : 1.0;
  float creaseF = creaseGrad(F.n);
  float creaseB = creaseGrad(B.n);
  float creaseFw = fwidth(creaseF);
  float creaseBw = fwidth(creaseB);
  float fhF = fwidth(F.h);
  float fhB = fwidth(B.h);
  float fnF = fwidth(F.n.z);
  float fnB = fwidth(B.n.z);
  float wallFw = fwidth(F.wall ? 1.0 : 0.0);
  float wallBw = fwidth(B.wall ? 1.0 : 0.0);
  vec2 dA = vec2(dFdx(a), dFdy(a)) * uScale;
  vec2 dM = vec2(dFdx(m), dFdy(m)) * uScale;
  float mFw = fwidth(m);

  if (a <= 0.0) {
    outColor = vec4(0.0);
    return;
  }

  // The class split is a cut one output pixel wide, not a blur: both classes are shaded only where the cut falls.
  float t = 1.0;
  if (m < 1.0) {
    float fm = max(0.5 * mFw, 1e-4);
    t = smoothstep(0.5 - fm, 0.5 + fm, m);
  }
  vec3 radiance;
  if (t >= 1.0) radiance = shade(F, fhF, fnF, gdF.x, litF, ambF, s, haze, psi, rowFrac);
  else if (t <= 0.0) radiance = shade(B, fhB, fnB, gdB.x, litB, ambB, s, haze, psi, rowFrac);
  else radiance = mix(shade(B, fhB, fnB, gdB.x, litB, ambB, s, haze, psi, rowFrac), shade(F, fhF, fnF, gdF.x, litF, ambF, s, haze, psi, rowFrac), t);

  // Ink from the fields, per output pixel, within one texel of its line: the edge of the silhouette (inside it), the front side of a class split, a crease of the normal.
  float px = 1.0 / uScale;
  float keep = 1.0;
  float de = (a - 0.5) / max(length(dA), 1e-6);
  keep = min(keep, mix(1.0, uInkKeep.x, band(de, px)));
  float dm = (m - 0.5) / max(length(dM), 1e-6);
  keep = min(keep, mix(1.0, uInkKeep.y, band(dm, px)));
  bool frontShown = m >= 0.5;
  float crease = frontShown ? creaseF : creaseB;
  float creaseW = max(0.5 * (frontShown ? creaseFw : creaseBw), 1e-3);
  bool noCrease = frontShown ? (F.wall || wallFw > 0.0) : (B.wall || wallBw > 0.0);
  float thr = sqrt(2.0 * (1.0 - uInkGeometry.y));
  float kc = noCrease ? 0.0 : smoothstep(thr - creaseW, thr + creaseW, crease);
  keep = min(keep, mix(1.0, uInkKeep.z, kc));
  radiance *= 1.0 - (1.0 - keep) * uInkScale;

  vec3 rgb = toSrgb(curve(aces(scotopic(radiance, uGrade) * uExposure)));
  outColor = vec4(rgb * a, a);
}
`;

const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('ridge: no shader');
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS))
    throw new Error(`ridge: shader did not compile: ${gl.getShaderInfoLog(sh) ?? ''}`);
  return sh;
}

function program(gl: WebGL2RenderingContext): WebGLProgram {
  const p = gl.createProgram();
  if (!p) throw new Error('ridge: no program');
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS))
    throw new Error(`ridge: shader did not link: ${gl.getProgramInfoLog(p) ?? ''}`);
  return p;
}

function texture(gl: WebGL2RenderingContext, unit: number, filter: number): WebGLTexture {
  const t = gl.createTexture();
  if (!t) throw new Error('ridge: no texture');
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

function floatTexture(
  gl: WebGL2RenderingContext,
  unit: number,
  w: number,
  h: number,
  data: Float32Array
): WebGLTexture {
  const t = texture(gl, unit, gl.NEAREST); // read by texelFetch: RGBA32F is not filterable
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, data);
  return t;
}

function bitmapTexture(gl: WebGL2RenderingContext, unit: number, bmp: ImageBitmap, filter: number): WebGLTexture {
  const t = texture(gl, unit, filter);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
  return t;
}

/** A tile of a card as its two files decoded: the surface (straight alpha: its channels are data) and the geometry, each tileW + 2 apron columns by the band's rows. */
export interface CardBitmaps {
  surface: ImageBitmap;
  geometry: ImageBitmap;
}

/** How many light times a lighter keeps for the probe's median and p95. */
export const LIGHT_MS_KEPT = 256;

/** One sky's lighting of the ring's tiles, at one lit scale. */
export interface Lighter {
  /**
   * Light card `card` of tile `tile` from its decoded files: a 2D canvas of round((tileW + 2) S) x round(h S) pixels, the tile's interior columns plus one overlap
   * column each side (the apron is read by the filter and dropped; the overlap hides the hairline between adjacent canvases at a fractional scale), premultiplied
   * by the card's alpha. The bitmaps stay the caller's to close. Throws when the context is lost or the tile holds no such card.
   */
  light(bitmaps: CardBitmaps, tile: number, card: number): HTMLCanvasElement;
  /** Output pixels per bake texel: what this lighter lights at. */
  readonly scale: number;
  /** Wall-clock ms of the last lit cards (the draw, finished, and the copy out of the GL canvas), at most `LIGHT_MS_KEPT`, oldest first. */
  readonly lightMs: readonly number[];
  /** The GPU's own name for itself when the browser exposes WEBGL_debug_renderer_info, else 'unknown'. */
  readonly renderer: string;
  /** True once the GL context was lost: this lighter is spent and the next ensure makes another. */
  readonly lost: boolean;
  /** Let go of the GL context and its tables. */
  release(): void;
}

/**
 * The lighter for `sky`: one WebGL2 context on a canvas of its own, the program, the ring-wide sun columns and the sky's lookup uploaded once, a tile lit
 * per call. Throws without WebGL2 or when the shader will not link; the caller (`Backdrop.ts`) turns any throw into the sky alone.
 */
export function createLighter(
  manifest: RidgeManifest,
  sky: PhysicalSky,
  look: RidgeLook = DEFAULT_LOOK,
  scale = 1
): Lighter {
  const glCanvas = document.createElement('canvas');
  const gl = glCanvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
  });
  if (!gl) throw new Error('ridge: no WebGL2');
  let lost = false;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
  glCanvas.addEventListener?.('webglcontextlost', () => {
    lost = true;
  });
  const { view } = manifest;
  const litW = Math.round((view.tileW + 2) * scale);
  const lightMs: number[] = [];
  try {
    const lit = lightingOf(manifest, sky, look);
    const prog = program(gl);
    gl.useProgram(prog);
    const u = (name: string) => gl.getUniformLocation(prog, name);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    ['uSurface', 'uGeo', 'uSun', 'uSky'].forEach((n, i) => gl.uniform1i(u(n), i));
    gl.uniform1f(u('uScale'), scale);
    gl.uniform1i(u('uRingW'), lit.ringW);
    gl.uniform1f(u('uPlaneH'), lit.planeH);
    gl.uniform2f(u('uLogD'), lit.logDMin, lit.logDSpan);
    gl.uniform2f(u('uHeight'), lit.hMinM, lit.hSpanM);
    const { material } = manifest;
    gl.uniform3f(u('uMatBase'), ...material.base);
    gl.uniform1i(u('uMatN'), material.ramps.length);
    const pad = (n: number, v: number[]) => [...v, ...Array<number>(Math.max(0, n - v.length)).fill(0)];
    gl.uniform2fv(u('uMatSpan'), pad(MATERIAL_RAMPS_MAX * 2, material.ramps.flatMap((r) => [r.fromM, r.toM])));
    gl.uniform3fv(u('uMatColour'), pad(MATERIAL_RAMPS_MAX * 3, material.ramps.flatMap((r) => [...r.colour])));
    gl.uniform4f(u('uMatSteep'), ...(material.steep?.colour ?? [0, 0, 0]), material.steep ? 1 : 0);
    gl.uniform4f(u('uMatSnow'), ...(material.snow?.colour ?? [0, 0, 0]), material.snow ? 1 : 0);
    gl.uniform2f(u('uMatSnowSpan'), material.snow?.fromM ?? 0, material.snow?.toM ?? 1);
    gl.uniform3f(u('uExt'), ...lit.extinction);
    gl.uniform3f(u('uTSun'), ...lit.key.direct);
    gl.uniform3f(u('uAmbient'), ...lit.key.ambient);
    gl.uniform1f(u('uGrade'), lit.grade);
    gl.uniform3f(u('uScotTint'), ...SCOTOPIC.tint);
    gl.uniform1f(u('uExposure'), lit.exposure);
    gl.uniform1fv(u('uCx'), lit.curve.x);
    gl.uniform1fv(u('uCy'), lit.curve.y);
    gl.uniform1fv(u('uCm'), lit.curve.m);
    gl.uniform2f(u('uInkGeometry'), lit.occludeLogD, look.creaseCos);
    gl.uniform3f(u('uInkKeep'), look.inkKeep.edge, look.inkKeep.occlude, look.inkKeep.crease);
    gl.uniform1f(u('uInkScale'), look.inkScale);
    gl.uniform2f(u('uRelief'), look.reliefWeight, look.reliefLight.mix);
    const fl = look.reliefLight;
    gl.uniform3f(
      u('uFixedLight'),
      Math.cos(fl.elevationDeg * RAD) * Math.cos(fl.azimuthDeg * RAD),
      Math.cos(fl.elevationDeg * RAD) * Math.sin(fl.azimuthDeg * RAD),
      Math.sin(fl.elevationDeg * RAD)
    );
    gl.uniform3f(u('uHazeTint'), ...look.hazeTint);
    gl.uniform2f(u('uDist'), look.nearWarm, look.contrastByDistance);
    gl.uniform2f(u('uGround'), look.groundNoise, look.cloudShadows);
    gl.uniform1f(u('uGroundRelief'), look.groundRelief);
    gl.uniform4f(u('uCel'), look.celBands, look.celSoftness, look.celAmbientAway, look.celAmbientEdge);
    gl.uniform1fv(u('uBandLevels'), celLevels(look.celBands, look.celBandLevels));
    gl.uniform2i(u('uSkySize'), SKY_LUT.w, SKY_LUT.h);
    floatTexture(gl, 2, lit.ringW, 1, sunColumns(view, lit.key));
    floatTexture(gl, 3, SKY_LUT.w, SKY_LUT.h, skyLut(sky, view, SKY_LUT.w, SKY_LUT.h));
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = debugInfo ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)) : 'unknown';
    return {
      get lost() {
        return lost;
      },
      scale,
      lightMs,
      renderer,
      release,
      light(bitmaps, tile, card) {
        const entry = manifest.tiles[tile]?.[card];
        if (!entry) throw new Error(`ridge: tile ${tile} holds no card ${card}`);
        if (lost || released) throw new Error('ridge: the lighting context is gone');
        const { surface, geometry } = bitmaps;
        const outW = Math.round(surface.width * scale);
        const outH = Math.round(surface.height * scale);
        glCanvas.width = outW;
        glCanvas.height = outH;
        gl.viewport(0, 0, outW, outH);
        const surfaceTex = bitmapTexture(gl, 0, surface, gl.LINEAR); // only its alpha is filtered by the sampler; the rest is fetched by hand
        const geoTex = bitmapTexture(gl, 1, geometry, gl.NEAREST); // its taps are fetched by hand
        gl.uniform2i(u('uSize'), surface.width, surface.height);
        gl.uniform1i(u('uTop'), entry.top);
        gl.uniform1i(u('uCol0'), tile * view.tileW - view.apron);
        gl.uniform2f(
          u('uCard'),
          1 + look.cardToneStep * (card - (manifest.cards.length - 1) / 2),
          look.cardGradient
        );
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        const t0 = performance.now();
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.finish(); // a browser may copy canvas to canvas on the GPU without waiting: the time the probe reports is the draw done, not queued
        const canvas = document.createElement('canvas');
        canvas.width = litW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('ridge: no 2D context for a lit tile');
        // The file's columns apron - 1 .. apron + tileW (inclusive): the interior and one overlap column each side, at whole output pixels (a fractional scale
        // lands the crop at most half a pixel off, the same for every tile, and the overlap column covers the join).
        const x0 = Math.min(Math.round((view.apron - 1) * scale), Math.max(0, outW - litW));
        ctx.drawImage(glCanvas, x0, 0, litW, outH, 0, 0, litW, outH);
        lightMs.push(performance.now() - t0);
        if (lightMs.length > LIGHT_MS_KEPT) lightMs.shift();
        gl.deleteTexture(surfaceTex);
        gl.deleteTexture(geoTex);
        return canvas;
      },
    };
  } catch (e) {
    release();
    throw e;
  }
}
