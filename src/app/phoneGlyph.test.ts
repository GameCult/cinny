import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { ICON_BUTTON_CLASS, PHONE_GLYPHS } from '../phoneGlyph.css';

const foldsCss = readFileSync(`${process.cwd()}/node_modules/folds/dist/style.css`, 'utf8');

describe('phoneGlyph folds classes', () => {
  it('references IconButton and Icon size classes present in folds/dist/style.css', () => {
    expect(foldsCss).toMatch(new RegExp(`\\.${ICON_BUTTON_CLASS}\\b`));
    Object.values(PHONE_GLYPHS).forEach(({ cls, px, phonePx }) => {
      expect(foldsCss).toMatch(new RegExp(`\\.${cls}\\b`));
      expect(phonePx).toBeGreaterThan(px);
    });
  });
});
