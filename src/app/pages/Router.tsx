import React from 'react';
import {
  Outlet,
  Route,
  createBrowserRouter,
  createHashRouter,
  createRoutesFromElements,
  redirect,
} from 'react-router-dom';

import { ClientConfig } from '../hooks/useClientConfig';
import { authRoutes } from './auth/authRoutes';
import {
  DIRECT_PATH,
  DESK_PATH,
  EXPLORE_PATH,
  HOME_PATH,
  INBOX_PATH,
  SPACE_PATH,
  _CREATE_PATH,
  _FEATURED_PATH,
  _INVITES_PATH,
  _JOIN_PATH,
  _LOBBY_PATH,
  _NOTIFICATIONS_PATH,
  _ROOM_PATH,
  _SEARCH_PATH,
  _SERVER_PATH,
  CREATE_PATH,
} from './paths';
import {
  getAppPathFromHref,
  getExploreFeaturedPath,
  getHomePath,
  getHomeRoomPath,
  getInboxNotificationsPath,
  getInvitePath,
  getLoginPath,
  getOriginBaseUrl,
  getSpaceLobbyPath,
} from './pathUtils';
import { ClientBindAtoms, ClientLayout, ClientRoot } from './client';
import { HomeRouteRoomProvider, HomeSearch } from './client/home';
import { DirectCreate, DirectRouteRoomProvider } from './client/direct';
import { RouteSpaceProvider, SpaceRouteRoomProvider, SpaceSearch } from './client/space';
import { Explore, FeaturedRooms, PublicRooms } from './client/explore';
import { Notifications, Inbox, Invites } from './client/inbox';
import { setAfterLoginRedirectPath } from './afterLoginRedirectPath';
import { Room } from '../features/room';
import { Lobby } from '../features/lobby';
import { Desk } from '../features/desk';
import { WelcomePage } from './client/WelcomePage';
import { EstatePageNav } from './client/EstatePageNav';
import { PageRoot } from '../components/page';
import { ScreenSize } from '../hooks/useScreenSize';
import { MobileFriendlyPageNav } from './MobileFriendly';
import { ClientInitStorageAtom } from './client/ClientInitStorageAtom';
import { ClientNonUIFeatures } from './client/ClientNonUIFeatures';
import { AuthRouteThemeManager } from './ThemeManager';
import { ReceiveSelfDeviceVerification } from '../components/DeviceVerification';
import { AutoRestoreBackupOnVerification } from '../components/BackupRestore';
import { RoomSettingsRenderer } from '../features/room-settings';
import { ClientRoomsNotificationPreferences } from './client/ClientRoomsNotificationPreferences';
import { SpaceSettingsRenderer } from '../features/space-settings';
import { UserRoomProfileRenderer } from '../components/UserRoomProfileRenderer';
import { CreateRoomModalRenderer } from '../features/create-room';
import { HomeCreateRoom } from './client/home/CreateRoom';
import { Create } from './client/create';
import { CreateSpaceModalRenderer } from '../features/create-space';
import { SearchModalRenderer } from '../features/search';
import { getFallbackSession, getScopedGuestRoomId } from '../state/sessions';
import { CallStatusRenderer } from './CallStatusRenderer';
import { CallEmbedProvider } from '../components/CallEmbedProvider';
import { tryDecodeURIComponent } from '../utils/dom';

const redirectIfScopedGuest = () => {
  const scoped = getScopedGuestRoomId();
  return scoped ? redirect(getHomeRoomPath(scoped)) : null;
};

function FullClientModals() {
  if (getScopedGuestRoomId()) return null;
  return (
    <>
      <SearchModalRenderer />
      <CreateRoomModalRenderer />
      <CreateSpaceModalRenderer />
      <RoomSettingsRenderer />
      <SpaceSettingsRenderer />
    </>
  );
}

export const createAppRoutes = (clientConfig: ClientConfig, screenSize: ScreenSize) => {
  const { hashRouter } = clientConfig;
  const mobile = screenSize === ScreenSize.Mobile;

  return createRoutesFromElements(
    <Route>
      <Route
        index
        loader={() => {
          if (hashRouter?.enabled) {
            const match = window.location.pathname.match(/^\/invite\/([^/]+)\/?$/);
            if (match) {
              return redirect(getInvitePath(tryDecodeURIComponent(match[1])));
            }
          }
          if (getFallbackSession()) {
            const scoped = getScopedGuestRoomId();
            return redirect(scoped ? getHomeRoomPath(scoped) : getHomePath());
          }
          const afterLoginPath = getAppPathFromHref(
            getOriginBaseUrl(hashRouter),
            window.location.href
          );
          if (afterLoginPath && afterLoginPath !== '/') setAfterLoginRedirectPath(afterLoginPath);
          return redirect(getLoginPath());
        }}
      />
      {authRoutes()}

      <Route
        loader={() => {
          const session = getFallbackSession();
          if (!session) {
            const afterLoginPath = getAppPathFromHref(
              getOriginBaseUrl(hashRouter),
              window.location.href
            );
            if (afterLoginPath && afterLoginPath !== '/') {
              setAfterLoginRedirectPath(afterLoginPath);
            }
            return redirect(getLoginPath());
          }
          return null;
        }}
        element={
          <AuthRouteThemeManager>
            <ClientRoot>
              <ClientInitStorageAtom>
                <ClientRoomsNotificationPreferences>
                  <ClientBindAtoms>
                    <ClientNonUIFeatures>
                      <CallEmbedProvider>
                        <ClientLayout>
                          <Outlet />
                        </ClientLayout>
                        <CallStatusRenderer />
                      </CallEmbedProvider>
                      <FullClientModals />
                      <UserRoomProfileRenderer />
                      <ReceiveSelfDeviceVerification />
                      <AutoRestoreBackupOnVerification />
                    </ClientNonUIFeatures>
                  </ClientBindAtoms>
                </ClientRoomsNotificationPreferences>
              </ClientInitStorageAtom>
            </ClientRoot>
          </AuthRouteThemeManager>
        }
      >
        <Route
          path={HOME_PATH}
          element={
            <PageRoot nav={<EstatePageNav path={HOME_PATH} />}>
              <Outlet />
            </PageRoot>
          }
        >
          <Route index loader={redirectIfScopedGuest} element={mobile ? null : <WelcomePage />} />
          <Route path={_CREATE_PATH} loader={redirectIfScopedGuest} element={<HomeCreateRoom />} />
          <Route path={_JOIN_PATH} loader={redirectIfScopedGuest} element={<p>join</p>} />
          <Route path={_SEARCH_PATH} loader={redirectIfScopedGuest} element={<HomeSearch />} />
          <Route
            path={_ROOM_PATH}
            element={
              <HomeRouteRoomProvider>
                <Room />
              </HomeRouteRoomProvider>
            }
          />
        </Route>
        <Route
          path={DIRECT_PATH}
          loader={redirectIfScopedGuest}
          element={
            <PageRoot nav={<EstatePageNav path={DIRECT_PATH} />}>
              <Outlet />
            </PageRoot>
          }
        >
          {mobile ? null : <Route index element={<WelcomePage />} />}
          <Route path={_CREATE_PATH} element={<DirectCreate />} />
          <Route
            path={_ROOM_PATH}
            element={
              <DirectRouteRoomProvider>
                <Room />
              </DirectRouteRoomProvider>
            }
          />
        </Route>
        <Route
          path={SPACE_PATH}
          loader={redirectIfScopedGuest}
          element={
            <RouteSpaceProvider>
              <PageRoot nav={<EstatePageNav path={SPACE_PATH} />}>
                <Outlet />
              </PageRoot>
            </RouteSpaceProvider>
          }
        >
          {mobile ? null : (
            <Route
              index
              loader={({ params }) => {
                const scopedRedirect = redirectIfScopedGuest();
                if (scopedRedirect) return scopedRedirect;
                const { spaceIdOrAlias } = params;
                if (spaceIdOrAlias) {
                  return redirect(getSpaceLobbyPath(spaceIdOrAlias));
                }
                return null;
              }}
              element={<WelcomePage />}
            />
          )}
          <Route path={_LOBBY_PATH} element={<Lobby />} />
          <Route path={_SEARCH_PATH} element={<SpaceSearch />} />
          <Route
            path={_ROOM_PATH}
            element={
              <SpaceRouteRoomProvider>
                <Room />
              </SpaceRouteRoomProvider>
            }
          />
        </Route>
        <Route
          path={EXPLORE_PATH}
          loader={redirectIfScopedGuest}
          element={
            <PageRoot
              nav={
                <MobileFriendlyPageNav path={EXPLORE_PATH}>
                  <Explore />
                </MobileFriendlyPageNav>
              }
            >
              <Outlet />
            </PageRoot>
          }
        >
          {mobile ? null : (
            <Route
              index
              loader={() => redirectIfScopedGuest() ?? redirect(getExploreFeaturedPath())}
              element={<WelcomePage />}
            />
          )}
          <Route path={_FEATURED_PATH} element={<FeaturedRooms />} />
          <Route path={_SERVER_PATH} element={<PublicRooms />} />
        </Route>
        <Route
          path={DESK_PATH}
          loader={redirectIfScopedGuest}
          element={
            // The navigator shows beside the desk on wide screens; a phone shows the desk alone.
            <PageRoot nav={<EstatePageNav path={HOME_PATH} />}>
              <Desk />
            </PageRoot>
          }
        />
        <Route path={CREATE_PATH} loader={redirectIfScopedGuest} element={<Create />} />
        <Route
          path={INBOX_PATH}
          loader={redirectIfScopedGuest}
          element={
            <PageRoot
              nav={
                <MobileFriendlyPageNav path={INBOX_PATH}>
                  <Inbox />
                </MobileFriendlyPageNav>
              }
            >
              <Outlet />
            </PageRoot>
          }
        >
          {mobile ? null : (
            <Route
              index
              loader={() => redirectIfScopedGuest() ?? redirect(getInboxNotificationsPath())}
              element={<WelcomePage />}
            />
          )}
          <Route path={_NOTIFICATIONS_PATH} element={<Notifications />} />
          <Route path={_INVITES_PATH} element={<Invites />} />
        </Route>
      </Route>
      <Route path="/*" loader={redirectIfScopedGuest} element={<p>Page not found</p>} />
    </Route>
  );
};

export const createRouter = (clientConfig: ClientConfig, screenSize: ScreenSize) => {
  const { hashRouter } = clientConfig;
  const routes = createAppRoutes(clientConfig, screenSize);

  if (hashRouter?.enabled) {
    return createHashRouter(routes, { basename: hashRouter.basename });
  }
  return createBrowserRouter(routes, {
    basename: import.meta.env.BASE_URL,
  });
};
