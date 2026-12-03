import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetManifests, loadManifest, parseManifest } from './manifest';
import { wireIndex, wireManifest } from './manifest.fixture';

describe('parseManifest', () => {
  it('reads a schema 3 manifest into the View the sky and cards share, the offset bound, and the cards by tile', () => {
    const m = parseManifest(wireManifest(), '/public/ridge/v/');
    expect(m.dir).toBe('/public/ridge/v/');
    expect(m.view).toMatchObject({
      lookAzDeg: 214,
      ringW: 6400,
      tileW: 1600,
      tiles: 4,
      apron: 2,
      planeH: 600,
      pxPerDegH: 6400 / 360,
      pxPerDegV: 171.7,
      horizonRow: 357,
    });
    expect(m.view.place).toEqual({
      id: 'vienna',
      lat: 48.19,
      lon: 16.35,
      altitudeKm: 0.183,
      tz: 'Europe/Vienna',
    });
    expect(m.encoding).toEqual({ logDMin: 4.6, logDMax: 11.5 });
    expect(m.camera).toEqual({ rMaxM: 100, rMaxForwardM: 180 });
    expect(m.cards).toEqual([
      { nearM: null, farM: 4000 },
      { nearM: 4000, farM: 40000 },
      { nearM: 40000, farM: null },
    ]);
    expect(m.tiles).toHaveLength(4);
    expect(m.tiles[1][1]).toEqual({
      top: 100,
      h: 500,
      distanceM: 12000,
      colour: 'card-1-t01-colour.webp',
      geometry: 'card-1-t01-geometry.webp',
    });
    expect(m.tiles[2][2]).toBeNull();
    expect(m.attribution.creditLine).toBe('credit');
  });

  it.each([1, 2, 3])('parses a bake of %i cards', (k) => {
    const m = parseManifest(wireManifest({}, k), '/');
    expect(m.cards).toHaveLength(k);
    m.tiles.forEach((row) => expect(row).toHaveLength(k));
  });

  it('refuses schema 2 naming the stale deploy, and any other schema', () => {
    const w = wireManifest() as any;
    expect(() => parseManifest({ ...w, schema: 2 }, '/')).toThrow(/stale ridge bake/);
    expect(() => parseManifest({ ...w, schema: 1 }, '/')).toThrow(/schema/);
  });

  it('rejects broken structure the runtime cannot render safely', () => {
    const w = wireManifest() as any;
    expect(() => parseManifest(null, '/')).toThrow();
    expect(() => parseManifest({ ...w, cards: [] }, '/')).toThrow(/cards/);
    expect(() => parseManifest({ ...w, cards: Array(7).fill({ near_m: null, far_m: null }) }, '/')).toThrow(/cards/);
    expect(() => parseManifest({ ...w, tiles: w.tiles.slice(1) }, '/')).toThrow(/tiles/);
    expect(() => parseManifest({ ...w, tiles: w.tiles.map((r: unknown[]) => r.slice(1)) }, '/')).toThrow(/tiles\[0\]/);
    expect(() => parseManifest({ ...w, camera: { r_max_m: 0, r_max_forward_m: 0 } }, '/')).toThrow(/camera/);
    expect(() => parseManifest({ ...w, camera: { r_max_m: 100, r_max_forward_m: 99 } }, '/')).toThrow(/camera/);
    expect(() => parseManifest({ ...w, encoding: { ...w.encoding, log_d_max: w.encoding.log_d_min } }, '/')).toThrow(/encoding/);
    for (const key of ['ring_w', 'tile_w', 'plane_h', 'px_per_deg_h', 'px_per_deg_v'] as const) {
      expect(() => parseManifest({ ...w, view: { ...w.view, [key]: 0 } }, '/')).toThrow(key);
      expect(() => parseManifest({ ...w, view: { ...w.view, [key]: -1 } }, '/')).toThrow(key);
    }
    expect(() =>
      parseManifest({ ...w, tiles: w.tiles.map((row: unknown[]) => [row[0], row[1], null]) }, '/')
    ).toThrow(/cards\[2\]/);
    expect(() => parseManifest({ ...w, place: { ...w.place, tz: undefined } }, '/')).toThrow(/place\.tz/);
    expect(() => parseManifest({ ...w, place: { ...w.place, tz: 'Not/AZone' } }, '/')).toThrow();
  });
});

const serve = (files: Record<string, unknown>) => {
  const f = vi.fn(async (url: string) =>
    url in files
      ? { ok: true, status: 200, json: async () => files[url] }
      : { ok: false, status: 404, json: async () => ({}) }
  );
  vi.stubGlobal('fetch', f);
  return f;
};
const files = () => ({
  '/b/public/ridge/index.json': wireIndex,
  '/b/public/ridge/vienna-abc123abc123/manifest.json': wireManifest(),
  '/b/public/ridge/graz-def456def456/manifest.json': wireManifest({
    place: { ...(wireManifest() as any).place, id: 'graz', name: 'Graz' },
  }),
});

describe('loadManifest', () => {
  afterEach(() => {
    forgetManifests();
    vi.unstubAllGlobals();
  });

  it('reads the index then the default place, with its directory', async () => {
    const f = serve(files());
    const m = await loadManifest('/b/');
    expect(m.view.place.id).toBe('vienna');
    expect(m.dir).toBe('/b/public/ridge/vienna-abc123abc123/');
    expect(f.mock.calls.map((c) => c[0])).toEqual([
      '/b/public/ridge/index.json',
      '/b/public/ridge/vienna-abc123abc123/manifest.json',
    ]);
  });

  it('revalidates the index, the one mutable pointer, and leaves the content-addressed manifest to the cache', async () => {
    const f = serve(files());
    await loadManifest('/b/');
    expect(f.mock.calls).toEqual([
      ['/b/public/ridge/index.json', { cache: 'no-cache' }],
      ['/b/public/ridge/vienna-abc123abc123/manifest.json', undefined],
    ]);
  });

  it('place picks the index entry; an unknown id falls back to the default', async () => {
    serve(files());
    expect((await loadManifest('/b/', 'graz')).view.place.id).toBe('graz');
    expect((await loadManifest('/b/', 'nowhere')).view.place.id).toBe('vienna');
  });

  it('is memoised per URL and place', async () => {
    const f = serve(files());
    await loadManifest('/b/');
    await loadManifest('/b/');
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('rejects on a 404 and does not remember the failure', async () => {
    serve({});
    await expect(loadManifest('/b/')).rejects.toThrow(/404/);
    serve(files());
    await expect(loadManifest('/b/')).resolves.toBeTruthy();
  });
});
