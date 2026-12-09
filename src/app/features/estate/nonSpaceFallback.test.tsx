import React, { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider as JotaiProvider, createStore } from 'jotai';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorCode } from '../../cs-errorcode';
import { StateEvent } from '../../../types/matrix/room';
import { ClientConfig, ClientConfigProvider } from '../../hooks/useClientConfig';
import { MatrixClientProvider } from '../../hooks/useMatrixClient';
import { ScreenSize, ScreenSizeProvider } from '../../hooks/useScreenSize';
import { RoomsNotificationPreferencesProvider } from '../../hooks/useRoomsNotificationPreferences';
import { allRoomsAtom } from '../../state/room-list/roomList';
import { allInvitesAtom } from '../../state/room-list/inviteList';
import { mDirectAtom } from '../../state/mDirectList';
import { isForbiddenMatrixError, shouldRetrySpaceHierarchy } from '../../hooks/useSpaceHierarchy';

vi.hoisted(() => {
  const noopEl = () => ({
    setAttribute: () => undefined,
    appendChild: () => undefined,
    textContent: '',
    innerHTML: '',
  });
  vi.stubGlobal('document', {
    createElement: noopEl,
    createTextNode: noopEl,
    head: { appendChild: () => undefined },
  });
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
  });
  vi.stubGlobal('window', {
    navigator: { platform: 'Linux' },
    matchMedia: () => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  });
});

let hierarchyState: {
  fetching: boolean;
  error: Error | null;
  rooms: Map<string, unknown>;
} = {
  fetching: false,
  error: null,
  rooms: new Map(),
};

let homeRoomsValue: string[] = [];

vi.mock('../../hooks/useSpaceHierarchy', async () => {
  const actual = await vi.importActual<typeof import('../../hooks/useSpaceHierarchy')>(
    '../../hooks/useSpaceHierarchy'
  );
  return {
    ...actual,
    useFetchSpaceHierarchyLevel: () => hierarchyState,
  };
});

vi.mock('../../hooks/useStateEventCallback', () => ({
  useStateEventCallback: () => undefined,
}));

vi.mock('../../hooks/useCallEmbed', () => ({
  useCallEmbed: () => null,
}));

vi.mock('../../state/hooks/closedNavCategories', async () => {
  const { atom } = await import('jotai');
  const closedAtom = atom(new Set<string>());
  return {
    useClosedNavCategoriesAtom: () => closedAtom,
  };
});

vi.mock('../room-nav', () => ({
  RoomNavCategoryButton: ({ closed, children }: { closed?: boolean; children: ReactNode }) => (
    <button type="button" aria-expanded={closed === undefined ? undefined : !closed}>
      {children}
    </button>
  ),
  RoomNavItem: ({ room, linkPath }: { room: { name: string }; linkPath: string }) => (
    <a href={linkPath}>{room.name}</a>
  ),
}));

vi.mock('../../pages/client/sidebar', () => ({
  UnverifiedTab: () => null,
  InboxTab: () => null,
  SettingsTab: () => <div data-testid="settings-tab">SettingsTab</div>,
}));

vi.mock('../scene/SceneViewEntry', () => ({
  SceneViewEntry: () => null,
}));

vi.mock('../desk', () => ({
  DeskEntry: () => null,
}));

vi.mock('../../pages/client/home/useHomeRooms', () => ({
  useHomeRooms: () => homeRoomsValue,
}));

vi.mock('../../features/join-before-navigate', () => ({
  JoinBeforeNavigate: ({ roomIdOrAlias }: { roomIdOrAlias: string }) => (
    <div data-testid="join-before-navigate">{`JoinBeforeNavigate:${roomIdOrAlias}`}</div>
  ),
}));

vi.mock('../../hooks/useRoom', () => ({
  RoomProvider: ({ value, children }: { value: { roomId: string }; children: ReactNode }) => (
    <div data-testid="room-provider" data-room-id={value.roomId}>
      {children}
    </div>
  ),
  IsDirectRoomProvider: ({ value, children }: { value: boolean; children: ReactNode }) => (
    <div data-testid="direct-provider" data-direct={String(value)}>
      {children}
    </div>
  ),
}));

let EstateNavigator: typeof import('./EstateNavigator').EstateNavigator;
let HomeRouteRoomProvider: typeof import('../../pages/client/home/RoomProvider').HomeRouteRoomProvider;

beforeAll(async () => {
  ({ EstateNavigator } = await import('./EstateNavigator'));
  ({ HomeRouteRoomProvider } = await import('../../pages/client/home/RoomProvider'));
}, 120_000);

class FakeMatrixError extends Error {
  errcode: ErrorCode;

  httpStatus?: number;

  data: { errcode: ErrorCode; error: string };

  constructor(errcode: ErrorCode, httpStatus?: number, message = 'Matrix error') {
    super(message);
    this.name = 'MatrixError';
    this.errcode = errcode;
    this.httpStatus = httpStatus;
    this.data = { errcode, error: message };
  }
}

type MockRoomOpts = {
  roomId: string;
  name: string;
  canonicalAlias?: string | null;
  membership?: 'join' | 'invite' | 'leave';
  isSpace?: boolean;
  isDirectInvite?: boolean;
};

const makeRoom = ({
  roomId,
  name,
  canonicalAlias = null,
  membership = 'join',
  isSpace = false,
  isDirectInvite = false,
}: MockRoomOpts) => {
  const getStateEvents = (eventType: string) => {
    if (eventType === StateEvent.RoomCreate) {
      return {
        getContent: () => ({ type: isSpace ? 'm.space' : undefined }),
      };
    }
    return undefined;
  };
  return {
    roomId,
    name,
    getCanonicalAlias: () => canonicalAlias,
    getAltAliases: () => [],
    isSpaceRoom: () => isSpace,
    getMyMembership: () => membership,
    getMember: () =>
      isDirectInvite ? { events: { member: { getContent: () => ({ is_direct: true }) } } } : null,
    currentState: { getStateEvents },
    getLiveTimeline: () => ({
      getState: () => ({ getStateEvents }),
    }),
  };
};

const makeMatrixClient = (roomsList: ReturnType<typeof makeRoom>[]) => {
  const byId = new Map(roomsList.map((r) => [r.roomId, r]));
  return {
    getRoom: (id?: string) => (id ? byId.get(id) ?? null : null),
    getRooms: () => roomsList,
    getDomain: () => 'gamecult.org',
    getUserId: () => '@alice:gamecult.org',
    getSafeUserId: () => '@alice:gamecult.org',
    getUser: () => null,
    getAccountData: () => undefined,
    on: () => undefined,
    off: () => undefined,
    removeListener: () => undefined,
  };
};

const CONFIG: ClientConfig = {
  featuredCommunities: { spaces: ['#gamecult:gamecult.org'] },
  fileZoneShare: { enabled: true },
};

describe('isForbiddenMatrixError and space hierarchy retry', () => {
  it('matches MatrixError-shaped errors and plain error objects with 403 or M_FORBIDDEN', () => {
    expect(isForbiddenMatrixError(new FakeMatrixError(ErrorCode.M_FORBIDDEN, 403, 'Nope'))).toBe(
      true
    );
    expect(
      isForbiddenMatrixError(new FakeMatrixError(ErrorCode.M_FORBIDDEN, undefined, 'Nope'))
    ).toBe(true);
    expect(isForbiddenMatrixError({ httpStatus: 403 })).toBe(true);
    expect(isForbiddenMatrixError({ errcode: ErrorCode.M_FORBIDDEN })).toBe(true);
    expect(isForbiddenMatrixError({ data: { errcode: ErrorCode.M_FORBIDDEN } })).toBe(true);
  });

  it('rejects 500, network errors, and non-objects', () => {
    expect(isForbiddenMatrixError(new FakeMatrixError(ErrorCode.M_UNKNOWN, 500, 'Boom'))).toBe(
      false
    );
    expect(isForbiddenMatrixError({ httpStatus: 500 })).toBe(false);
    expect(isForbiddenMatrixError(new Error('Failed to fetch'))).toBe(false);
    expect(isForbiddenMatrixError(null)).toBe(false);
    expect(isForbiddenMatrixError(undefined)).toBe(false);
  });

  it('skips retries on 403/M_FORBIDDEN and retries up to 5 times on 500', () => {
    const forbidden = new FakeMatrixError(ErrorCode.M_FORBIDDEN, 403, 'Forbidden');
    const serverErr = new FakeMatrixError(ErrorCode.M_UNKNOWN, 500, 'Server error');

    expect(shouldRetrySpaceHierarchy(0, forbidden)).toBe(false);
    expect(shouldRetrySpaceHierarchy(0, { httpStatus: 403 })).toBe(false);

    expect(shouldRetrySpaceHierarchy(0, serverErr)).toBe(true);
    expect(shouldRetrySpaceHierarchy(4, serverErr)).toBe(true);
    expect(shouldRetrySpaceHierarchy(5, serverErr)).toBe(false);
  });
});

describe('EstateNavigator non-Space fallback', () => {
  beforeEach(() => {
    hierarchyState = { fetching: false, error: null, rooms: new Map() };
  });

  const renderNavigator = ({
    roomsList,
    joinedIds,
    invitedIds = [],
    rootIdResult,
    rootErrorResult,
  }: {
    roomsList: ReturnType<typeof makeRoom>[];
    joinedIds: string[];
    invitedIds?: string[];
    rootIdResult?: string;
    rootErrorResult?: Error;
  }) => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    if (rootIdResult !== undefined) {
      queryClient.setQueryData(['estate-root', '#gamecult:gamecult.org'], rootIdResult);
    }
    if (rootErrorResult) {
      const query = queryClient
        .getQueryCache()
        .build(queryClient, { queryKey: ['estate-root', '#gamecult:gamecult.org'] });
      query.setState({ status: 'error', error: rootErrorResult });
    }
    queryClient.setQueryData(['commons-room', 'gamecult.org'], {
      found: true,
      roomId: '!commons:gamecult.org',
      via: ['gamecult.org'],
    });

    const store = createStore();
    store.set(allRoomsAtom, { type: 'INITIALIZE', rooms: joinedIds });
    store.set(allInvitesAtom, { type: 'INITIALIZE', rooms: invitedIds });
    store.set(mDirectAtom, { type: 'INITIALIZE', rooms: new Set<string>() });

    const mx = makeMatrixClient(roomsList);

    return renderToStaticMarkup(
      <ClientConfigProvider value={CONFIG}>
        <MatrixClientProvider value={mx as never}>
          <QueryClientProvider client={queryClient}>
            <JotaiProvider store={store}>
              <ScreenSizeProvider value={ScreenSize.Desktop}>
                <RoomsNotificationPreferencesProvider
                  value={{
                    mute: new Set(),
                    specialMessages: new Set(),
                    allMessages: new Set(),
                  }}
                >
                  <MemoryRouter>
                    <EstateNavigator />
                  </MemoryRouter>
                </RoomsNotificationPreferencesProvider>
              </ScreenSizeProvider>
            </JotaiProvider>
          </QueryClientProvider>
        </MatrixClientProvider>
      </ClientConfigProvider>
    );
  };

  it('renders joined #rtd room cleanly without error banner, Commons, or EntryPoints on 403 hierarchy', () => {
    hierarchyState = {
      fetching: false,
      error: new FakeMatrixError(ErrorCode.M_FORBIDDEN, 403, 'Not in space'),
      rooms: new Map(),
    };
    const rtdRoom = makeRoom({
      roomId: '!rtd:gamecult.org',
      name: 'RTD',
      canonicalAlias: '#rtd:gamecult.org',
      membership: 'join',
    });

    const html = renderNavigator({
      roomsList: [rtdRoom],
      joinedIds: ['!rtd:gamecult.org'],
      rootIdResult: '!gamecult:gamecult.org',
    });

    expect(html).toContain('RTD');
    expect(html).toContain('href="/home/%23rtd%3Agamecult.org"');
    expect(html).toContain('SettingsTab');
    expect(html).not.toContain('Could not load the room list');
    expect(html).not.toContain('Could not find the GameCult space');
    expect(html).not.toContain('Commons');
    expect(html).not.toContain('Create Room');
    expect(html).not.toContain('Join with Address');
  });

  it('renders joined #rtd room cleanly when rootId lookup fails with 403/404', () => {
    const rtdRoom = makeRoom({
      roomId: '!rtd:gamecult.org',
      name: 'RTD',
      canonicalAlias: '#rtd:gamecult.org',
      membership: 'join',
    });

    const html = renderNavigator({
      roomsList: [rtdRoom],
      joinedIds: ['!rtd:gamecult.org'],
      rootErrorResult: new FakeMatrixError(ErrorCode.M_NOT_FOUND, 404, 'Not found'),
    });

    expect(html).toContain('RTD');
    expect(html).toContain('href="/home/%23rtd%3Agamecult.org"');
    expect(html).toContain('SettingsTab');
    expect(html).not.toContain('Could not find the GameCult space');
    expect(html).not.toContain('Could not load the room list');
    expect(html).not.toContain('Commons');
    expect(html).not.toContain('Create Room');
    expect(html).not.toContain('Join with Address');
  });

  it('handles 0 joined rooms + 403/404 rootId without dead error or EntryPoints, and renders pending DM invites', () => {
    const htmlEmpty = renderNavigator({
      roomsList: [],
      joinedIds: [],
      rootErrorResult: new FakeMatrixError(ErrorCode.M_NOT_FOUND, 404, 'Not found'),
    });

    expect(htmlEmpty).toContain('SettingsTab');
    expect(htmlEmpty).not.toContain('Could not find the GameCult space');
    expect(htmlEmpty).not.toContain('Could not load the room list');
    expect(htmlEmpty).not.toContain('Create Room');
    expect(htmlEmpty).not.toContain('Join with Address');
    expect(htmlEmpty).not.toContain('Commons');

    const dmInvite = makeRoom({
      roomId: '!dm-invite:gamecult.org',
      name: 'Ada Lovelace',
      membership: 'invite',
      isDirectInvite: true,
    });
    const htmlWithDmInvite = renderNavigator({
      roomsList: [dmInvite],
      joinedIds: [],
      invitedIds: ['!dm-invite:gamecult.org'],
      rootErrorResult: new FakeMatrixError(ErrorCode.M_FORBIDDEN, 403, 'Forbidden'),
    });

    expect(htmlWithDmInvite).toContain('Direct Messages');
    expect(htmlWithDmInvite).toContain('Ada Lovelace');
    expect(htmlWithDmInvite).toContain('Join Ada Lovelace');
    expect(htmlWithDmInvite).toContain('SettingsTab');
    expect(htmlWithDmInvite).not.toContain('Could not find the GameCult space');
    expect(htmlWithDmInvite).not.toContain('Create Room');
    expect(htmlWithDmInvite).not.toContain('Commons');
  });

  it('does not flash EntryPoints or CommonsEntry while hierarchy is loading for non-Space users', () => {
    hierarchyState = {
      fetching: true,
      error: null,
      rooms: new Map(),
    };
    const rtdRoom = makeRoom({
      roomId: '!rtd:gamecult.org',
      name: 'RTD',
      canonicalAlias: '#rtd:gamecult.org',
      membership: 'join',
    });

    const htmlNonSpaceLoading = renderNavigator({
      roomsList: [rtdRoom],
      joinedIds: ['!rtd:gamecult.org'],
      rootIdResult: '!gamecult:gamecult.org',
    });

    expect(htmlNonSpaceLoading).toContain('RTD');
    expect(htmlNonSpaceLoading).toContain('SettingsTab');
    expect(htmlNonSpaceLoading).not.toContain('Create Room');
    expect(htmlNonSpaceLoading).not.toContain('Join with Address');
    expect(htmlNonSpaceLoading).not.toContain('Commons');

    const spaceRoom = makeRoom({
      roomId: '!gamecult:gamecult.org',
      name: 'GameCult',
      canonicalAlias: '#gamecult:gamecult.org',
      membership: 'join',
      isSpace: true,
    });
    const htmlSpaceLoading = renderNavigator({
      roomsList: [spaceRoom, rtdRoom],
      joinedIds: ['!gamecult:gamecult.org', '!rtd:gamecult.org'],
    });

    expect(htmlSpaceLoading).toContain('Create Room');
    expect(htmlSpaceLoading).toContain('Commons');
  });

  it('still shows EstateError on real 500/network hierarchy errors', () => {
    hierarchyState = {
      fetching: false,
      error: new FakeMatrixError(ErrorCode.M_UNKNOWN, 500, 'Internal Server Error'),
      rooms: new Map(),
    };
    const spaceRoom = makeRoom({
      roomId: '!gamecult:gamecult.org',
      name: 'GameCult',
      canonicalAlias: '#gamecult:gamecult.org',
      membership: 'join',
      isSpace: true,
    });
    const rtdRoom = makeRoom({
      roomId: '!rtd:gamecult.org',
      name: 'RTD',
      canonicalAlias: '#rtd:gamecult.org',
      membership: 'join',
    });

    const html = renderNavigator({
      roomsList: [spaceRoom, rtdRoom],
      joinedIds: ['!gamecult:gamecult.org', '!rtd:gamecult.org'],
      rootIdResult: '!gamecult:gamecult.org',
    });

    expect(html).toContain('Could not load the room list. Check your connection and reload.');
    expect(html).toContain('Create Room');
    expect(html).toContain('Commons');
  });

  it('still shows EstateError when rootId lookup fails with 500', () => {
    const rtdRoom = makeRoom({
      roomId: '!rtd:gamecult.org',
      name: 'RTD',
      canonicalAlias: '#rtd:gamecult.org',
      membership: 'join',
    });

    const html = renderNavigator({
      roomsList: [rtdRoom],
      joinedIds: ['!rtd:gamecult.org'],
      rootErrorResult: new FakeMatrixError(ErrorCode.M_UNKNOWN, 500, 'Server error'),
    });

    expect(html).toContain('Could not find the GameCult space. Check your connection and reload.');
  });

  it('keeps normal Space member navigator behavior unchanged', () => {
    const spaceRoom = makeRoom({
      roomId: '!gamecult:gamecult.org',
      name: 'GameCult',
      canonicalAlias: '#gamecult:gamecult.org',
      membership: 'join',
      isSpace: true,
    });
    const rtdRoom = makeRoom({
      roomId: '!rtd:gamecult.org',
      name: 'RTD',
      canonicalAlias: '#rtd:gamecult.org',
      membership: 'join',
    });
    hierarchyState = {
      fetching: false,
      error: null,
      rooms: new Map([
        [
          '!gamecult:gamecult.org',
          {
            room_id: '!gamecult:gamecult.org',
            name: 'GameCult',
            room_type: 'm.space',
            children_state: [
              { state_key: '!rtd:gamecult.org', content: { via: ['gamecult.org'] } },
            ],
          },
        ],
        [
          '!rtd:gamecult.org',
          {
            room_id: '!rtd:gamecult.org',
            name: 'RTD',
            canonical_alias: '#rtd:gamecult.org',
          },
        ],
      ]),
    };

    const html = renderNavigator({
      roomsList: [spaceRoom, rtdRoom],
      joinedIds: ['!gamecult:gamecult.org', '!rtd:gamecult.org'],
    });

    expect(html).toContain('Create Room');
    expect(html).toContain('Join with Address');
    expect(html).toContain('Commons');
    expect(html).toContain('RTD');
    expect(html).toContain('SettingsTab');
    expect(html).not.toContain('Could not load the room list');
  });
});

describe('HomeRouteRoomProvider', () => {
  const renderHomeRoomRoute = ({
    url,
    roomsList,
    homeRooms,
    allRooms,
    mDirects = new Set<string>(),
  }: {
    url: string;
    roomsList: ReturnType<typeof makeRoom>[];
    homeRooms: string[];
    allRooms: string[];
    mDirects?: Set<string>;
  }) => {
    homeRoomsValue = homeRooms;
    const store = createStore();
    store.set(allRoomsAtom, { type: 'INITIALIZE', rooms: allRooms });
    store.set(mDirectAtom, { type: 'INITIALIZE', rooms: mDirects });
    const mx = makeMatrixClient(roomsList);
    return renderToStaticMarkup(
      <MatrixClientProvider value={mx as never}>
        <JotaiProvider store={store}>
          <MemoryRouter initialEntries={[url]}>
            <Routes>
              <Route
                path="/home/:roomIdOrAlias"
                element={
                  <HomeRouteRoomProvider>
                    <div data-testid="room-opened">RoomOpened</div>
                  </HomeRouteRoomProvider>
                }
              />
            </Routes>
          </MemoryRouter>
        </JotaiProvider>
      </MatrixClientProvider>
    );
  };

  it('opens a joined non-space room via allRoomsAtom even when absent from useHomeRooms (Space member clicking /#/home/#rtd)', () => {
    const rtdRoom = makeRoom({
      roomId: '!rtd:gamecult.org',
      name: 'RTD',
      canonicalAlias: '#rtd:gamecult.org',
      membership: 'join',
    });

    const html = renderHomeRoomRoute({
      url: '/home/%23rtd%3Agamecult.org',
      roomsList: [rtdRoom],
      homeRooms: [],
      allRooms: ['!rtd:gamecult.org'],
    });

    expect(html).toContain('data-testid="room-provider"');
    expect(html).toContain('data-room-id="!rtd:gamecult.org"');
    expect(html).toContain('data-direct="false"');
    expect(html).toContain('RoomOpened');
    expect(html).not.toContain('JoinBeforeNavigate');
  });

  it('opens a joined DM room with IsDirectRoomProvider value={true}', () => {
    const dmRoom = makeRoom({
      roomId: '!dm:gamecult.org',
      name: 'DM',
      membership: 'join',
    });

    const html = renderHomeRoomRoute({
      url: '/home/!dm%3Agamecult.org',
      roomsList: [dmRoom],
      homeRooms: ['!dm:gamecult.org'],
      allRooms: ['!dm:gamecult.org'],
      mDirects: new Set(['!dm:gamecult.org']),
    });

    expect(html).toContain('data-testid="room-provider"');
    expect(html).toContain('data-room-id="!dm:gamecult.org"');
    expect(html).toContain('data-direct="true"');
    expect(html).toContain('RoomOpened');
    expect(html).not.toContain('JoinBeforeNavigate');
  });

  it('opens an orphan joined room (#rtd-only user)', () => {
    const rtdRoom = makeRoom({
      roomId: '!rtd:gamecult.org',
      name: 'RTD',
      canonicalAlias: '#rtd:gamecult.org',
      membership: 'join',
    });

    const html = renderHomeRoomRoute({
      url: '/home/%23rtd%3Agamecult.org',
      roomsList: [rtdRoom],
      homeRooms: ['!rtd:gamecult.org'],
      allRooms: ['!rtd:gamecult.org'],
    });

    expect(html).toContain('data-testid="room-provider"');
    expect(html).toContain('data-direct="false"');
    expect(html).toContain('RoomOpened');
    expect(html).not.toContain('JoinBeforeNavigate');
  });

  it('falls back to JoinBeforeNavigate for unjoined, left, missing, and space rooms', () => {
    const unjoined = makeRoom({
      roomId: '!other:gamecult.org',
      name: 'Other',
      canonicalAlias: '#other:gamecult.org',
      membership: 'invite',
    });
    const left = makeRoom({
      roomId: '!left:gamecult.org',
      name: 'Left',
      canonicalAlias: '#left:gamecult.org',
      membership: 'leave',
    });
    const space = makeRoom({
      roomId: '!gamecult:gamecult.org',
      name: 'GameCult',
      canonicalAlias: '#gamecult:gamecult.org',
      membership: 'join',
      isSpace: true,
    });

    const htmlUnjoined = renderHomeRoomRoute({
      url: '/home/%23other%3Agamecult.org',
      roomsList: [unjoined],
      homeRooms: [],
      allRooms: [],
    });
    expect(htmlUnjoined).toContain('JoinBeforeNavigate:#other:gamecult.org');
    expect(htmlUnjoined).not.toContain('RoomOpened');

    const htmlLeft = renderHomeRoomRoute({
      url: '/home/%23left%3Agamecult.org',
      roomsList: [left],
      homeRooms: [],
      allRooms: ['!left:gamecult.org'],
    });
    expect(htmlLeft).toContain('JoinBeforeNavigate:#left:gamecult.org');
    expect(htmlLeft).not.toContain('RoomOpened');

    const htmlMissing = renderHomeRoomRoute({
      url: '/home/%23missing%3Agamecult.org',
      roomsList: [],
      homeRooms: [],
      allRooms: [],
    });
    expect(htmlMissing).toContain('JoinBeforeNavigate:#missing:gamecult.org');
    expect(htmlMissing).not.toContain('RoomOpened');

    const htmlSpace = renderHomeRoomRoute({
      url: '/home/%23gamecult%3Agamecult.org',
      roomsList: [space],
      homeRooms: ['!gamecult:gamecult.org'],
      allRooms: ['!gamecult:gamecult.org'],
    });
    expect(htmlSpace).toContain('JoinBeforeNavigate:#gamecult:gamecult.org');
    expect(htmlSpace).not.toContain('RoomOpened');
  });
});
