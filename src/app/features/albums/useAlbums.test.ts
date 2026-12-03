import { describe, expect, it } from 'vitest';
import { Page, mapLimit, readPages } from './useAlbums';

describe('mapLimit', () => {
  it('keeps result order and never exceeds the limit', async () => {
    let inFlight = 0;
    let peak = 0;
    const out = await mapLimit([5, 1, 4, 2, 3, 0], 2, async (n) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => {
        setTimeout(r, n);
      });
      inFlight -= 1;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30, 0]);
    expect(peak).toBe(2);
  });
  it('handles an empty list and rejects when a call rejects', async () => {
    expect(await mapLimit([], 3, async (n) => n)).toEqual([]);
    await expect(
      mapLimit([1, 2], 2, async (n) => {
        if (n === 2) throw new Error('boom');
        return n;
      })
    ).rejects.toThrow('boom');
  });
});

const pager = (pages: Page<number>[]) => {
  const froms: (string | undefined)[] = [];
  return {
    froms,
    fetchPage: async (from: string | undefined) => {
      froms.push(from);
      return pages[froms.length - 1] ?? {};
    },
  };
};

describe('readPages', () => {
  it('one page without a token is the whole read', async () => {
    const p = pager([{ chunk: [1, 2] }]);
    expect(await readPages(p.fetchPage)).toEqual({ items: [1, 2], truncated: false });
    expect(p.froms).toEqual([undefined]);
  });

  it('follows next_batch in order, passing each token back', async () => {
    const p = pager([
      { chunk: [1], next_batch: 'a' },
      { chunk: [2], next_batch: 'b' },
      { chunk: [3] },
    ]);
    expect(await readPages(p.fetchPage)).toEqual({ items: [1, 2, 3], truncated: false });
    expect(p.froms).toEqual([undefined, 'a', 'b']);
  });

  it('a missing chunk reads as empty', async () => {
    expect(await readPages(async () => ({}))).toEqual({ items: [], truncated: false });
  });

  it('an empty page ends the read even when it carries a token', async () => {
    const p = pager([
      { chunk: [1], next_batch: 'a' },
      { chunk: [], next_batch: 'b' },
    ]);
    expect(await readPages(p.fetchPage)).toEqual({ items: [1], truncated: false });
    expect(p.froms).toHaveLength(2);
  });

  it('the cap stops the read and says it was cut short', async () => {
    const p = pager(Array.from({ length: 10 }, (_, i) => ({ chunk: [i], next_batch: `t${i}` })));
    expect(await readPages(p.fetchPage, 3)).toEqual({ items: [0, 1, 2], truncated: true });
    expect(p.froms).toHaveLength(3);
  });

  it('a last page exactly at the cap is not truncated', async () => {
    const p = pager([{ chunk: [1], next_batch: 'a' }, { chunk: [2] }]);
    expect((await readPages(p.fetchPage, 2)).truncated).toBe(false);
  });
});
