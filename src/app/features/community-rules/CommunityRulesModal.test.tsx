/* eslint-disable react/prop-types */
import React from 'react';
import { renderToString } from 'react-dom/server';
import { Dialog } from 'folds';
import { Provider, createStore } from 'jotai';
import { describe, expect, it, vi } from 'vitest';
import { CommunityRulesTab } from '../../pages/client/sidebar/CommunityRulesTab';
import { communityRulesModalOpenAtom } from '../../state/communityRulesModal';
import {
  COMMUNITY_HOUSE_VIBE,
  COMMUNITY_HOUSE_VIBE_SUBTITLE,
  COMMUNITY_RULES,
  COMMUNITY_RULES_VERSION,
} from './communityRules';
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
  "Above all else, be kind! Sometimes people lash out when they are hurt, and that's OK, but there's a time and a place for that, and it's called #therapy.",
  "No links in the memes channel. We're a humble community for now, but we shouldn't get in the habit of brigading.",
  "Bigotry will not be tolerated. People must be respectful of each other's identities. You can disagree with an opinion, but disagreeing with someone's very existence is evil and we do not allow it.",
  "Argue in good faith. Don't misrepresent your own position or someone else's just to win an argument. Irony is fine, of course, unless you're using it as cover for a harmful sentiment you still agree with when called on it.",
  "There are better places to find porn. NSFW content will only be tolerated in the #degeneracy channel, and even then only when it has something to say. If it has a message beyond primal gratification, that's art and therefore permissible.",
  "Advertising or spam falls under the good faith policy. You can talk about things you like, even if you made them, but you aren't allowed to lie about them. The less money you're making off something, the more we will tolerate you promoting it.",
  "Our administrator and moderators do not exercise their power lightly. Don't block or ignore them if they have to step in.",
] as const;

const EXPECTED_HOUSE_VIBE_SUBTITLE = 'Nobody is going to bite your head off over these.';

const EXPECTED_HOUSE_VIBE = [
  "If you're just expressing agreement or disagreement without having more to add, an emoji reaction does the job.",
  "There is no point in debating values. You cannot convince someone to not want the things they want, so once a discussion has devolved to a simple matter of preference, it's best to let it lie.",
  'Try to avoid strong language where possible. Treat any non-18-plus channel as PG-13: strong language occasionally, and for artistic purposes.',
] as const;

const decodeEntities = (html: string): string =>
  html
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

describe('COMMUNITY_RULES and COMMUNITY_HOUSE_VIBE', () => {
  it('keeps COMMUNITY_RULES_VERSION at 1 so existing users are not re-prompted', () => {
    expect(COMMUNITY_RULES_VERSION).toBe(1);
  });

  it('matches all 7 verbatim rules byte-for-byte', () => {
    expect(COMMUNITY_RULES).toHaveLength(7);
    COMMUNITY_RULES.forEach((rule, index) => {
      expect(rule).toBe(EXPECTED_RULES[index]);
    });
  });

  it('matches the House Vibe subtitle and all 3 verbatim items byte-for-byte', () => {
    expect(COMMUNITY_HOUSE_VIBE_SUBTITLE).toBe(EXPECTED_HOUSE_VIBE_SUBTITLE);
    expect(COMMUNITY_HOUSE_VIBE).toHaveLength(3);
    COMMUNITY_HOUSE_VIBE.forEach((item, index) => {
      expect(item).toBe(EXPECTED_HOUSE_VIBE[index]);
    });
  });
});

describe('CommunityRulesDialog', () => {
  it('renders Rules (<ol>) and House Vibe (<ul>), I agree, and Close button when unaccepted', () => {
    const html = renderToString(
      <CommunityRulesDialog
        accepted={false}
        onAgree={() => undefined}
        requestClose={() => undefined}
      />
    );
    const decoded = decodeEntities(html);

    expect(decoded).toContain('Community Rules');
    expect(decoded).toContain('Rules');
    expect(decoded).toContain('<ol');
    expect(decoded).toContain('House Vibe');
    expect(decoded).toContain(EXPECTED_HOUSE_VIBE_SUBTITLE);
    expect(decoded).toContain('<ul');
    expect(decoded).toContain('aria-label="Close"');
    expect(decoded).toContain('I agree');
    expect(decoded).not.toContain('>Agreed<');
    EXPECTED_RULES.forEach((rule) => {
      expect(decoded).toContain(rule);
    });
    EXPECTED_HOUSE_VIBE.forEach((item) => {
      expect(decoded).toContain(item);
    });
  });

  it('renders Rules and House Vibe, Agreed, and Close without I agree when accepted', () => {
    const html = renderToString(
      <CommunityRulesDialog accepted onAgree={() => undefined} requestClose={() => undefined} />
    );
    const decoded = decodeEntities(html);

    expect(decoded).toContain('Community Rules');
    expect(decoded).toContain('Rules');
    expect(decoded).toContain('House Vibe');
    expect(decoded).toContain(EXPECTED_HOUSE_VIBE_SUBTITLE);
    expect(decoded).toContain('Agreed');
    expect(decoded).toContain('Close');
    expect(decoded).not.toContain('I agree');
    EXPECTED_RULES.forEach((rule) => {
      expect(decoded).toContain(rule);
    });
    EXPECTED_HOUSE_VIBE.forEach((item) => {
      expect(decoded).toContain(item);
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
