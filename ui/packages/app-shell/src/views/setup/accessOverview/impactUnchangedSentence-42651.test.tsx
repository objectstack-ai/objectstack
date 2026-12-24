// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42651 — a person with no change, and why: "no change" and the
 * sources that follow it read as one correct sentence in every language the
 * copy table ships (English for every language that is not Chinese), with one
 * source and with two.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { AccessImpactAnswerSchema, type AccessImpactPerson } from '@objectstack/spec/security';

const held = vi.hoisted(() => ({ locale: 'en' }));
vi.mock('../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => held.locale,
}));

import { AccessImpactPanel, type AccessImpactRead } from './AccessImpactPanel';

afterEach(cleanup);

const what = { objects: [], fields: [], apps: [], systemPermissions: [] };
const empty = { ...what, records: [] };
const read = [{ object: 'account', cells: ['allowRead' as const] }];

const byPosition: AccessImpactPerson['remaining'][number] = {
  ...what,
  permissionSet: 'sales_user',
  source: { kind: 'position', position: 'sales_manager' },
  objects: read,
};
const byBaseline: AccessImpactPerson['remaining'][number] = {
  ...what,
  permissionSet: 'crm_readonly',
  source: { kind: 'baseline' },
  objects: read,
};

/** The person's line, as the panel draws it from the door's answer. */
async function line(locale: string, remaining: AccessImpactPerson['remaining']): Promise<string | null> {
  held.locale = locale;
  const answer = AccessImpactAnswerSchema.parse({
    change: { kind: 'position_extension', target: 'finance', package: 'com.example.crm', permissionSetsRemoved: ['sales_user'] },
    total: 0,
    counts: { holders: 1, unchanged: 1, unchangedStillAllowed: 1, changedStillAllowed: 0 },
    people: [{ userId: 'u1', name: 'Wei', changed: false, lost: empty, gained: empty, remaining }],
    limit: 50,
    offset: 0,
    truncated: false,
    holdersComplete: true,
    notices: [],
    rowLevelRules: { permissionSets: [] },
  });
  render(
    <AccessImpactPanel
      change={{ positionExtension: { extend: 'finance', removeSets: ['sales_user'] } }}
      read={async (): Promise<AccessImpactRead> => ({ ok: true, answer })}
    />,
  );
  return (await screen.findByTestId('access-impact-person')).textContent;
}

describe('[#42651] an unchanged person: "no change" and what follows it', () => {
  it.each(['en', 'ja-JP'])('English copy (%s): one sentence, joined by a semicolon and a space', async (locale) => {
    expect(await line(locale, [])).toBe('Wei — no change.');
    cleanup();
    expect(await line(locale, [byPosition])).toBe(
      'Wei — no change; also holds "sales_manager", which carries this permission set too.',
    );
    cleanup();
    expect(await line(locale, [byPosition, byBaseline])).toBe(
      'Wei — no change; also holds "sales_manager", which carries this permission set too; can still view account, from every member\'s "crm_readonly".',
    );
  });

  it.each(['zh-CN', 'zh-TW'])('Chinese copy (%s): two sentences, no space after the full stop', async (locale) => {
    expect(await line(locale, [])).toBe('Wei —— 没有变化。');
    cleanup();
    expect(await line(locale, [byPosition])).toBe('Wei —— 没有变化。还担任「sales_manager」，那个岗位也带这份权限集。');
    cleanup();
    expect(await line(locale, [byPosition, byBaseline])).toBe(
      'Wei —— 没有变化。还担任「sales_manager」，那个岗位也带这份权限集；仍能查看 account，来自全体成员的「crm_readonly」。',
    );
  });
});
