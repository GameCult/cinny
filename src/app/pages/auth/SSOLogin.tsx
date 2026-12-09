import { Avatar, AvatarImage, Box, Button, Text } from 'folds';
import { IIdentityProvider, SSOAction, createClient } from 'matrix-js-sdk';
import React, { useMemo } from 'react';
import { useAutoDiscoveryInfo } from '../../hooks/useAutoDiscoveryInfo';
import { useClientConfig } from '../../hooks/useClientConfig';

export const DEFAULT_SSO_LABEL = 'Sign in with GameCult';

type SSOLoginProps = {
  providers?: IIdentityProvider[];
  redirectUrl: string;
  action?: SSOAction;
  saveScreenSpace?: boolean;
  primary?: boolean;
};

const getButtonVariantProps = (isPrimary: boolean) =>
  isPrimary
    ? ({ variant: 'Primary' } as const)
    : ({ variant: 'Secondary', fill: 'Soft', outlined: true } as const);

export function SSOLogin({
  providers,
  redirectUrl,
  action,
  saveScreenSpace,
  primary,
}: SSOLoginProps) {
  const discovery = useAutoDiscoveryInfo();
  const clientConfig = useClientConfig();
  const baseUrl = discovery['m.homeserver'].base_url;
  const mx = useMemo(() => createClient({ baseUrl }), [baseUrl]);

  const genericLabel = clientConfig.ssoLabel?.trim() || DEFAULT_SSO_LABEL;
  const hasProviders = Boolean(providers && providers.length > 0);

  const getSSOIdUrl = (ssoId?: string): string =>
    mx.getSsoLoginUrl(redirectUrl, 'sso', ssoId, action);

  const withoutIcon = hasProviders
    ? providers?.find(
        (provider) => !provider.icon || !mx.mxcUrlToHttp(provider.icon, 96, 96, 'crop', false)
      )
    : true;

  const renderAsIcons = withoutIcon
    ? false
    : saveScreenSpace && hasProviders && providers && providers.length > 2;

  return (
    <Box justifyContent="Center" gap="600" wrap="Wrap">
      {hasProviders && providers ? (
        providers.map((provider) => {
          const { id, name, icon } = provider;
          const iconUrl = icon && mx.mxcUrlToHttp(icon, 96, 96, 'crop', false);

          const buttonTitle = `Continue with ${name}`;
          const isPrimary = Boolean(primary && providers.length === 1);

          if (renderAsIcons) {
            return (
              <Avatar
                style={{ cursor: 'pointer' }}
                key={id}
                as="a"
                href={getSSOIdUrl(id)}
                aria-label={buttonTitle}
                size="300"
                radii="300"
              >
                <AvatarImage src={iconUrl!} alt={name} title={buttonTitle} />
              </Avatar>
            );
          }

          return (
            <Button
              style={{ width: '100%' }}
              key={id}
              as="a"
              href={getSSOIdUrl(id)}
              size="500"
              {...getButtonVariantProps(isPrimary)}
              before={
                iconUrl && (
                  <Avatar size="200" radii="300">
                    <AvatarImage src={iconUrl} alt={name} />
                  </Avatar>
                )
              }
            >
              <Text align="Center" size="B500" truncate>
                {buttonTitle}
              </Text>
            </Button>
          );
        })
      ) : (
        <Button
          style={{ width: '100%' }}
          as="a"
          href={getSSOIdUrl()}
          size="500"
          {...getButtonVariantProps(Boolean(primary))}
        >
          <Text align="Center" size="B500" truncate>
            {genericLabel}
          </Text>
        </Button>
      )}
    </Box>
  );
}
