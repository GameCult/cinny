import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createStaticHandler } from 'react-router-dom/server';
import {
  SCOPED_GUEST_ROOM_KEY,
  getScopedGuestRoomId,
  removeFallbackSession,
  setFallbackSession,
  setScopedGuestSession,
} from '../../state/sessions';
import { createLogoutHandler, getSoftLogout } from '../../state/softLogout';
import { ScreenSize, ScreenSizeProvider } from '../../hooks/useScreenSize';
import { MatrixClientProvider } from '../../hooks/useMatrixClient';
import { SpecVersionsProvider } from '../../hooks/useSpecVersions';
import { AutoDiscoveryInfoProvider } from '../../hooks/useAutoDiscoveryInfo';
import { PowerLevelsContextProvider } from '../../hooks/usePowerLevels';
import { RoomsNotificationPreferencesProvider } from '../../hooks/useRoomsNotificationPreferences';
import { IsDirectRoomProvider, RoomProvider } from '../../hooks/useRoom';
import { ClientConfigProvider } from '../../hooks/useClientConfig';

const mockNavigateSpy = vi.fn();
const mockNavigateComponent = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return {
    ...actual,
    useNavigate: () => mockNavigateSpy,
    Navigate: (props: { to: string; replace?: boolean }) => {
      mockNavigateComponent(props);
      return null;
    },
  };
});

const mockEstateNavigator = vi.fn(() => <div data-testid="estate-navigator" />);
vi.mock('../../features/estate', () => ({
  EstateNavigator: () => mockEstateNavigator(),
}));

const mockJoinBeforeNavigate = vi.fn(() => <div data-testid="join-before-navigate" />);
vi.mock('../../features/join-before-navigate', () => ({
  JoinBeforeNavigate: () => mockJoinBeforeNavigate(),
}));

const mockLogoutClientSpy = vi.fn();
vi.mock('../../../client/initMatrix', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../client/initMatrix')>();
  return {
    ...actual,
    logoutClient: (...args: Parameters<typeof actual.logoutClient>) => {
      mockLogoutClientSpy(...args);
      return Promise.resolve();
    },
  };
});

vi.mock('folds', async (importOriginal) => ({
  ...(await importOriginal<typeof import('folds')>()),
  Overlay: () => null,
  PopOut: ({ children }: { children?: React.ReactNode }) =>
    (children as React.ReactElement) ?? null,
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

let store: Storage;
let createAppRoutes: typeof import('../Router').createAppRoutes;
let EstatePageNav: typeof import('./EstatePageNav').EstatePageNav;
let PageRoot: typeof import('../../components/page').PageRoot;
let HomeRouteRoomProvider: typeof import('./home/RoomProvider').HomeRouteRoomProvider;
let useRoomNavigate: typeof import('../../hooks/useRoomNavigate').useRoomNavigate;
let useCommands: typeof import('../../hooks/useCommands').useCommands;
let RoomViewHeader: typeof import('../../features/room/RoomViewHeader').RoomViewHeader;
let RoomMenu: typeof import('../../features/room/RoomViewHeader').RoomMenu;
let RoomIntro: typeof import('../../components/room-intro/RoomIntro').RoomIntro;
let RoomTombstone: typeof import('../../features/room/RoomTombstone').RoomTombstone;
let UserRoomProfile: typeof import('../../components/user-profile/UserRoomProfile').UserRoomProfile;
let createClientLogoutHandler: typeof import('./ClientRoot').createClientLogoutHandler;
let actualLogoutClient: typeof import('../../../client/initMatrix').logoutClient;

beforeAll(async () => {
  const bootStore = memoryStorage();
  vi.stubGlobal('localStorage', bootStore);
  ({ createAppRoutes } = await import('../Router'));
  ({ EstatePageNav } = await import('./EstatePageNav'));
  ({ PageRoot } = await import('../../components/page'));
  ({ HomeRouteRoomProvider } = await import('./home/RoomProvider'));
  ({ useRoomNavigate } = await import('../../hooks/useRoomNavigate'));
  ({ useCommands } = await import('../../hooks/useCommands'));
  ({ RoomViewHeader, RoomMenu } = await import('../../features/room/RoomViewHeader'));
  ({ RoomIntro } = await import('../../components/room-intro/RoomIntro'));
  ({ RoomTombstone } = await import('../../features/room/RoomTombstone'));
  ({ UserRoomProfile } = await import('../../components/user-profile/UserRoomProfile'));
  ({ createClientLogoutHandler } = await import('./ClientRoot'));
  ({ logoutClient: actualLogoutClient } = await vi.importActual<
    typeof import('../../../client/initMatrix')
  >('../../../client/initMatrix'));
}, 120_000);

const setupGlobals = (
  overrides: {
    href?: string;
    pathname?: string;
    hash?: string;
  } = {}
) => {
  store = memoryStorage();
  const reload = vi.fn();
  const replaceState = vi.fn();
  vi.stubGlobal('localStorage', store);
  vi.stubGlobal('window', {
    localStorage: store,
    location: {
      origin: 'https://app.example',
      href: overrides.href ?? 'https://app.example/',
      pathname: overrides.pathname ?? '/',
      search: '',
      hash: overrides.hash ?? '',
      reload,
    },
    history: { replaceState },
    navigator: { clipboard: undefined },
  });
  vi.stubGlobal('indexedDB', {
    deleteDatabase: () => ({ onsuccess: null, onerror: null, onblocked: null }),
  });
  return { reload, replaceState };
};

beforeEach(() => {
  mockEstateNavigator.mockClear();
  mockJoinBeforeNavigate.mockClear();
  mockLogoutClientSpy.mockClear();
  mockNavigateSpy.mockClear();
  mockNavigateComponent.mockClear();
  setupGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type MockRoom = Parameters<typeof RoomMenu>[0]['room'];
type MockMx = Parameters<typeof actualLogoutClient>[0];

const makeMockRoom = (
  roomId: string,
  membership = 'join',
  stateEvents: Record<string, Record<string, unknown>> = {}
): MockRoom => {
  const stateMap = {
    getStateEvents: (type: string) => {
      const content = stateEvents[type];
      if (!content) return undefined;
      return {
        getContent: () => content,
        getTs: () => 1700000000000,
        getSender: () => '@creator:hs.test',
      };
    },
  };
  return {
    roomId,
    name: 'Test Room',
    getMyMembership: () => membership,
    getJoinRule: () => 'public',
    getType: () => undefined,
    isCallRoom: () => false,
    hasEncryptionStateEvent: () => false,
    getCanonicalAlias: () => null,
    getAltAliases: () => [],
    getMember: (uid: string) => ({
      userId: uid,
      membership,
      name: uid,
      rawDisplayName: uid,
      getMxcAvatarUrl: () => undefined,
      events: {},
    }),
    getAvatarFallbackMember: () => undefined,
    getLiveTimeline: () => ({
      getState: () => stateMap,
    }),
    currentState: stateMap,
    on: vi.fn(),
    removeListener: vi.fn(),
  } as unknown as MockRoom;
};

const makeMockMx = (rooms: MockRoom[], myUserId = '@guest_1:hs.test'): MockMx => {
  const roomMap = new Map(rooms.map((r) => [r.roomId, r]));
  return {
    getSafeUserId: () => myUserId,
    getUserId: () => myUserId,
    getDeviceId: () => 'DEV1',
    getRoom: (id?: string) => (id ? roomMap.get(id) ?? null : null),
    getRooms: () => rooms,
    getIgnoredUsers: () => [],
    getCrypto: () => undefined,
    getAccountData: () => undefined,
    getPresence: () => undefined,
    getUser: () => undefined,
    stopClient: vi.fn(),
    logout: vi.fn().mockResolvedValue(undefined),
    clearStores: vi.fn().mockResolvedValue(undefined),
    on: vi.fn(),
    removeListener: vi.fn(),
  } as unknown as MockMx;
};

describe('Router scoped guest enforcement and invite routes', () => {
  const queryPath = async (
    path: string,
    config: import('../../hooks/useClientConfig').ClientConfig = {},
    screenSize: ScreenSize = ScreenSize.Desktop
  ) => {
    const handler = createStaticHandler(createAppRoutes(config, screenSize));
    return handler.query(new Request(`https://app.example${path}`));
  };

  it('matches /invite/:code/ outside AuthLayout when signed out', async () => {
    const result = await queryPath('/invite/rtd-code/');
    expect(result).not.toBeInstanceOf(Response);
    if (!(result instanceof Response)) {
      expect(result.matches.map((m) => m.route.path)).toEqual([undefined, '/invite/:code/']);
    }
  });

  it('redirects / to /invite/:code/ when hashRouter is enabled and pathname is /invite/:code', async () => {
    setupGlobals({
      href: 'https://app.example/invite/hello%20world',
      pathname: '/invite/hello%20world',
    });
    const result = await queryPath('/', { hashRouter: { enabled: true } });
    expect(result).toBeInstanceOf(Response);
    expect((result as Response).headers.get('Location')).toBe('/invite/hello%20world');
  });

  it('skips setAfterLoginRedirectPath when signed out at /', async () => {
    setupGlobals({ href: 'https://app.example/', pathname: '/' });
    const result = await queryPath('/');
    expect(result).toBeInstanceOf(Response);
    expect((result as Response).headers.get('Location')).toBe('/login');
    expect(store.getItem('after_login_redirect_url')).toBeNull();
  });

  it('redirects scoped guests from every non-scoped route to their invited home room', async () => {
    const roomId = '!rtd:hs.test';
    const expected = '/home/!rtd%3Ahs.test';
    setScopedGuestSession('tok', 'DEV', '@guest:hs.test', 'https://hs.test', roomId, store);

    const blockedRoutes = [
      '/',
      '/home/',
      '/home/create/',
      '/home/join/',
      '/home/search/',
      '/direct/',
      '/direct/create/',
      '/direct/!dm:hs.test/',
      '/desk/void/',
      '/create',
      '/!space:hs.test/',
      '/!space:hs.test/lobby/',
      '/!space:hs.test/!other:hs.test/',
      '/explore/',
      '/explore/featured/',
      '/inbox/',
      '/inbox/notifications/',
      '/nonexistent-path',
    ];

    await Promise.all(
      blockedRoutes.map(async (route) => {
        const res = await queryPath(route, {}, ScreenSize.Desktop);
        expect(res, `Expected ${route} to redirect`).toBeInstanceOf(Response);
        expect((res as Response).headers.get('Location')).toBe(expected);
      })
    );

    // Mobile /home/ must redirect too
    const mobileHome = await queryPath('/home/', {}, ScreenSize.Mobile);
    expect(mobileHome).toBeInstanceOf(Response);
    expect((mobileHome as Response).headers.get('Location')).toBe(expected);

    // Allowed scoped room route does not redirect
    const allowed = await queryPath(expected, {}, ScreenSize.Desktop);
    expect(allowed).not.toBeInstanceOf(Response);
  });
});

describe('EstatePageNav and PageRoot in guest shell', () => {
  it('returns null from EstatePageNav without mounting EstateNavigator when scoped guest', () => {
    setScopedGuestSession('tok', 'DEV', '@guest:hs.test', 'https://hs.test', '!rtd:hs.test', store);
    const html = renderToString(
      <ScreenSizeProvider value={ScreenSize.Desktop}>
        <MemoryRouter initialEntries={['/home/!rtd%3Ahs.test/']}>
          <EstatePageNav path="/home/" />
        </MemoryRouter>
      </ScreenSizeProvider>
    );
    expect(html).toBe('');
    expect(mockEstateNavigator).not.toHaveBeenCalled();
  });

  it('mounts EstateNavigator when session is not scoped', () => {
    setFallbackSession('tok', 'DEV', '@alice:hs.test', 'https://hs.test', store);
    const html = renderToString(
      <ScreenSizeProvider value={ScreenSize.Desktop}>
        <MemoryRouter initialEntries={['/home/']}>
          <EstatePageNav path="/home/" />
        </MemoryRouter>
      </ScreenSizeProvider>
    );
    expect(html).toContain('estate-navigator');
    expect(mockEstateNavigator).toHaveBeenCalledTimes(1);
  });

  it('omits the vertical divider in PageRoot when nav is absent or scoped guest is active', () => {
    setFallbackSession('tok', 'DEV', '@alice:hs.test', 'https://hs.test', store);
    const withNav = renderToString(
      <ScreenSizeProvider value={ScreenSize.Desktop}>
        <PageRoot nav={<div>nav</div>}>
          <div>body</div>
        </PageRoot>
      </ScreenSizeProvider>
    );
    const withoutNav = renderToString(
      <ScreenSizeProvider value={ScreenSize.Desktop}>
        <PageRoot nav={undefined}>
          <div>body</div>
        </PageRoot>
      </ScreenSizeProvider>
    );
    expect(withNav.length).toBeGreaterThan(withoutNav.length);

    setScopedGuestSession('tok', 'DEV', '@guest:hs.test', 'https://hs.test', '!rtd:hs.test', store);
    const guestWithNavProp = renderToString(
      <ScreenSizeProvider value={ScreenSize.Desktop}>
        <PageRoot nav={<div>nav-stub</div>}>
          <div>body</div>
        </PageRoot>
      </ScreenSizeProvider>
    );
    expect(guestWithNavProp).not.toContain('nav-stub');
    expect(guestWithNavProp).toBe(withoutNav);
  });
});

describe('HomeRouteRoomProvider and useRoomNavigate clamping', () => {
  it('renders room children directly when joined to scopedRoomId, bypassing JoinBeforeNavigate', () => {
    const roomId = '!rtd:hs.test';
    setScopedGuestSession('tok', 'DEV', '@guest:hs.test', 'https://hs.test', roomId, store);
    const mx = makeMockMx([makeMockRoom(roomId, 'join')]);

    const html = renderToString(
      <MatrixClientProvider value={mx}>
        <MemoryRouter initialEntries={['/home/!rtd%3Ahs.test/']}>
          <Routes>
            <Route
              path="/home/:roomIdOrAlias/"
              element={
                <HomeRouteRoomProvider>
                  <div>inside-rtd-room</div>
                </HomeRouteRoomProvider>
              }
            />
          </Routes>
        </MemoryRouter>
      </MatrixClientProvider>
    );
    expect(html).toContain('inside-rtd-room');
    expect(mockJoinBeforeNavigate).not.toHaveBeenCalled();
  });

  it('never mounts JoinBeforeNavigate and shows Sign out fallback when scoped room is unjoined', () => {
    const roomId = '!rtd:hs.test';
    setScopedGuestSession('tok', 'DEV', '@guest:hs.test', 'https://hs.test', roomId, store);
    const mx = makeMockMx([]);

    const html = renderToString(
      <MatrixClientProvider value={mx}>
        <MemoryRouter initialEntries={['/home/!rtd%3Ahs.test/']}>
          <Routes>
            <Route
              path="/home/:roomIdOrAlias/"
              element={
                <HomeRouteRoomProvider>
                  <div>inside-rtd-room</div>
                </HomeRouteRoomProvider>
              }
            />
          </Routes>
        </MemoryRouter>
      </MatrixClientProvider>
    );
    expect(html).not.toContain('inside-rtd-room');
    expect(html).toContain('Room unavailable');
    expect(html).toContain('Sign out');
    expect(mockJoinBeforeNavigate).not.toHaveBeenCalled();
  });

  it('redirects HomeRouteRoomProvider to scopedRoomId when another roomId is visited', () => {
    const roomId = '!rtd:hs.test';
    setScopedGuestSession('tok', 'DEV', '@guest:hs.test', 'https://hs.test', roomId, store);
    const mx = makeMockMx([makeMockRoom('!other:hs.test', 'join')]);

    const html = renderToString(
      <MatrixClientProvider value={mx}>
        <MemoryRouter initialEntries={['/home/!other%3Ahs.test/']}>
          <Routes>
            <Route
              path="/home/:roomIdOrAlias/"
              element={
                <HomeRouteRoomProvider>
                  <div>should-not-render</div>
                </HomeRouteRoomProvider>
              }
            />
          </Routes>
        </MemoryRouter>
      </MatrixClientProvider>
    );
    expect(html).not.toContain('should-not-render');
    expect(mockNavigateComponent).toHaveBeenCalledWith({
      to: '/home/!rtd%3Ahs.test',
      replace: true,
    });
    expect(mockJoinBeforeNavigate).not.toHaveBeenCalled();
  });

  it('clamps useRoomNavigate navigateSpace and navigateRoom to scopedRoomId', () => {
    const roomId = '!rtd:hs.test';
    setScopedGuestSession('tok', 'DEV', '@guest:hs.test', 'https://hs.test', roomId, store);
    const mx = makeMockMx([makeMockRoom(roomId, 'join')]);
    let navApi: ReturnType<typeof useRoomNavigate> | undefined;

    function Probe() {
      navApi = useRoomNavigate();
      return null;
    }

    renderToString(
      <MatrixClientProvider value={mx}>
        <MemoryRouter initialEntries={['/home/!rtd%3Ahs.test/']}>
          <Probe />
        </MemoryRouter>
      </MatrixClientProvider>
    );

    expect(navApi).toBeDefined();
    navApi?.navigateSpace('!space:hs.test');
    expect(mockNavigateSpy).toHaveBeenCalledWith('/home/!rtd%3Ahs.test');

    mockNavigateSpy.mockClear();
    navApi?.navigateRoom('!other:hs.test', '$evt', { replace: true });
    expect(mockNavigateSpy).toHaveBeenCalledWith('/home/!rtd%3Ahs.test', { replace: true });

    mockNavigateSpy.mockClear();
    navApi?.navigateRoom(roomId, '$evt', { replace: true });
    expect(mockNavigateSpy).toHaveBeenCalledWith('/home/!rtd%3Ahs.test/%24evt', { replace: true });
  });
});

describe('RoomViewHeader, RoomMenu, and UserRoomProfile guest gating', () => {
  const renderWithRoom = (ui: React.ReactElement, screenSize: ScreenSize = ScreenSize.Desktop) => {
    const room = makeMockRoom('!rtd:hs.test', 'join');
    const mx = makeMockMx([room], '@guest_1:hs.test');
    return renderToString(
      <ClientConfigProvider value={{}}>
        <ScreenSizeProvider value={screenSize}>
          <MatrixClientProvider value={mx}>
            <SpecVersionsProvider value={{ versions: ['v1.11'] }}>
              <AutoDiscoveryInfoProvider
                value={{ 'm.homeserver': { base_url: 'https://hs.test' } }}
              >
                <PowerLevelsContextProvider
                  value={{ users_default: 0, invite: 50, kick: 50, ban: 50 }}
                >
                  <RoomsNotificationPreferencesProvider
                    value={{ mute: new Set(), specialMessages: new Set(), allMessages: new Set() }}
                  >
                    <RoomProvider value={room}>
                      <IsDirectRoomProvider value={false}>
                        <MemoryRouter>{ui}</MemoryRouter>
                      </IsDirectRoomProvider>
                    </RoomProvider>
                  </RoomsNotificationPreferencesProvider>
                </PowerLevelsContextProvider>
              </AutoDiscoveryInfoProvider>
            </SpecVersionsProvider>
          </MatrixClientProvider>
        </ScreenSizeProvider>
      </ClientConfigProvider>
    );
  };

  it('shows Sign out in RoomViewHeader (desktop and mobile) and gates BackRouteHandler/Search/callView Members', () => {
    setScopedGuestSession(
      'tok',
      'DEV',
      '@guest_1:hs.test',
      'https://hs.test',
      '!rtd:hs.test',
      store
    );
    const desktopHtml = renderWithRoom(<RoomViewHeader />, ScreenSize.Desktop);
    expect(desktopHtml).toContain('Sign out');

    const callViewHtml = renderWithRoom(<RoomViewHeader callView />, ScreenSize.Desktop);
    expect(callViewHtml).toContain('Sign out');
    expect(callViewHtml).not.toContain('Members');

    const mobileHtml = renderWithRoom(<RoomViewHeader />, ScreenSize.Mobile);
    expect(mobileHtml).toContain('aria-label="Sign out"');
  });

  it('omits Invite, Room Settings, Leave Room and shows Sign out in RoomMenu for scoped guests', () => {
    const room = makeMockRoom('!rtd:hs.test', 'join');
    const guestMenuHtml = renderWithRoom(
      <RoomMenu room={room} scopedGuest requestClose={vi.fn()} onSignOut={vi.fn()} />
    );
    expect(guestMenuHtml).not.toContain('Invite');
    expect(guestMenuHtml).not.toContain('Room Settings');
    expect(guestMenuHtml).not.toContain('Leave Room');
    expect(guestMenuHtml).toContain('Copy Link');
    expect(guestMenuHtml).toContain('Sign out');

    const fullMenuHtml = renderWithRoom(
      <RoomMenu room={room} scopedGuest={false} requestClose={vi.fn()} />
    );
    expect(fullMenuHtml).toContain('Invite');
    expect(fullMenuHtml).toContain('Room Settings');
    expect(fullMenuHtml).toContain('Leave Room');
    expect(fullMenuHtml).not.toContain('Sign out');
  });

  it('hides Message DM button and dead profile chips in UserRoomProfile for scoped guests', () => {
    setScopedGuestSession(
      'tok',
      'DEV',
      '@guest_1:hs.test',
      'https://hs.test',
      '!rtd:hs.test',
      store
    );
    const guestProfileHtml = renderWithRoom(<UserRoomProfile userId="@alice:hs.test" />);
    expect(guestProfileHtml).toContain('Share');
    expect(guestProfileHtml).not.toContain('Message');
    expect(guestProfileHtml).not.toContain('hs.test');
    expect(guestProfileHtml).not.toContain('Member');
    expect(guestProfileHtml).not.toContain('Mutual Rooms');
    expect(guestProfileHtml).not.toContain('Power');
    expect(guestProfileHtml).not.toContain('Creator');

    setFallbackSession('tok', 'DEV', '@bob:hs.test', 'https://hs.test', store);
    const memberProfileHtml = renderWithRoom(<UserRoomProfile userId="@alice:hs.test" />);
    expect(memberProfileHtml).toContain('Share');
    expect(memberProfileHtml).toContain('Message');
    expect(memberProfileHtml).toContain('hs.test');
    expect(memberProfileHtml).toContain('Member');
  });

  it('gates RoomIntro Invite Member and Join Old Room for scoped guests', () => {
    const roomWithPred = makeMockRoom('!rtd:hs.test', 'join', {
      'm.room.create': { predecessor: { room_id: '!old:hs.test' } },
    });
    const mx = makeMockMx([roomWithPred], '@guest_1:hs.test');
    const renderIntro = () =>
      renderToString(
        <MatrixClientProvider value={mx}>
          <SpecVersionsProvider value={{ versions: ['v1.11'] }}>
            <MemoryRouter>
              <RoomIntro room={roomWithPred} />
            </MemoryRouter>
          </SpecVersionsProvider>
        </MatrixClientProvider>
      );

    setScopedGuestSession(
      'tok',
      'DEV',
      '@guest_1:hs.test',
      'https://hs.test',
      '!rtd:hs.test',
      store
    );
    const guestHtml = renderIntro();
    expect(guestHtml).not.toContain('Invite Member');
    expect(guestHtml).not.toContain('Join Old Room');
    expect(guestHtml).not.toContain('Open Old Room');

    setFallbackSession('tok', 'DEV', '@bob:hs.test', 'https://hs.test', store);
    const memberHtml = renderIntro();
    expect(memberHtml).toContain('Invite Member');
    expect(memberHtml).toContain('Join Old Room');
  });

  it('gates RoomTombstone Join New Room for scoped guests', () => {
    const room = makeMockRoom('!rtd:hs.test', 'join');
    const mx = makeMockMx([room], '@guest_1:hs.test');
    const renderTombstone = () =>
      renderToString(
        <MatrixClientProvider value={mx}>
          <MemoryRouter>
            <RoomTombstone
              roomId="!rtd:hs.test"
              replacementRoomId="!new:hs.test"
              body="Room moved"
            />
          </MemoryRouter>
        </MatrixClientProvider>
      );

    setScopedGuestSession(
      'tok',
      'DEV',
      '@guest_1:hs.test',
      'https://hs.test',
      '!rtd:hs.test',
      store
    );
    const guestHtml = renderTombstone();
    expect(guestHtml).toContain('Room moved');
    expect(guestHtml).not.toContain('Join New Room');
    expect(guestHtml).not.toContain('Open New Room');

    setFallbackSession('tok', 'DEV', '@bob:hs.test', 'https://hs.test', store);
    expect(renderTombstone()).toContain('Join New Room');
  });

  it('omits startdm, join, leave, and invite slash commands for scoped guests', () => {
    const room = makeMockRoom('!rtd:hs.test', 'join');
    const mx = makeMockMx([room], '@guest_1:hs.test');
    let captured: ReturnType<typeof useCommands> | undefined;

    function CommandProbe() {
      captured = useCommands(mx, room);
      return null;
    }

    setScopedGuestSession(
      'tok',
      'DEV',
      '@guest_1:hs.test',
      'https://hs.test',
      '!rtd:hs.test',
      store
    );
    renderToString(
      <MatrixClientProvider value={mx}>
        <MemoryRouter>
          <CommandProbe />
        </MemoryRouter>
      </MatrixClientProvider>
    );
    expect(captured).toBeDefined();
    expect(captured).not.toHaveProperty('startdm');
    expect(captured).not.toHaveProperty('join');
    expect(captured).not.toHaveProperty('leave');
    expect(captured).not.toHaveProperty('invite');
    expect(captured).toHaveProperty('me');
    expect(captured).toHaveProperty('shrug');

    setFallbackSession('tok', 'DEV', '@bob:hs.test', 'https://hs.test', store);
    renderToString(
      <MatrixClientProvider value={mx}>
        <MemoryRouter>
          <CommandProbe />
        </MemoryRouter>
      </MatrixClientProvider>
    );
    expect(captured).toHaveProperty('startdm');
    expect(captured).toHaveProperty('join');
    expect(captured).toHaveProperty('leave');
    expect(captured).toHaveProperty('invite');
  });
});

describe('Logout, removeFallbackSession, and softLogout guest behavior', () => {
  it('removeFallbackSession clears ratatoskr_scoped_room_id', () => {
    setScopedGuestSession('tok', 'DEV', '@guest:hs.test', 'https://hs.test', '!rtd:hs.test', store);
    expect(getScopedGuestRoomId(store)).toBe('!rtd:hs.test');
    removeFallbackSession(store);
    expect(store.getItem(SCOPED_GUEST_ROOM_KEY)).toBeNull();
    expect(getScopedGuestRoomId(store)).toBeUndefined();
  });

  it('hard-wipes scoped guests on SessionLoggedOut even when soft_logout === true', async () => {
    setScopedGuestSession('tok', 'DEV', '@guest:hs.test', 'https://hs.test', '!rtd:hs.test', store);
    const wipe = vi.fn().mockResolvedValue(undefined);
    const reload = vi.fn();
    const stop = vi.fn();
    const forgetSessionInWorker = vi.fn();

    const handler = createLogoutHandler({
      storage: store,
      stop,
      wipe,
      reload,
      forgetSessionInWorker,
    });

    await handler({ data: { soft_logout: true } });

    expect(stop).toHaveBeenCalledTimes(1);
    expect(wipe).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(forgetSessionInWorker).not.toHaveBeenCalled();
    expect(getSoftLogout(store)).toBeUndefined();
  });

  it('logoutClient resets location before reload when logging out a scoped guest, including hashRouter pathname', async () => {
    const { reload, replaceState } = setupGlobals({
      href: 'https://app.example/home/!rtd%3Ahs.test/',
      pathname: '/home/!rtd%3Ahs.test/',
      hash: '',
    });
    setScopedGuestSession('tok', 'DEV', '@guest:hs.test', 'https://hs.test', '!rtd:hs.test', store);
    const mx = makeMockMx([]);

    await actualLogoutClient(mx);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/');
    expect(reload).toHaveBeenCalledTimes(1);

    const hashRig = setupGlobals({
      href: 'https://app.example/invite/code/#/home/!rtd%3Ahs.test/',
      pathname: '/invite/code/',
      hash: '#/home/!rtd%3Ahs.test/',
    });
    setScopedGuestSession('tok', 'DEV', '@guest:hs.test', 'https://hs.test', '!rtd:hs.test', store);
    await actualLogoutClient(mx);
    expect(hashRig.replaceState).toHaveBeenCalledWith(null, '', '/');
    expect((window.location as { hash: string }).hash).toBe('#/');
    expect(hashRig.reload).toHaveBeenCalledTimes(1);
  });

  it('ClientRoot SessionLoggedOut handler resets guest URL before reload without poisoning after_login_redirect_url', async () => {
    const hashRig = setupGlobals({
      href: 'https://app.example/invite/code/#/home/!rtd%3Ahs.test/',
      pathname: '/invite/code/',
      hash: '#/home/!rtd%3Ahs.test/',
    });
    setScopedGuestSession('tok', 'DEV', '@guest:hs.test', 'https://hs.test', '!rtd:hs.test', store);
    const mx = makeMockMx([]);
    const handleLogout = createClientLogoutHandler(mx, store, window);

    await handleLogout({ data: { soft_logout: true } } as never);

    expect(hashRig.replaceState).toHaveBeenCalledWith(null, '', '/');
    expect((window.location as { hash: string }).hash).toBe('#/');
    expect(hashRig.reload).toHaveBeenCalledTimes(1);
    expect(getScopedGuestRoomId(store)).toBeUndefined();
    expect(getSoftLogout(store)).toBeUndefined();

    // Simulate reload at '/' after reset
    setupGlobals({ href: 'https://app.example/', pathname: '/', hash: '' });
    const handler = createStaticHandler(createAppRoutes({}, ScreenSize.Desktop));
    const res = await handler.query(new Request('https://app.example/'));
    expect(res).toBeInstanceOf(Response);
    expect((res as Response).headers.get('Location')).toBe('/login');
    expect(store.getItem('after_login_redirect_url')).toBeNull();
  });
});
