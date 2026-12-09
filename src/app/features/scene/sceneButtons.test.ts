import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FOLDS_BUTTON_CLASS, FOLDS_CHIP_CLASS } from './sceneButtons.css';

// sceneButtons.css.ts restyles folds' Button and Chip by their hashed recipe base classes.
const foldsDir = dirname(createRequire(import.meta.url).resolve('folds/package.json'));
const foldsCss = readFileSync(join(foldsDir, 'dist/style.css'), 'utf8');

describe('sceneButtons folds classes', () => {
  it.each([
    ['Button', FOLDS_BUTTON_CLASS],
    ['Chip', FOLDS_CHIP_CLASS],
  ])('references %s base class present in folds/dist/style.css', (_name, cls) => {
    expect(foldsCss).toMatch(new RegExp(`\\.${cls}\\b`));
  });
});
