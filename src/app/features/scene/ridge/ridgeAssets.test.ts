import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseIndex, parseManifest } from './manifest';

const ROOT = join(process.cwd(), 'public', 'ridge');
const readJson = (p: string): unknown => JSON.parse(readFileSync(p, 'utf8'));
const index = parseIndex(readJson(join(ROOT, 'index.json')));
const dirs = Object.entries(index.places);

describe('the committed ridge assets', () => {
  it('ship at least one place, and the index default is one of them', () => {
    expect(dirs.length).toBeGreaterThan(0);
    expect(index.places[index.default]).toBeDefined();
  });

  it.each(dirs)('%s (%s) has a valid schema 3 manifest and timezone', (_id, dir) => {
    const raw = readJson(join(ROOT, dir, 'manifest.json'));
    const manifest = parseManifest(raw, `${dir}/`);
    expect(() => new Intl.DateTimeFormat('en-US', { timeZone: manifest.view.place.tz })).not.toThrow();
    expect(manifest.camera.rMaxM).toBeGreaterThan(0);
    expect(manifest.camera.rMaxForwardM).toBeGreaterThanOrEqual(manifest.camera.rMaxM);
  });
});
