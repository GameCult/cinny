// Share a set of files at once: one album root (a text message) and one thread reply per file,
// plus the share panel's state machine. Ports are injected so order and failure rules are
// testable without a homeserver. See docs/file-zone.md, "Share a set".

import { uploadReason } from '../../utils/uploadReason';

export type ShareFile = { name: string; mimeType: string };

/** What sendShareSet needs from the outside world. */
export type SharePort<F extends ShareFile> = {
  /** Send an event and return its id. */
  send: (content: Record<string, unknown>) => Promise<string>;
  /** Upload one file and build its message content (msgtype, url, info incl. sha256). */
  contentOf: (file: F) => Promise<Record<string, unknown>>;
  /** Called after each file settles, for progress. */
  onFile?: (index: number, result: 'sent' | 'failed') => void;
  /** Aborted to stop the send: the running upload is the port's to cancel, the rest are not started. */
  signal?: AbortSignal;
};

export type ShareResult = {
  /** The album root's event id; present as soon as the root is sent. */
  albumId: string;
  sent: number;
  failed: string[];
  /** Positions in the files array of those that failed; names can repeat, positions cannot. */
  failedAt: number[];
  /** Why each failed file failed, parallel to `failed`, when the homeserver's refusal is one we name. */
  reasons?: (string | undefined)[];
};

/** An album that already exists: new files join its thread after `lastId` (sent at `lastTs`), with no new root. */
export type ExistingAlbum = { albumId: string; lastId: string; lastTs: number };

/** An event as the room's live timeline holds it: its id, time, and the thread root it belongs to. */
export type ThreadEvent = { id: string; ts: number; threadRoot?: string };

/**
 * `album` with `lastId` moved to the newest event the room's timeline holds in that thread, when it
 * is newer than the one the album list knew. The list refreshes every 30 s; the timeline does not.
 */
export const freshest = (album: ExistingAlbum, events: ThreadEvent[]): ExistingAlbum =>
  events
    .filter((e) => e.threadRoot === album.albumId)
    .reduce((a, e) => (e.ts > a.lastTs ? { ...a, lastId: e.id, lastTs: e.ts } : a), album);

export const CANCELLED = 'stopped';

/** The short reason for a failure we can name (the homeserver's refusal or what the client saw), else undefined. */
export const refusalOf = (e: unknown): string | undefined => uploadReason(e)?.cause;

/** The reply relation Matrix clients expect for a thread message: root, with the last event as fallback reply. */
export const threadRelation = (rootId: string, lastId: string) => ({
  rel_type: 'm.thread',
  event_id: rootId,
  is_falling_back: true,
  'm.in_reply_to': { event_id: lastId },
});

export const DEFAULT_TITLE = 'Shared files';

export const titleOrDefault = (title: string): string => title.trim() || DEFAULT_TITLE;

/**
 * Files go one at a time, in the order given, so thread order is pick order. A file that fails
 * to upload is reported by name and the rest still go; the root is already out, so stopping would
 * leave an empty album and the sender nothing to retry from. A root that fails to send throws:
 * nothing exists yet.
 */
export const sendShareSet = async <F extends ShareFile>(
  port: SharePort<F>,
  into: string | ExistingAlbum,
  files: F[]
): Promise<ShareResult> => {
  const albumId =
    typeof into === 'string'
      ? await port.send({ msgtype: 'm.text', body: titleOrDefault(into) })
      : into.albumId;
  const result: ShareResult = { albumId, sent: 0, failed: [], failedAt: [], reasons: [] };
  let lastId = typeof into === 'string' ? albumId : into.lastId;
  // A stopped send leaves its file, and every file after it, unsent and picked, so one tap resumes.
  const stopFrom = (from: number) => {
    for (let j = from; j < files.length; j += 1) {
      result.failed.push(files[j].name);
      result.reasons?.push(CANCELLED);
      result.failedAt.push(j);
    }
  };
  for (let i = 0; i < files.length; i += 1) {
    if (port.signal?.aborted) {
      stopFrom(i);
      break;
    }
    try {
      // eslint-disable-next-line no-await-in-loop
      const content = await port.contentOf(files[i]);
      if (port.signal?.aborted) {
        stopFrom(i);
        break;
      }
      // eslint-disable-next-line no-await-in-loop
      lastId = await port.send({ ...content, 'm.relates_to': threadRelation(albumId, lastId) });
      result.sent += 1;
      port.onFile?.(i, 'sent');
    } catch (e) {
      if (port.signal?.aborted) {
        stopFrom(i);
        break;
      }
      result.failed.push(files[i].name);
      result.reasons?.push(refusalOf(e));
      result.failedAt.push(i);
      port.onFile?.(i, 'failed');
    }
  }
  return result;
};

/**
 * What stays picked after a send: only the files that did not go, so a retry is one tap. A retry
 * of a new album makes a second album, and a share where nothing went
 * leaves its root as a lone message the album list does not show (it lists threads with replies).
 */
export const remainingAfter = <T>(files: T[], result: ShareResult): T[] =>
  files.filter((_, i) => result.failedAt.includes(i));

const failedList = (result: ShareResult): string =>
  result.failed
    .map((name, i) => (result.reasons?.[i] ? `${name} (${result.reasons[i]})` : name))
    .join(', ');

export const resultNote = (result: ShareResult): string => {
  if (result.failed.length === 0)
    return `Shared ${result.sent} ${result.sent === 1 ? 'file' : 'files'}.`;
  if (result.sent === 0) return `Nothing was shared. Not sent: ${failedList(result)}`;
  return `Shared ${result.sent}. Not sent: ${failedList(result)}`;
};

export type Picked = { name: string; type: string; size?: number };

export type SharePhase =
  | { kind: 'idle' }
  | { kind: 'sending'; done: number }
  | { kind: 'done'; text: string };

export type ShareState<F extends Picked> = {
  files: F[];
  title: string;
  phase: SharePhase;
  /** Bumps whenever the pick is emptied, so the file input can be remounted and re-pick the same files. */
  epoch: number;
};

export const ENCRYPTED_NOTE = 'Not shared: this room is encrypted.';

const MIB = 1024 * 1024;

/**
 * Files the homeserver would refuse for size (its `m.upload.size`, which Synapse enforces as a
 * limit, so a file of exactly that size goes), split from the rest before anything is sent. A
 * missing cap or size refuses nothing.
 */
export const splitBySize = <F extends Picked>(files: F[], cap: number | undefined) => {
  const over = (f: F) => cap !== undefined && f.size !== undefined && f.size > cap;
  return { sendable: files.filter((f) => !over(f)), tooLarge: files.filter(over) };
};

const tooLargeNote = (names: string[], cap: number): string =>
  `Too large for this server (limit ${Math.round((cap / MIB) * 10) / 10} MB): ${names.join(', ')}`;

export type ShareDeps<F extends Picked> = {
  roomId: string;
  isEncrypted: () => boolean;
  /** Sends the files as one album; reports each settled file through onFile. */
  run: (files: F[], title: string, onFile: () => void, signal: AbortSignal) => Promise<ShareResult>;
  /** The homeserver's upload cap in bytes (`m.upload.size`), when it states one. */
  maxBytes?: () => number | undefined;
  /** Called after a send that reached the room, whatever it left unsent. */
  onSent?: () => void;
};

/** Rooms with a share in flight. Module-level: leaving the page unmounts the panel, not the send. */
const sending = new Set<string>();

export const createShareController = <F extends Picked>(deps: ShareDeps<F>) => {
  let state: ShareState<F> = { files: [], title: '', phase: { kind: 'idle' }, epoch: 0 };
  const listeners = new Set<() => void>();
  let running: AbortController | undefined;
  const set = (patch: Partial<ShareState<F>>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };

  const clear = () => set({ files: [], title: '', epoch: state.epoch + 1 });

  const send = async () => {
    if (sending.has(deps.roomId) || state.files.length === 0) return;
    if (deps.isEncrypted()) {
      set({ phase: { kind: 'done', text: ENCRYPTED_NOTE } });
      return;
    }
    // Files over the cap are named and dropped from the pick before any upload or album root: a
    // retry cannot help them, and a root with nothing under it is a lone message nobody lists.
    const cap = deps.maxBytes?.();
    const { sendable, tooLarge } = splitBySize(state.files, cap);
    const sizeNote = tooLarge.length
      ? tooLargeNote(
          tooLarge.map((f) => f.name),
          cap as number
        )
      : '';
    if (sendable.length === 0) {
      const phase: SharePhase = { kind: 'done', text: `Nothing was shared. ${sizeNote}` };
      set({ files: [], title: '', epoch: state.epoch + 1, phase });
      return;
    }
    sending.add(deps.roomId);
    const abort = new AbortController();
    running = abort;
    const { title } = state;
    const files = sendable;
    set({ files, phase: { kind: 'sending', done: 0 } });
    let settled = 0;
    try {
      const res = await deps.run(
        files,
        title,
        () => {
          settled += 1;
          set({ phase: { kind: 'sending', done: settled } });
        },
        abort.signal
      );
      deps.onSent?.();
      const left = remainingAfter(files, res);
      const phase: SharePhase = {
        kind: 'done',
        text: sizeNote ? `${resultNote(res)} ${sizeNote}` : resultNote(res),
      };
      // One notification: no state is ever drawn with the pick emptied and the send still running.
      if (left.length === 0) set({ files: [], title: '', epoch: state.epoch + 1, phase });
      else set({ files: left, phase });
    } catch (e: any) {
      const failure = `Could not share: ${e?.message ?? 'send failed'}`;
      set({ phase: { kind: 'done', text: sizeNote ? `${failure}. ${sizeNote}` : failure } });
    } finally {
      running = undefined;
      sending.delete(deps.roomId);
    }
  };

  return {
    getState: () => state,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    pick: (files: F[]) => set({ files, phase: { kind: 'idle' } }),
    setTitle: (title: string) => set({ title }),
    cancel: clear,
    /** Stops a send in flight: the running upload is aborted and the rest are left picked. */
    stop: () => running?.abort(),
    send,
  };
};

export type ShareController<F extends Picked> = ReturnType<typeof createShareController<F>>;
