import { describe, expect, it } from 'vitest';
import config from '../../../../config.json';
import { ZoneEvent, buildAlbums } from './buildAlbums';
import {
  DEFAULT_TITLE,
  ShareFile,
  SharePort,
  CANCELLED,
  freshest,
  refusalOf,
  remainingAfter,
  resultNote,
  sendShareSet,
  Picked,
  ShareDeps,
  ShareResult,
  createShareController,
  threadRelation,
} from './shareUpload';

const kindOf = (f: ShareFile) => (f.mimeType.startsWith('audio') ? 'm.audio' : 'm.file');

/** A fake room: records what is sent, as the events Synapse would return from /relations. */
const room = (failOn: string[] = []) => {
  const events: ZoneEvent[] = [];
  const port: SharePort<ShareFile> = {
    send: async (content) => {
      const id = `$e${events.length + 1}`;
      events.push({
        event_id: id,
        type: 'm.room.message',
        sender: '@aqua:chat.gamecult.org',
        origin_server_ts: 1000 + events.length,
        content,
      });
      return id;
    },
    contentOf: async (f) => {
      if (failOn.includes(f.name)) throw new Error('upload failed');
      return {
        msgtype: kindOf(f),
        body: f.name,
        filename: f.name,
        url: `mxc://x/${f.name}`,
        info: { mimetype: f.mimeType },
      };
    },
  };
  const album = () => {
    const [root, ...replies] = events;
    return buildAlbums([{ root, replies }], 'chat.gamecult.org')[0];
  };
  return { events, port, album };
};

const clips: ShareFile[] = [
  { name: 'a.ogg', mimeType: 'audio/ogg' },
  { name: 'b.ogg', mimeType: 'audio/ogg' },
  { name: 'c.txt', mimeType: 'text/plain' },
];

describe('sendShareSet', () => {
  it('reads back as one album of the files in pick order', async () => {
    const r = room();
    const res = await sendShareSet(r.port, 'Take 4', clips);
    expect(res).toEqual({ albumId: '$e1', sent: 3, failed: [], failedAt: [], reasons: [] });
    const album = r.album();
    expect(album.title).toBe('Take 4');
    expect(album.files.map((f) => [f.name, f.kind])).toEqual([
      ['a.ogg', 'audio'],
      ['b.ogg', 'audio'],
      ['c.txt', 'file'],
    ]);
  });

  it('threads every file under the root, each falling back to the previous event', async () => {
    const r = room();
    await sendShareSet(r.port, 't', clips);
    const rels = r.events.slice(1).map((e) => e.content?.['m.relates_to']);
    expect(rels).toEqual([
      threadRelation('$e1', '$e1'),
      threadRelation('$e1', '$e2'),
      threadRelation('$e1', '$e3'),
    ]);
    expect(r.events[0].content?.['m.relates_to']).toBeUndefined();
  });

  it('titles an untitled share', async () => {
    const r = room();
    await sendShareSet(r.port, '   ', clips.slice(0, 1));
    expect(r.album().title).toBe(DEFAULT_TITLE);
  });

  it('names a failed file and still sends the rest', async () => {
    const r = room(['b.ogg']);
    const res = await sendShareSet(r.port, 't', clips);
    expect(res.failed).toEqual(['b.ogg']);
    expect(res.sent).toBe(2);
    expect(r.album().files.map((f) => f.name)).toEqual(['a.ogg', 'c.txt']);
    // the next file falls back to the last event that exists, not to the failed one
    expect(r.events[2].content?.['m.relates_to']).toEqual(threadRelation('$e1', '$e2'));
  });

  it('throws when the root cannot be sent, uploading nothing', async () => {
    let uploads = 0;
    const port: SharePort<ShareFile> = {
      send: async () => {
        throw new Error('M_FORBIDDEN');
      },
      contentOf: async () => {
        uploads += 1;
        return {};
      },
    };
    await expect(sendShareSet(port, 't', clips)).rejects.toThrow('M_FORBIDDEN');
    expect(uploads).toBe(0);
  });
});

describe('the share flag', () => {
  it('ships off', () => {
    expect(config.fileZoneShare).toEqual({ enabled: false });
  });
});

describe('after a send', () => {
  it('keeps the failed one of two same-named files, not both', async () => {
    const twins: ShareFile[] = [
      { name: 'a.ogg', mimeType: 'audio/ogg' },
      { name: 'a.ogg', mimeType: 'audio/ogg' },
    ];
    let n = 0;
    const r = room();
    const port: SharePort<ShareFile> = {
      ...r.port,
      contentOf: async (f) => {
        n += 1;
        if (n === 2) throw new Error('second upload failed');
        return r.port.contentOf(f);
      },
    };
    const res = await sendShareSet(port, 't', twins);
    expect(res.failedAt).toEqual([1]);
    expect(remainingAfter(twins, res)).toEqual([twins[1]]);
  });

  it('keeps only the failed files picked, so a retry is one tap', async () => {
    const r = room(['b.ogg']);
    const res = await sendShareSet(r.port, 't', clips);
    expect(remainingAfter(clips, res).map((f) => f.name)).toEqual(['b.ogg']);
    expect(resultNote(res)).toBe('Shared 2. Not sent: b.ogg');
  });

  it('keeps everything and says nothing was shared when every upload failed', async () => {
    const r = room(clips.map((c) => c.name));
    const res = await sendShareSet(r.port, 't', clips);
    expect(remainingAfter(clips, res)).toEqual(clips);
    expect(resultNote(res)).toBe('Nothing was shared. Not sent: a.ogg, b.ogg, c.txt');
  });

  it('clears the pick on full success', async () => {
    const r = room();
    const res = await sendShareSet(r.port, 't', clips);
    expect(remainingAfter(clips, res)).toEqual([]);
    expect(resultNote(res)).toBe('Shared 3 files.');
  });
});

describe('adding to an existing album', () => {
  it('sends no root; each file threads under the album, the first after `lastId`', async () => {
    const r = room();
    const sent: Record<string, unknown>[] = [];
    const port = {
      ...r.port,
      send: async (c: Record<string, unknown>) => {
        sent.push(c);
        return `$n${sent.length}`;
      },
    };
    const res = await sendShareSet(
      port,
      { albumId: '$root', lastId: '$last', lastTs: 1 },
      clips.slice(0, 2)
    );
    expect(res.albumId).toBe('$root');
    expect(res.sent).toBe(2);
    expect(sent.map((c) => c.msgtype)).toEqual(['m.audio', 'm.audio']);
    expect(sent.map((c) => c['m.relates_to'])).toEqual([
      threadRelation('$root', '$last'),
      threadRelation('$root', '$n1'),
    ]);
  });
});

describe('refusals', () => {
  const refuse = (errcode: string): SharePort<ShareFile> => ({
    send: async () => '$e',
    contentOf: async () => {
      throw Object.assign(new Error('raw server text'), { errcode });
    },
  });

  it('names the three upload refusals and nothing else', () => {
    expect(refusalOf({ errcode: 'M_TOO_LARGE' })).toBe('too large for this server');
    expect(refusalOf({ errcode: 'M_FORBIDDEN' })).toBe('not allowed to upload here');
    expect(refusalOf({ errcode: 'M_LIMIT_EXCEEDED' })).toBe(
      'uploading too fast, try again shortly'
    );
    expect(refusalOf({ errcode: 'M_UNKNOWN' })).toBeUndefined();
    expect(refusalOf({ errcode: 'constructor' })).toBeUndefined();
    expect(refusalOf(new Error('x'))).toBeUndefined();
    expect(refusalOf(null)).toBeUndefined();
  });

  it('the note carries the reason beside each refused file', async () => {
    const res = await sendShareSet(refuse('M_TOO_LARGE'), 't', clips.slice(0, 2));
    expect(resultNote(res)).toBe(
      'Nothing was shared. Not sent: a.ogg (too large for this server), b.ogg (too large for this server)'
    );
  });

  it('a failure the client saw, not the server, is named too', async () => {
    const dropped: SharePort<ShareFile> = {
      send: async () => '$e',
      contentOf: async () => {
        throw Object.assign(new Error('x'), {
          errcode: 'AbortError',
          info: { aborted: true, progressed: true },
        });
      },
    };
    const res = await sendShareSet(dropped, 't', clips.slice(0, 1));
    expect(resultNote(res)).toBe(
      'Nothing was shared. Not sent: a.ogg (the connection dropped partway through)'
    );
  });

  it('an unnamed failure lists the bare name', async () => {
    const res = await sendShareSet(refuse('M_UNKNOWN'), 't', clips.slice(0, 1));
    expect(resultNote(res)).toBe('Nothing was shared. Not sent: a.ogg');
  });
});

describe('stopping a send', () => {
  /** A port whose upload of `stopAt` aborts the signal as it runs, as the Stop button does mid-upload. */
  const stopping = (stopAt: string, abortAfterUpload = false) => {
    const ac = new AbortController();
    const r = room();
    const port: SharePort<ShareFile> = {
      ...r.port,
      signal: ac.signal,
      contentOf: async (f) => {
        if (f.name !== stopAt) return r.port.contentOf(f);
        ac.abort();
        if (abortAfterUpload) return r.port.contentOf(f);
        throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      },
    };
    return { port, r };
  };

  it('an upload aborted mid-file leaves that file and the rest unsent, named as stopped', async () => {
    const { port, r } = stopping('b.ogg');
    const res = await sendShareSet(port, 't', clips);
    expect(res.sent).toBe(1);
    expect(res.failed).toEqual(['b.ogg', 'c.txt']);
    expect(res.failedAt).toEqual([1, 2]);
    expect(res.reasons).toEqual([CANCELLED, CANCELLED]);
    expect(r.album().files.map((f) => f.name)).toEqual(['a.ogg']);
    expect(remainingAfter(clips, res).map((f) => f.name)).toEqual(['b.ogg', 'c.txt']);
    expect(resultNote(res)).toBe('Shared 1. Not sent: b.ogg (stopped), c.txt (stopped)');
  });

  it('a file whose upload finished after the stop is not sent', async () => {
    const { port, r } = stopping('b.ogg', true);
    const res = await sendShareSet(port, 't', clips);
    expect(res.sent).toBe(1);
    expect(res.failedAt).toEqual([1, 2]);
    expect(r.album().files.map((f) => f.name)).toEqual(['a.ogg']);
  });

  it('a signal already aborted starts nothing and sends everything back as unsent', async () => {
    const r = room();
    const ac = new AbortController();
    ac.abort();
    let uploads = 0;
    const res = await sendShareSet(
      {
        ...r.port,
        signal: ac.signal,
        contentOf: async (f) => {
          uploads += 1;
          return r.port.contentOf(f);
        },
      },
      { albumId: '$a', lastId: '$l', lastTs: 1 },
      clips
    );
    expect(uploads).toBe(0);
    expect(res.sent).toBe(0);
    expect(res.failedAt).toEqual([0, 1, 2]);
    expect(r.events).toEqual([]);
  });

  it('an abort that is not a stop is an ordinary failure', async () => {
    const r = room(['b.ogg']);
    const res = await sendShareSet({ ...r.port, signal: new AbortController().signal }, 't', clips);
    expect(res.failedAt).toEqual([1]);
    expect(res.reasons).toEqual([undefined]);
  });
});

describe('freshest', () => {
  const album = { albumId: '$alb', lastId: '$old', lastTs: 100 };
  it('moves lastId to a newer event of the same thread', () => {
    expect(
      freshest(album, [
        { id: '$mid', ts: 150, threadRoot: '$alb' },
        { id: '$new', ts: 200, threadRoot: '$alb' },
      ])
    ).toEqual({ albumId: '$alb', lastId: '$new', lastTs: 200 });
  });
  it('ignores older events and events of other threads or none', () => {
    expect(
      freshest(album, [
        { id: '$older', ts: 50, threadRoot: '$alb' },
        { id: '$other', ts: 900, threadRoot: '$else' },
        { id: '$loose', ts: 900 },
      ])
    ).toEqual(album);
  });
});

const file = (name: string, size?: number): Picked => ({ name, type: 'audio/ogg', size });
const MB = 1024 * 1024;
const ok = (n: number): ShareResult => ({ albumId: '$r', sent: n, failed: [], failedAt: [] });

/** A run the test settles by hand, so "in flight" is a state the test can stand in. */
const hand = () => {
  const calls: { files: Picked[]; title: string; onFile: () => void; signal: AbortSignal }[] = [];
  let release: (r: ShareResult) => void = () => undefined;
  let fail: (e: Error) => void = () => undefined;
  const run: ShareDeps<Picked>['run'] = (files, title, onFile, signal) => {
    calls.push({ files, title, onFile, signal });
    return new Promise<ShareResult>((resolve, reject) => {
      release = resolve;
      fail = reject;
    });
  };
  return { calls, run, release: (r: ShareResult) => release(r), fail: (e: Error) => fail(e) };
};

const make = (over: Partial<ShareDeps<Picked>> = {}, roomId = '!zone:x') => {
  const h = hand();
  const sentTo: string[] = [];
  const c = createShareController<Picked>({
    roomId,
    isEncrypted: () => false,
    run: h.run,
    onSent: () => sentTo.push(roomId),
    ...over,
  });
  return { c, h, sentTo };
};

describe('picking', () => {
  it('starts idle with nothing picked, and a pick holds the files in order', () => {
    const { c } = make();
    expect(c.getState().files).toEqual([]);
    expect(c.getState().phase).toEqual({ kind: 'idle' });
    c.pick([file('a'), file('b')]);
    expect(c.getState().files.map((f) => f.name)).toEqual(['a', 'b']);
  });

  it('Cancel empties the pick and the title and bumps the input epoch', () => {
    const { c } = make();
    c.pick([file('a')]);
    c.setTitle('Take 4');
    const before = c.getState().epoch;
    c.cancel();
    expect(c.getState()).toMatchObject({ files: [], title: '', epoch: before + 1 });
  });

  it('subscribers hear every change and stop hearing after unsubscribe', () => {
    const { c } = make();
    let heard = 0;
    const off = c.subscribe(() => {
      heard += 1;
    });
    c.pick([file('a')]);
    off();
    c.pick([]);
    expect(heard).toBe(1);
  });
});

describe('the Send guard', () => {
  it('a double tap starts one send', async () => {
    const { c, h } = make();
    c.pick([file('a'), file('b')]);
    const first = c.send();
    const second = c.send();
    expect(h.calls).toHaveLength(1);
    h.release(ok(2));
    await Promise.all([first, second]);
    expect(h.calls).toHaveLength(1);
  });

  it('a re-mounted panel for the same room cannot start a second send while one is in flight', async () => {
    const { c, h } = make();
    c.pick([file('a')]);
    const first = c.send();
    // The page was left and returned to: a new controller, nothing picked in it but a new pick.
    const again = make({}, '!zone:x');
    again.c.pick([file('b')]);
    await again.c.send();
    expect(again.h.calls).toHaveLength(0);
    h.release(ok(1));
    await first;
    // Once the first has settled the room is free again.
    const next = again.c.send();
    expect(again.h.calls).toHaveLength(1);
    again.h.release(ok(1));
    await next;
  });

  it('another room is not blocked by a send in flight', async () => {
    const a = make({}, '!a:x');
    const b = make({}, '!b:x');
    a.c.pick([file('a')]);
    b.c.pick([file('b')]);
    const sendA = a.c.send();
    const sendB = b.c.send();
    expect(b.h.calls).toHaveLength(1);
    a.h.release(ok(1));
    b.h.release(ok(1));
    await Promise.all([sendA, sendB]);
  });

  it('sends nothing when nothing is picked', async () => {
    const { c, h } = make();
    await c.send();
    expect(h.calls).toHaveLength(0);
  });

  it('a send that throws frees the room and says so', async () => {
    const { c, h } = make();
    c.pick([file('a')]);
    const p = c.send();
    h.fail(new Error('M_FORBIDDEN'));
    await p;
    expect(c.getState().phase).toEqual({ kind: 'done', text: 'Could not share: M_FORBIDDEN' });
    expect(c.getState().files).toHaveLength(1);
    const retry = c.send();
    expect(h.calls).toHaveLength(2);
    h.release(ok(1));
    await retry;
  });
});

describe('progress and results', () => {
  it('counts files as they settle, passing the title through', async () => {
    const { c, h } = make();
    c.pick([file('a'), file('b')]);
    c.setTitle('Take 4');
    const p = c.send();
    expect(c.getState().phase).toEqual({ kind: 'sending', done: 0 });
    expect(h.calls[0].title).toBe('Take 4');
    h.calls[0].onFile();
    expect(c.getState().phase).toEqual({ kind: 'sending', done: 1 });
    h.release(ok(2));
    await p;
    expect(c.getState().phase).toEqual({ kind: 'done', text: 'Shared 2 files.' });
  });

  it('full success clears the pick, tells the room list, and remounts the input', async () => {
    const { c, h, sentTo } = make();
    c.pick([file('a')]);
    const { epoch } = c.getState();
    const p = c.send();
    h.release(ok(1));
    await p;
    expect(c.getState()).toMatchObject({ files: [], title: '', epoch: epoch + 1 });
    expect(sentTo).toEqual(['!zone:x']);
  });

  it('failed files stay picked by position, so a same-named twin that went is not re-sent', async () => {
    const { c, h } = make();
    const twins = [file('a.ogg'), file('a.ogg'), file('b.ogg')];
    c.pick(twins);
    const p = c.send();
    h.release({ albumId: '$r', sent: 2, failed: ['a.ogg'], failedAt: [1] });
    await p;
    expect(c.getState().files).toEqual([twins[1]]);
    expect(c.getState().phase).toEqual({ kind: 'done', text: 'Shared 2. Not sent: a.ogg' });
  });

  it('when every upload failed everything stays picked and the note says nothing was shared', async () => {
    const { c, h } = make();
    const picked = [file('a'), file('b')];
    c.pick(picked);
    const p = c.send();
    h.release({ albumId: '$r', sent: 0, failed: ['a', 'b'], failedAt: [0, 1] });
    await p;
    expect(c.getState().files).toEqual(picked);
    expect(c.getState().phase).toEqual({
      kind: 'done',
      text: 'Nothing was shared. Not sent: a, b',
    });
  });

  it('a new pick after a result drops the result note', async () => {
    const { c, h } = make();
    c.pick([file('a')]);
    const p = c.send();
    h.release(ok(1));
    await p;
    c.pick([file('b')]);
    expect(c.getState().phase).toEqual({ kind: 'idle' });
  });
});

describe('what a send leaves behind', () => {
  it('keeps the title when some files failed, so the retry has the same name', async () => {
    const { c, h } = make();
    c.pick([file('a'), file('b')]);
    c.setTitle('Take 4');
    const p = c.send();
    h.release({ albumId: '$r', sent: 1, failed: ['b'], failedAt: [1] });
    await p;
    expect(c.getState().title).toBe('Take 4');
  });

  it('tells the room list only after the send settled, and not when it threw', async () => {
    const { c, h, sentTo } = make();
    c.pick([file('a')]);
    const p = c.send();
    expect(sentTo).toEqual([]);
    h.release(ok(1));
    await p;
    expect(sentTo).toEqual(['!zone:x']);

    const bad = make();
    bad.c.pick([file('a')]);
    const q = bad.c.send();
    bad.h.fail(new Error('boom'));
    await q;
    expect(bad.sentTo).toEqual([]);
  });

  it('a success lands in one notification: the pick is never empty while still sending', async () => {
    const { c, h } = make();
    c.pick([file('a')]);
    const p = c.send();
    const seen: string[] = [];
    c.subscribe(() => {
      const st = c.getState();
      seen.push(`${st.files.length}:${st.phase.kind}`);
    });
    h.release(ok(1));
    await p;
    expect(seen).toEqual(['0:done']);
  });
});

describe('an encrypted room', () => {
  it('says so, sends nothing and keeps the pick', async () => {
    const { c, h } = make({ isEncrypted: () => true });
    c.pick([file('a')]);
    await c.send();
    expect(c.getState().phase).toEqual({
      kind: 'done',
      text: 'Not shared: this room is encrypted.',
    });
    expect(c.getState().files).toHaveLength(1);
    expect(h.calls).toHaveLength(0);
  });

  it('is checked at Send, not at mount: a room that turns encrypted after the pick is refused', async () => {
    let encrypted = false;
    const { c, h } = make({ isEncrypted: () => encrypted });
    c.pick([file('a')]);
    encrypted = true;
    await c.send();
    expect(h.calls).toHaveLength(0);
    expect(c.getState().phase).toMatchObject({
      kind: 'done',
      text: 'Not shared: this room is encrypted.',
    });
  });
});

describe('Stop', () => {
  it('aborts the signal of the send in flight, and only that send', async () => {
    const { c, h } = make();
    c.pick([file('a'), file('b')]);
    c.stop(); // nothing running: nothing to abort
    const sending = c.send();
    expect(h.calls[0].signal.aborted).toBe(false);
    c.stop();
    expect(h.calls[0].signal.aborted).toBe(true);
    h.release({ albumId: '$r', sent: 0, failed: ['a', 'b'], failedAt: [0, 1] });
    await sending;
    expect(c.getState().files.map((f) => f.name)).toEqual(['a', 'b']);
    // the next send gets a fresh signal
    const again = c.send();
    expect(h.calls[1].signal.aborted).toBe(false);
    h.release(ok(2));
    await again;
  });
});

describe('files over the homeserver cap', () => {
  const cap = 50 * MB;
  const capped = () => make({ maxBytes: () => cap });

  it('are named in the note and never sent; the rest go', async () => {
    const { c, h } = capped();
    c.pick([file('small.ogg', 3 * MB), file('film.mp4', 80 * MB), file('also.ogg', 1)]);
    const sent = c.send();
    expect(h.calls[0].files.map((f) => f.name)).toEqual(['small.ogg', 'also.ogg']);
    expect(c.getState().files.map((f) => f.name)).toEqual(['small.ogg', 'also.ogg']);
    h.release(ok(2));
    await sent;
    expect(c.getState().phase).toEqual({
      kind: 'done',
      text: 'Shared 2 files. Too large for this server (limit 50 MB): film.mp4',
    });
    expect(c.getState().files).toEqual([]);
  });

  it('are not kept for a retry that cannot help them, while a failed small file is', async () => {
    const { c, h } = capped();
    c.pick([file('a.ogg', 1), file('big.wav', 60 * MB)]);
    const sent = c.send();
    h.release({ albumId: '$r', sent: 0, failed: ['a.ogg'], failedAt: [0] });
    await sent;
    expect(c.getState().files.map((f) => f.name)).toEqual(['a.ogg']);
  });

  it('a pick that is all over the cap sends nothing: no run, so no album root, and the pick clears', async () => {
    const { c, h, sentTo } = capped();
    c.pick([file('a.mp4', 51 * MB), file('b.mp4', 99 * MB)]);
    const { epoch } = c.getState();
    await c.send();
    expect(h.calls).toHaveLength(0);
    expect(sentTo).toEqual([]);
    expect(c.getState()).toMatchObject({ files: [], epoch: epoch + 1 });
    expect(c.getState().phase).toEqual({
      kind: 'done',
      text: 'Nothing was shared. Too large for this server (limit 50 MB): a.mp4, b.mp4',
    });
  });

  it('a file of exactly the cap goes: the server refuses only what is larger', async () => {
    const { c, h } = capped();
    c.pick([file('edge.bin', cap)]);
    const sent = c.send();
    expect(h.calls[0].files).toHaveLength(1);
    h.release(ok(1));
    await sent;
  });

  it('the room is not held busy by an all-refused pick, so the next pick sends', async () => {
    const { c, h } = capped();
    c.pick([file('a.mp4', 99 * MB)]);
    await c.send();
    c.pick([file('b.ogg', 1)]);
    const sent = c.send();
    expect(h.calls).toHaveLength(1);
    h.release(ok(1));
    await sent;
  });

  it('a server that states no cap, or a file with no size, refuses nothing', async () => {
    const none = make();
    none.c.pick([file('a', 10 ** 12)]);
    const s1 = none.c.send();
    expect(none.h.calls[0].files).toHaveLength(1);
    none.h.release(ok(1));
    await s1;
    const unsized = make({ maxBytes: () => cap }, '!other:x');
    unsized.c.pick([file('b')]);
    const s2 = unsized.c.send();
    expect(unsized.h.calls[0].files).toHaveLength(1);
    unsized.h.release(ok(1));
    await s2;
  });

  it('a fractional cap reads with one decimal', async () => {
    const { c } = make({ maxBytes: () => 1.5 * MB });
    c.pick([file('a', 2 * MB)]);
    await c.send();
    expect(c.getState().phase).toMatchObject({ text: expect.stringContaining('limit 1.5 MB') });
  });

  it('a run that throws still names the refused files, which are not kept', async () => {
    const { c, h } = capped();
    c.pick([file('a.ogg', 1), file('big.wav', 60 * MB)]);
    const sent = c.send();
    h.fail(new Error('network down'));
    await sent;
    expect(c.getState().phase).toEqual({
      kind: 'done',
      text: 'Could not share: network down. Too large for this server (limit 50 MB): big.wav',
    });
    expect(c.getState().files.map((f) => f.name)).toEqual(['a.ogg']);
  });
});
