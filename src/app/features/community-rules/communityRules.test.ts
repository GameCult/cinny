import { SyncState } from 'matrix-js-sdk';
import { describe, expect, it, vi } from 'vitest';
import { DEMO_ORIGIN, ME } from '../../../preview-demo/fixtures';
import { createDemoServer } from '../../../preview-demo/server';
import {
  COMMUNITY_RULES_EVENT_TYPE,
  COMMUNITY_RULES_VERSION,
  acceptCommunityRules,
  communityRulesStorageKey,
  isCommunityRulesAccepted,
  isServerSyncSettled,
  parseCommunityRulesAcceptance,
  readCachedAcceptance,
  shouldAutoOpenCommunityRules,
  shouldReplayCachedAcceptance,
  writeCachedAcceptance,
} from './communityRules';

const createMemoryStorage = () => {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
};

describe('isServerSyncSettled', () => {
  it('gates auto-open until live server sync settles', () => {
    expect(isServerSyncSettled(null)).toBe(false);
    expect(isServerSyncSettled(SyncState.Prepared, { fromCache: true })).toBe(false);
    expect(isServerSyncSettled(SyncState.Prepared, { fromCache: false })).toBe(true);
    expect(isServerSyncSettled(SyncState.Prepared, undefined)).toBe(true);
    expect(isServerSyncSettled(SyncState.Syncing, { fromCache: true })).toBe(true);
    expect(isServerSyncSettled(SyncState.Catchup)).toBe(true);
    expect(isServerSyncSettled(SyncState.Reconnecting)).toBe(false);
    expect(isServerSyncSettled(SyncState.Error)).toBe(false);
  });
});

describe('shouldAutoOpenCommunityRules', () => {
  it('follows sync-settled, accepted, and session-dismissal states', () => {
    expect(
      shouldAutoOpenCommunityRules({
        serverSyncSettled: true,
        accepted: true,
        dismissedForSession: false,
      })
    ).toBe(false);

    expect(
      shouldAutoOpenCommunityRules({
        serverSyncSettled: false,
        accepted: false,
        dismissedForSession: false,
      })
    ).toBe(false);

    expect(
      shouldAutoOpenCommunityRules({
        serverSyncSettled: true,
        accepted: false,
        dismissedForSession: false,
      })
    ).toBe(true);

    expect(
      shouldAutoOpenCommunityRules({
        serverSyncSettled: true,
        accepted: false,
        dismissedForSession: true,
      })
    ).toBe(false);

    const oldAcceptance = parseCommunityRulesAcceptance({
      acceptedVersion: 1,
      acceptedAt: 1700000000000,
    });
    expect(isCommunityRulesAccepted(oldAcceptance, 2)).toBe(false);
    expect(isCommunityRulesAccepted(undefined, COMMUNITY_RULES_VERSION)).toBe(false);
    expect(
      shouldAutoOpenCommunityRules({
        serverSyncSettled: true,
        accepted: isCommunityRulesAccepted({ acceptedVersion: 0, acceptedAt: 1700000000000 }, 1),
        dismissedForSession: false,
      })
    ).toBe(true);
  });
});

describe('shouldReplayCachedAcceptance', () => {
  it('replays only when sync settled and cached acceptance is newer than server', () => {
    const current = { acceptedVersion: COMMUNITY_RULES_VERSION, acceptedAt: 1700000000000 };
    const older = { acceptedVersion: 1, acceptedAt: 1600000000000 };

    expect(
      shouldReplayCachedAcceptance({
        serverSyncSettled: true,
        cachedAcceptance: current,
        serverAcceptance: undefined,
      })
    ).toBe(true);

    expect(
      shouldReplayCachedAcceptance({
        serverSyncSettled: true,
        cachedAcceptance: { acceptedVersion: 2, acceptedAt: 1700000000000 },
        serverAcceptance: older,
        requiredVersion: 2,
      })
    ).toBe(true);

    expect(
      shouldReplayCachedAcceptance({
        serverSyncSettled: false,
        cachedAcceptance: current,
        serverAcceptance: undefined,
      })
    ).toBe(false);

    expect(
      shouldReplayCachedAcceptance({
        serverSyncSettled: true,
        cachedAcceptance: current,
        serverAcceptance: current,
      })
    ).toBe(false);

    expect(
      shouldReplayCachedAcceptance({
        serverSyncSettled: true,
        cachedAcceptance: undefined,
        serverAcceptance: undefined,
      })
    ).toBe(false);

    expect(
      shouldReplayCachedAcceptance({
        serverSyncSettled: true,
        cachedAcceptance: older,
        serverAcceptance: undefined,
        requiredVersion: 2,
      })
    ).toBe(false);
  });
});

describe('parseCommunityRulesAcceptance and readCachedAcceptance', () => {
  it('rejects malformed JSON and invalid version or timestamp shapes', () => {
    expect(parseCommunityRulesAcceptance(null)).toBeUndefined();
    expect(parseCommunityRulesAcceptance([])).toBeUndefined();
    expect(parseCommunityRulesAcceptance({ acceptedVersion: 0, acceptedAt: 123 })).toBeUndefined();
    expect(
      parseCommunityRulesAcceptance({ acceptedVersion: 1.5, acceptedAt: 123 })
    ).toBeUndefined();
    expect(parseCommunityRulesAcceptance({ acceptedVersion: 1 })).toBeUndefined();
    expect(
      parseCommunityRulesAcceptance({ acceptedVersion: 1, acceptedAt: Number.NaN })
    ).toBeUndefined();

    const storage = createMemoryStorage();
    const userId = '@alice:gamecult.org';
    storage.setItem(communityRulesStorageKey(userId), '{bad-json');
    expect(readCachedAcceptance(userId, storage)).toBeUndefined();

    storage.setItem(
      communityRulesStorageKey(userId),
      JSON.stringify({ acceptedVersion: 0, acceptedAt: 1000 })
    );
    expect(readCachedAcceptance(userId, storage)).toBeUndefined();

    storage.setItem(
      communityRulesStorageKey(userId),
      JSON.stringify({ acceptedVersion: 1.2, acceptedAt: 1000 })
    );
    expect(readCachedAcceptance(userId, storage)).toBeUndefined();

    storage.setItem(communityRulesStorageKey(userId), JSON.stringify({ acceptedVersion: 1 }));
    expect(readCachedAcceptance(userId, storage)).toBeUndefined();

    expect(readCachedAcceptance(userId)).toBeUndefined();
    expect(() =>
      writeCachedAcceptance(userId, { acceptedVersion: 1, acceptedAt: 1000 })
    ).not.toThrow();
  });
});

describe('acceptCommunityRules', () => {
  it('writes account data and caches locally on success', async () => {
    const storage = createMemoryStorage();
    const setAccountData = vi.fn(async () => ({}));
    const mx = {
      getUserId: () => '@alice:gamecult.org',
      setAccountData,
    };

    const result = await acceptCommunityRules(mx, () => 1734374400000, storage);

    expect(result).toEqual({
      acceptance: {
        acceptedVersion: COMMUNITY_RULES_VERSION,
        acceptedAt: 1734374400000,
      },
      synced: true,
    });
    expect(setAccountData).toHaveBeenCalledTimes(1);
    expect(setAccountData).toHaveBeenCalledWith(COMMUNITY_RULES_EVENT_TYPE, {
      acceptedVersion: COMMUNITY_RULES_VERSION,
      acceptedAt: 1734374400000,
    });
    expect(readCachedAcceptance('@alice:gamecult.org', storage)).toEqual({
      acceptedVersion: COMMUNITY_RULES_VERSION,
      acceptedAt: 1734374400000,
    });
  });

  it('does not throw and still caches locally when setAccountData rejects', async () => {
    const storage = createMemoryStorage();
    const setAccountData = vi.fn(async () => {
      throw new Error('HTTP 500');
    });
    const mx = {
      getUserId: () => '@bob:gamecult.org',
      setAccountData,
    };

    const result = await acceptCommunityRules(mx, () => 1734374500000, storage);

    expect(result).toEqual({
      acceptance: {
        acceptedVersion: COMMUNITY_RULES_VERSION,
        acceptedAt: 1734374500000,
      },
      synced: false,
    });
    expect(readCachedAcceptance('@bob:gamecult.org', storage)).toEqual({
      acceptedVersion: COMMUNITY_RULES_VERSION,
      acceptedAt: 1734374500000,
    });
  });
});

describe('preview-demo server account_data compatibility', () => {
  it('stores org.gamecult.community_rules via PUT account_data and returns it in /sync', async () => {
    const server = createDemoServer();
    try {
      const initialSync = await server.handle({
        method: 'GET',
        url: `${DEMO_ORIGIN}/_matrix/client/v3/sync`,
      });
      const since = (initialSync.body as { next_batch: string }).next_batch;

      const payload = {
        acceptedVersion: COMMUNITY_RULES_VERSION,
        acceptedAt: 1734374600000,
      };
      const putRes = await server.handle({
        method: 'PUT',
        url: `${DEMO_ORIGIN}/_matrix/client/v3/user/${encodeURIComponent(
          ME
        )}/account_data/${COMMUNITY_RULES_EVENT_TYPE}`,
        body: payload,
      });
      expect(putRes.status).toBe(200);

      const nextSync = await server.handle({
        method: 'GET',
        url: `${DEMO_ORIGIN}/_matrix/client/v3/sync?since=${since}`,
      });
      const {
        account_data: { events },
      } = nextSync.body as { account_data: { events: { type: string; content: unknown }[] } };
      expect(events).toContainEqual({
        type: COMMUNITY_RULES_EVENT_TYPE,
        content: payload,
      });
    } finally {
      server.close();
    }
  });
});
