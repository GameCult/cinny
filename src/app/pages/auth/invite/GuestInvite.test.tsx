import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ClientConfigProvider } from '../../../hooks/useClientConfig';
import {
  SCOPED_GUEST_ROOM_KEY,
  getFallbackSession,
  getScopedGuestRoomId,
  setFallbackSession,
} from '../../../state/sessions';
import { getSoftLogout, setSoftLogout } from '../../../state/softLogout';
import {
  GUEST_TRAINING_NOTICE_V1,
  GUEST_TRAINING_NOTICE_VERSION,
} from '../../../utils/trainingNotice';
import {
  GuestInvitePreview,
  InviteApiError,
  fetchGuestInvitePreview,
  hasControlChars,
  inviteTroubleMessage,
  isValidGuestDisplayName,
  joinWithGuestInvite,
} from './guestInviteApi';
import { GuestInvite, submitGuestInvite } from './GuestInvite';
import { getInvitePath } from '../../pathUtils';

vi.mock('../../../../client/initMatrix', () => ({
  clearLoginData: vi.fn(),
}));

vi.mock('folds', async (importOriginal) => ({
  ...(await importOriginal<typeof import('folds')>()),
  Overlay: () => null,
}));

const memoryStorage = (): Storage => {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => {
      m.delete(k);
    },
    setItem: (k, v) => {
      m.set(k, String(v));
    },
  };
};

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const validPreview: GuestInvitePreview = {
  code: 'welcome-rtd',
  valid: true,
  room_id: '!rtd:chat.gamecult.org',
  room_alias: '#rtd:chat.gamecult.org',
  room_name: 'Ratatoskr Test Drive',
  room_topic: 'Public welcome room',
  consent_version: GUEST_TRAINING_NOTICE_VERSION,
  expires_at: null,
};

let store: Storage;

beforeEach(() => {
  store = memoryStorage();
  vi.stubGlobal('localStorage', store);
  vi.stubGlobal('window', { location: { origin: 'https://app.example', search: '' } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('guestInviteApi gates and error mappings', () => {
  it('blocks joinWithGuestInvite with zero fetch calls when consent is not accepted', async () => {
    const request = vi.fn();
    await expect(
      joinWithGuestInvite(request as unknown as typeof fetch, 'https://matrix.gamecult.org', {
        inviteCode: 'abc',
        displayName: 'Alice',
        consentAccepted: false,
        consentVersion: 1,
      })
    ).rejects.toMatchObject({ trouble: 'consent-required' });
    expect(request).not.toHaveBeenCalled();
  });

  it('blocks joinWithGuestInvite with zero fetch calls when displayName is empty, over 64 chars, or has control chars', async () => {
    const request = vi.fn();
    const badNames = [
      '',
      '   ',
      'a'.repeat(65),
      '\x00',
      '\n',
      '\r',
      '\t',
      '\x7f',
      '\x1b',
      'Alice\nBob',
      'Bob\x7f',
    ];
    await Promise.all(
      badNames.map((badName) =>
        expect(
          joinWithGuestInvite(request as unknown as typeof fetch, 'https://matrix.gamecult.org', {
            inviteCode: 'abc',
            displayName: badName,
            consentAccepted: true,
            consentVersion: 1,
          })
        ).rejects.toMatchObject({ trouble: 'invalid-request' })
      )
    );
    expect(request).not.toHaveBeenCalled();
    expect(hasControlChars('Alice\x1b')).toBe(true);
    expect(hasControlChars('Alice')).toBe(false);
    expect(isValidGuestDisplayName('Alice')).toBe(true);
    expect(isValidGuestDisplayName('Alice\tBob')).toBe(false);
  });

  it('blocks joinWithGuestInvite with zero fetch calls when consentVersion !== 1', async () => {
    const request = vi.fn();
    await expect(
      joinWithGuestInvite(request as unknown as typeof fetch, 'https://matrix.gamecult.org', {
        inviteCode: 'abc',
        displayName: 'Alice',
        consentAccepted: true,
        consentVersion: 2,
      })
    ).rejects.toMatchObject({ trouble: 'unsupported-notice' });
    expect(request).not.toHaveBeenCalled();
  });

  it('allows room_name null/whitespace and rejects invalid required fields', async () => {
    const reqFor = (body: unknown) =>
      vi.fn().mockResolvedValue(jsonResponse(200, body)) as unknown as typeof fetch;

    await expect(
      fetchGuestInvitePreview(reqFor({ ...validPreview, room_name: null }), 'https://hs.test', 'c')
    ).resolves.toMatchObject({ room_id: '!rtd:chat.gamecult.org', room_name: null });

    await expect(
      fetchGuestInvitePreview(reqFor({ ...validPreview, room_name: '   ' }), 'https://hs.test', 'c')
    ).resolves.toMatchObject({ room_id: '!rtd:chat.gamecult.org', room_name: null });

    await expect(
      fetchGuestInvitePreview(reqFor({ ...validPreview, room_id: '   ' }), 'https://hs.test', 'c')
    ).rejects.toMatchObject({ trouble: 'unknown' });

    await expect(
      fetchGuestInvitePreview(reqFor({ ...validPreview, room_name: 123 }), 'https://hs.test', 'c')
    ).rejects.toMatchObject({ trouble: 'unknown' });

    const baseJoin = {
      user_id: '@guest_1:hs.test',
      device_id: 'GUEST_DEV',
      access_token: 'tok_guest',
      home_server: 'hs.test',
      room_id: '!rtd:hs.test',
    };

    await Promise.all(
      (['user_id', 'device_id', 'access_token', 'room_id'] as const).map(async (field) => {
        const wipe = vi.fn().mockResolvedValue(undefined);
        await expect(
          submitGuestInvite({
            request: reqFor({ ...baseJoin, [field]: '   ' }),
            baseUrl: 'https://hs.test',
            inviteCode: 'c',
            displayName: 'Alice',
            consentAccepted: true,
            wipe,
            storage: store,
          })
        ).rejects.toMatchObject({ trouble: 'unknown' });
        expect(wipe).not.toHaveBeenCalled();
      })
    );
  });

  it('encodes invite codes once in getInvitePath', () => {
    expect(getInvitePath('a%b')).toBe('/invite/a%25b');
  });

  it('maps preview HTTP status codes, errcodes, valid:false, and consent_version mismatches', async () => {
    const reqFor = (status: number, body: unknown) =>
      vi.fn().mockResolvedValue(jsonResponse(status, body)) as unknown as typeof fetch;

    await expect(
      fetchGuestInvitePreview(reqFor(400, { errcode: 'M_INVALID_PARAM' }), 'https://hs.test', 'c')
    ).rejects.toMatchObject({ trouble: 'invalid-request' });

    await expect(
      fetchGuestInvitePreview(reqFor(404, { errcode: 'M_NOT_FOUND' }), 'https://hs.test', 'c')
    ).rejects.toMatchObject({ trouble: 'not-found' });

    await expect(
      fetchGuestInvitePreview(
        reqFor(410, { errcode: 'ORG_GAMECULT_INVITE_REVOKED' }),
        'https://hs.test',
        'c'
      )
    ).rejects.toMatchObject({ trouble: 'revoked' });

    await expect(
      fetchGuestInvitePreview(
        reqFor(410, { errcode: 'ORG_GAMECULT_INVITE_EXHAUSTED' }),
        'https://hs.test',
        'c'
      )
    ).rejects.toMatchObject({ trouble: 'exhausted' });

    await expect(
      fetchGuestInvitePreview(
        reqFor(410, { errcode: 'ORG_GAMECULT_INVITE_EXPIRED' }),
        'https://hs.test',
        'c'
      )
    ).rejects.toMatchObject({ trouble: 'expired' });

    await expect(
      fetchGuestInvitePreview(reqFor(429, { errcode: 'M_LIMIT_EXCEEDED' }), 'https://hs.test', 'c')
    ).rejects.toMatchObject({ trouble: 'rate-limited' });

    await expect(
      fetchGuestInvitePreview(
        reqFor(200, { ...validPreview, valid: false }),
        'https://hs.test',
        'c'
      )
    ).rejects.toMatchObject({ trouble: 'not-found' });

    await expect(
      fetchGuestInvitePreview(
        reqFor(200, { ...validPreview, consent_version: 2 }),
        'https://hs.test',
        'c'
      )
    ).rejects.toMatchObject({ trouble: 'unsupported-notice' });
  });

  it('maps join 403 consent errors and keeps trouble messages free of raw HTTP or Matrix codes', async () => {
    const request = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(403, { errcode: 'M_CONSENT_NOT_GIVEN', error: 'consent missing' })
      );
    await expect(
      joinWithGuestInvite(request as unknown as typeof fetch, 'https://hs.test', {
        inviteCode: 'abc',
        displayName: 'Bob',
        consentAccepted: true,
        consentVersion: 1,
      })
    ).rejects.toBeInstanceOf(InviteApiError);

    const troubles = [
      'invalid-request',
      'consent-required',
      'not-found',
      'expired',
      'revoked',
      'exhausted',
      'rate-limited',
      'unsupported-notice',
      'unreachable',
      'unknown',
    ] as const;

    troubles.forEach((trouble) => {
      const msg = inviteTroubleMessage(trouble);
      expect(msg.length).toBeGreaterThan(10);
      expect(msg).not.toMatch(/\b(400|403|404|410|429)\b/);
      expect(msg).not.toMatch(/M_[A-Z_]+|ORG_GAMECULT_/);
    });
  });
});

describe('submitGuestInvite and session scoping', () => {
  it('posts join, settles soft-logout stores, persists scoped guest session, clears redirect, and returns room path', async () => {
    setSoftLogout({ userId: '@old:hs.test', deviceId: 'OLD_DEV' }, store);
    store.setItem('after_login_redirect_url', '/explore/');
    const wipe = vi.fn().mockResolvedValue(undefined);
    const request = vi.fn().mockResolvedValue(
      jsonResponse(200, {
        user_id: '@guest_1:hs.test',
        device_id: 'GUEST_DEV',
        access_token: 'tok_guest',
        home_server: 'hs.test',
        room_id: '!rtd:hs.test',
        room_alias: '#rtd:hs.test',
        expires_at: null,
      })
    );

    const target = await submitGuestInvite({
      request: request as unknown as typeof fetch,
      baseUrl: 'https://matrix.hs.test/',
      inviteCode: 'rtd-123',
      displayName: '  Newcomer  ',
      consentAccepted: true,
      consentVersion: 1,
      wipe,
      storage: store,
    });

    expect(request).toHaveBeenCalledWith(
      'https://matrix.hs.test/_synapse/client/gamecult_guest/join',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          invite_code: 'rtd-123',
          display_name: 'Newcomer',
          consent_accepted: true,
          consent_version: 1,
        }),
      })
    );
    expect(wipe).toHaveBeenCalledTimes(1);
    expect(getSoftLogout(store)).toBeUndefined();
    expect(getFallbackSession(store)).toMatchObject({
      userId: '@guest_1:hs.test',
      deviceId: 'GUEST_DEV',
      accessToken: 'tok_guest',
      baseUrl: 'https://matrix.hs.test/',
    });
    expect(getScopedGuestRoomId(store)).toBe('!rtd:hs.test');
    expect(store.getItem('after_login_redirect_url')).toBeNull();
    expect(target).toBe('/home/!rtd%3Ahs.test');
  });

  it('clears guest scope when setFallbackSession is called for normal login', () => {
    store.setItem(SCOPED_GUEST_ROOM_KEY, '!rtd:hs.test');
    setFallbackSession('tok_norm', 'NORM_DEV', '@alice:hs.test', 'https://matrix.hs.test', store);
    expect(store.getItem(SCOPED_GUEST_ROOM_KEY)).toBeNull();
    expect(getScopedGuestRoomId(store)).toBeUndefined();
  });
});

describe('GuestInvite SSR', () => {
  const renderInvite = (props: React.ComponentProps<typeof GuestInvite> = {}) =>
    renderToString(
      <ClientConfigProvider value={{ homeserverList: ['gamecult.org'] }}>
        <MemoryRouter initialEntries={['/invite/welcome-rtd/']}>
          <Routes>
            <Route path="/invite/:code/" element={<GuestInvite {...props} />} />
          </Routes>
        </MemoryRouter>
      </ClientConfigProvider>
    );

  it('renders verbatim notice paragraphs and disables submit initially', () => {
    const html = renderInvite({
      initialPreview: validPreview,
      initialBaseUrl: 'https://matrix.gamecult.org',
    });
    expect(html).toContain('Ratatoskr Test Drive');
    expect(html).toContain('Public welcome room');
    GUEST_TRAINING_NOTICE_V1.split('\n\n').forEach((paragraph) => {
      // React escapes apostrophes in HTML SSR; check core text or unescaped match
      const snippet = paragraph.replace(/'/g, '&#x27;');
      expect(html).toContain(snippet);
    });
    expect(html).toContain(
      'I have read and agree to the GameCult chat training notice (version 1)'
    );
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled=""/);
  });

  it('renders only an error message when preview fails', () => {
    const html = renderInvite({ initialTrouble: 'expired' });
    expect(html).toContain(inviteTroubleMessage('expired'));
    expect(html).not.toContain('displayNameInput');
    expect(html).not.toContain('Join Room');
  });

  it('renders the signed-in choice when a session already exists', () => {
    setFallbackSession('tok', 'DEV', '@alice:gamecult.org', 'https://matrix.gamecult.org', store);
    const html = renderInvite();
    expect(html).toContain('Continue to current session');
    expect(html).toContain('Sign out to use this invite');
    expect(html).not.toContain('Join Room');
  });
});
