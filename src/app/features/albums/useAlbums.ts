import { useQuery } from '@tanstack/react-query';
import { ClientPrefix, Method, Room } from 'matrix-js-sdk';
import { StateEvent } from '../../../types/matrix/room';
import { useStateEvent } from '../../hooks/useStateEvent';
import { useMatrixClient } from '../../hooks/useMatrixClient';
import { useClientConfig } from '../../hooks/useClientConfig';
import { Album, ZoneEvent, buildAlbums, isFileZone } from './buildAlbums';

const REPLY_FETCHES_IN_FLIGHT = 6;
const REFRESH_MS = 30_000;

/** One page of a Matrix paginated endpoint: its events and the token for the next page, if any. */
export type Page<T> = { chunk?: T[]; next_batch?: string };

/** Pages read per endpoint at most, so a runaway zone cannot hold the phone in a loop. */
export const MAX_PAGES = 20;

/**
 * Reads every page of an endpoint by following `next_batch`, up to `maxPages`. `truncated` is true
 * when the cap stopped the read with more still to come, so a caller can say the list is partial.
 */
export const readPages = async <T>(
  fetchPage: (from: string | undefined) => Promise<Page<T>>,
  maxPages = MAX_PAGES
): Promise<{ items: T[]; truncated: boolean }> => {
  const items: T[] = [];
  let from: string | undefined;
  for (let n = 0; n < maxPages; n += 1) {
    // eslint-disable-next-line no-await-in-loop
    const page = await fetchPage(from);
    items.push(...(page.chunk ?? []));
    // An empty page ends the read even if a token is returned: a server that keeps handing out
    // tokens with nothing behind them would otherwise spend every page of the cap.
    if (!page.next_batch || !page.chunk?.length) return { items, truncated: false };
    from = page.next_batch;
  }
  return { items, truncated: true };
};

/** Like Promise.all(items.map(fn)) but with at most `limit` calls in flight; result order kept. */
export const mapLimit = async <T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> => {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      // eslint-disable-next-line no-await-in-loop
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
};

/** True when the room is the file zone: by its create type, or listed in the client config. */
export const useIsFileZone = (room: Room): boolean => {
  const config = useClientConfig();
  // Subscribes to alias changes (alt aliases live in the same event).
  useStateEvent(room, StateEvent.RoomCanonicalAlias);
  const createType = room.currentState.getStateEvents('m.room.create', '')?.getContent().type;
  return isFileZone(
    {
      roomId: room.roomId,
      aliases: [room.getCanonicalAlias(), ...room.getAltAliases()].filter((a): a is string => !!a),
      createType,
    },
    config
  );
};

export type AlbumsState = {
  loading: boolean;
  error: Error | null;
  albums: Album[];
  /** A read hit the page cap (readPages), so older albums or files are not in the list. */
  truncated: boolean;
};

const PAGE_LIMIT = '100';

/**
 * Reads every page of the zone's threads, then every page of each thread's replies, each capped at
 * MAX_PAGES (readPages). Reads are made with the logged-in client, so the room must be
 * unencrypted: encrypted events carry no msgtype and are skipped.
 */
export const useAlbums = (room: Room): AlbumsState => {
  const mx = useMatrixClient();
  const { roomId } = room;
  const query = useQuery({
    queryKey: ['albums', roomId],
    queryFn: async (): Promise<{ albums: Album[]; truncated: boolean }> => {
      const get = (path: string, params: Record<string, string>) =>
        mx.http.authedRequest<Page<ZoneEvent>>(Method.Get, path, params, undefined, {
          prefix: ClientPrefix.V1,
        });
      const paged = (path: string, params: Record<string, string>) =>
        readPages<ZoneEvent>((from) => get(path, from ? { ...params, from } : params));
      const room_ = encodeURIComponent(roomId);
      const roots = await paged(`/rooms/${room_}/threads`, { limit: PAGE_LIMIT });
      let { truncated } = roots;
      const inputs = await mapLimit(
        roots.items,
        REPLY_FETCHES_IN_FLIGHT,
        async (root: ZoneEvent) => {
          const replies = await paged(
            `/rooms/${room_}/relations/${encodeURIComponent(root.event_id ?? '')}/m.thread`,
            { limit: PAGE_LIMIT, dir: 'f' }
          );
          truncated = truncated || replies.truncated;
          return { root, replies: replies.items };
        }
      );
      return { albums: buildAlbums(inputs, mx.getDomain() ?? ''), truncated };
    },
    retry: 1,
    refetchInterval: REFRESH_MS,
  });
  return {
    loading: query.isLoading,
    // A failed refetch keeps the albums already loaded; the error shows only when there are none.
    error: query.data ? null : (query.error as Error | null),
    albums: query.data?.albums ?? [],
    truncated: query.data?.truncated ?? false,
  };
};
