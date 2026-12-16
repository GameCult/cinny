import React, { useEffect, useMemo, useRef, useState } from 'react';
import FocusTrap from 'focus-trap-react';
import {
  Box,
  Button,
  Dialog,
  Header,
  Icon,
  IconButton,
  Icons,
  Overlay,
  OverlayBackdrop,
  OverlayCenter,
  Scroll,
  Text,
  color,
  config,
  toRem,
} from 'folds';
import { useAtom } from 'jotai';
import { ClientEvent, ClientEventHandlerMap } from 'matrix-js-sdk';
import { useAccountData } from '../../hooks/useAccountData';
import { useMatrixClient } from '../../hooks/useMatrixClient';
import { communityRulesModalOpenAtom } from '../../state/communityRulesModal';
import { stopPropagation } from '../../utils/keyboard';
import {
  COMMUNITY_HOUSE_VIBE,
  COMMUNITY_HOUSE_VIBE_SUBTITLE,
  COMMUNITY_RULES,
  COMMUNITY_RULES_EVENT_TYPE,
  COMMUNITY_RULES_VERSION,
  acceptCommunityRules,
  isCommunityRulesAccepted,
  isServerSyncSettled,
  parseCommunityRulesAcceptance,
  readCachedAcceptance,
  shouldAutoOpenCommunityRules,
  shouldReplayCachedAcceptance,
  writeCachedAcceptance,
} from './communityRules';

export type CommunityRulesDialogProps = {
  accepted: boolean;
  onAgree: () => void;
  requestClose: () => void;
};

export const CommunityRulesDialog = React.forwardRef<HTMLDivElement, CommunityRulesDialogProps>(
  ({ accepted, onAgree, requestClose }, ref) => (
    <Dialog
      ref={ref}
      variant="Surface"
      style={{
        width: '100%',
        maxWidth: toRem(520),
        maxHeight: '85dvh',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <Header
        variant="Surface"
        size="500"
        style={{
          flexShrink: 0,
          padding: `0 ${config.space.S200} 0 ${config.space.S400}`,
          borderBottomWidth: config.borderWidth.B300,
        }}
      >
        <Box grow="Yes">
          <Text size="H4">Community Rules</Text>
        </Box>
        <Box shrink="No">
          <IconButton size="300" radii="300" aria-label="Close" onClick={requestClose}>
            <Icon src={Icons.Cross} />
          </IconButton>
        </Box>
      </Header>

      <Box grow="Yes" direction="Column" style={{ minHeight: 0, overflow: 'hidden' }}>
        <Scroll size="300" hideTrack>
          <Box
            direction="Column"
            gap="400"
            style={{
              padding: config.space.S400,
              paddingRight: config.space.S300,
            }}
          >
            <Box direction="Column" gap="200">
              <Text size="H5">Rules</Text>
              <ol
                style={{
                  margin: 0,
                  paddingLeft: config.space.S400,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: config.space.S300,
                }}
              >
                {COMMUNITY_RULES.map((rule) => (
                  <li key={rule}>
                    <Text size="T300">{rule}</Text>
                  </li>
                ))}
              </ol>
            </Box>

            <Box
              direction="Column"
              gap="200"
              style={{
                paddingTop: config.space.S300,
                borderTop: `${config.borderWidth.B300} solid ${color.Surface.ContainerLine}`,
              }}
            >
              <Box direction="Column" gap="100">
                <Text size="H5">House Vibe</Text>
                <Text size="T300" priority="300">
                  {COMMUNITY_HOUSE_VIBE_SUBTITLE}
                </Text>
              </Box>
              <ul
                style={{
                  margin: 0,
                  paddingLeft: config.space.S400,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: config.space.S300,
                }}
              >
                {COMMUNITY_HOUSE_VIBE.map((item) => (
                  <li key={item}>
                    <Text size="T300">{item}</Text>
                  </li>
                ))}
              </ul>
            </Box>
          </Box>
        </Scroll>
      </Box>

      <Box
        shrink="No"
        alignItems="Center"
        justifyContent="End"
        gap="300"
        style={{
          padding: `${config.space.S300} ${config.space.S400}`,
          borderTop: `${config.borderWidth.B300} solid ${color.Surface.ContainerLine}`,
        }}
      >
        {accepted ? (
          <>
            <Box grow="Yes" alignItems="Center" gap="100">
              <Icon src={Icons.Check} size="100" />
              <Text size="T300" priority="300">
                Agreed
              </Text>
            </Box>
            <Button variant="Secondary" fill="Soft" onClick={requestClose}>
              <Text size="B400">Close</Text>
            </Button>
          </>
        ) : (
          <Button variant="Primary" onClick={onAgree}>
            <Text size="B400">I agree</Text>
          </Button>
        )}
      </Box>
    </Dialog>
  )
);

CommunityRulesDialog.displayName = 'CommunityRulesDialog';

export function CommunityRulesModalRenderer() {
  const mx = useMatrixClient();
  const userId = mx.getUserId();
  const [manualOpen, setManualOpen] = useAtom(communityRulesModalOpenAtom);
  const accountDataEvent = useAccountData(COMMUNITY_RULES_EVENT_TYPE);

  const [serverSyncSettled, setServerSyncSettled] = useState(() =>
    isServerSyncSettled(mx.getSyncState(), mx.getSyncStateData())
  );
  const [localAccepted, setLocalAccepted] = useState(false);
  const [dismissedForSession, setDismissedForSession] = useState(false);

  const syncedCachedVersionRef = useRef<number | null>(null);

  useEffect(() => {
    syncedCachedVersionRef.current = null;
    setServerSyncSettled(isServerSyncSettled(mx.getSyncState(), mx.getSyncStateData()));
    setLocalAccepted(false);
    setDismissedForSession(false);

    const onSync: ClientEventHandlerMap[ClientEvent.Sync] = (state, _prevState, data) => {
      if (isServerSyncSettled(state, data)) {
        setServerSyncSettled(true);
      }
    };
    mx.on(ClientEvent.Sync, onSync);

    return () => {
      mx.removeListener(ClientEvent.Sync, onSync);
    };
  }, [mx, userId]);

  const serverAcceptance = useMemo(
    () => parseCommunityRulesAcceptance(accountDataEvent?.getContent()),
    [accountDataEvent]
  );

  useEffect(() => {
    if (serverAcceptance) {
      writeCachedAcceptance(userId, serverAcceptance);
    }
  }, [userId, serverAcceptance]);

  const cachedAcceptance = useMemo(() => readCachedAcceptance(userId), [userId]);

  useEffect(() => {
    if (
      !cachedAcceptance ||
      !shouldReplayCachedAcceptance({ serverSyncSettled, cachedAcceptance, serverAcceptance })
    ) {
      return;
    }
    if (syncedCachedVersionRef.current === cachedAcceptance.acceptedVersion) {
      return;
    }
    syncedCachedVersionRef.current = cachedAcceptance.acceptedVersion;
    mx.setAccountData(COMMUNITY_RULES_EVENT_TYPE as never, cachedAcceptance as never).catch(
      () => undefined
    );
  }, [mx, serverSyncSettled, cachedAcceptance, serverAcceptance]);

  const accepted =
    isCommunityRulesAccepted(serverAcceptance) ||
    isCommunityRulesAccepted(cachedAcceptance) ||
    localAccepted;

  const acceptedRef = useRef(accepted);
  acceptedRef.current = accepted;

  const autoOpen = shouldAutoOpenCommunityRules({
    serverSyncSettled,
    accepted,
    dismissedForSession,
  });

  const open = manualOpen || autoOpen;

  const handleClose = () => {
    setManualOpen(false);
    if (!acceptedRef.current) {
      setDismissedForSession(true);
    }
  };

  const handleAgree = () => {
    acceptedRef.current = true;
    syncedCachedVersionRef.current = COMMUNITY_RULES_VERSION;
    setLocalAccepted(true);
    setManualOpen(false);
    acceptCommunityRules(mx).catch(() => undefined);
  };

  if (!open) return null;

  return (
    <Overlay open backdrop={<OverlayBackdrop />}>
      <OverlayCenter style={{ padding: config.space.S300 }}>
        <FocusTrap
          focusTrapOptions={{
            initialFocus: false,
            clickOutsideDeactivates: true,
            onDeactivate: handleClose,
            escapeDeactivates: stopPropagation,
          }}
        >
          <CommunityRulesDialog
            accepted={accepted}
            onAgree={handleAgree}
            requestClose={handleClose}
          />
        </FocusTrap>
      </OverlayCenter>
    </Overlay>
  );
}
