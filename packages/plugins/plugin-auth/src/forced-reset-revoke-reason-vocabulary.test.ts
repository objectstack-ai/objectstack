import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { SysApiKey, SysSession } from '@objectstack/platform-objects/identity';
import { DEV_SEED_RETIRED_REVOKE_REASON, FORCED_RESET_REVOKE_REASON, SSO_PROVIDER_DELETED_REVOKE_REASON } from './forced-reset-revocation';
import { MEMBERSHIP_ENDED_REVOKE_REASON } from './membership-ended-session';
import { ADMINISTRATOR_SUSPENDED_REVOKE_REASON } from './api-key-restore-guard';
import { SCIM_DEACTIVATION_REVOKE_REASON } from './scim-deactivation-key-revocation';
import { INTERACTIVE_REVOKE_REASON } from './session-tombstone';
import { OPENED_AS_PAST_LIFETIME_REVOKE_REASON } from './opened-as-sessions-end-at-upgrade';
import { SSO_SIGN_IN_RENEWAL_REVOKE_REASON } from './sso-provider-lifecycle';
import { managedExtensionEditableFields, managedExtensionFields } from './managed-extension-fields';

// `sys_session.revoke_reason` is a readonly select, and its options are what an
// administrator reads in place of the stored code. A readonly select does not
// refuse a value outside its options, so a producer whose value is missing
// shows its raw code: the options are held equal to what the producers write.
describe('sys_session.revoke_reason vocabulary', () => {
  const field = (SysSession.fields as any).revoke_reason;
  const options = (field.options as Array<{ label: string; value: string }>);

  /** This package's source, tests left out. */
  const sources = readdirSync(import.meta.dirname)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => ({ name, text: readFileSync(join(import.meta.dirname, name), 'utf8') }));

  /** Values of `sys_api_key.revoked_reason` alone: no session is ended with them. */
  const API_KEY_ONLY = [ADMINISTRATOR_SUSPENDED_REVOKE_REASON, SCIM_DEACTIVATION_REVOKE_REASON];

  /** The declared `…_REVOKE_REASON` constants, exported or not. */
  const declared = sources.flatMap(({ text }) =>
    [...text.matchAll(/const \w*(?:REVOKE|PROVIDER_DELETED)_REASON\s*(?::\s*string\s*)?= '([^']+)'/g)].map((m) => m[1]!));

  /** Literals assigned on the way to the column in the files that write it. */
  const literal = sources
    .filter(({ text }) => /\brevoke_reason: /.test(text))
    .flatMap(({ text }) => [...text.matchAll(/(?:\brevoke_reason: |^.*\breason = )'([a-z_]+)'/gm)].map((m) => m[1]!));

  it('the source scan reads both kinds of producer', () => {
    expect(declared).toEqual(expect.arrayContaining([
      FORCED_RESET_REVOKE_REASON, DEV_SEED_RETIRED_REVOKE_REASON, SSO_PROVIDER_DELETED_REVOKE_REASON,
      MEMBERSHIP_ENDED_REVOKE_REASON, OPENED_AS_PAST_LIFETIME_REVOKE_REASON, SSO_SIGN_IN_RENEWAL_REVOKE_REASON,
      ...API_KEY_ONLY,
    ]));
    expect([...new Set(literal)].sort()).toEqual(['absolute_max', 'concurrent_cap', 'idle_timeout', 'ip_not_allowed']);
  });

  it('is a readonly select whose options are exactly the values the producers write', () => {
    expect(field.type).toBe('select');
    expect(field.readonly).toBe(true);
    const written = new Set([...declared, ...literal, ...Object.values(INTERACTIVE_REVOKE_REASON)]);
    for (const value of API_KEY_ONLY) written.delete(value);
    expect(options.map((o) => o.value).sort()).toEqual([...written].sort());
  });

  it('labels every value in words, and names no code in the description', () => {
    for (const { label, value } of options) {
      expect({ value, label }).toEqual({ value, label: expect.stringMatching(/^[A-Z][a-z -]+/) });
      expect(label).not.toBe(value);
    }
    expect(String(field.description)).not.toMatch(/`|[a-z]_[a-z]/);
  });
});

// `sys_api_key.revoked_reason` is a closed select of the reasons that decide
// who may restore a key: the value the forced reset writes, the value the
// development-seed retirement writes through the same revocation, the value a host
// writes when it revokes a departed member's keys, the value the restore
// guard stamps when a platform administrator revokes a key that is not theirs,
// and the value a directory deactivation stamps on every key the user owns.
// The first three are the word `sys_session.revoke_reason` carries for the same
// event; a session is never restored, so it has no counterpart of the last two.
// It is readonly and declared ours but never generically editable: an owner
// who could clear it could restore the key the reset, the removal, the
// administrator or the directory closed.
describe('sys_api_key.revoked_reason vocabulary', () => {
  it('is a readonly select whose options are exactly the forced-reset, dev-seed-retired, membership-ended, administrator-suspended, directory-deactivated and SSO-provider-deleted values', () => {
    const field = (SysApiKey.fields as any).revoked_reason;
    expect(field.type).toBe('select');
    expect(field.readonly).toBe(true);
    expect((field.options as Array<{ value: string }>).map((o) => o.value)).toEqual([
      FORCED_RESET_REVOKE_REASON,
      DEV_SEED_RETIRED_REVOKE_REASON,
      MEMBERSHIP_ENDED_REVOKE_REASON,
      ADMINISTRATOR_SUSPENDED_REVOKE_REASON,
      SCIM_DEACTIVATION_REVOKE_REASON,
      SSO_PROVIDER_DELETED_REVOKE_REASON,
    ]);
  });

  it('names the SSO-provider-deleted value, and who restores it, in the field description', () => {
    expect(SSO_PROVIDER_DELETED_REVOKE_REASON).toBe('sso_provider_deleted');
    const description = String((SysApiKey.fields as any).revoked_reason.description);
    expect(description).toMatch(/SSO provider deleted: deleting the SSO provider the owner signed in through left the owner with no other sign-in method, and the owner can restore the key after signing in again, or a platform administrator can/);
  });

  it('names the directory-deactivated value, and that no one restores it, in the field description', () => {
    expect(SCIM_DEACTIVATION_REVOKE_REASON).toBe('scim_deactivated');
    const description = String((SysApiKey.fields as any).revoked_reason.description);
    expect(description).toMatch(/Deactivated by the directory: the organization's directory \(SCIM\) deactivated or deleted the owner, and no one can restore the key/);
  });

  it('names the dev-seed-retired value, and who restores it, in the field description', () => {
    const description = String((SysApiKey.fields as any).revoked_reason.description);
    expect(description).toMatch(/Development seed retired: a server outside development mode retired the key because its owner still had the development seed password, and only a platform administrator can restore it/);
  });

  it('names the administrator-suspended value, and who restores it, in the field description', () => {
    expect(ADMINISTRATOR_SUSPENDED_REVOKE_REASON).toBe('administrator_suspended');
    const description = String((SysApiKey.fields as any).revoked_reason.description);
    expect(description).toMatch(/Suspended by an administrator: a platform administrator revoked a key that is not theirs, and only a platform administrator can restore it/);
  });

  it('reuses the session word for a membership ending, which sys_session.revoke_reason already names', () => {
    expect(MEMBERSHIP_ENDED_REVOKE_REASON).toBe('organization_membership_ended');
    const values = ((SysSession.fields as any).revoke_reason.options as Array<{ value: string }>).map((o) => o.value);
    expect(values).toContain(MEMBERSHIP_ENDED_REVOKE_REASON);
  });

  it('is declared an extension field of sys_api_key and is NOT on the D2 editable whitelist', () => {
    expect(managedExtensionFields('sys_api_key')).toContain('revoked_reason');
    expect([...managedExtensionEditableFields('sys_api_key')]).toEqual(['revoked']);
  });
});
