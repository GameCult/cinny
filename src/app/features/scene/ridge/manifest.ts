// The ridge backdrop's one JSON boundary: a static asset between the offline Python baker (scripts/ridge-bake/export.py) and the page.
// Main-chunk safe: types, a structural parser, and fetch only. Wire names are snake_case; the parsed manifest is camelCase.
import type { Place, View } from './view';

/** As export.py MAX_CARDS: the decode budget holds this many. */
export const MAX_CARDS = 6;

/** One card's tile: its rows of the plane, the card's distance there, and its two files (names inside the manifest's directory). */
export interface TileCard {
  top: number;
  h: number;
  distanceM: number;
  colour: string;
  geometry: string;
}

/** A card as the bake lists it: the median seam depths over the ring, null at the ends. */
export interface CardEntry {
  nearM: number | null;
  farM: number | null;
}

export interface RidgeManifest {
  bakeId: string;
  /** Absolute-or-rooted URL of the bake's directory, with a trailing slash. */
  dir: string;
  /** Display name of the place. */
  name: string;
  view: View;
  encoding: { logDMin: number; logDMax: number };
  camera: { rMaxM: number; rMaxForwardM: number };
  /** Nearest first. */
  cards: CardEntry[];
  /** `tiles[t][i]` is card i in tile t, or null where the card holds nothing there. */
  tiles: (TileCard | null)[][];
  attribution: { creditLine: string; licence: string; demSource: string; url: string };
}

export interface RidgeIndex {
  default: string;
  places: Record<string, string>;
}

type Rec = Record<string, unknown>;
const asObj = (x: unknown, label: string): Rec => {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) throw new Error(`ridge ${label}: not an object`);
  return x as Rec;
};
const num = (x: unknown, label: string): number => {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new Error(`ridge manifest ${label}: not a number`);
  return x;
};
const pos = (x: unknown, label: string): number => {
  const n = num(x, label);
  if (!(n > 0)) throw new Error(`ridge manifest ${label}: must be > 0`);
  return n;
};
const zone = (x: unknown): string => {
  if (typeof x !== 'string') throw new Error('ridge manifest place.tz: not a string');
  new Intl.DateTimeFormat('en-US', { timeZone: x });
  return x;
};

export function parseIndex(raw: unknown): RidgeIndex {
  const r = asObj(raw, 'index');
  if (r.schema !== 1 || typeof r.default !== 'string') throw new Error('ridge index: invalid');
  const places = asObj(r.places, 'index.places');
  return {
    default: r.default,
    places: Object.fromEntries(Object.entries(places).filter(([, v]) => typeof v === 'string') as [string, string][]),
  };
}

/** `dir` is the URL of the directory the manifest was read from; the tile files are read relative to it. */
export function parseManifest(raw: unknown, dir: string): RidgeManifest {
  const r = asObj(raw, 'manifest');
  if (r.schema !== 3) {
    throw new Error(
      'ridge manifest schema: must be 3: this build reads ring bakes only, so the deploy holds a stale ridge bake (rebake the place, or redeploy a matching build)'
    );
  }
  const p = asObj(r.place, 'manifest.place');
  const v = asObj(r.view, 'manifest.view');
  const tiles = num(v.tiles, 'view.tiles');
  if (!Number.isInteger(tiles) || tiles < 1) throw new Error('ridge manifest view.tiles: invalid');
  if (!Array.isArray(r.cards) || r.cards.length < 1 || r.cards.length > MAX_CARDS) {
    throw new Error('ridge manifest cards: invalid count');
  }
  if (!Array.isArray(r.tiles) || r.tiles.length !== tiles) {
    throw new Error(`ridge manifest tiles: expected ${tiles}`);
  }
  const cards: CardEntry[] = (r.cards as Rec[]).map((c) => ({
    nearM: typeof c?.near_m === 'number' ? c.near_m : null,
    farM: typeof c?.far_m === 'number' ? c.far_m : null,
  }));
  const k = cards.length;
  const grid = (r.tiles as unknown[]).map((row, t) => {
    if (!Array.isArray(row) || row.length !== k) throw new Error(`ridge manifest tiles[${t}]: invalid`);
    return row.map((entry): TileCard | null => {
      if (entry === null) return null;
      const e = asObj(entry, 'manifest.tile');
      const distanceM = num(e.distance_m, 'tile.distance_m');
      if (!(distanceM > 0)) throw new Error('ridge manifest tile.distance_m: must be > 0');
      const colour = asObj(e.colour, 'tile.colour');
      const geometry = asObj(e.geometry, 'tile.geometry');
      return {
        top: num(e.top, 'tile.top'),
        h: num(e.h, 'tile.h'),
        distanceM,
        colour: String(colour.file ?? ''),
        geometry: String(geometry.file ?? ''),
      };
    });
  });
  for (let i = 0; i < k; i += 1) {
    if (!grid.some((row) => row[i] !== null)) throw new Error(`ridge manifest cards[${i}]: empty across all tiles`);
  }
  const enc = asObj(r.encoding, 'manifest.encoding');
  const logDMin = num(enc.log_d_min, 'encoding.log_d_min');
  const logDMax = num(enc.log_d_max, 'encoding.log_d_max');
  if (!(logDMax > logDMin)) throw new Error('ridge manifest encoding: invalid log_d range');
  const cam = asObj(r.camera, 'manifest.camera');
  const rMaxM = num(cam.r_max_m, 'camera.r_max_m');
  const rMaxForwardM = num(cam.r_max_forward_m, 'camera.r_max_forward_m');
  if (!(rMaxM > 0) || !(rMaxForwardM >= rMaxM)) throw new Error('ridge manifest camera: invalid range');
  const a = asObj(r.attribution, 'manifest.attribution');
  return {
    bakeId: String(r.bake_id ?? ''),
    dir,
    name: String(p.name ?? p.id ?? ''),
    view: {
      place: {
        id: String(p.id ?? ''),
        lat: num(p.lat, 'place.lat'),
        lon: num(p.lon, 'place.lon'),
        altitudeKm: num(p.altitude_km, 'place.altitude_km'),
        tz: zone(p.tz),
      },
      lookAzDeg: num(v.look_az_deg, 'view.look_az_deg'),
      ringW: pos(v.ring_w, 'view.ring_w'),
      tileW: pos(v.tile_w, 'view.tile_w'),
      tiles,
      apron: num(v.apron, 'view.apron'),
      planeH: pos(v.plane_h, 'view.plane_h'),
      pxPerDegH: pos(v.px_per_deg_h, 'view.px_per_deg_h'),
      pxPerDegV: pos(v.px_per_deg_v, 'view.px_per_deg_v'),
      horizonRow: num(v.horizon_row, 'view.horizon_row'),
    },
    encoding: { logDMin, logDMax },
    camera: { rMaxM, rMaxForwardM },
    cards,
    tiles: grid,
    attribution: {
      creditLine: String(a.credit_line ?? ''),
      licence: String(a.licence ?? ''),
      demSource: String(a.dem_source ?? ''),
      url: String(a.url ?? ''),
    },
  };
}

async function getJson(url: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`ridge: ${url} answered ${res.status}`);
  return res.json();
}

/** A baked place as the Place submenu lists it: the manifest's own name and place (its card reads the moment drawn there, in its zone). */
export interface PlaceListing {
  id: string;
  name: string;
  place: Place;
}

const memo = new Map<string, Promise<RidgeManifest>>();
const indexMemo = new Map<string, Promise<RidgeIndex>>();
const listMemo = new Map<string, Promise<PlaceListing[]>>();

/** The baked places' index (`${baseUrl}public/ridge/index.json`), memoised per URL; a failure is not remembered. */
export function loadIndex(baseUrl: string): Promise<RidgeIndex> {
  const root = `${baseUrl}public/ridge/`;
  const hit = indexMemo.get(root);
  if (hit) return hit;
  // The index is the one mutable pointer (a rebake deletes the old directory it named); the manifest and tiles are content-addressed.
  const p = getJson(`${root}index.json`, { cache: 'no-cache' }).then(parseIndex);
  indexMemo.set(root, p);
  p.catch(() => indexMemo.delete(root));
  return p;
}

/**
 * The manifest of a baked place: the index names each place's directory, then `<dir>/manifest.json` is read.
 * `placeId` picks the entry (unknown or absent: the index's default). Memoised per index URL and place; a failure is not remembered.
 * Rejects on any failure: the caller degrades to the sky-only scene.
 */
export function loadManifest(baseUrl: string, placeId?: string): Promise<RidgeManifest> {
  const root = `${baseUrl}public/ridge/`;
  const key = `${root}|${placeId ?? ''}`;
  const hit = memo.get(key);
  if (hit) return hit;
  const p = (async () => {
    const index = await loadIndex(baseUrl);
    const id = placeId !== undefined && placeId in index.places ? placeId : index.default;
    const name = index.places[id];
    if (name === undefined) throw new Error(`ridge: index has no place ${id}`);
    const dir = `${root}${name}/`;
    return parseManifest(await getJson(`${dir}manifest.json`), dir);
  })();
  memo.set(key, p);
  p.catch(() => memo.delete(key));
  return p;
}

/** The baked places in the index's order, named by their manifests; a place whose manifest fails to load is left out. Memoised per index URL; a failure is not remembered. */
export function listPlaces(baseUrl: string): Promise<PlaceListing[]> {
  const root = `${baseUrl}public/ridge/`;
  const hit = listMemo.get(root);
  if (hit) return hit;
  const p = (async () => {
    const index = await loadIndex(baseUrl);
    const found = await Promise.allSettled(
      Object.keys(index.places).map(async (id): Promise<PlaceListing> => {
        const m = await loadManifest(baseUrl, id);
        return { id, name: m.name, place: m.view.place };
      })
    );
    return found.flatMap((f) => (f.status === 'fulfilled' ? [f.value] : []));
  })();
  listMemo.set(root, p);
  p.catch(() => listMemo.delete(root));
  return p;
}

/** For tests: forget every memoised manifest. */
export const forgetManifests = (): void => {
  memo.clear();
  indexMemo.clear();
  listMemo.clear();
};
