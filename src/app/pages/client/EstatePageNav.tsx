import React from 'react';
import { MobileFriendlyPageNav } from '../MobileFriendly';
import { EstateNavigator } from '../../features/estate';
import { getScopedGuestRoomId } from '../../state/sessions';

/**
 * Where the navigator mounts in a route's nav slot. The wide-screen placement
 * question (ratatoskr:question:desktop-navigator-placement) is answered here.
 */
export function EstatePageNav({ path }: { path: string }) {
  if (getScopedGuestRoomId()) return null;
  return (
    <MobileFriendlyPageNav path={path}>
      <EstateNavigator />
    </MobileFriendlyPageNav>
  );
}
