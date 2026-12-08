import React, { FormEventHandler, useEffect, useState } from 'react';
import { Box, Button, Checkbox, Header, Input, Scroll, Spinner, Text, color, config } from 'folds';
import classNames from 'classnames';
import { useNavigate, useParams } from 'react-router-dom';
import { clientDefaultServer, useClientConfig } from '../../../hooks/useClientConfig';
import { autoDiscovery } from '../../../cs-api';
import {
  getFallbackSession,
  getScopedGuestRoomId,
  setScopedGuestSession,
} from '../../../state/sessions';
import { settleLocalData } from '../../../state/softLogout';
import { wipeLocalData } from '../../../../client/wipeLocalData';
import { clearLoginData } from '../../../../client/initMatrix';
import { deleteAfterLoginRedirectPath } from '../../afterLoginRedirectPath';
import { getHomePath, getHomeRoomPath } from '../../pathUtils';
import {
  GUEST_TRAINING_NOTICE_V1,
  GUEST_TRAINING_NOTICE_VERSION,
} from '../../../utils/trainingNotice';
import { FieldError } from '../FiledError';
import { AuthFooter } from '../AuthFooter';
import * as css from '../styles.css';
import * as PatternsCss from '../../../styles/Patterns.css';
import RatatoskrSVG from '../../../../../public/res/svg/ratatoskr.svg';
import { LogoMark } from '../../../components/logo/logoMark.css';
import {
  GuestInvitePreview,
  InviteApiError,
  InviteTrouble,
  fetchGuestInvitePreview,
  hasControlChars,
  inviteTroubleMessage,
  isValidGuestDisplayName,
  joinWithGuestInvite,
} from './guestInviteApi';

export type SubmitGuestInviteOptions = {
  request?: typeof fetch;
  baseUrl: string;
  inviteCode: string;
  displayName: string;
  consentAccepted: boolean;
  consentVersion?: number;
  wipe?: () => Promise<void>;
  storage?: Storage;
  clearRedirectPath?: () => void;
};

export const submitGuestInvite = async ({
  request = fetch,
  baseUrl,
  inviteCode,
  displayName,
  consentAccepted,
  consentVersion = GUEST_TRAINING_NOTICE_VERSION,
  wipe = () => wipeLocalData(),
  storage = localStorage,
  clearRedirectPath = deleteAfterLoginRedirectPath,
}: SubmitGuestInviteOptions): Promise<string> => {
  const res = await joinWithGuestInvite(request, baseUrl, {
    inviteCode,
    displayName,
    consentAccepted,
    consentVersion,
  });
  await settleLocalData({ user_id: res.user_id, device_id: res.device_id }, wipe, storage);
  setScopedGuestSession(
    res.access_token,
    res.device_id,
    res.user_id,
    baseUrl,
    res.room_id,
    storage
  );
  clearRedirectPath();
  return getHomeRoomPath(res.room_id);
};

export type GuestInviteProps = {
  initialPreview?: GuestInvitePreview;
  initialBaseUrl?: string;
  initialTrouble?: InviteTrouble;
};

export function GuestInvite({ initialPreview, initialBaseUrl, initialTrouble }: GuestInviteProps) {
  const navigate = useNavigate();
  const { code: rawCode } = useParams();
  const code = rawCode?.trim() ?? '';
  const clientConfig = useClientConfig();
  const existingSession = getFallbackSession();
  const existingScopedRoomId = getScopedGuestRoomId();

  const [baseUrl, setBaseUrl] = useState<string | undefined>(initialBaseUrl);
  const [preview, setPreview] = useState<GuestInvitePreview | undefined>(initialPreview);
  const [previewTrouble, setPreviewTrouble] = useState<InviteTrouble | undefined>(initialTrouble);
  const [loading, setLoading] = useState(
    !existingSession && !initialPreview && !initialTrouble
  );

  const [displayName, setDisplayName] = useState('');
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [joinTrouble, setJoinTrouble] = useState<InviteTrouble>();

  useEffect(() => {
    if (existingSession || initialPreview || initialTrouble) return undefined;

    let cancelled = false;
    setLoading(true);
    setPreviewTrouble(undefined);
    setPreview(undefined);

    const load = async () => {
      if (!code) {
        if (!cancelled) {
          setPreviewTrouble('not-found');
          setLoading(false);
        }
        return;
      }

      const [discoveryErr, discoveryInfo] = await autoDiscovery(
        fetch,
        clientDefaultServer(clientConfig)
      );
      const resolvedBaseUrl = discoveryInfo?.['m.homeserver']?.base_url;
      if (discoveryErr || !resolvedBaseUrl) {
        if (!cancelled) {
          setPreviewTrouble('unreachable');
          setLoading(false);
        }
        return;
      }

      try {
        const fetchedPreview = await fetchGuestInvitePreview(fetch, resolvedBaseUrl, code);
        if (!cancelled) {
          setBaseUrl(resolvedBaseUrl);
          setPreview(fetchedPreview);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setPreviewTrouble(err instanceof InviteApiError ? err.trouble : 'unknown');
          setLoading(false);
        }
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [clientConfig, code, existingSession, initialPreview, initialTrouble]);

  const validDisplayName = isValidGuestDisplayName(displayName);
  const displayNameHasControlChars = hasControlChars(displayName.trim());

  const handleSubmit: FormEventHandler<HTMLFormElement> = async (evt) => {
    evt.preventDefault();
    if (!baseUrl || !preview || !consentAccepted || !validDisplayName || submitting) return;

    setSubmitting(true);
    setJoinTrouble(undefined);
    try {
      const targetPath = await submitGuestInvite({
        baseUrl,
        inviteCode: code || preview.code,
        displayName,
        consentAccepted,
        consentVersion: preview.consent_version,
      });
      navigate(targetPath, { replace: true });
    } catch (err) {
      setJoinTrouble(err instanceof InviteApiError ? err.trouble : 'unknown');
      setSubmitting(false);
    }
  };

  const handleContinueSession = () => {
    navigate(existingScopedRoomId ? getHomeRoomPath(existingScopedRoomId) : getHomePath(), {
      replace: true,
    });
  };

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    await clearLoginData();
  };

  const roomTitle = preview?.room_name || preview?.room_alias || preview?.room_id || 'Chat room';

  return (
    <Scroll variant="Background" visibility="Hover" size="300" hideTrack>
      <Box
        className={classNames(css.AuthLayout, PatternsCss.BackgroundDotPattern)}
        direction="Column"
        alignItems="Center"
        justifyContent="SpaceBetween"
        gap="400"
      >
        <Box direction="Column" className={css.AuthCard}>
          <Header className={css.AuthHeader} size="600" variant="Surface">
            <Box grow="Yes" direction="Row" gap="300" alignItems="Center">
              <img
                className={`${css.AuthLogo} ${LogoMark}`}
                src={RatatoskrSVG}
                alt="Ratatoskr logo"
              />
              <Text size="H3">Ratatoskr</Text>
            </Box>
          </Header>
          <Box className={css.AuthCardContent} direction="Column" gap="500">
            {existingSession ? (
              <>
                <Text size="H2" priority="400">
                  Already signed in
                </Text>
                <Text>
                  You are currently signed in as {existingSession.userId}. Continue to your current
                  session or sign out to use this invite.
                </Text>
                <Box direction="Column" gap="200">
                  <Button variant="Primary" size="500" onClick={handleContinueSession}>
                    <Text as="span" size="B500">
                      Continue to current session
                    </Text>
                  </Button>
                  <Button
                    variant="Secondary"
                    fill="Soft"
                    size="500"
                    onClick={handleSignOut}
                    disabled={signingOut}
                  >
                    <Text as="span" size="B500">
                      Sign out to use this invite
                    </Text>
                  </Button>
                </Box>
              </>
            ) : null}

            {!existingSession && loading ? (
              <Box justifyContent="Center" alignItems="Center" gap="200">
                <Spinner size="200" variant="Secondary" />
                <Text size="T300">Checking invite...</Text>
              </Box>
            ) : null}

            {!existingSession && !loading && previewTrouble ? (
              <FieldError message={inviteTroubleMessage(previewTrouble)} />
            ) : null}

            {!existingSession && !loading && !previewTrouble && preview ? (
              <>
                <Box direction="Column" gap="100">
                  <Text size="H2" priority="400">
                    {roomTitle}
                  </Text>
                  {preview.room_topic && (
                    <Text size="T300" priority="300">
                      {preview.room_topic}
                    </Text>
                  )}
                </Box>
                <Box as="form" onSubmit={handleSubmit} direction="Column" gap="400">
                  <Box direction="Column" gap="100">
                    <Text as="label" size="L400" priority="300">
                      Display name
                    </Text>
                    <Input
                      name="displayNameInput"
                      variant="Background"
                      size="500"
                      maxLength={64}
                      required
                      outlined
                      value={displayName}
                      onChange={(evt) =>
                        setDisplayName((evt.currentTarget as HTMLInputElement).value)
                      }
                    />
                  </Box>
                  <Box
                    direction="Column"
                    gap="200"
                    style={{
                      padding: config.space.S300,
                      borderRadius: config.radii.R300,
                      backgroundColor: color.SurfaceVariant.Container,
                      color: color.SurfaceVariant.OnContainer,
                      border: `${config.borderWidth.B300} solid ${color.SurfaceVariant.ContainerLine}`,
                    }}
                  >
                    {GUEST_TRAINING_NOTICE_V1.split('\n\n').map((paragraph) => (
                      <Text key={paragraph} size="T200">
                        {paragraph}
                      </Text>
                    ))}
                    <Text
                      as="label"
                      size="T300"
                      style={{ display: 'flex', alignItems: 'center', gap: config.space.S200 }}
                    >
                      <Checkbox
                        name="guestConsent"
                        size="300"
                        variant="Primary"
                        required
                        checked={consentAccepted}
                        onClick={() => setConsentAccepted((prev) => !prev)}
                      />
                      I have read and agree to the GameCult chat training notice (version 1)
                    </Text>
                  </Box>
                  {joinTrouble && <FieldError message={inviteTroubleMessage(joinTrouble)} />}
                  {!joinTrouble && displayNameHasControlChars && (
                    <FieldError message={inviteTroubleMessage('invalid-request')} />
                  )}
                  <Button
                    variant="Primary"
                    size="500"
                    type="submit"
                    disabled={!consentAccepted || !validDisplayName || submitting}
                    before={
                      submitting ? (
                        <Spinner variant="Primary" fill="Solid" size="200" />
                      ) : undefined
                    }
                  >
                    <Text as="span" size="B500">
                      Join Room
                    </Text>
                  </Button>
                </Box>
              </>
            ) : null}
          </Box>
        </Box>
        <AuthFooter />
      </Box>
    </Scroll>
  );
}
