import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  decodeHeight,
  decodeLogD,
  decodeNormal,
  decodeSurfaceB,
  classShare,
  DEFAULT_LOOK,
  DIST_BITS,
  PHYSICAL_LOOK,
  celShade,
  celLevels,
  FRAGMENT,
  createLighter,
  lightingOf,
  ringAzimuth,
  skyLut,
  SKY_LUT,
  sunColumns,
  sunInColumn,
  materialAlbedo,
  groundOctaveWeights,
  GROUND_LACUNARITY,
  GROUND_WAVELENGTH_M,
  LATTICE_OFFSET,
  RELIEF_OCTAVE_FIRST,
  RELIEF_WAVELENGTH_MAX_M,
  reliefOctaveWeights,
  GROUND_OCTAVES_MAX,
} from './lightCards';
import type { Material } from './manifest';
import type { RidgeLook } from './lightCards';
import { parseManifest } from './manifest';
import { wireManifest } from './manifest.fixture';
import type { PhysicalSky } from './physicalSky';
import { ACES_FIT, ACES_IN, ACES_OUT, BLACK_LIFT, makeCurve } from './toneMap';

const manifest = parseManifest(wireManifest(), '/d/');
const RAD = Math.PI / 180;
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** A display curve that is the straight line from the black lift to white: a fixture, the cards only need some curve to carry. */
const FLAT_CURVE = makeCurve(
  [0, 0.25, 0.5, 0.75, 1],
  [0, 0.25, 0.5, 0.75, 1].map((v) => BLACK_LIFT + (1 - BLACK_LIFT) * v)
);

describe("the sun in a column's frame", () => {
  it.each([5, 30, 60, 89])(
    'at elevation %i it lights an up-facing normal by sin e and a normal facing it by 1',
    (e) => {
      const s = sunInColumn({ azimuth: 130, elevation: e }, 130);
      expect(dot([0, 0, 1], s)).toBeCloseTo(Math.sin(e * RAD), 12);
      expect(dot([Math.cos(e * RAD), 0, Math.sin(e * RAD)], s)).toBeCloseTo(1, 12);
      expect(Math.hypot(...s)).toBeCloseTo(1, 12);
    }
  );

  it('turns with the column: a sun 90 degrees clockwise of the ray lights the across axis, one behind lights the back', () => {
    const across = sunInColumn({ azimuth: 100, elevation: 0 }, 10);
    expect(across[0]).toBeCloseTo(0, 12);
    expect(across[1]).toBeCloseTo(1, 12);
    expect(sunInColumn({ azimuth: 190, elevation: 0 }, 10)[0]).toBeCloseTo(-1, 12);
    expect(sunInColumn({ azimuth: 10, elevation: 0 }, 100)[1]).toBeCloseTo(-1, 12);
  });

  it('is computed for every column of the ring, from its own absolute azimuth', () => {
    const view = manifest.view;
    const cols = sunColumns(view, { azimuth: 214, elevation: 20 });
    expect(cols).toHaveLength(view.ringW * 4);
    const at = (x: number) => Array.from(cols.slice(x * 4, x * 4 + 3));
    const sunCol = Math.floor((214 / 360) * view.ringW);
    expect(ringAzimuth(sunCol, view.ringW)).toBeCloseTo(214, 1);
    expect(at(sunCol)[0]).toBeCloseTo(Math.cos(20 * RAD), 3); // the column that looks at the sun's azimuth
    expect(at(sunCol - 1000)[1]).toBeGreaterThan(0.1); // the sun is to the right of columns before it, and to the left of those after
    expect(at(sunCol + 1000)[1]).toBeLessThan(-0.1);
    // Every column is a unit vector, the first column of the ring looks north and the last looks just west of it.
    for (let x = 0; x < view.ringW; x += 400) expect(Math.hypot(...at(x))).toBeCloseTo(1, 5);
    expect(ringAzimuth(0, view.ringW)).toBeCloseTo(0.028125, 6);
    expect(ringAzimuth(view.ringW - 1, view.ringW)).toBeCloseTo(360 - 0.028125, 6);
  });
});

describe('the decoded surface and geometry', () => {
  it('reads a normal as the unit vector along the ray, across it and up; a wall texel holds the face up', () => {
    const flat = decodeNormal(128, 128);
    expect(flat[2]).toBeGreaterThan(0.99);
    expect(Math.hypot(...flat)).toBeCloseTo(1, 4);
    const r8 = Math.round(((Math.sqrt(0.998) + 1) / 2) * 255);
    expect(Math.hypot(...decodeNormal(r8, 128))).toBeCloseTo(1, 1);
  });

  it('decodes the log-distance as export.py encode_geometry writes it: within half a step (span / (2^DIST_BITS - 1)) at 1 m, 3.9 m, 500 m and 50 km', () => {
    expect(DIST_BITS).toBe(11);
    const e = { logDMin: 0, logDMax: Math.log(1e5) };
    const step = (e.logDMax - e.logDMin) / (2 ** DIST_BITS - 1);
    // (B, A) pinned from export.encode_geometry (the module run on Yggdrasil, logDMax ln 100 km).
    const pinned: [number, number, number][] = [
      [1, 0, 128],
      [3.9, 1, 242],
      [500, 8, 209],
      [50000, 15, 132],
    ];
    pinned.forEach(([d, b, a]) => expect(Math.abs(decodeLogD(b, a, e) - Math.log(d)), `${d} m`).toBeLessThanOrEqual(step / 2 + 1e-9));
    expect(decodeLogD(0, 128, e)).toBe(0);
    expect(decodeLogD(15, 255, e)).toBeCloseTo(e.logDMax, 12);
  });

  it('decodes the height as export.py encode_surface writes it: 16 bits, red high, across the encoding range', () => {
    const e = { hMinM: 726.2, hMaxM: 2701.4 };
    // (R, G) pinned from export.encode_surface.
    const pinned: [number, number, number][] = [
      [726.2, 0, 0],
      [1000, 35, 124],
      [1850.5, 145, 183],
      [2701.4, 255, 255],
    ];
    pinned.forEach(([h, r, g]) => expect(Math.abs(decodeHeight(r, g, e) - h), `${h} m`).toBeLessThanOrEqual((e.hMaxM - e.hMinM) / 65535 / 2 + 1e-9));
  });
});

describe('materialAlbedo', () => {
  const places = JSON.parse(readFileSync(join(process.cwd(), 'scripts/ridge-bake/places.json'), 'utf8')).materials as Record<string, any>;
  const material = (name: string): Material => {
    const m = places[name];
    return {
      base: m.base,
      ramps: m.ramps.map((r: any) => ({ fromM: r.from_m, toM: r.to_m, colour: r.colour })),
      steep: m.steep,
      snow: m.snow && { fromM: m.snow.from_m, toM: m.snow.to_m, colour: m.snow.colour },
    };
  };
  // [h, n_up, r, g, b] pinned from ridge.albedo (scripts/ridge-bake/ridge.py, run on Yggdrasil over the places.json materials).
  const oracle: Record<string, number[][]> = {
    alpine: [
      [100, 1, 0.36, 0.44, 0.26],
      [500, 1, 0.294666666667, 0.379333333333, 0.232],
      [1000, 0.8, 0.35, 0.3776, 0.3092],
      [1650, 1, 0.345, 0.375, 0.305],
      [1650, 0.5, 0.47, 0.44, 0.41],
      [2100, 0.9, 0.7, 0.695, 0.69],
      [2100, 0.6, 0.508333333333, 0.4825, 0.456666666667],
      [2400, 0.2, 0.47, 0.44, 0.41],
      [2400, 1, 0.93, 0.95, 0.97],
    ],
    canyon: [
      [900, 1, 0.62, 0.52, 0.4],
      [1040, 1, 0.585, 0.41, 0.3],
      [1225, 1, 0.635, 0.34, 0.21],
      [1325, 0.5, 0.585, 0.355, 0.235],
      [1380, 1, 0.45, 0.33, 0.25],
      [2060, 1, 0.685, 0.5, 0.38],
      [2065, 0.3, 0.7675, 0.63, 0.48],
      [2350, 1, 0.51, 0.53, 0.41],
      [2600, 1, 0.3, 0.38, 0.24],
    ],
  };
  it.each(Object.keys(oracle))('equals ridge.albedo on the pinned samples of the %s material', (name) => {
    oracle[name].forEach(([h, n, ...want]) => {
      const got = materialAlbedo(h, n, material(name));
      want.forEach((w, i) => expect(got[i], `${name} h ${h} n ${n} channel ${i}`).toBeCloseTo(w, 9));
    });
  });

  it('widens an edge by the pixel: a ramp narrower than the pixel is a soft line, not a missing band', () => {
    const m = material('canyon'); // the 2050-2070 m band is 20 m wide
    const sharp = materialAlbedo(2055, 1, m);
    expect(materialAlbedo(2055, 1, m, { h: 50, n: 0 })).not.toEqual(sharp);
    expect(materialAlbedo(2055, 1, m, { h: 0, n: 0 })).toEqual(sharp);
    // Far from the band the widening changes nothing.
    expect(materialAlbedo(900, 1, m, { h: 50, n: 0 })).toEqual(materialAlbedo(900, 1, m));
  });

  it('the shader holds the same formula: the material, its edge widened by half the derivative, a wall as n_up 1', () => {
    expect(FRAGMENT).toContain('vec3 material(float h, float nUp, float ah, float an)');
    expect(FRAGMENT).toContain('matEdge(-nUp, -0.93, -0.68, an)');
    expect(FRAGMENT).toContain('matEdge(nUp, 0.55, 0.85, an)');
    expect(FRAGMENT).toContain('toLinear(material(k.h, k.n.z, 0.5 * fwh, 0.5 * fwn))');
    expect(FRAGMENT).toContain('uniform vec2 uMatSpan[12];');
    expect(FRAGMENT).toContain('const float DIST_MAX = 2047.0;');
  });

  it('the shader keeps no wall code and no 8-bit distance: walls are surface.B, the distance is B and A', () => {
    expect(FRAGMENT).not.toContain('WALL_' + 'RT2');
    expect(FRAGMENT).not.toContain('uColour');
    expect(FRAGMENT).not.toContain('g.b * uLogD.y');
    expect(FRAGMENT).toContain('gWall[k] = code >= 128 ? 1.0 : 0.0;');
  });
});

describe('the lighting inputs', () => {
  const atm = (sinLog: number[] = []) => ({
    observerKm: 0.183,
    mieScale: 1,
    transmittanceToSpace: (mu: number, out: number[]) => {
      sinLog.push(mu);
      out[0] = 0.9 * mu;
      out[1] = 0.8 * mu;
      out[2] = 0.7 * mu;
    },
    irradiance: { direct: [0, 0, 0], ambient: [0.1, 0.2, 0.3] },
    radiance: vi.fn((vz: number, cosSun: number, out: number[]) => {
      out[0] = vz;
      out[1] = cosSun;
      out[2] = 1;
    }),
  });
  const sky = (elevation: number, a = atm()): PhysicalSky =>
    ({
      sun: { azimuth: 214, elevation },
      atm: a,
      fit: { display: { exposure: 12, curve: FLAT_CURVE } },
      view: manifest.view,
    } as unknown as PhysicalSky);

  it("takes the display of the sky's own fit, so terrain and sky share one exposure", () => {
    const l = lightingOf(manifest, sky(30));
    expect([l.exposure, l.curve]).toEqual([12, FLAT_CURVE]);
    [0.1, 0.2, 0.3].forEach((a, i) => expect(l.key.ambient[i]).toBeCloseTo(a, 6)); // plus the airglow's
    expect(l.logDMin).toBe(4.6);
    expect(l.logDSpan).toBeCloseTo(11.5 - 4.6, 12);
    expect([l.hMinM, l.hSpanM]).toEqual([100, 2000]);
  });

  it("gives the ground the sun's transmittance at its elevation, and none with the sun below the atmosphere's cut-off", () => {
    const l = lightingOf(manifest, sky(30));
    expect(l.key.direct[0]).toBeCloseTo(0.9 * Math.sin(30 * RAD), 12);
    expect(l.key.direct[2]).toBeCloseTo(0.7 * Math.sin(30 * RAD), 12);
    expect(lightingOf(manifest, sky(DEFAULT_LOOK.sunCutoffDeg - 1)).key.direct).toEqual([0, 0, 0]);
    expect(
      lightingOf(manifest, sky(DEFAULT_LOOK.sunCutoffDeg + 0.5)).key.direct[0]
    ).toBeGreaterThanOrEqual(0);
  });

  it("takes the haze's extinction from the atmosphere at the observer: more aerosol, more extinction", () => {
    const clear = lightingOf(manifest, sky(30, { ...atm(), mieScale: 1 }));
    const hazy = lightingOf(manifest, sky(30, { ...atm(), mieScale: 4 }));
    expect(clear.extinction.every((e) => e > 0)).toBe(true);
    hazy.extinction.forEach((e, k) => expect(e).toBeGreaterThan(clear.extinction[k]));
  });

  it("builds the haze lookup from the view direction of each texel, the horizon's below it", () => {
    const a = atm();
    const lut = skyLut(sky(30, a), manifest.view, SKY_LUT.w, SKY_LUT.h);
    expect(lut).toHaveLength(SKY_LUT.w * SKY_LUT.h * 4);
    const texel = (i: number, j: number) =>
      Array.from(lut.slice((j * SKY_LUT.w + i) * 4, (j * SKY_LUT.w + i) * 4 + 3));
    const { horizonRow, planeH, pxPerDegV } = manifest.view;
    const rowAt = (j: number) => ((j + 0.5) / SKY_LUT.h) * planeH;
    // A row above the horizon asks the sky for the sine of its elevation; a row below it asks for the horizon.
    const above = Math.floor((horizonRow / planeH) * SKY_LUT.h) - 6;
    expect(texel(0, above)[0]).toBeCloseTo(
      Math.sin(((horizonRow - rowAt(above)) / pxPerDegV) * RAD),
      7 // the airglow floor adds a few 1e-9
    );
    expect(texel(0, SKY_LUT.h - 1)[0]).toBeCloseTo(0, 7);
    // The sun lies at 214 degrees: the cosine from the sun is 1 at its column and falls round the ring. The table spans the ring, so 320 columns.
    expect(SKY_LUT.w).toBe(320);
    const sunI = Math.floor((214 / 360) * SKY_LUT.w);
    const mid = texel(sunI, above)[1];
    expect(mid).toBeGreaterThan(0.999);
    expect(texel(0, above)[1]).toBeLessThan(mid);
    expect(texel(sunI + 160, above)[1]).toBeLessThan(-0.9);
  });
});

describe('the ring in the shader', () => {
  it('reads the sun and the sky by the column of the ring, not of the file, and wraps at the ends', () => {
    expect(FRAGMENT).toContain('int col = ((uCol0 + int(floor(u.x))) % uRingW + uRingW) % uRingW;');
    expect(FRAGMENT).toContain('texelFetch(uSun, ivec2(col, 0), 0)');
    expect(FRAGMENT).toContain('float ringX = float(uCol0) + u.x;');
    expect(FRAGMENT).toContain('(int(b.x) % w + w) % w'); // the sky table wraps in azimuth
  });
  it('gives the ground noise the ground point, so it is the same at ring column 0 and column 6400', () => {
    // The noise coordinate is dist x (sin psi, cos psi) with psi from the wrapped column: sin and cos of 0 and of a whole turn are one point.
    expect(FRAGMENT).toContain('vec2 world = vec2(sin(psi), cos(psi)) * dist;');
    expect(FRAGMENT).toContain('float psi = ringX / float(uRingW) * 2.0 * PI;');
    expect(FRAGMENT).not.toContain("uRadPerPx");
    const at = (col: number, w: number) => {
      const psi = (col + 0.5) / w * 2 * Math.PI; // the shader takes psi from the unwrapped ring position, sin and cos wrap by themselves
      return [Math.sin(psi), Math.cos(psi)];
    };
    expect(at(6400, 6400)[0]).toBeCloseTo(at(0, 6400)[0], 12);
    expect(at(6400, 6400)[1]).toBeCloseTo(at(0, 6400)[1], 12);
  });
});

describe('the display of the shader', () => {
  const g = (n: number) => (Number.isInteger(n) ? `${n}.0` : String(n));
  it("writes toneMap.ts's ACES matrices and fit into the source", () => {
    ACES_IN.forEach((row, i) =>
      expect(FRAGMENT).toContain(`const vec3 IN_R${i} = vec3(${row.map(g).join(', ')});`)
    );
    ACES_OUT.forEach((row, i) =>
      expect(FRAGMENT).toContain(`const vec3 OUT_R${i} = vec3(${row.map(g).join(', ')});`)
    );
    expect(FRAGMENT).toContain(`vec3(${g(ACES_FIT[0])}, ${g(ACES_FIT[1])}, 0.0)`);
    expect(FRAGMENT).toContain(`vec3(${g(ACES_FIT[2])}, ${g(ACES_FIT[3])}, ${g(ACES_FIT[4])})`);
  });
});

describe('the look reaches the shader', () => {
  // A recording WebGL2: every uniform call is kept by the name of its location, nothing is drawn.
  const run = (look?: Partial<RidgeLook>, tile = 0, scale = 1, occludeLogD?: number) => {
    const uniforms: Record<string, number[]> = {};
    const crops: number[][] = [];
    const gl = new Proxy(
      {
        getUniformLocation: (_p: unknown, name: string) => name,
        drawImage: (...a: unknown[]) => crops.push(a.slice(1) as number[]),
        getShaderParameter: () => true,
        getProgramParameter: () => true,
        getExtension: () => null,
      } as Record<string, unknown>,
      {
        get: (t, k: string) =>
          k in t
            ? t[k]
            : k.startsWith('uniform')
            ? (name: string, ...v: number[]) => {
                uniforms[name] = v;
              }
            : () => ({}),
      }
    );
    const el = { width: 0, height: 0, getContext: () => gl };
    vi.stubGlobal('document', { createElement: () => el });
    const bmp = { width: 1604, height: 7, close: () => undefined } as unknown as ImageBitmap;
    const sky = {
      sun: { azimuth: 214, elevation: 30 },
      atm: {
        observerKm: 0.183,
        mieScale: 1,
        transmittanceToSpace: (_m: number, o: number[]) => o.fill(1),
        irradiance: { direct: [0, 0, 0], ambient: [0.1, 0.2, 0.3] },
        radiance: (_a: number, _b: number, o: number[]) => o.fill(0),
      },
      fit: { display: { exposure: 1, curve: FLAT_CURVE } },
      view: manifest.view,
    } as unknown as PhysicalSky;
    const one = { ...manifest, encoding: { ...manifest.encoding, ...(occludeLogD && { occludeLogD }) }, cards: manifest.cards.slice(0, 1) };
    let canvas: { width: number; height: number } | undefined;
    let lighterOut: ReturnType<typeof createLighter> | undefined;
    try {
      const lighter = createLighter(one, sky, look && { ...DEFAULT_LOOK, ...look }, scale);
      lighterOut = lighter;
      canvas = lighter.light({ surface: bmp, geometry: bmp }, tile, 0) as unknown as typeof canvas;
    } finally {
      vi.unstubAllGlobals();
    }
    return Object.assign(uniforms, { crops, canvas, lighter: lighterOut as ReturnType<typeof createLighter> });
  };

  it('lights a tile from its own columns: the ring column of the file, the band, and the interior with one overlap column each side', () => {
    const u = run(undefined, 3);
    const { view } = manifest;
    expect(u.uCol0).toEqual([3 * view.tileW - view.apron]); // tile 3 of 4: the file starts two columns before its first
    expect(u.uRingW).toEqual([view.ringW]);
    expect(u.uTop).toEqual([manifest.tiles[3][0]!.top]);
    expect(u.uSkySize).toEqual([320, 64]);
    // The file holds tileW + 2 apron columns; the canvas keeps columns apron - 1 .. apron + tileW: the interior and one column each side.
    expect(u.crops).toEqual([[view.apron - 1, 0, view.tileW + 2, 7, 0, 0, view.tileW + 2, 7]]);
    expect(u.canvas).toMatchObject({ width: view.tileW + 2, height: 7 });
    expect(u.uScale).toEqual([1]);
  });

  it.each([1, 1.5, 2.5])('lights at scale %s: the GL canvas and the lit canvas are the file and the tile at that many pixels a texel, uScale is set', (S) => {
    const u = run(undefined, 0, S);
    const { view } = manifest;
    const litW = Math.round((view.tileW + 2) * S);
    const h = Math.round(7 * S);
    expect(u.uScale).toEqual([S]);
    expect(u.canvas).toMatchObject({ width: litW, height: h });
    // The crop starts at file column apron - 1, at whole output pixels, and is the canvas 1:1.
    expect(u.crops).toEqual([[Math.round((view.apron - 1) * S), 0, litW, h, 0, 0, litW, h]]);
  });

  it('keeps the light times of the cards it lit, for the probe, and the renderer it lit on', () => {
    const { lighter } = run(undefined, 0, 2);
    expect(lighter.scale).toBe(2);
    expect(lighter.lightMs).toHaveLength(1);
    expect(lighter.lightMs[0]).toBeGreaterThanOrEqual(0);
    expect(lighter.renderer).toBe('unknown'); // the recording context exposes no WEBGL_debug_renderer_info
  });

  it('throws without WebGL2: the caller makes the sky alone', () => {
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) });
    expect(() => createLighter(manifest, {} as PhysicalSky)).toThrow(/WebGL2/);
    vi.unstubAllGlobals();
  });

  it('uploads the place material and the height range from the manifest, straight sRGB, the ramps padded to the size of the shader arrays', () => {
    const u = run();
    expect(u.uHeight).toEqual([100, 2000]);
    expect(u.uMatBase).toEqual([0.36, 0.44, 0.26]);
    expect(u.uMatN).toEqual([1]);
    expect((u.uMatSpan as unknown as number[][])[0]).toEqual([150, 900, ...Array(22).fill(0)]);
    expect((u.uMatColour as unknown as number[][])[0].slice(0, 3)).toEqual([0.22, 0.31, 0.2]);
    expect((u.uMatColour as unknown as number[][])[0]).toHaveLength(36);
    expect(u.uMatSteep).toEqual([0.47, 0.44, 0.41, 1]);
    expect(u.uMatSnow).toEqual([0.93, 0.95, 0.97, 1]);
    expect(u.uMatSnowSpan).toEqual([1900, 2300]);
  });

  it('defaults to DEFAULT_LOOK', () => {
    const u = run();
    expect(u.uInkKeep).toEqual([0.45, 0.55, 0.8]);
    expect(u.uInkGeometry).toEqual([0.35, 0.85]);
  });

  it('takes the class threshold from the manifest, not from the look', () => {
    expect(run(undefined, 0, 1, 0.5).uInkGeometry).toEqual([0.5, 0.85]);
    expect('occludeLogD' in DEFAULT_LOOK).toBe(false);
    expect('occludeLogD' in PHYSICAL_LOOK).toBe(false);
  });

  it('carries an ink override to the uniforms: edge keep 1 removes edge ink', () => {
    const u = run({ inkKeep: { edge: 1, occlude: 0.55, crease: 0.8 } });
    expect(u.uInkKeep[0]).toBe(1);
  });

  it('carries the art-pass axes: relief, fixed light, tint, tone, ink scale, noise', () => {
    const u = run({
      reliefWeight: 0.15,
      reliefLight: { mix: 1, azimuthDeg: 0, elevationDeg: 90 },
      hazeTint: [0, 0.1, 0.3],
      nearWarm: 0.5,
      contrastByDistance: 1.5,
      cardToneStep: 0.2,
      cardGradient: 0.3,
      inkScale: 0,
      groundNoise: 0.4,
      groundRelief: 0.2,
      cloudShadows: 0.6,
    });
    expect(u.uRelief).toEqual([0.15, 1]);
    expect(u.uFixedLight[2]).toBeCloseTo(1, 12); // a light straight up
    expect(u.uHazeTint).toEqual([0, 0.1, 0.3]);
    expect(u.uDist).toEqual([0.5, 1.5]);
    expect(u.uCard).toEqual([1, 0.3]); // a single card sits at the centre of the tone steps
    expect(u.uInkScale).toEqual([0]);
    expect(u.uGround).toEqual([0.4, 0.6]);
    expect(u.uGroundRelief).toEqual([0.2]);
  });

  it('scales the haze optical depth and the ambient light, and moves the sun cut-off', () => {
    const base = run();
    const look = run({ hazeScale: 2 * DEFAULT_LOOK.hazeScale, ambientScale: 0.5 });
    look.uExt.forEach((e, k) => expect(e).toBeCloseTo(2 * base.uExt[k], 12));
    expect(look.uAmbient[2]).toBeCloseTo(0.15, 6); // plus the airglow's ambient
    expect(
      lightingOf(manifest, sky30(), { ...DEFAULT_LOOK, sunCutoffDeg: 45 }).key.direct
    ).toEqual([0, 0, 0]);
  });
});

function sky30(): PhysicalSky {
  return {
    sun: { azimuth: 214, elevation: 30 },
    atm: {
      observerKm: 0.183,
      mieScale: 1,
      transmittanceToSpace: (_m: number, o: number[]) => o.fill(1),
      irradiance: { direct: [0, 0, 0], ambient: [0, 0, 0] },
    },
    fit: { display: { exposure: 1, curve: FLAT_CURVE } },
  } as unknown as PhysicalSky;
}

describe('night key light', () => {
  const atmOf = (ambient: [number, number, number]) => ({
    observerKm: 0.183,
    mieScale: 1,
    transmittanceToSpace: (_m: number, o: number[]) => o.fill(1),
    irradiance: { direct: [0, 0, 0], ambient },
    radiance: (_a: number, _b: number, o: number[]) => o.fill(0),
  });
  const night = (moonEl: number | undefined, state = 'night') =>
    lightingOf(manifest, {
      state,
      sun: { azimuth: 0, elevation: -30 },
      moon: { azimuth: 150, elevation: moonEl ?? -20 },
      night:
        moonEl === undefined
          ? {}
          : { moon: { azimuth: 150, elevation: moonEl, ratio: 2.5e-6, atm: atmOf([0.4, 0.5, 0.8]) } },
      atm: atmOf([0.001, 0.001, 0.002]),
      fit: { display: { exposure: 1, curve: FLAT_CURVE } },
      view: manifest.view,
    } as unknown as PhysicalSky);

  it('is the moon at night: its direction, its irradiance ratio times the transmittance, its ambient scaled by the ratio', () => {
    const l = night(40);
    expect([l.key.azimuth, l.key.elevation]).toEqual([150, 40]);
    expect(l.key.direct[0]).toBeCloseTo(2.5e-6, 12);
    expect(l.key.ambient[2]).toBeGreaterThan(0.002);
    expect(l.key.ambient[2]).toBeCloseTo(0.002 + 0.8 * 2.5e-6, 4);
  });
  it('has no direct light with the moon down, and keeps the ambient (twilight and airglow)', () => {
    const l = night(undefined);
    expect(l.key.direct).toEqual([0, 0, 0]);
    expect(l.key.ambient.every((a) => a > 0)).toBe(true);
  });
  it('fades the moon out over the horizon', () => {
    expect(night(-0.5).key.direct[0]).toBe(0);
    expect(night(0.5).key.direct[0]).toBeGreaterThan(0);
    expect(night(0.5).key.direct[0]).toBeLessThan(night(5).key.direct[0]);
  });
  it('the sun lights the other states', () => {
    const l = lightingOf(manifest, sky30());
    expect(l.key.elevation).toBe(30);
  });
});

describe('cel shading', () => {
  const sweep = (bands: number, softness: number, levels?: number[]) => {
    const out = new Set<number>();
    for (let i = -20; i <= 100; i += 1) {
      const x = i / 100;
      // away from the band edges (i / bands), where a softened edge is between two levels
      if (Array.from({ length: bands }, (_, k) => k / bands).some((e) => e > 0 && Math.abs(x - e) <= softness / 2 + 1e-9)) continue;
      out.add(Math.round(celShade(x, bands, softness, levels) * 1e9));
    }
    return out;
  };
  it.each([1, 2, 3, 4, 6])('quantizes a normal sweep to exactly %i levels away from the edges', (n) => {
    expect(sweep(n, 0.05).size).toBe(n);
    expect(sweep(n, 0).size).toBe(n);
  });
  it('is monotone in n.s, from the lowest level to the highest, and softens an edge without a jump', () => {
    let prev = -1;
    let maxStep = 0;
    for (let i = -20; i <= 100; i += 1) {
      const v = celShade(i / 100, 3, 0.1);
      expect(v).toBeGreaterThanOrEqual(prev - 1e-12);
      if (prev >= 0) maxStep = Math.max(maxStep, v - prev);
      prev = v;
    }
    expect(maxStep).toBeLessThan(0.3);
    expect(celShade(-0.5, 3, 0)).toBe(0);
    expect(celShade(1, 3, 0)).toBe(1);
  });
  it('takes the band levels it is given', () => {
    expect(celLevels(3, [0.2, 0.5, 0.9]).slice(0, 3)).toEqual([0.2, 0.5, 0.9]);
    expect(celShade(0.9, 3, 0, [0.2, 0.5, 0.9])).toBe(0.9);
    expect(celShade(-1, 3, 0, [0.2, 0.5, 0.9])).toBe(0.2);
  });
  it('is on in the default look and off in the physical one; the shader carries the ramp', () => {
    expect(DEFAULT_LOOK.celBands).toBeGreaterThan(0);
    expect(PHYSICAL_LOOK.celBands).toBe(0);
    expect(FRAGMENT).toContain('float cel(float x)');
    expect(FRAGMENT).toContain('uBandLevels[6]');
  });
  it('widens every band edge, and the ambient step, to at least one output pixel by the screen derivative', () => {
    expect(FRAGMENT).toContain('float w = max(uCel.y * 0.5, 0.5 * fwidth(x));');
    expect(FRAGMENT).toContain('float w = max(uCel.y * 0.5, 0.5 * fwidth(n.z));');
    expect(FRAGMENT).toContain('smoothstep(uCel.w - w, uCel.w + w + 1e-4, n.z)');
  });
});

describe('the card sampled per output pixel', () => {
  it('addresses the card by the output pixel centre in file texels, y flipped, and lights nothing from the own texel of the fragment', () => {
    expect(FRAGMENT).toContain('uniform float uScale;');
    expect(FRAGMENT).toContain('vec2 u = vec2(gl_FragCoord.x / uScale, float(uSize.y) - gl_FragCoord.y / uScale);');
    expect(FRAGMENT).not.toContain('ivec2(int(gl_FragCoord.x)');
  });
  it('filters the normal, the height and the log-distance by cubic B-spline weights over the 4x4 taps of a class, and the wall bilinear', () => {
    expect(FRAGMENT).toContain('vec4 bspline(float f)');
    expect(FRAGMENT).toContain('float w = gWx[i] * gWy[j];');
    expect(FRAGMENT).toContain('if (gA[k] <= 0.0 || frontTap(k) != front) continue;'); // alpha-0 and other-class taps weigh nothing
    expect(FRAGMENT).not.toContain('if (gWall[k] < 0.5) {'); // a wall texel's normal is the face up: the normal filter has no wall mask
    expect(FRAGMENT).toContain('sh += w * gH[k];'); // the height is filtered like the distance
    expect(FRAGMENT).toContain('normalize(nSum)'); // the normalised average of unit normals
    expect(FRAGMENT).not.toContain('toLinear(gC[k])'); // no tap holds a colour
    expect(FRAGMENT).toContain('float a = texture(uSurface, u / vec2(uSize)).a;'); // alpha is the sampler's bilinear, never B-spline filtered
  });
  it('splits an occlusion edge into classes by the 2x2 footprint and cuts between them one output pixel wide', () => {
    expect(FRAGMENT).toContain('return gD[k] - gRef <= uInkGeometry.x;');
    expect(FRAGMENT).toContain('t = smoothstep(0.5 - fm, 0.5 + fm, m);');
    expect(FRAGMENT).toContain('float fm = max(0.5 * mFw, 1e-4);');
  });
  it('reads every screen derivative before the first branch that differs between pixels, the transparent return included', () => {
    const derivatives = FRAGMENT.indexOf('float mFw = fwidth(m);');
    expect(derivatives).toBeGreaterThan(0);
    expect(FRAGMENT.indexOf('if (a <= 0.0) {')).toBeGreaterThan(derivatives);
    const afterReturn = FRAGMENT.slice(FRAGMENT.indexOf('if (a <= 0.0) {'));
    expect(afterReturn).not.toMatch(/fwidth\(|dFdx\(|dFdy\(/);
  });
  it('draws ink from the filtered fields per output pixel: the edge of the alpha, the front side of the class split, the crease of the normal, none of them from a neighbour texel', () => {
    expect(FRAGMENT).toContain('float de = (a - 0.5) / max(length(dA), 1e-6);');
    expect(FRAGMENT).toContain('float dm = (m - 0.5) / max(length(dM), 1e-6);');
    expect(FRAGMENT).toContain('float thr = sqrt(2.0 * (1.0 - uInkGeometry.y));');
    expect(FRAGMENT).toContain('float band(float d, float px)');
    expect(FRAGMENT).not.toContain('for (int k = 0; k < 4; k++)');
    expect(FRAGMENT).not.toContain('ivec2 dirs');
    expect(FRAGMENT).not.toContain('Geo geoAt');
  });
});

describe('the class share from the bake', () => {
  // The oracle written by scripts/ridge-bake/tests/edge_share_fixture.py from the real baker: crest columns 0..23 (the crest climbs 0.3 rows a column), column 24 wholly front, column 25 wholly back.
  const fx = JSON.parse(readFileSync(join(process.cwd(), 'src', 'app', 'features', 'scene', 'ridge', 'edgeShare.fixture.json'), 'utf8')) as {
    encoding: { log_d_min: number; log_d_max: number; occlude_log_d: number };
    columns: number;
    crest_columns: number;
    front_column: number;
    back_column: number;
    rows: number;
    surface_b: number[][];
    surface_a: number[][];
    geometry_b: number[][];
    geometry_a: number[][];
    edge_row: number[];
  };
  const enc = { logDMin: fx.encoding.log_d_min, logDMax: fx.encoding.log_d_max };
  const tap = (c: number, r: number, binary: boolean): { alpha: number; logD: number; share: number } => {
    const rr = Math.min(Math.max(r, 0), fx.rows - 1);
    return {
      alpha: fx.surface_a[rr][c] / 255,
      logD: decodeLogD(fx.geometry_b[rr][c], fx.geometry_a[rr][c], enc),
      share: binary ? 1 : decodeSurfaceB(fx.surface_b[rr][c]).share,
    };
  };
  /** The shader's m at the file point (x, y), texel centres at k + 0.5. */
  const m = (x: number, y: number, binary = false): number => {
    const qx = x - 0.5;
    const qy = y - 0.5;
    const i = Math.floor(qx);
    const j = Math.floor(qy);
    const taps = [tap(i, j, binary), tap(i + 1, j, binary), tap(i, j + 1, binary), tap(i + 1, j + 1, binary)];
    return classShare(taps, qx - i, qy - j, fx.encoding.occlude_log_d);
  };
  /** The row coordinate where m crosses 0.5 going up the column centre from well inside the front (front is below the crest, larger y). */
  const contour = (c: number, binary: boolean): number => {
    for (let y = Math.floor(fx.edge_row[c]) + 3; y > 1; y -= 0.001) {
      if (m(c + 0.5, y, binary) < 0.5) return y;
    }
    return NaN;
  };

  it('decodes surface B: bit 7 the wall, the low 7 bits the share (0 no edge, else 1 + round(15 share))', () => {
    expect(decodeSurfaceB(0)).toEqual({ wall: false, share: 1 });
    expect(decodeSurfaceB(128)).toEqual({ wall: true, share: 1 });
    expect(decodeSurfaceB(1)).toEqual({ wall: false, share: 0 });
    expect(decodeSurfaceB(16)).toEqual({ wall: false, share: 1 });
    expect(decodeSurfaceB(129)).toEqual({ wall: true, share: 0 });
    expect(decodeSurfaceB(128 + 9)).toEqual({ wall: true, share: 8 / 15 });
  });

  it('puts the 0.5 contour of m within 0.12 texel of the true edge row in every crest column; with every share read as 1 (the binary m) a column is at least 0.35 texel off', () => {
    const errs = Array.from({ length: fx.crest_columns }, (_, c) => Math.abs(contour(c, false) - fx.edge_row[c]));
    const binary = Array.from({ length: fx.crest_columns }, (_, c) => Math.abs(contour(c, true) - fx.edge_row[c]));
    expect(Math.max(...errs), `per column: ${errs.map((e) => e.toFixed(2)).join(' ')}`).toBeLessThan(0.12);
    expect(Math.max(...binary)).toBeGreaterThanOrEqual(0.35);
  });

  it('reads a column wholly front as 1, and cuts between it and a column wholly back by the horizontal weight', () => {
    [6, 7.5, 9, 11].forEach((y) => {
      expect(m(fx.front_column + 0.5, y)).toBe(1);
      expect(m(fx.front_column + 1, y)).toBeCloseTo(0.5, 6);
      expect(m(fx.front_column + 1.25, y)).toBeCloseTo(0.25, 6);
    });
  });

  it('decodes in the shader as the pinned oracle does: B is the wall bit and the share code, a front tap adds its share, a back tap nothing', () => {
    expect(FRAGMENT).toContain('int code = int(round(c.b * 255.0));');
    expect(FRAGMENT).toContain('gWall[k] = code >= 128 ? 1.0 : 0.0;');
    expect(FRAGMENT).toContain('gShare[k] = (code & 127) == 0 ? 1.0 : float((code & 127) - 1) / 15.0;');
    expect(FRAGMENT).toContain('if (frontTap(k)) mFront += w * gShare[k];');
    expect(FRAGMENT).not.toContain('gWall[k] = c.b > 0.5');
    expect(FRAGMENT).toContain('float m = mAll > 1e-6 ? mFront / mAll : 1.0;');
  });
});

describe('the ground texture per output pixel', () => {
  it('weighs an octave out as its period shrinks to four pixels, and stops at the cap', () => {
    const L = (o: number) => 250 / 2.03 ** o;
    const w = groundOctaveWeights(0.001);
    expect(w).toHaveLength(GROUND_OCTAVES_MAX);
    expect(GROUND_OCTAVES_MAX).toBe(14);
    expect(w.every((x) => x === 1)).toBe(true); // a 1 mm pixel keeps all 14: the finest period, 25 mm, is 25 pixels
    expect(w[0]).toBe(1);
    // whole at L >= 4 fp, gone at L <= 2 fp, between them strictly inside (0, 1) and falling with the period
    [0.003, 0.05, 0.7, 4, 30, 110].forEach((fp) => {
      const ws = groundOctaveWeights(fp);
      ws.forEach((x, o) => {
        if (L(o) >= 4 * fp) expect(x).toBe(1);
        else expect(x).toBeGreaterThan(0);
        if (o > 0) expect(x).toBeLessThanOrEqual(ws[o - 1]);
      });
      if (ws.length < GROUND_OCTAVES_MAX) expect(L(ws.length)).toBeLessThanOrEqual(2 * fp);
    });
    // at a 30 m footprint only the first three octaves are live (the third at 60.7 m barely)
    const far = groundOctaveWeights(30);
    expect(far).toHaveLength(3);
    expect(far[0]).toBe(1);
    expect(far[1]).toBe(1);
    expect(far[2]).toBeGreaterThan(0);
    expect(far[2]).toBeLessThan(0.01);
    expect(groundOctaveWeights(1e9)).toHaveLength(0);
  });

  // JS ports of the shader's hash2, vnoise and gnoiseD (pinned to the shader by text below).
  const fract = (x: number) => x - Math.floor(x);
  const hash2 = (x: number, y: number) => {
    let px = fract(x * 123.34);
    let py = fract(y * 456.21);
    const d = px * (px + 45.32) + py * (py + 45.32);
    px += d;
    py += d;
    return fract(px * py);
  };
  const mod = (x: number, m: number) => x - m * Math.floor(x / m);
  const corners = (x: number, y: number, wrap: number) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const w = (v: number) => (wrap > 0 ? mod(v, wrap) : v);
    return { fx: x - ix, fy: y - iy, x0: w(ix), x1: w(ix + 1), y0: w(iy), y1: w(iy + 1) };
  };
  const vnoise = (x: number, y: number, wrap = 0): number => {
    const { fx, fy, x0, x1, y0, y1 } = corners(x, y, wrap);
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = hash2(x0, y0);
    const b = hash2(x1, y0);
    const c = hash2(x0, y1);
    const d = hash2(x1, y1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
  const gnoiseD = (x: number, y: number, wrap = 0): [number, number, number] => {
    const { fx, fy, x0, x1, y0, y1 } = corners(x, y, wrap);
    const fade = (f: number) => f * f * f * (f * (f * 6 - 15) + 10);
    const dfade = (f: number) => 30 * f * f * (f - 1) * (f - 1);
    const ux = fade(fx);
    const uy = fade(fy);
    const dux = dfade(fx);
    const duy = dfade(fy);
    const g = (cx: number, cy: number): [number, number] => {
      const h = 2 * Math.PI * hash2(cx, cy);
      return [Math.cos(h), Math.sin(h)];
    };
    const ga = g(x0, y0);
    const gb = g(x1, y0);
    const gc = g(x0, y1);
    const gd = g(x1, y1);
    const va = ga[0] * fx + ga[1] * fy;
    const vb = gb[0] * (fx - 1) + gb[1] * fy;
    const vc = gc[0] * fx + gc[1] * (fy - 1);
    const vd = gd[0] * (fx - 1) + gd[1] * (fy - 1);
    const k = va - vb - vc + vd;
    const gk = [ga[0] - gb[0] - gc[0] + gd[0], ga[1] - gb[1] - gc[1] + gd[1]];
    return [
      va + ux * (vb - va) + uy * (vc - va) + ux * uy * k,
      ga[0] + ux * (gb[0] - ga[0]) + uy * (gc[0] - ga[0]) + ux * uy * gk[0] + dux * (uy * k + vb - va),
      ga[1] + ux * (gb[1] - ga[1]) + uy * (gc[1] - ga[1]) + ux * uy * gk[1] + duy * (ux * k + vc - va),
    ];
  };

  it("takes gnoiseD's derivative to be the finite difference of its value", () => {
    expect(FRAGMENT).toContain('vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);');
    expect(FRAGMENT).toContain('vec2 du = 30.0 * f * f * (f - 1.0) * (f - 1.0);');
    expect(FRAGMENT).toContain('ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * gk + du * (u.yx * k + vec2(vb - va, vc - va))');
    expect(FRAGMENT).toContain('float h00 = 6.28318530718 * hash2(c0);');
    const h = 1e-6;
    let worst = 0;
    for (let i = 0; i < 400; i += 1) {
      const x = 17.3 + i * 0.37; // within cells, never on a lattice line (the finite difference would straddle it)
      const y = 5.1 + i * 0.211;
      const [, gx, gy] = gnoiseD(x, y);
      const fx = (gnoiseD(x + h, y)[0] - gnoiseD(x - h, y)[0]) / (2 * h);
      const fy = (gnoiseD(x, y + h)[0] - gnoiseD(x, y - h)[0]) / (2 * h);
      worst = Math.max(worst, Math.abs(gx - fx), Math.abs(gy - fy));
    }
    expect(worst).toBeLessThan(1e-4);
  });

  it('has a slope that is continuous across lattice lines and not zero on them', () => {
    const e = 1e-7;
    let jump = 0;
    let rmsX = 0;
    let rmsY = 0;
    const n = 200;
    for (let i = 0; i < n; i += 1) {
      const t = 3.05 + i * 0.0731; // along the line, off the corners
      const k = 4 + (i % 5);
      jump = Math.max(
        jump,
        Math.abs(gnoiseD(k - e, t)[1] - gnoiseD(k + e, t)[1]),
        Math.abs(gnoiseD(k - e, t)[2] - gnoiseD(k + e, t)[2]),
        Math.abs(gnoiseD(t, k - e)[1] - gnoiseD(t, k + e)[1]),
        Math.abs(gnoiseD(t, k - e)[2] - gnoiseD(t, k + e)[2])
      );
      rmsX += gnoiseD(k, t)[1] ** 2; // the slope across the line x = k, on it
      rmsY += gnoiseD(t, k)[2] ** 2;
    }
    expect(jump).toBeLessThan(1e-4);
    expect(Math.sqrt(rmsX / n)).toBeGreaterThan(0.1); // value noise gives exactly 0 here
    expect(Math.sqrt(rmsY / n)).toBeGreaterThan(0.1);
  });

  it('puts the lattice off the origin and wraps each corner, not the cell', () => {
    expect(FRAGMENT).toContain('vec2 p = world / GROUND_L0 + LATTICE_OFFSET;');
    expect(FRAGMENT).toContain('const vec2 LATTICE_OFFSET = vec2(3.325, 7.578);');
    expect(FRAGMENT).toContain('if (wrap > 0.0) { c0 = mod(c0, wrap); c1 = mod(c1, wrap); }');
    // the first octave at world (0, 0) is in an ordinary cell, and no octave's origin sits within 0.05 of a lattice line
    const [ox, oy] = LATTICE_OFFSET;
    expect([Math.floor(ox), Math.floor(oy)]).not.toEqual([0, 0]);
    expect(hash2(Math.floor(ox), Math.floor(oy))).toBeGreaterThan(0);
    for (let o = 0; o < GROUND_OCTAVES_MAX; o += 1) {
      for (const v of [ox, oy]) {
        const f = fract(v * GROUND_LACUNARITY ** o);
        expect(Math.min(f, 1 - f)).toBeGreaterThan(0.05);
      }
    }
    // the value is continuous across the seam of the 512 wrap (cell 511 to cell 0); a wrap of the cell alone read hash2(512) beside hash2(0)
    const e = 1e-7;
    for (let t = 0.13; t < 2; t += 0.37) {
      expect(Math.abs(vnoise(512 - e, t, 512) - vnoise(512 + e, t, 512))).toBeLessThan(1e-4);
      expect(Math.abs(vnoise(t, 512 - e, 512) - vnoise(t, 512 + e, 512))).toBeLessThan(1e-4);
      expect(Math.abs(gnoiseD(512 - e, t, 512)[0] - gnoiseD(512 + e, t, 512)[0])).toBeLessThan(1e-4);
    }
  });

  it('tilts only with the octaves under 10 m', () => {
    expect(RELIEF_WAVELENGTH_MAX_M).toBe(10);
    expect(RELIEF_OCTAVE_FIRST).toBe(5);
    expect(GROUND_WAVELENGTH_M / GROUND_LACUNARITY ** RELIEF_OCTAVE_FIRST).toBeLessThan(10); // 7.25 m
    expect(GROUND_WAVELENGTH_M / GROUND_LACUNARITY ** (RELIEF_OCTAVE_FIRST - 1)).toBeGreaterThanOrEqual(10); // 14.7 m
    expect(FRAGMENT).toContain(`const int RELIEF_OCTAVE_FIRST = ${RELIEF_OCTAVE_FIRST};`);
    expect(FRAGMENT).toContain('if (uGroundRelief > 0.0 && o >= RELIEF_OCTAVE_FIRST) {');
    // none live at a 4 m pixel (the 7.25 m octave is under two pixels); the spec said 2 m, where it is live at weight 0.9
    expect(reliefOctaveWeights(4)).toHaveLength(0);
    expect(reliefOctaveWeights(2)).toHaveLength(1);
    expect(reliefOctaveWeights(0.001)).toHaveLength(GROUND_OCTAVES_MAX - RELIEF_OCTAVE_FIRST); // all nine at 1 mm
    expect(reliefOctaveWeights(0.001).every((x) => x === 1)).toBe(true);
    expect(reliefOctaveWeights(100)).toHaveLength(0);
  });

  it('takes the footprint from the screen derivative of the filtered ground point, before the first branch that differs between pixels', () => {
    const fp = FRAGMENT.indexOf('float fpF = max(length(dFdx(worldF)), length(dFdy(worldF)));');
    expect(fp).toBeGreaterThan(0);
    expect(FRAGMENT).toContain('vec2 worldF = vec2(sin(psi), cos(psi)) * exp(F.logD);');
    expect(fp).toBeLessThan(FRAGMENT.indexOf('if (a <= 0.0) {'));
    expect(FRAGMENT).toContain('vec3 gdF = groundDetail(worldF, fpF);');
  });

  it('lights by the textured normal and inks by the field normal', () => {
    expect(FRAGMENT).toContain('float litF = celOn ? cel(dot(nF, s)) : max(dot(nF, s), 0.0);');
    expect(FRAGMENT).toContain('float ambF = celOn ? ambientStep(nF) : 1.0;');
    expect(FRAGMENT).toContain('float creaseF = creaseGrad(F.n);');
    expect(FRAGMENT).toContain('float creaseB = creaseGrad(B.n);');
    expect(FRAGMENT).not.toMatch(/creaseGrad\(n[FB]\)/);
    expect(FRAGMENT).not.toMatch(/creaseGrad\(groundNormal/);
    // the silhouette and the class split read no texture either: their fields are the card's own
    expect(FRAGMENT).toContain('float de = (a - 0.5) / max(length(dA), 1e-6);');
    expect(FRAGMENT).toContain('float dm = (m - 0.5) / max(length(dM), 1e-6);');
  });

  it('leaves the normal exactly as it is at no relief and on a wall, and tilts it in the column frame otherwise', () => {
    expect(FRAGMENT).toContain('if (uGroundRelief <= 0.0 || wall) return n;');
    expect(FRAGMENT).toContain('vec2 t = vec2(cos(psi), -sin(psi));');
    expect(FRAGMENT).toContain('return normalize(n / max(n.z, 0.2) - vec3(dot(slope, r), dot(slope, t), 0.0));');
  });

  it('has no fixed four-octave fbm: the albedo is the deviation of the live octaves and the cloud shadows take four of the same noise', () => {
    expect(FRAGMENT).not.toContain('fbm(');
    expect(FRAGMENT).not.toContain('fbm(world / 250.0)');
    expect(FRAGMENT).toContain('float w = smoothstep(2.0 * fp, 4.0 * fp, l);'); // the octave's weight, as groundOctaveWeights
    expect(FRAGMENT).toContain('dev += a * w * (vnoise(p, o < 4 ? 0.0 : 512.0) - 0.5);');
    expect(FRAGMENT).toContain('smoothstep(0.5, 0.72, cloudNoise(world / 4000.0 + 17.0))');
    expect(FRAGMENT).toContain('for (int i = 0; i < 4; i++) { sum += a * vnoise(p, 0.0);');
    expect(FRAGMENT).toContain('float a = 0.5 / 0.9375;');
  });

  it('has no value-noise slope: vnoiseD and the all-octave relief are gone', () => {
    expect(FRAGMENT).not.toContain('vnoiseD');
    expect(FRAGMENT).not.toContain('v.yz');
    expect(readFileSync(join(__dirname, 'lightCards.ts'), 'utf8')).not.toContain('vnoiseD');
  });

  it('does not bake the texture', () => {
    const bake = join(__dirname, '../../../../../scripts/ridge-bake');
    readdirSync(bake)
      .filter((n) => /\.(py|md|json)$/.test(n))
      .forEach((f) => expect(readFileSync(join(bake, f), 'utf8')).not.toContain('groundDetail'));
  });

  it('carries no relief in the physical look, and the shipped look 0.05 relief with 0.35 noise (ruling ground-relief-0-05)', () => {
    expect(PHYSICAL_LOOK.groundRelief).toBe(0);
    expect(DEFAULT_LOOK.groundRelief).toBe(0.05);
    expect(DEFAULT_LOOK.groundNoise).toBe(0.35);
  });
});
