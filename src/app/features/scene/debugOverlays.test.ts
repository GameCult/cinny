import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { debugOverlaysAllowed, lookRequested, overlayRequested } from './debugOverlays';

let search = '';
beforeEach(() => {
  search = '';
  vi.stubGlobal('window', {
    get location() {
      return { search };
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('debugOverlaysAllowed', () => {
  it('a production build allows nothing by default', () => {
    vi.stubEnv('DEV', false);
    vi.stubEnv('VITE_PREVIEW_DEMO', '');
    expect(debugOverlaysAllowed(undefined)).toBe(false);
    expect(debugOverlaysAllowed({ tier: 'full' })).toBe(false);
    expect(debugOverlaysAllowed({ tier: 'full', debugOverlays: false })).toBe(false);
  });

  it('a dev build, a demo preview build or an explicit config flag allows them', () => {
    vi.stubEnv('DEV', true);
    expect(debugOverlaysAllowed(undefined)).toBe(true);
    vi.stubEnv('DEV', false);
    vi.stubEnv('VITE_PREVIEW_DEMO', '1');
    expect(debugOverlaysAllowed(undefined)).toBe(true);
    vi.stubEnv('VITE_PREVIEW_DEMO', '');
    expect(debugOverlaysAllowed({ debugOverlays: true })).toBe(true);
  });
});

describe('overlayRequested', () => {
  it('needs both the query and the permission', () => {
    search = '?probe=1';
    expect(overlayRequested('probe', true)).toBe(true);
    expect(overlayRequested('probe', false)).toBe(false);
    expect(overlayRequested('tierlabel', true)).toBe(false);
    search = '?tierlabel=1';
    expect(overlayRequested('tierlabel', true)).toBe(true);
    search = '';
    expect(overlayRequested('probe', true)).toBe(false);
  });
});

describe('lookRequested', () => {
  it('is empty when the overlays are not allowed', () => {
    search = '?relief=0.5&noise=0.35';
    expect(lookRequested(false)).toEqual({});
  });

  it('reads relief and noise when allowed', () => {
    search = '?relief=0.5&noise=0.35';
    expect(lookRequested(true)).toEqual({ groundRelief: 0.5, groundNoise: 0.35 });
    search = '?relief=0';
    expect(lookRequested(true)).toEqual({ groundRelief: 0 });
    search = '?noise=2';
    expect(lookRequested(true)).toEqual({ groundNoise: 2 });
    search = '';
    expect(lookRequested(true)).toEqual({});
  });

  it('ignores a value that is not a finite number in 0 to 2', () => {
    search = '?relief=abc&noise=-1';
    expect(lookRequested(true)).toEqual({});
    search = '?relief=2.5&noise=';
    expect(lookRequested(true)).toEqual({});
    search = '?relief=Infinity&noise=NaN';
    expect(lookRequested(true)).toEqual({});
  });
});
