import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { Button } from 'folds';
import { AutoDiscoveryInfoProvider } from '../../hooks/useAutoDiscoveryInfo';
import { AuthServerProvider } from '../../hooks/useAuthServer';
import {
  AuthFlowsProvider,
  RegisterFlowStatus,
  RegisterFlowsResponse,
} from '../../hooks/useAuthFlows';
import { ClientConfigProvider } from '../../hooks/useClientConfig';
import type { ClientConfig } from '../../hooks/useClientConfig';
import type { AutoDiscoveryInfo } from '../../cs-api';
import { setSoftLogout } from '../../state/softLogout';
import { AuthLayout } from './AuthLayout';
import { Login } from './login/Login';
import { ResetPassword } from './reset-password/ResetPassword';

vi.mock('../../../client/initMatrix', () => ({ clearLoginData: vi.fn() }));
// folds' Overlay portals into document, which the server renderer has none of.
vi.mock('folds', async (importOriginal) => ({
  ...(await importOriginal<typeof import('folds')>()),
  Overlay: () => null,
}));
vi.mock('./reset-password/PasswordResetForm', () => ({
  PasswordResetForm: () => <div>in-client reset form</div>,
}));

const plain: AutoDiscoveryInfo = { 'm.homeserver': { base_url: 'https://hs.example' } };
const mas: AutoDiscoveryInfo = {
  ...plain,
  'org.matrix.msc2965.authentication': { account: 'https://auth.example/account' },
};
const entryConfig: ClientConfig = {
  registration: { enabled: true, url: 'https://accounts.example/join' },
};
const defaultLoginFlows = [{ type: 'm.login.password' }];

const render = (
  ui: React.ReactElement,
  info: AutoDiscoveryInfo,
  config: ClientConfig = {},
  loginFlows: unknown[] = defaultLoginFlows,
  registerFlows: RegisterFlowsResponse = {
    status: RegisterFlowStatus.FlowRequired,
    data: { flows: [] },
  }
) =>
  renderToString(
    <MemoryRouter>
      <AutoDiscoveryInfoProvider value={info}>
        <AuthServerProvider value="hs.example">
          <AuthFlowsProvider
            value={
              {
                loginFlows: { flows: loginFlows },
                registerFlows,
              } as never
            }
          >
            <ClientConfigProvider value={config}>{ui}</ClientConfigProvider>
          </AuthFlowsProvider>
        </AuthServerProvider>
      </AutoDiscoveryInfoProvider>
    </MemoryRouter>
  );

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('window', { location: { origin: 'https://app.example', search: '' } });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const getButtonClass = (variant: 'Primary' | 'Secondary'): string => {
  const html = renderToString(
    variant === 'Primary' ? (
      <Button as="a" href="#" size="500" variant="Primary">
        x
      </Button>
    ) : (
      <Button as="a" href="#" size="500" variant="Secondary" fill="Soft" outlined>
        x
      </Button>
    )
  );
  const match = html.match(/class="([^"]+)"/);
  if (!match) throw new Error(`Missing class on ${variant} button`);
  return match[1];
};

const extractSsoLinkClass = (html: string): string => {
  const match = html.match(/<a\b[^>]*href="[^"]*\/login\/sso\/redirect[^"]*"[^>]*>/);
  if (!match) throw new Error('Missing SSO redirect link in rendered HTML');
  const classMatch = match[0].match(/class="([^"]+)"/);
  if (!classMatch) throw new Error('Missing class attribute on SSO redirect link');
  return classMatch[1];
};

const renderLayout = (config: ClientConfig) =>
  renderToString(
    <MemoryRouter initialEntries={['/login/chat.gamecult.org']}>
      <ClientConfigProvider value={config}>
        <AuthLayout />
      </ClientConfigProvider>
    </MemoryRouter>
  );

describe('Login register entries', () => {
  it('non-MAS without an entry: the bare Register link, no notice', () => {
    const html = render(<Login />, plain);
    expect(html).toContain('Register</a>');
    expect(html).not.toContain('managed by your sign-in service');
  });
  it('non-MAS with an entry: the entry and its notice', () => {
    const html = render(<Login />, plain, entryConfig);
    expect(html).toContain('href="https://accounts.example/join"');
  });
  it('MAS without an entry: the account page notice, no bare Register link', () => {
    const html = render(<Login />, mas);
    expect(html).toContain('managed by your sign-in service');
    expect(html).toContain('href="https://auth.example/account"');
    expect(html).not.toContain('Register</a>');
  });
  it('MAS with an entry: the entry stays, no MAS notice', () => {
    const html = render(<Login />, mas, entryConfig);
    expect(html).toContain('href="https://accounts.example/join"');
    expect(html).not.toContain('managed by your sign-in service');
  });
  it('non-MAS without an entry and closed registration (403) with sole m.login.sso: hides Register and footer spacer, keeps Primary CTA', () => {
    const html = render(<Login />, plain, {}, [{ type: 'm.login.sso' }], {
      status: RegisterFlowStatus.RegistrationDisabled,
    });
    expect(html).not.toContain('Do not have an account?');
    expect(html).not.toContain('Register</a>');
    expect(html).not.toContain('data-spacing-node');
    expect(html).not.toContain('>Login<');
    expect(html).toContain('Sign in with GameCult');
    expect(extractSsoLinkClass(html)).toBe(getButtonClass('Primary'));
  });
  it('non-MAS without an entry and 400 or 429 register status: hides Register and trailing spacer', () => {
    const badRequestHtml = render(<Login />, plain, {}, defaultLoginFlows, {
      status: RegisterFlowStatus.InvalidRequest,
    });
    expect(badRequestHtml).not.toContain('Register</a>');
    expect(badRequestHtml).not.toContain('data-spacing-node');

    const rateLimitedHtml = render(<Login />, plain, {}, defaultLoginFlows, {
      status: RegisterFlowStatus.RateLimited,
    });
    expect(rateLimitedHtml).not.toContain('Register</a>');
    expect(rateLimitedHtml).not.toContain('data-spacing-node');
  });
  it('non-MAS with an entry and closed registration (403): still renders RegisterEntry', () => {
    const html = render(<Login />, plain, entryConfig, defaultLoginFlows, {
      status: RegisterFlowStatus.RegistrationDisabled,
    });
    expect(html).toContain('href="https://accounts.example/join"');
    expect(html).not.toContain('href="/register/');
  });
  it('MAS without an entry and closed registration (403): still renders MasAccountNotice', () => {
    const html = render(<Login />, mas, {}, defaultLoginFlows, {
      status: RegisterFlowStatus.RegistrationDisabled,
    });
    expect(html).toContain('managed by your sign-in service');
    expect(html).toContain('href="https://auth.example/account"');
    expect(html).not.toContain('Register</a>');
  });
});

describe('PasswordLoginForm through Login', () => {
  it('shows Forgot Password only without MAS', () => {
    expect(render(<Login />, plain)).toContain('Forget Password?');
    expect(render(<Login />, mas)).not.toContain('Forget Password?');
  });
  it('fixes the username and offers someone else only with a soft record', () => {
    expect(render(<Login />, plain)).not.toMatch(/readonly/i);
    expect(render(<Login />, plain)).not.toContain('Sign in as someone else');
    setSoftLogout({ userId: '@a:hs.example', deviceId: 'DEV' });
    const html = render(<Login />, plain);
    expect(html).toContain('value="@a:hs.example"');
    expect(html).toMatch(/readonly/i);
    expect(html).toContain('Sign in as someone else');
  });
});

describe('ResetPassword', () => {
  it('shows the notice under MAS and the form otherwise', () => {
    const under = render(<ResetPassword />, mas);
    expect(under).toContain('href="https://auth.example/account"');
    expect(under).not.toContain('in-client reset form');
    const plainHtml = render(<ResetPassword />, plain);
    expect(plainHtml).toContain('in-client reset form');
    expect(plainHtml).not.toContain('managed by your sign-in service');
  });
});

describe('AuthLayout homeserver picker', () => {
  it('hides the Homeserver box when locked to a single configured server', () => {
    const html = renderLayout({
      defaultHomeserver: 0,
      homeserverList: ['chat.gamecult.org'],
      allowCustomHomeservers: false,
    });
    expect(html).not.toContain('>Homeserver<');
    expect(html).not.toContain('chat.gamecult.org');
  });

  it('shows the Homeserver box when multiple servers are configured', () => {
    const html = renderLayout({
      defaultHomeserver: 0,
      homeserverList: ['chat.gamecult.org', 'other.example'],
      allowCustomHomeservers: false,
    });
    expect(html).toContain('>Homeserver<');
  });

  it('shows the Homeserver box when custom homeservers are allowed', () => {
    const html = renderLayout({
      defaultHomeserver: 0,
      homeserverList: ['chat.gamecult.org'],
      allowCustomHomeservers: true,
    });
    expect(html).toContain('>Homeserver<');
  });
});

describe('Login SSO CTA', () => {
  it('sole m.login.sso without identity_providers renders "Sign in with GameCult" as Primary CTA without password form or OrDivider', () => {
    const html = render(<Login />, plain, {}, [{ type: 'm.login.sso' }]);
    expect(html).toContain('Sign in with GameCult');
    expect(extractSsoLinkClass(html)).toBe(getButtonClass('Primary'));
    expect(extractSsoLinkClass(html)).not.toBe(getButtonClass('Secondary'));
    expect(html).not.toContain('type="password"');
    expect(html).not.toContain('type="submit"');
    expect(html).not.toContain('>OR<');
  });

  it('sole m.login.sso with empty identity_providers: [] renders "Sign in with GameCult"', () => {
    const html = render(<Login />, plain, {}, [{ type: 'm.login.sso', identity_providers: [] }]);
    expect(html).toContain('Sign in with GameCult');
    expect(extractSsoLinkClass(html)).toBe(getButtonClass('Primary'));
  });

  it('uses config.ssoLabel when set and falls back to "Sign in with GameCult" on whitespace', () => {
    const customHtml = render(<Login />, plain, { ssoLabel: 'Sign in with Acme' }, [
      { type: 'm.login.sso' },
    ]);
    expect(customHtml).toContain('Sign in with Acme');
    expect(customHtml).not.toContain('Sign in with GameCult');

    const blankHtml = render(<Login />, plain, { ssoLabel: '   ' }, [{ type: 'm.login.sso' }]);
    expect(blankHtml).toContain('Sign in with GameCult');
  });

  it('m.login.sso alongside m.login.password renders Secondary/outlined SSO button and keeps OrDivider', () => {
    const html = render(<Login />, plain, {}, [
      { type: 'm.login.password' },
      { type: 'm.login.sso' },
    ]);
    expect(html).toContain('Sign in with GameCult');
    expect(extractSsoLinkClass(html)).toBe(getButtonClass('Secondary'));
    expect(extractSsoLinkClass(html)).not.toBe(getButtonClass('Primary'));
    expect(html).toContain('>OR<');
    expect(html).toContain('type="password"');
  });

  it('explicit identity_providers renders "Continue with Bifrost" and Primary when sole provider without password', () => {
    const html = render(<Login />, plain, {}, [
      { type: 'm.login.sso', identity_providers: [{ id: 'oidc', name: 'Bifrost' }] },
    ]);
    expect(html).toContain('Continue with Bifrost');
    expect(html).not.toContain('Sign in with GameCult');
    expect(extractSsoLinkClass(html)).toBe(getButtonClass('Primary'));
  });
});
