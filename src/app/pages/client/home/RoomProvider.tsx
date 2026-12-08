import React, { ReactNode } from 'react';
import { Box, Button, Icon, Icons, Text } from 'folds';
import { Navigate, useParams } from 'react-router-dom';
import { useSelectedRoom } from '../../../hooks/router/useSelectedRoom';
import { IsDirectRoomProvider, RoomProvider } from '../../../hooks/useRoom';
import { useMatrixClient } from '../../../hooks/useMatrixClient';
import { JoinBeforeNavigate } from '../../../features/join-before-navigate';
import { useHomeRooms } from './useHomeRooms';
import { useSearchParamsViaServers } from '../../../hooks/router/useSearchParamsViaServers';
import { getScopedGuestRoomId } from '../../../state/sessions';
import { getHomeRoomPath } from '../../pathUtils';
import {
  Page,
  PageContent,
  PageContentCenter,
  PageHero,
  PageHeroSection,
} from '../../../components/page';
import { logoutClient } from '../../../../client/initMatrix';

export function HomeRouteRoomProvider({ children }: { children: ReactNode }) {
  const mx = useMatrixClient();
  const rooms = useHomeRooms();

  const { roomIdOrAlias, eventId } = useParams();
  const viaServers = useSearchParamsViaServers();
  const roomId = useSelectedRoom();
  const room = mx.getRoom(roomId);
  const scopedRoomId = getScopedGuestRoomId();

  if (scopedRoomId) {
    if (roomId !== scopedRoomId) {
      return <Navigate to={getHomeRoomPath(scopedRoomId)} replace />;
    }

    if (room && room.roomId === scopedRoomId && room.getMyMembership() === 'join') {
      return (
        <RoomProvider key={room.roomId} value={room}>
          <IsDirectRoomProvider value={false}>{children}</IsDirectRoomProvider>
        </RoomProvider>
      );
    }

    return (
      <Page>
        <PageContent>
          <PageContentCenter>
            <PageHeroSection>
              <PageHero
                icon={<Icon size="600" src={Icons.Lock} />}
                title="Room unavailable"
                subTitle="This guest session only has access to its invited room, and that room is not currently joined."
              >
                <Box justifyContent="Center">
                  <Button
                    variant="Critical"
                    onClick={() => {
                      logoutClient(mx);
                    }}
                  >
                    <Text size="B400">Sign out</Text>
                  </Button>
                </Box>
              </PageHero>
            </PageHeroSection>
          </PageContentCenter>
        </PageContent>
      </Page>
    );
  }

  if (!room || !rooms.includes(room.roomId)) {
    return (
      <JoinBeforeNavigate
        roomIdOrAlias={roomIdOrAlias!}
        eventId={eventId}
        viaServers={viaServers}
      />
    );
  }

  return (
    <RoomProvider key={room.roomId} value={room}>
      <IsDirectRoomProvider value={false}>{children}</IsDirectRoomProvider>
    </RoomProvider>
  );
}
