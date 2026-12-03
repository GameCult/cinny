import { globalStyle } from '@vanilla-extract/css';
import { MOBILE_BREAKPOINT } from './app/hooks/useScreenSize';

// Phone IconButton ergonomics: on a phone each IconButton gets a centred 44 x 44 px ::after hit
// area and its glyph scales up at paint time, so nothing reflows at 320 px. Desktop is not touched.
//
// The class names are folds 2.7.2's own (the Icon size classes and the IconButton base class); phoneGlyph.test.ts
// checks them against folds/dist/style.css, so a folds upgrade that renames them fails there instead of silently here.
export const ICON_BUTTON_CLASS = 'brs7ce5';
export const PHONE_TAP = 44;
/** folds Icon size -> [its class, its px, the px it is drawn at on a phone]. The 24 px glyph is the folds default and
 * reads small in a 40 px button, so it grows too; 28 px and up are already large. */
export const PHONE_GLYPHS = {
  '50': { cls: 'cpipac7', px: 16, phonePx: 22 },
  '100': { cls: 'cpipac8', px: 18, phonePx: 24 },
  '200': { cls: 'cpipac9', px: 20, phonePx: 24 },
  '300': { cls: 'cpipaca', px: 22, phonePx: 26 },
  '400': { cls: 'cpipacb', px: 24, phonePx: 28 },
} as const;

const PHONE = `screen and (max-width: ${MOBILE_BREAKPOINT}px)`;

globalStyle(`:where(.${ICON_BUTTON_CLASS})`, {
  '@media': { [PHONE]: { position: 'relative' } },
});

globalStyle(`.${ICON_BUTTON_CLASS}::after`, {
  '@media': {
    [PHONE]: {
      content: '""',
      position: 'absolute',
      top: '50%',
      left: '50%',
      width: `max(100%, ${PHONE_TAP}px)`,
      height: `max(100%, ${PHONE_TAP}px)`,
      transform: 'translate(-50%, -50%)',
    },
  },
});

Object.values(PHONE_GLYPHS).forEach(({ cls, px, phonePx }) =>
  globalStyle(`.${ICON_BUTTON_CLASS} > .${cls}`, {
    '@media': { [PHONE]: { scale: `${phonePx / px}` } },
  })
);
