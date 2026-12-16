/* eslint-disable react/prop-types */
import React from 'react';
import { renderToString } from 'react-dom/server';
import { Dialog } from 'folds';
import { Provider, createStore } from 'jotai';
import { describe, expect, it, vi } from 'vitest';
import { CommunityRulesTab } from '../../pages/client/sidebar/CommunityRulesTab';
import { communityRulesModalOpenAtom } from '../../state/communityRulesModal';
import { COMMUNITY_RULES } from './communityRules';
import { CommunityRulesDialog } from './CommunityRulesModal';

const tabClick: { current: (() => void) | undefined } = { current: undefined };

vi.mock('../../components/sidebar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../components/sidebar')>();
  const SidebarAvatar = React.forwardRef<
    HTMLElement,
    React.ComponentProps<typeof actual.SidebarAvatar>
  >((props, ref) => {
    if (props['aria-label'] === 'Community Rules' && typeof props.onClick === 'function') {
      tabClick.current = props.onClick as () => void;
    }
    return React.createElement(actual.SidebarAvatar, { ...props, ref });
  });
  return {
    ...actual,
    SidebarAvatar,
  };
});

const EXPECTED_RULES = [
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
] as const;

const decodeEntities = (html: string): string =>
  html
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

describe('COMMUNITY_RULES', () => {
  it('matches all 10 verbatim rules byte-for-byte', () => {
    expect(COMMUNITY_RULES).toHaveLength(10);
    COMMUNITY_RULES.forEach((rule, index) => {
      expect(rule).toBe(EXPECTED_RULES[index]);
    });
  });
});

describe('CommunityRulesDialog', () => {
  it('renders Community Rules, all 10 verbatim rules, I agree, and Close button when unaccepted', () => {
    const html = renderToString(
      <CommunityRulesDialog
        accepted={false}
        onAgree={() => undefined}
        requestClose={() => undefined}
      />
    );
    const decoded = decodeEntities(html);

    expect(decoded).toContain('Community Rules');
    expect(decoded).toContain('aria-label="Close"');
    expect(decoded).toContain('I agree');
    expect(decoded).not.toContain('>Agreed<');
    EXPECTED_RULES.forEach((rule) => {
      expect(decoded).toContain(rule);
    });
  });

  it('renders all 10 verbatim rules, Agreed, and Close without I agree when accepted', () => {
    const html = renderToString(
      <CommunityRulesDialog accepted onAgree={() => undefined} requestClose={() => undefined} />
    );
    const decoded = decodeEntities(html);

    expect(decoded).toContain('Community Rules');
    expect(decoded).toContain('Agreed');
    expect(decoded).toContain('Close');
    expect(decoded).not.toContain('I agree');
    EXPECTED_RULES.forEach((rule) => {
      expect(decoded).toContain(rule);
    });
  });

  it('is a forwardRef component that forwards its ref to the root Dialog', () => {
    const forwardRefType = CommunityRulesDialog as unknown as {
      $$typeof?: symbol;
      render?: (
        props: React.ComponentProps<typeof CommunityRulesDialog>,
        ref: React.Ref<HTMLDivElement>
      ) => React.ReactElement & { ref?: React.Ref<HTMLDivElement> };
    };

    expect(forwardRefType.$$typeof).toBe(Symbol.for('react.forward_ref'));
    expect(forwardRefType.render).toBeTypeOf('function');

    const callbackRef = vi.fn();
    const renderedElement = forwardRefType.render?.(
      {
        accepted: false,
        onAgree: () => undefined,
        requestClose: () => undefined,
      },
      callbackRef
    );

    expect(renderedElement?.type).toBe(Dialog);
    expect(renderedElement?.ref).toBe(callbackRef);
  });
});

describe('CommunityRulesTab', () => {
  it('renders a button with aria-label="Community Rules" and opens the modal atom on click', () => {
    tabClick.current = undefined;
    const store = createStore();
    expect(store.get(communityRulesModalOpenAtom)).toBe(false);

    const html = renderToString(
      <Provider store={store}>
        <CommunityRulesTab />
      </Provider>
    );

    expect(html).toMatch(/<button\b[^>]*aria-label="Community Rules"[^>]*>/);
    const onClick = tabClick.current as (() => void) | undefined;
    expect(onClick).toBeTypeOf('function');
    onClick?.();
    expect(store.get(communityRulesModalOpenAtom)).toBe(true);
  });
});
