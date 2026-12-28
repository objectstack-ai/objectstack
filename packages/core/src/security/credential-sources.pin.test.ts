// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Every source file that makes a secret names the door that hands it out, or
 * the reason no door has to ask.
 *
 * A door that hands out a lasting credential, or puts one back in force, asks
 * the store whether the session still holds (`admittingSessionAsk`). Each such door is driven on a
 * real server in `packages/qa/dogfood/test/lasting-credential-doors.dogfood.test.ts`;
 * this pin holds the list of doors there complete: a file that makes a secret
 * and is not named here is red, and so is a door on one list and not on the
 * other.
 *
 * It reads source text: `git grep` over the authored `.ts` sources under
 * `packages/`, comments blanked, which is this package's glob in
 * scripts/cross-package-test-inputs.mjs. A secret made some other way than by
 * the functions of `MAKES_A_SECRET` is not seen. Neither is one better-auth
 * makes: its own endpoints (`POST /auth/sys-oauth-application/register` answers
 * a client secret) read the session row themselves.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

// The one code/prose separator, typed by its `.d.mts` sibling.
import { maskComments } from '../../../../scripts/js-comment-mask.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const DRIVEN = 'packages/qa/dogfood/test/lasting-credential-doors.dogfood.test.ts';

/** The doors of {@link DRIVEN} that hand out what the file makes, or why no door has to ask. */
const CREDENTIAL_SOURCES: Record<string, string[] | string> = {
  'packages/core/src/security/api-key.ts': ['POST /keys', 'POST /auth/service-account/create-key'],
  'packages/runtime/src/domains/keys.ts': ['POST /keys'],
  'packages/plugins/plugin-auth/src/service-account-doors.ts': ['POST /auth/service-account/create-key', 'POST /auth/service-account/register'],
  'packages/plugins/plugin-auth/src/admin-user-endpoints.ts': ['POST /auth/admin/set-user-password', 'POST /auth/admin/create-user'],
  'packages/plugins/plugin-auth/src/admin-import-users.ts': ['POST /auth/admin/import-users'],
  'packages/plugins/plugin-auth/src/scim-connection-service.ts': ['POST /auth/admin/scim/mint-credential'],
  'packages/plugins/plugin-auth/src/calendar-feed-routes.ts': ['POST /calendar-feeds', 'POST /calendar-feeds/:id/reset'],
  'packages/plugins/plugin-sharing/src/share-link-service.ts': ['POST /share-links'],

  'packages/plugins/plugin-auth/src/admin-impersonate-endpoint.ts': 'a better-auth endpoint: it reads the session row itself',
  'packages/plugins/plugin-auth/src/invitation-mailbox-proof.ts': 'sent to the invited mailbox, never answered to the caller',
  'packages/plugins/plugin-auth/src/principal-session-mint.ts': 'the session of one print, ended with the print',
  'packages/services/service-storage/src/record-file-access.ts': 'an upload link: minutes long, one file, no read',
  'packages/plugins/plugin-approvals/src/approval-service.ts': 'made for the approver a request names, sent to them, never answered to a caller',
  'packages/rest/src/forward-credential.ts': 'one request inside this process, spent by it',
  'packages/plugins/plugin-auth/src/agent-forward-identity-view.ts': 'one request inside this process, never stored',
  'packages/services/service-automation/src/oauth2-grant/authorization.ts': 'the state of an authorization at another service',

  'packages/plugins/plugin-auth/src/auth-manager.ts': 'the deployment secret, and record ids',
  'packages/plugins/plugin-auth/src/auth-manager-database-secret.ts': 'the deployment secret',
  'packages/plugins/plugin-auth/src/auth-manager-password-hasher.ts': 'a salt',
  'packages/plugins/plugin-auth/src/email-verification-code.ts': 'a nonce',
  'packages/plugins/plugin-auth/src/one-time-token-handoff.ts': 'a value that redeems nothing; better-auth makes the token and reads the session row itself',
  'packages/plugins/plugin-auth/src/placeholder-email.ts': 'an address',
  'packages/plugins/plugin-sharing/src/share-link-password.ts': 'a salt',
  'packages/plugins/plugin-audit/src/audit-seal/seed.ts': 'the audit seal, held by the server',
  'packages/plugins/plugin-audit/src/audit-unit-rows.ts': 'record ids',
  'packages/services/service-settings/src/local-crypto-provider.ts': 'the encryption key, held by the server',
  'packages/services/service-automation/src/request-signing/aliyun-acs3-hmac-sha256.ts': 'a nonce',
  'packages/services/service-storage/src/upload-link-page.ts': 'a nonce',
  'packages/metadata-protocol/src/metadata-redaction.ts': 'a digest key, held by the server',
  'packages/metadata-protocol/src/seed-batch-ids.ts': 'record ids',
  'packages/cloud-connection/src/local-manifest-source.ts': 'a file name',
  'packages/cloud-connection/src/marketplace-install-local-unmanaged-copies.ts': 'a file name',
};

/** Doors that store a credential made elsewhere, so no source file above makes it. */
const STORED_FROM_OUTSIDE = [
  'PUT /messaging/slack/account', 'POST /messaging/me/slack-link/confirm', 'POST /cloud-connection/bind/poll',
];

/**
 * Doors that make a stopped credential work again. Nothing is made, so no
 * source file above leads to them: a new one is added here by hand.
 */
const PUT_BACK_IN_FORCE = [
  'POST /auth/service-account/restore-key', 'POST /auth/service-account/resume', 'PATCH /data/sys_api_key/:id',
];

const MAKES_A_SECRET = /\b(?:randomBytes|getRandomValues|customAlphabet|nanoid|generate(?:ApiKey|TemporaryPassword|CalendarFeedToken|Token|Secret|RandomString))\(/;

/** Build tools, test kits, client code and storage drivers hand out nothing to a caller. */
const SERVES_NO_REQUEST = /^packages\/(?:apps|cli|client|client-react|console|create-objectstack|drivers|eslint-plugin|lint|qa|spec|verify)\//;

const sources = execFileSync(
  'git',
  ['grep', '--files-with-matches', '-z', '--untracked', '--text', '-E',
    '-e', 'randomBytes|getRandomValues|customAlphabet|nanoid|generate[A-Z]', '--', ':(glob)packages/**/*.ts'],
  { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1 << 28 },
).split('\0').filter((path) =>
  path.includes('/src/') && !SERVES_NO_REQUEST.test(path)
  && !/\.(?:d|test|spec|bench|test-support|testkit)\.ts$/.test(path) && !/\/(?:__tests__|__fixtures__)\//.test(path));

const read = (path: string) => readFileSync(join(REPO_ROOT, path), 'utf8');

describe('every source of secrets', () => {
  it('names its door, or the reason it needs none', () => {
    const found = sources.filter((path) => MAKES_A_SECRET.test(maskComments(read(path))));
    expect(found.sort(), 'a file that makes a secret: name its door, or why none has to ask')
      .toEqual(Object.keys(CREDENTIAL_SOURCES).sort());
  }, 60_000);

  it('names only doors that are driven, and every one of them', () => {
    const driven = [...read(DRIVEN).matchAll(/^  '((?:POST|PUT|PATCH) \/[^']+)': \{$/gm)].map((m) => m[1]!);
    const named = [...Object.values(CREDENTIAL_SOURCES).filter(Array.isArray).flat(), ...STORED_FROM_OUTSIDE, ...PUT_BACK_IN_FORCE];
    expect(driven).not.toHaveLength(0);
    expect([...new Set(named)].sort()).toEqual(driven.sort());
  });
});
