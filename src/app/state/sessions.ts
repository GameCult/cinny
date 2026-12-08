// import { atom } from 'jotai';
// import {
//   atomWithLocalStorage,
//   getLocalStorageItem,
//   setLocalStorageItem,
// } from './utils/atomWithLocalStorage';

export type Session = {
  baseUrl: string;
  userId: string;
  deviceId: string;
  accessToken: string;
  expiresInMs?: number;
  refreshToken?: string;
  fallbackSdkStores?: boolean;
};

export type Sessions = Session[];
export type SessionStoreName = {
  sync: string;
  crypto: string;
};

/**
 * Migration code for old session
 */
// const FALLBACK_STORE_NAME: SessionStoreName = {
//   sync: 'web-sync-store',
//   crypto: 'crypto-store',
// } as const;

export const SCOPED_GUEST_ROOM_KEY = 'ratatoskr_scoped_room_id';

export function setFallbackSession(
  accessToken: string,
  deviceId: string,
  userId: string,
  baseUrl: string,
  storage: Storage = localStorage
) {
  storage.setItem('cinny_access_token', accessToken);
  storage.setItem('cinny_device_id', deviceId);
  storage.setItem('cinny_user_id', userId);
  storage.setItem('cinny_hs_base_url', baseUrl);
  storage.removeItem(SCOPED_GUEST_ROOM_KEY);
}
export function setScopedGuestSession(
  accessToken: string,
  deviceId: string,
  userId: string,
  baseUrl: string,
  roomId: string,
  storage: Storage = localStorage
) {
  const trimmedRoomId = roomId.trim();
  if (!trimmedRoomId) {
    throw new Error('Scoped guest session requires a non-empty roomId.');
  }
  setFallbackSession(accessToken, deviceId, userId, baseUrl, storage);
  storage.setItem(SCOPED_GUEST_ROOM_KEY, trimmedRoomId);
}
export const removeFallbackSession = (storage: Storage = localStorage) => {
  storage.removeItem('cinny_hs_base_url');
  storage.removeItem('cinny_user_id');
  storage.removeItem('cinny_device_id');
  storage.removeItem('cinny_access_token');
  storage.removeItem(SCOPED_GUEST_ROOM_KEY);
};
export const getFallbackSession = (storage: Storage = localStorage): Session | undefined => {
  const baseUrl = storage.getItem('cinny_hs_base_url');
  const userId = storage.getItem('cinny_user_id');
  const deviceId = storage.getItem('cinny_device_id');
  const accessToken = storage.getItem('cinny_access_token');

  if (baseUrl && userId && deviceId && accessToken) {
    const session: Session = {
      baseUrl,
      userId,
      deviceId,
      accessToken,
      fallbackSdkStores: true,
    };

    return session;
  }

  return undefined;
};
export const getScopedGuestRoomId = (
  storage: Storage | undefined = typeof localStorage !== 'undefined' ? localStorage : undefined
): string | undefined => {
  if (!storage || !getFallbackSession(storage)) return undefined;
  const scopedRoomId = storage.getItem(SCOPED_GUEST_ROOM_KEY)?.trim();
  return scopedRoomId || undefined;
};

export const resetGuestLocationToRoot = (
  win: Pick<Window, 'history' | 'location'> = window
): void => {
  const hadHashRoute = win.location.hash.startsWith('#/');
  win.history.replaceState(null, '', '/');
  if (hadHashRoute) {
    // eslint-disable-next-line no-param-reassign
    win.location.hash = '#/';
  }
};
/**
 * End of migration code for old session
 */

// export const getSessionStoreName = (session: Session): SessionStoreName => {
//   if (session.fallbackSdkStores) {
//     return FALLBACK_STORE_NAME;
//   }

//   return {
//     sync: `sync${session.userId}`,
//     crypto: `crypto${session.userId}`,
//   };
// };

// export const MATRIX_SESSIONS_KEY = 'matrixSessions';
// const baseSessionsAtom = atomWithLocalStorage<Sessions>(
//   MATRIX_SESSIONS_KEY,
//   (key) => {
//     const defaultSessions: Sessions = [];
//     const sessions = getLocalStorageItem(key, defaultSessions);

//     // Before multi account support session was stored
//     // as multiple item in local storage.
//     // So we need these migration code.
//     const fallbackSession = getFallbackSession();
//     if (fallbackSession) {
//       removeFallbackSession();
//       sessions.push(fallbackSession);
//       setLocalStorageItem(key, sessions);
//     }
//     return sessions;
//   },
//   (key, value) => {
//     setLocalStorageItem(key, value);
//   }
// );

// export type SessionsAction =
//   | {
//       type: 'PUT';
//       session: Session;
//     }
//   | {
//       type: 'DELETE';
//       session: Session;
//     };

// export const sessionsAtom = atom<Sessions, [SessionsAction], undefined>(
//   (get) => get(baseSessionsAtom),
//   (get, set, action) => {
//     if (action.type === 'PUT') {
//       const sessions = [...get(baseSessionsAtom)];
//       const sessionIndex = sessions.findIndex(
//         (session) => session.userId === action.session.userId
//       );
//       if (sessionIndex === -1) {
//         sessions.push(action.session);
//       } else {
//         sessions.splice(sessionIndex, 1, action.session);
//       }
//       set(baseSessionsAtom, sessions);
//       return;
//     }
//     if (action.type === 'DELETE') {
//       const sessions = get(baseSessionsAtom).filter(
//         (session) => session.userId !== action.session.userId
//       );
//       set(baseSessionsAtom, sessions);
//     }
//   }
// );
