// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41397 — what the Linked Accounts page draws (ADR-0166 D5), from
 * the person's rows, the served methods and the address's `?link=` / `?error=`.
 */

import { describe, expect, it } from 'vitest';
import {
  linkArrival,
  linkedAccountsView,
  linkRefusal,
  pageReturnURL,
  refusalCode,
  servedProviders,
} from './linkedAccountsModel';

const PASSWORD = { id: 'a1', providerId: 'credential', accountId: 'u1', createdAt: '2026-11-01T00:00:00.000Z' };
const GITHUB = { id: 'a2', providerId: 'github', accountId: 'gh-9', createdAt: '2026-11-03T00:00:00.000Z' };
const RETIRED = { id: 'a3', providerId: 'old-idp', accountId: 'x-1' };

const SERVED = servedProviders([
  { id: 'github', name: 'GitHub', enabled: true, type: 'social' },
  { id: 'wecom', name: '企业微信', enabled: true, type: 'oidc' },
  { id: 'off', name: 'Off', enabled: false },
  { id: 'github', name: 'GitHub again', enabled: true },
  { id: 'nameless', name: '', enabled: true },
]);

describe('servedProviders', () => {
  it('keeps enabled methods once each, in order, naming a nameless one by its id', () => {
    expect(SERVED).toEqual([
      { id: 'github', name: 'GitHub' },
      { id: 'wecom', name: '企业微信' },
      { id: 'nameless', name: 'nameless' },
    ]);
    expect(servedProviders(undefined)).toEqual([]);
  });
});

describe('linkedAccountsView', () => {
  it('draws the password row apart, linked rows by served name, and offers what is not linked', () => {
    const view = linkedAccountsView([PASSWORD, GITHUB], SERVED);
    expect(view.password).toEqual(PASSWORD);
    expect(view.linked).toEqual([{ account: GITHUB, name: 'GitHub' }]);
    expect(view.offered.map((p) => p.id)).toEqual(['wecom', 'nameless']);
    expect(view.lastWayIn).toBe(false);
  });

  it('names a linked method the deployment no longer serves by its provider id', () => {
    const view = linkedAccountsView([PASSWORD, RETIRED], SERVED);
    expect(view.linked).toEqual([{ account: RETIRED, name: 'old-idp' }]);
  });

  it('marks the last way in: one linked row and no password', () => {
    const view = linkedAccountsView([GITHUB], SERVED);
    expect(view.password).toBeNull();
    expect(view.lastWayIn).toBe(true);
  });

  it('CONTROL: a password plus one linked row is not the last way in', () => {
    expect(linkedAccountsView([PASSWORD, GITHUB], SERVED).lastWayIn).toBe(false);
  });
});

describe('linkArrival', () => {
  const view = linkedAccountsView([PASSWORD, GITHUB], SERVED);

  it('asks to link a served method the person has not linked (D6 T2: nothing starts here)', () => {
    expect(linkArrival('wecom', view)).toEqual({ kind: 'confirm', provider: { id: 'wecom', name: '企业微信' } });
  });

  it('points at the list when ?link= is present but empty', () => {
    expect(linkArrival('', view)).toEqual({ kind: 'choose' });
  });

  it('says no link started for a method the deployment does not serve', () => {
    expect(linkArrival('evil<script>', view)).toEqual({ kind: 'unknown' });
  });

  it('says nothing without ?link=, or for a method already linked', () => {
    expect(linkArrival(null, view)).toEqual({ kind: 'none' });
    expect(linkArrival('github', view)).toEqual({ kind: 'none' });
  });
});

describe('linkRefusal', () => {
  it("names better-auth's link refusals with the sign-in page's sentences and the served name", () => {
    expect(linkRefusal('account_already_linked_to_different_user', 'wecom', SERVED)).toMatchObject({
      key: 'auth.login.errors.linkAlreadyLinkedToOtherUser',
      providerName: '企业微信',
    });
    expect(linkRefusal('email_does_not_match', null, SERVED)).toMatchObject({
      key: 'auth.login.errors.linkEmailMismatch',
      providerName: null,
    });
  });

  it('reads any other code as the general sentence, and an unserved ?link= as no name', () => {
    expect(linkRefusal('<b>made up</b>', 'evil', SERVED)).toMatchObject({
      key: 'auth.login.errors.linkUnableToLink',
      providerName: null,
    });
  });

  it('is null without ?error=', () => {
    expect(linkRefusal(null, 'wecom', SERVED)).toBeNull();
  });
});

describe('refusalCode / pageReturnURL', () => {
  it('reads a carried code and nothing else', () => {
    expect(refusalCode(Object.assign(new Error('x'), { code: 'SESSION_NOT_FRESH' }))).toBe('SESSION_NOT_FRESH');
    expect(refusalCode(new Error('x'))).toBeUndefined();
    expect(refusalCode(null)).toBeUndefined();
  });

  it('returns to the page with no query', () => {
    expect(pageReturnURL({ origin: 'https://h', pathname: '/_console/apps/account/component/account/linked_accounts' })).toBe(
      'https://h/_console/apps/account/component/account/linked_accounts',
    );
  });
});
