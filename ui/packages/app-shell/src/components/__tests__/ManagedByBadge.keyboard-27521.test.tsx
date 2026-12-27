/**
 * objectstack#27521 row 5 — a Setup header tag (Admin config, Platform
 * schema, System-managed, Identity) explains itself in a tooltip, and that
 * explanation is reachable from the keyboard: the tag takes focus, and focus
 * opens the tooltip as hover does.
 */
import '@testing-library/jest-dom/vitest';
import type React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@object-ui/i18n';
import { ManagedByBadge, SyncedRecordNote } from '../ManagedByBadge';

describe('ManagedByBadge — the explanation is reachable from the keyboard (objectstack#27521)', () => {
  it('Tab focuses the tag and opens its explanation', async () => {
    render(<ManagedByBadge managedBy="config" />);
    const badge = screen.getByTestId('managed-by-badge');
    expect(screen.queryByRole('tooltip')).toBeNull();

    await userEvent.tab();
    expect(badge).toHaveFocus();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Administrator configuration');
  });

  it('CONTROL: a platform object draws no tag, so there is nothing to focus', async () => {
    render(<ManagedByBadge managedBy="platform" />);
    expect(screen.queryByTestId('managed-by-badge')).toBeNull();
  });
});

/**
 * objectstack#30337 item 1 — a team an admin made in Setup carries the
 * `better-auth` tag, and its note read 「由身份提供方管理」 / "Managed by the
 * identity provider": to its maker that says the row came from somewhere else
 * and is not theirs to change. The bucket is right (the identity service owns
 * the table and every write goes through it); the words were not. The note
 * now says what holds for every such object, a hand-made team included: the
 * built-in identity service writes the rows, and this page's actions are how
 * to change them.
 */
describe('ManagedByBadge — the identity note is true of a team made here (objectstack#30337)', () => {
  const openNote = async () => {
    await userEvent.tab();
    return (await screen.findByRole('tooltip')).textContent ?? '';
  };

  it('English: names the built-in identity service and the page\'s actions, not an outside provider', async () => {
    render(<ManagedByBadge managedBy="better-auth" />);
    const note = await openNote();
    expect(note).toContain('Written through the built-in identity service');
    expect(note).toContain('the actions on this page');
    expect(note).not.toContain('identity provider');
  });

  it('Chinese: the same note, from the zh pack', async () => {
    render(
      <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }}>
        <ManagedByBadge managedBy="better-auth" />
      </I18nProvider>,
    );
    const note = await openNote();
    // #32021 — 「经身份服务写入」 named a mechanism an administrator cannot
    // place; the note says who keeps these records: the account system.
    expect(note).toContain('由内置账号系统维护');
    expect(note).toContain('本页上的操作');
    expect(note).not.toContain('身份提供方');
    expect(note).not.toContain('身份服务');
  });
});

/**
 * objectstack#39047 item 1 (ruling 7618467217): the Setup header tag is one of
 * two words, "Editable" or "Read-only", from what the page lets an
 * administrator do with the rows: the resolved create/edit affordance, or the
 * page's primary list action. The bucket is the reason, in the tooltip.
 *
 * The two identity objects are mirrored from their declarations in
 * `@objectstack/platform-objects` (not a dependency of this tree):
 * `sys_session` offers only a `danger` revoke on its list, `sys_invitation`
 * offers Invite user as its primary list action.
 */
describe('ManagedByBadge — Editable or Read-only, from the real affordance (objectstack#39047)', () => {
  const SYS_SESSION = {
    managedBy: 'better-auth',
    actions: [{ name: 'revoke_my_other_sessions', variant: 'danger', locations: ['list'] }],
  };
  const SYS_INVITATION = {
    managedBy: 'better-auth',
    actions: [{ name: 'invite_user', variant: 'primary', locations: ['list'] }],
  };

  const tag = (props: React.ComponentProps<typeof ManagedByBadge>, language?: string) => {
    const badge = <ManagedByBadge {...props} />;
    const { unmount } = render(
      language ? (
        <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>{badge}</I18nProvider>
      ) : badge,
    );
    const el = screen.getByTestId('managed-by-badge');
    const out = { text: el.textContent, editable: el.getAttribute('data-editable') };
    unmount();
    return out;
  };

  it('a better-auth object whose list offers only a danger action reads Read-only (sys_session)', () => {
    expect(tag({ object: SYS_SESSION })).toEqual({ text: 'Read-only', editable: 'false' });
    expect(tag({ object: SYS_SESSION }, 'zh').text).toBe('只读');
  });

  it('a better-auth object whose page creates through a primary list action reads Editable (sys_invitation)', () => {
    expect(tag({ object: SYS_INVITATION })).toEqual({ text: 'Editable', editable: 'true' });
    expect(tag({ object: SYS_INVITATION }, 'zh').text).toBe('可编辑');
  });

  it('the bucket affordance decides without declared actions: config and system-data Editable, engine-owned and append-only Read-only', () => {
    expect(tag({ managedBy: 'config' }).text).toBe('Editable');
    expect(tag({ managedBy: 'system-data' }).text).toBe('Editable');
    expect(tag({ managedBy: 'engine-owned' }).text).toBe('Read-only');
    expect(tag({ managedBy: 'append-only' }).text).toBe('Read-only');
  });

  it('userActions opening edit on an identity object reads Editable (sys_user)', () => {
    expect(tag({ object: { managedBy: 'better-auth', userActions: { edit: true } } }).text).toBe('Editable');
  });
});

/** objectstack#32064 — a synced record says why it is read-only in words, to everybody; no other object does. */
describe('SyncedRecordNote', () => {
  it('is one line on a synced record', () => {
    render(<SyncedRecordNote managedBy="synced" />);
    expect(screen.getByTestId('synced-record-note')).toHaveTextContent('Synced from another system, read-only here');
  });

  it.each(['platform', 'config', undefined])('is nothing on %s', (managedBy) => {
    render(<SyncedRecordNote managedBy={managedBy} />);
    expect(screen.queryByTestId('synced-record-note')).toBeNull();
  });
});
