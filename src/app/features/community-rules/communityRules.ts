import { MatrixClient, SyncState } from 'matrix-js-sdk';
import { AccountDataEvent, CommunityRulesContent } from '../../../types/matrix/accountData';

export const COMMUNITY_RULES_EVENT_TYPE = AccountDataEvent.GameCultCommunityRules;
export const COMMUNITY_RULES_VERSION = 1;

export const COMMUNITY_RULES: readonly string[] = [
  "Above all else, be kind! Sometimes people lash out when they are hurt, and that's OK but there's a time and a place for that, and it's called #therapy.",
  "No links in the memes channel. We're a humble community for now but we shouldn't get in the habit of brigading.",
  "Bigotry will not be tolerated. People must be respectful of each others' identities. You can disagree with an opinion, but disagreeing with someone's very existence is evil and we do not allow it.",
  "All argumentation must be done in good faith. If it is determined that you are hypocritically misrepresenting your own position or someone else's for rhetorical advantage, you will be warned. If you insist on repeating the same mistakes, you will be banned. Irony is fine, of course, but if you express a harmful sentiment ironically but still agree with the sentiment when confronted, you will be banned.",
  "There are better places to find porn. NSFW content will only be tolerated in the #degeneracy channel, and even then only when it has something to say. If it has a message beyond primal gratification, that's art and therefore permissible.",
  "Advertising or spam falls under the good faith argumentation policy. You can talk about things you like, even if you made them, but you aren't allowed to lie about them. The less money you're making off something, the more we will tolerate you promoting it.",
  'Our administrator and moderators do not exercise their power lightly. If you block or ignore them, expect consequences.',
  "Try to avoid empty words. If you're merely expressing agreement or disagreement without having a point to make, just react with an emoji.",
  "There is no point in debating values. You cannot convince someone to not want the things they want, so once a discussion has devolved to a simple matter of preference, it's best to let it lie.",
  'Try to avoid strong language where possible. Any non-18-plus server should be treated as PG-13, strong language, occasionally and for artistic purposes.',
];

export type CommunityRulesAcceptance = CommunityRulesContent;

export const communityRulesStorageKey = (userId: string): string =>
  `ratatoskr.communityRules.${userId}`;

export const parseCommunityRulesAcceptance = (
  raw: unknown
): CommunityRulesAcceptance | undefined => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return undefined;
  }
  const { acceptedVersion, acceptedAt } = raw as Record<string, unknown>;
  if (
    typeof acceptedVersion !== 'number' ||
    !Number.isSafeInteger(acceptedVersion) ||
    acceptedVersion <= 0
  ) {
    return undefined;
  }
  if (typeof acceptedAt !== 'number' || !Number.isFinite(acceptedAt)) {
    return undefined;
  }
  return { acceptedVersion, acceptedAt };
};

export const isCommunityRulesAccepted = (
  acceptance: CommunityRulesAcceptance | undefined,
  requiredVersion = COMMUNITY_RULES_VERSION
): boolean => Boolean(acceptance && acceptance.acceptedVersion >= requiredVersion);

export const isServerSyncSettled = (
  state: SyncState | null,
  data?: { fromCache?: boolean } | null
): boolean =>
  state === SyncState.Syncing ||
  state === SyncState.Catchup ||
  (state === SyncState.Prepared && data?.fromCache !== true);

export const shouldAutoOpenCommunityRules = ({
  serverSyncSettled,
  accepted,
  dismissedForSession,
}: {
  serverSyncSettled: boolean;
  accepted: boolean;
  dismissedForSession: boolean;
}): boolean => serverSyncSettled && !accepted && !dismissedForSession;

export const shouldReplayCachedAcceptance = ({
  serverSyncSettled,
  cachedAcceptance,
  serverAcceptance,
  requiredVersion = COMMUNITY_RULES_VERSION,
}: {
  serverSyncSettled: boolean;
  cachedAcceptance: CommunityRulesAcceptance | undefined;
  serverAcceptance: CommunityRulesAcceptance | undefined;
  requiredVersion?: number;
}): boolean =>
  serverSyncSettled &&
  isCommunityRulesAccepted(cachedAcceptance, requiredVersion) &&
  !isCommunityRulesAccepted(serverAcceptance, requiredVersion);

const getDefaultStorage = (): Storage | undefined => {
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  if (typeof localStorage !== 'undefined') {
    return localStorage;
  }
  return undefined;
};

export const readCachedAcceptance = (
  userId: string | null | undefined,
  storage?: Pick<Storage, 'getItem'>
): CommunityRulesAcceptance | undefined => {
  if (!userId) return undefined;
  try {
    const targetStorage = storage ?? getDefaultStorage();
    if (!targetStorage) return undefined;
    const raw = targetStorage.getItem(communityRulesStorageKey(userId));
    if (!raw) return undefined;
    return parseCommunityRulesAcceptance(JSON.parse(raw));
  } catch {
    return undefined;
  }
};

export const writeCachedAcceptance = (
  userId: string | null | undefined,
  acceptance: CommunityRulesAcceptance,
  storage?: Pick<Storage, 'setItem'>
): void => {
  if (!userId) return;
  try {
    const targetStorage = storage ?? getDefaultStorage();
    targetStorage?.setItem(communityRulesStorageKey(userId), JSON.stringify(acceptance));
  } catch {
    // Ignore storage failures (private mode, quota, missing DOM).
  }
};

export const acceptCommunityRules = async (
  mx: Pick<MatrixClient, 'getUserId' | 'setAccountData'>,
  now?: () => number,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
): Promise<{ acceptance: CommunityRulesAcceptance; synced: boolean }> => {
  const acceptance: CommunityRulesAcceptance = {
    acceptedVersion: COMMUNITY_RULES_VERSION,
    acceptedAt: (now ?? Date.now)(),
  };
  writeCachedAcceptance(mx.getUserId(), acceptance, storage);
  try {
    await mx.setAccountData(COMMUNITY_RULES_EVENT_TYPE as never, acceptance as never);
    return { acceptance, synced: true };
  } catch {
    return { acceptance, synced: false };
  }
};
