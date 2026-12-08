import { trimTrailingSlash } from '../../../utils/common';
import { GUEST_TRAINING_NOTICE_VERSION } from '../../../utils/trainingNotice';

export type GuestInvitePreview = {
  code: string;
  valid: boolean;
  room_id: string;
  room_alias?: string | null;
  room_name?: string | null;
  room_topic?: string | null;
  consent_version: number;
  expires_at?: number | null;
};

export type GuestJoinResponse = {
  user_id: string;
  device_id: string;
  access_token: string;
  home_server: string;
  room_id: string;
  room_alias?: string | null;
  expires_at?: number | null;
};

export type InviteTrouble =
  | 'invalid-request'
  | 'consent-required'
  | 'not-found'
  | 'expired'
  | 'revoked'
  | 'exhausted'
  | 'rate-limited'
  | 'unsupported-notice'
  | 'unreachable'
  | 'unknown';

export const inviteTroubleMessage = (trouble: InviteTrouble): string => {
  switch (trouble) {
    case 'invalid-request':
      return 'Check that the invite link and your display name are valid (1 to 64 characters) and try again.';
    case 'consent-required':
      return 'You must agree to the GameCult chat training notice before joining.';
    case 'not-found':
      return 'This invite link was not found. Ask whoever invited you for a new link.';
    case 'expired':
      return 'This invite link has expired. Ask whoever invited you for a new link.';
    case 'revoked':
      return 'This invite link has been revoked. Ask whoever invited you for a new link.';
    case 'exhausted':
      return 'This invite link has already reached its limit. Ask whoever invited you for a new link.';
    case 'rate-limited':
      return 'Too many tries in a short time. Wait a minute, then try again.';
    case 'unsupported-notice':
      return 'This invite requires a newer training notice than this app supports. Reload the page or tell whoever runs the server.';
    case 'unreachable':
      return 'Could not reach the server. Wait a minute and try again; if it stays down, tell whoever invited you.';
    case 'unknown':
    default:
      return 'Joining with this invite did not work and the server gave no reason. Try again in a minute; if it keeps failing, tell whoever invited you.';
  }
};

export class InviteApiError extends Error {
  readonly trouble: InviteTrouble;

  readonly retryAfterMs?: number;

  constructor(trouble: InviteTrouble, retryAfterMs?: number) {
    super(inviteTroubleMessage(trouble));
    this.name = 'InviteApiError';
    this.trouble = trouble;
    this.retryAfterMs = retryAfterMs;
  }
}

type GuestErrorBody = {
  errcode?: unknown;
  error?: unknown;
  retry_after_ms?: unknown;
};

const readJsonSafely = async (res: Response): Promise<unknown> => {
  try {
    return await res.json();
  } catch {
    return undefined;
  }
};

const mapHttpError = (status: number, body: unknown): InviteApiError => {
  const errBody = (typeof body === 'object' && body !== null ? body : {}) as GuestErrorBody;
  const errcode = typeof errBody.errcode === 'string' ? errBody.errcode : undefined;
  const retryAfterMs =
    typeof errBody.retry_after_ms === 'number' ? errBody.retry_after_ms : undefined;

  if (status === 400) return new InviteApiError('invalid-request');
  if (status === 403 || errcode === 'M_CONSENT_NOT_GIVEN') {
    return new InviteApiError('consent-required');
  }
  if (status === 404) return new InviteApiError('not-found');
  if (status === 410) {
    if (errcode === 'ORG_GAMECULT_INVITE_REVOKED') return new InviteApiError('revoked');
    if (errcode === 'ORG_GAMECULT_INVITE_EXHAUSTED') return new InviteApiError('exhausted');
    return new InviteApiError('expired');
  }
  if (status === 429) return new InviteApiError('rate-limited', retryAfterMs);
  return new InviteApiError('unknown');
};

export const fetchGuestInvitePreview = async (
  request: typeof fetch,
  baseUrl: string,
  code: string
): Promise<GuestInvitePreview> => {
  const trimmedCode = code.trim();
  if (!trimmedCode) {
    throw new InviteApiError('not-found');
  }

  const url = `${trimTrailingSlash(
    baseUrl
  )}/_synapse/client/gamecult_guest/invite/${encodeURIComponent(trimmedCode)}`;
  let res: Response;
  try {
    res = await request(url, { method: 'GET' });
  } catch {
    throw new InviteApiError('unreachable');
  }

  const body = await readJsonSafely(res);
  if (!res.ok) {
    throw mapHttpError(res.status, body);
  }

  if (!body || typeof body !== 'object') {
    throw new InviteApiError('unknown');
  }

  const preview = body as Partial<GuestInvitePreview>;
  if (preview.valid !== true) {
    throw new InviteApiError('not-found');
  }
  if (preview.consent_version !== GUEST_TRAINING_NOTICE_VERSION) {
    throw new InviteApiError('unsupported-notice');
  }
  if (typeof preview.room_id !== 'string' || !preview.room_id.trim()) {
    throw new InviteApiError('unknown');
  }
  if (
    preview.room_name !== undefined &&
    preview.room_name !== null &&
    typeof preview.room_name !== 'string'
  ) {
    throw new InviteApiError('unknown');
  }

  const normalizedRoomName =
    typeof preview.room_name === 'string' ? preview.room_name.trim() || null : null;

  return {
    ...(preview as GuestInvitePreview),
    room_name: normalizedRoomName,
  };
};

export const hasControlChars = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
};

export const isValidGuestDisplayName = (value: string): boolean => {
  const trimmed = value.trim();
  return trimmed.length >= 1 && trimmed.length <= 64 && !hasControlChars(trimmed);
};

export type JoinGuestInviteParams = {
  inviteCode: string;
  displayName: string;
  consentAccepted: boolean;
  consentVersion: number;
};

export const joinWithGuestInvite = async (
  request: typeof fetch,
  baseUrl: string,
  { inviteCode, displayName, consentAccepted, consentVersion }: JoinGuestInviteParams
): Promise<GuestJoinResponse> => {
  if (consentAccepted !== true) {
    throw new InviteApiError('consent-required');
  }
  if (consentVersion !== GUEST_TRAINING_NOTICE_VERSION) {
    throw new InviteApiError('unsupported-notice');
  }

  const trimmedName = displayName.trim();
  if (!isValidGuestDisplayName(trimmedName)) {
    throw new InviteApiError('invalid-request');
  }

  const trimmedCode = inviteCode.trim();
  if (!trimmedCode) {
    throw new InviteApiError('invalid-request');
  }

  const url = `${trimTrailingSlash(baseUrl)}/_synapse/client/gamecult_guest/join`;
  let res: Response;
  try {
    res = await request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invite_code: trimmedCode,
        display_name: trimmedName,
        consent_accepted: true,
        consent_version: consentVersion,
      }),
    });
  } catch {
    throw new InviteApiError('unreachable');
  }

  const body = await readJsonSafely(res);
  if (!res.ok) {
    throw mapHttpError(res.status, body);
  }

  if (!body || typeof body !== 'object') {
    throw new InviteApiError('unknown');
  }

  const joinRes = body as Partial<GuestJoinResponse>;
  if (
    typeof joinRes.user_id !== 'string' ||
    !joinRes.user_id.trim() ||
    typeof joinRes.device_id !== 'string' ||
    !joinRes.device_id.trim() ||
    typeof joinRes.access_token !== 'string' ||
    !joinRes.access_token.trim() ||
    typeof joinRes.room_id !== 'string' ||
    !joinRes.room_id.trim()
  ) {
    throw new InviteApiError('unknown');
  }

  return joinRes as GuestJoinResponse;
};
