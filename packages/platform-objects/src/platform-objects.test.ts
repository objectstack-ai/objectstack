// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SysAccount,
  SysApiKey,
  SysBusinessUnit,
  SysBusinessUnitMember,
  SysDeviceCode,
  SysInvitation,
  SysJwks,
  SysMember,
  SysOauthAccessToken,
  SysOauthApplication,
  SysOauthRefreshToken,
  SysOrganization,
  SysSession,
  SysSsoProvider,
  SysTeam,
  SysTeamMember,
  SysTwoFactor,
  SysUser,
  SysUserPreference,
  SysVerification,
} from './identity/index.js';
import { SysJobRun } from './audit/index.js';
import * as identityObjects from './identity/index.js';
// RBAC objects (SysRole/SysPermissionSet/… + defaultPermissionSets) moved to
// @objectstack/plugin-security and the sharing objects to
// @objectstack/plugin-sharing per ADR-0029 K2 — see their packages' tests.
// sys_audit_log / sys_activity / sys_comment / sys_attachment moved to
// @objectstack/plugin-audit and sys_presence to @objectstack/service-realtime
// per ADR-0029 K2 — see their packages' tests.
// sys_webhook moved to @objectstack/plugin-webhooks per ADR-0029 (K2.a).
import {
  SysMetadata,
  SysMetadataHistoryObject,
} from './metadata/index.js';
import { SysExchangeRate, SysSecret, SysSetting, SysStandardUnitSetting, SysUnit, SysWorkCalendar, SysWorkCalendarException } from './system/index.js';
import { ACCOUNT_APP, SETUP_APP, SETUP_NAV_CONTRIBUTIONS, STUDIO_APP } from './apps/index.js';
import { AppSchema } from '@objectstack/spec/ui';
import { resolveEffectiveApiMethods, isApiOperationAllowed, canServeApiOperation } from '@objectstack/spec/data';

const systemObjects = [
  ['SysUser', SysUser, 'sys_user'],
  ['SysSession', SysSession, 'sys_session'],
  ['SysAccount', SysAccount, 'sys_account'],
  ['SysVerification', SysVerification, 'sys_verification'],
  ['SysOrganization', SysOrganization, 'sys_organization'],
  ['SysMember', SysMember, 'sys_member'],
  ['SysInvitation', SysInvitation, 'sys_invitation'],
  ['SysTeam', SysTeam, 'sys_team'],
  ['SysTeamMember', SysTeamMember, 'sys_team_member'],
  ['SysApiKey', SysApiKey, 'sys_api_key'],
  ['SysTwoFactor', SysTwoFactor, 'sys_two_factor'],
  ['SysUserPreference', SysUserPreference, 'sys_user_preference'],
  ['SysMetadata', SysMetadata, 'sys_metadata'],
  ['SysMetadataHistoryObject', SysMetadataHistoryObject, 'sys_metadata_history'],
  ['SysSetting', SysSetting, 'sys_setting'],
] as const;

describe('@objectstack/platform-objects', () => {
  it.each(systemObjects)('%s uses a canonical sys_ short name', (_exportName, object, name) => {
    expect(object.name).toBe(name);
  });

  it.each(systemObjects)('%s is marked as a system object', (_exportName, object) => {
    expect(object.isSystem).toBe(true);
  });

  it.each(systemObjects)('%s does not use deprecated storage identity fields', (_exportName, object) => {
    expect((object as any).namespace).toBeUndefined();
    expect((object as any).tableName).toBeUndefined();
  });

  describe('no shipped object declares a `password`-typed field (ADR-0100)', () => {
    // The generic read path masks `password` fields to SECRET_MASK; better-auth
    // objects are exempted so login reads see the stored value
    // (collectMaskedReadFields). That exemption is a safety net, not a crutch:
    // no identity object today even declares a `password`-typed field —
    // sys_account.password is a hashed `text` column. If anyone retypes it to
    // `password`, masking would apply through the better-auth adapter and silently
    // break login; this pin fails first so that change is a deliberate decision.
    it.each(systemObjects)('%s has no field of type `password`', (_exportName, object) => {
      const fields = ((object as any).fields ?? {}) as Record<string, { type?: string }>;
      const passwordFields = Object.entries(fields)
        .filter(([, def]) => def?.type === 'password')
        .map(([name]) => name);
      expect(passwordFields).toEqual([]);
    });

    it('sys_account.password is a hashed `text` column, not a `password` field', () => {
      expect((SysAccount as any).fields?.password?.type).toBe('text');
    });
  });

  describe('credential action params declare `password`, so the dialog masks what is typed', () => {
    // An action param's `type` picks the console dialog's widget and nothing
    // else: no server path reads it (the endpoints take the posted string as
    // before), and the read mask above keys on FIELDS, never on params. A
    // `text` param renders `<input type="text">`, so a typed password is
    // readable on screen and in screenshots; `password` renders the masked
    // input. The roster pins each param by name; the sweep over every identity
    // object fails on a credential-named param added later as `text`.
    const roster: Array<[string, string, string, { name: string; actions?: readonly unknown[] }]> = [
      ['SysUser', 'create_user', 'password', SysUser],
      ['SysUser', 'set_user_password', 'newPassword', SysUser],
      ['SysUser', 'change_my_password', 'currentPassword', SysUser],
      ['SysUser', 'change_my_password', 'newPassword', SysUser],
      ['SysUser', 'delete_my_account', 'password', SysUser],
      ['SysUser', 'enable_two_factor', 'password', SysUser],
      ['SysUser', 'disable_two_factor', 'password', SysUser],
      ['SysUser', 'generate_backup_codes', 'password', SysUser],
      ['SysTwoFactor', 'enable_two_factor', 'password', SysTwoFactor],
      ['SysTwoFactor', 'disable_two_factor', 'password', SysTwoFactor],
      ['SysTwoFactor', 'regenerate_backup_codes', 'password', SysTwoFactor],
      ['SysSsoProvider', 'register_sso_provider', 'clientSecret', SysSsoProvider],
      // [#32085] The OIDC edit's replacement secret, write-only like the register form's.
      ['SysSsoProvider', 'edit_oidc_provider', 'clientSecret', SysSsoProvider],
    ];

    type Param = { name?: string; type?: string };
    type Action = { name?: string; params?: readonly Param[] };
    const actionsOf = (object: unknown): readonly Action[] =>
      ((object as { actions?: readonly Action[] }).actions ?? []);

    it.each(roster)('%s.%s#%s declares `password`', (_exportName, actionName, paramName, object) => {
      const action = actionsOf(object).find((a) => a.name === actionName);
      const param = (action?.params ?? []).find((p) => p.name === paramName);
      expect(param, `${object.name}.${actionName} must declare a '${paramName}' param`).toBeDefined();
      expect(param?.type).toBe('password');
    });

    it('every credential-named action param on an identity object declares `password`', () => {
      const credential = /password|secret/i;
      const seen: string[] = [];
      const offenders: string[] = [];
      for (const object of Object.values(identityObjects)) {
        const objectName = (object as { name?: unknown }).name;
        if (typeof objectName !== 'string') continue;
        for (const action of actionsOf(object)) {
          for (const param of action.params ?? []) {
            // A boolean toggle about a password (`mustChangePassword`) is no credential.
            if (!param.name || !credential.test(param.name) || param.type === 'boolean') continue;
            const key = `${objectName}.${action.name}#${param.name}`;
            seen.push(key);
            if (param.type !== 'password') offenders.push(`${key}: '${String(param.type)}'`);
          }
        }
      }
      // Positive control: the sweep reaches exactly the rostered params.
      expect(seen.sort()).toEqual(roster.map(([, a, p, o]) => `${o.name}.${a}#${p}`).sort());
      expect(offenders).toEqual([]);
    });
  });

  describe('secure-by-default posture (ADR-0066 ④)', () => {
    // Raw secret / live-credential stores are opted OUT of the wildcard `'*'`
    // grant: only an explicit per-object grant or the posture-gated superuser
    // bypass (viewAllRecords/modifyAllRecords) reaches them. These assertions
    // PIN the rollout — dropping the flag from any of these objects silently
    // re-exposes signing keys / reset tokens / bearer credentials to every
    // authenticated member, so a removal must fail here first (ADR-0078:
    // no silent regression to the inert/exposed state).
    const privateObjects = [
      ['SysSecret', SysSecret],               // encrypted settings/datasource secrets
      ['SysJwks', SysJwks],                   // JWT signing private keys
      ['SysVerification', SysVerification],   // password-reset / verify tokens
      ['SysOauthAccessToken', SysOauthAccessToken],   // live bearer tokens
      ['SysOauthRefreshToken', SysOauthRefreshToken], // live refresh tokens
      ['SysDeviceCode', SysDeviceCode],       // pending device-grant codes
    ] as const;

    it.each(privateObjects)('%s declares access.default = private', (_exportName, object) => {
      expect((object as any).access?.default).toBe('private');
    });

    it('SysSsoProvider is capability-gated (ADR-0066 D3)', () => {
      // Admin config with an embedded live credential (oidc_client_secret) —
      // the D3 capability gate (not the private posture) is the sso pattern.
      // This pin lived on SysScimProvider until that object retired (commit 4d25d22d4);
      // it moves to the surviving sibling so the gate cannot be dropped
      // silently.
      expect((SysSsoProvider as any).requiredPermissions).toEqual(['manage_platform_settings']);
    });

    it('member self-service objects deliberately stay on the public posture', () => {
      // Account app ("My Sessions" / "My API Keys" / "My Apps") and the 2FA
      // "My Enrollment" view read these via the generic data layer with a
      // MEMBER context — flipping them private would break self-service.
      // Row scoping (owner/tenant RLS + _self carve-outs) is their guard.
      for (const object of [SysSession, SysApiKey, SysOauthApplication, SysTwoFactor]) {
        expect((object as any).access?.default).not.toBe('private');
      }
    });
  });

  describe('sysadmin row actions', () => {
    // Setup-App admins must be able to drive the access-control lifecycle
    // without dropping to SQL. These assertions lock in the high-traffic
    // affordances (activate/deactivate/clone for RBAC objects; unlink
    // for identity links) so they cannot silently regress.
    it('SysAccount exposes an unlink-account row action wired to better-auth', () => {
      const unlink = (SysAccount.actions ?? []).find((a) => a.name === 'unlink_account');
      expect(unlink).toBeDefined();
      expect(unlink?.target).toBe('/api/v1/auth/unlink-account');
      // better-auth 1.7 narrowed the body to `{ accountId }`, where accountId
      // is the account ROW id — the old `{ providerId, accountId }` pair (in
      // which accountId meant the provider's id for the user) is gone.
      const params = unlink?.params ?? [];
      expect(params.map((p) => p.name)).toEqual(['accountId']);
      expect(params[0]?.field).toBe('id');
    });

    it('SysOauthApplication routes all mutations through better-auth, not the data layer', () => {
      const actions = SysOauthApplication.actions ?? [];
      const names = actions.map((a) => a.name).sort();
      expect(names).toEqual([
        'create_oauth_application',
        'delete_oauth_application',
        'disable_oauth_application',
        'enable_oauth_application',
        'rotate_client_secret',
      ]);

      const create = actions.find((a) => a.name === 'create_oauth_application');
      expect(create?.target).toBe('/api/v1/auth/sys-oauth-application/register');
      expect(create?.method).toBe('POST');
      expect(create?.mode).toBe('create');
      expect(create?.resultDialog?.fields?.map((f) => f.path)).toEqual([
        'client.client_id',
        'client.client_secret',
      ]);

      const rotate = actions.find((a) => a.name === 'rotate_client_secret');
      const del = actions.find((a) => a.name === 'delete_oauth_application');
      const disable = actions.find((a) => a.name === 'disable_oauth_application');
      const enable = actions.find((a) => a.name === 'enable_oauth_application');

      expect(rotate?.target).toBe('/api/v1/auth/oauth2/client/rotate-secret');
      expect(rotate?.method).toBe('POST');
      expect((rotate?.params ?? []).map((p) => p.field)).toEqual(['client_id']);

      expect(del?.target).toBe('/api/v1/auth/oauth2/delete-client');
      expect(del?.method).toBe('POST');
      expect(del?.mode).toBe('delete');

      // Enable/disable both hit the ObjectStack-added bridge route on
      // /api/v1/auth. Re-measured 2026-08-23 against the installed
      // @better-auth/oauth-provider@1.7.1: the stock admin endpoint's Zod
      // body schema (`dist/authorize-Crqw4_bR.mjs:2862-2889`) still does
      // not accept `disabled`, so the bridge route stays warranted. They
      // differ only in the static `disabled` body field and the
      // visibility predicate, so exactly one is active at any time. Both lead
      // with the platform-admin standing the bridge's gate judges.
      expect(disable?.target).toBe('/api/v1/auth/admin/oauth2/toggle-disabled');
      expect(disable?.bodyExtra).toEqual({ disabled: true });
      expect((disable?.visible as any)?.source).toBe('(current_user.isPlatformAdmin == true && has(record.disabled) && record.disabled != true) && features.oidcProvider != false');
      expect(enable?.target).toBe('/api/v1/auth/admin/oauth2/toggle-disabled');
      expect(enable?.bodyExtra).toEqual({ disabled: false });
      expect((enable?.visible as any)?.source).toBe('(current_user.isPlatformAdmin == true && has(record.disabled) && record.disabled == true) && features.oidcProvider != false');

      // Generic CRUD must NOT expose mutating methods — all writes are
      // reserved for better-auth wrappers above so OAuth-specific
      // invariants (token revocation on delete, consent invalidation,
      // disabled checks at runtime) always run.
      expect(SysOauthApplication.enable?.apiMethods).not.toContain('delete');
      expect(SysOauthApplication.enable?.apiMethods).not.toContain('update');
      expect(SysOauthApplication.enable?.apiMethods).not.toContain('create');
    });

    it('SysSsoProvider request_domain_verification resultDialog paths address the inner data payload (no `data.` prefix)', () => {
      // The console action runtime unwraps the `{ success, data }` envelope
      // before resolving resultDialog field paths (same as create_user,
      // two-factor and OAuth). These paths must therefore be relative to the
      // INNER data — a `data.` prefix double-nests and blanks the dialog.
      // Regression guard for the "temporary password / DNS record shows empty"
      // class of bug.
      const action = (SysSsoProvider.actions ?? []).find(
        (a) => a.target === '/api/v1/auth/admin/sso/request-domain-verification',
      );
      expect(action?.resultDialog?.fields?.map((f) => f.path)).toEqual([
        'dnsRecordType',
        'dnsRecordName',
        'dnsRecordValue',
      ]);
    });

    it('SysSsoProvider register_sso_provider collects the fields the register bridge reads, under the bridge\'s names (#32297, #33395)', () => {
      // The bridge (plugin-auth `register-sso-provider.ts`,
      // `runRegisterSsoProviderFromForm`) reads these flat body members and
      // nothing else; a param under another name is dropped on the wire. The
      // two endpoints and the userinfo opt-out are what an Entra ID admin
      // needs once the server half (#32296) accepts them.
      const action = (SysSsoProvider.actions ?? []).find((a) => a.name === 'register_sso_provider');
      const params = (action?.params ?? []) as Array<{ name?: string; type?: string; required?: boolean; defaultValue?: unknown; helpText?: unknown }>;
      expect(params.map((p) => [p.name, p.type, p.required ?? false])).toEqual([
        ['providerId', 'text', true],
        ['issuer', 'text', true],
        ['domain', 'text', true],
        ['clientId', 'text', true],
        ['clientSecret', 'password', true],
        ['discoveryEndpoint', 'url', false],
        ['authorizationEndpoint', 'url', false],
        ['tokenEndpoint', 'url', false],
        ['jwksEndpoint', 'url', false],
        ['userInfoEndpoint', 'url', false],
        ['skipUserInfo', 'boolean', false],
        ['scopes', 'text', false],
        ['mapEmail', 'text', false],
        ['mapName', 'text', false],
        ['mapGroups', 'text', false],
      ]);
      const byName = new Map(params.map((p) => [p.name, p]));
      // A help text is a `template` slot: the parsed object carries a bare string as `{ dialect, source }`.
      const help = (name: string): string => {
        const h = byName.get(name)?.helpText as string | { source?: string } | undefined;
        return typeof h === 'string' ? h : String(h?.source ?? '');
      };
      // Never set for the admin: no default on the opt-out or the email claim.
      expect(byName.get('skipUserInfo')?.defaultValue).toBeUndefined();
      expect(byName.get('mapEmail')?.defaultValue).toBeUndefined();
      // The Entra ID mapping is suggested in words, beside the issuer host it applies to.
      expect(help('mapEmail')).toContain('login.microsoftonline.com');
      expect(help('mapEmail')).toContain('"preferred_username"');
      // Every nameable endpoint says a named endpoint is trusted for this provider.
      for (const name of ['discoveryEndpoint', 'authorizationEndpoint', 'tokenEndpoint', 'jwksEndpoint', 'userInfoEndpoint']) {
        expect(help(name), name).toContain('An endpoint named here is trusted for this provider');
      }
    });

    it('SysUser admin actions surface on the record-detail header, not just the row menu', () => {
      // An admin viewing an open user record must be able to run the same
      // account-management actions available from the Users list row menu —
      // otherwise they have to navigate back to the list. Each admin action is
      // therefore declared on `record` — the row menu AND the detail header
      // (objectstack#36495; the header overflows extras into the ⋯ "More"
      // menu) — and NOT folded (`component: 'action:menu'`), which would send
      // each straight into the ⋯.
      const adminActions = ['ban_user', 'unban_user', 'unlock_user', 'set_user_password', 'impersonate_user'];
      for (const name of adminActions) {
        const a = (SysUser.actions ?? []).find((x) => x.name === name);
        expect(a, `${name} action must exist`).toBeTruthy();
        expect(a?.locations, `${name} must surface on the row menu and the detail header`).toContain('record');
        expect((a as { component?: string } | undefined)?.component, `${name} is not folded`).not.toBe('action:menu');
      }
    });

    it('#9968 — set_user_role is retired from sys_user, every sibling admin action survives', () => {
      // set_user_role's only effect was internalAdapter.updateUser(userId,
      // { role }) — a gated UI writer for the legacy sys_user.role scalar
      // ADR-0068 D2 stopped synthesizing (platform-admin membership moved to
      // sys_user_permission_set / admin_full_access). Removal, not a
      // narrowed re-implementation (maintainer ruling, 2026-08-20/2026-08-22,
      // Option B). Pinned in one test with its counter-direction so a
      // retirement that removed the WRONG entry (or several) cannot pass:
      // the retired name must be gone by name, and every sibling survivor
      // must still be present by name.
      const actionNames = (SysUser.actions ?? []).map((a) => a.name);
      expect(actionNames, 'set_user_role must be gone').not.toContain('set_user_role');
      const survivors = [
        'invite_user',
        'ban_user',
        'unban_user',
        'unlock_user',
        'create_user',
        'set_user_password',
        'impersonate_user',
        'update_my_profile',
        'change_my_password',
        'change_my_email',
        'resend_verification_email',
        'delete_my_account',
        'enable_two_factor',
        'disable_two_factor',
        'generate_backup_codes',
      ];
      for (const name of survivors) {
        expect(actionNames, `${name} must survive the set_user_role retirement`).toContain(name);
      }
    });

    it('#15188 — the retired action survives only as HISTORY; no live sys_user prose points at it', () => {
      // Two opposite dispositions inside one file, and the trap is treating
      // them as one batch. The #9968 removal note is a TOMBSTONE written in
      // the PAST tense ("…WAS a supported, one-user-at-a-time…"): it narrates
      // what was removed and is true, so "correcting" it turns a true
      // sentence false. The `role` field's description and its `readonly`
      // comment were in the PRESENT tense, telling an operator to press a
      // button retired in #9968 — those are the stale ones, and the field
      // description surfaces in the admin UI and the i18n bundles.
      //
      // Pinned as OCCURRENCE COUNTS over the source text so both directions
      // red: a search-and-replace that sweeps the history sentence away
      // drops a count to 0, and re-introducing the retired action's name in
      // live prose pushes one past 1.
      const source = readFileSync(resolve(__dirname, 'identity/sys-user.object.ts'), 'utf8');

      // History — must still be there, verbatim and past-tense.
      expect(
        source.split('`set_user_role` (target: /api/v1/auth/admin/set-role) retired').length - 1,
        'the #9968 removal note must survive as a tombstone',
      ).toBe(1);
      expect(
        source.split('was a supported, one-user-at-a-time').length - 1,
        'the past-tense history sentence inside the removal note must survive unchanged',
      ).toBe(1);

      // Live prose — the retired names appear ONLY inside that removal note.
      expect(
        source.split('Set Platform Role').length - 1,
        '"Set Platform Role" may appear only in the removal note',
      ).toBe(1);
      expect(
        source.split('set_user_role').length - 1,
        '`set_user_role` may appear only in the removal note',
      ).toBe(1);

      // …and the field points at the route that exists (ADR-0068 D2), naming
      // the permission set by the label an administrator sees.
      const role = SysUser.fields.role as { description?: unknown };
      expect(typeof role.description).toBe('string');
      expect(role.description).not.toContain('Set Platform Role');
      expect(role.description).toContain('permission set “Administrator — Full Access”');
      // #19875 — which route exists depends on the tenancy posture. Under a
      // walled posture (`group` / `isolated`) the unscoped grant confers no
      // platform-admin standing (#11663 L5), so the text must name the anchor
      // that confers on EVERY posture and keep the grant clause single-tenant-only;
      // an unqualified grant prescription silently does nothing on a walled rig.
      expect(role.description).toContain('OS_PLATFORM_OWNER_EMAIL');
      expect(role.description).toContain('In single-tenant mode, assigning them the permission set');
    });

    it('SysSession revoke_session identifies its session by the row id, resolved server-side', () => {
      const revoke = (SysSession.actions ?? []).find((a) => a.name === 'revoke_session');
      expect(revoke).toBeDefined();
      expect(revoke?.type).toBe('api');
      // `record`: each list row AND the record page / side preview.
      expect(revoke?.locations).toEqual(['record']);
      expect(revoke?.target).toBe('/api/v1/auth/sys-session/revoke');
      expect(revoke?.recordIdParam).toBe('sessionId');
      // The row field that seeds `recordIdParam` defaults to `id` — the one
      // column every list row carries.
      expect(revoke?.recordIdField ?? 'id').toBe('id');
      expect(SysSession.fields.id).toBeDefined();
    });

    it('SysSession keeps its session token internal: no read path serves it', () => {
      const token = SysSession.fields.token as { internal?: unknown; hidden?: unknown; readonly?: unknown };
      expect(token.internal).toBe(true);
      expect(token.hidden).toBe(true);
      expect(token.readonly).toBe(true);
    });

    it('SysSession records how a session was signed in in an internal column with no default', () => {
      // A default would be rendered as the column's physical DEFAULT, and every
      // row an earlier version's node writes would then read as recorded.
      const marker = SysSession.fields.sso_provider_recorded as { type?: unknown; internal?: unknown; readonly?: unknown; defaultValue?: unknown };
      expect(marker.type).toBe('boolean');
      expect(marker.internal).toBe(true);
      expect(marker.readonly).toBe(true);
      expect(marker.defaultValue).toBeUndefined();
    });

    it('no identity action identifies its record by a field the server never serves', () => {
      // An action seeds `recordIdParam` from the ROW the console holds. An
      // `internal` field is omitted from every read, so it can never be on that
      // row, and an action keyed on one can never name its record.
      const objects = [
        SysAccount, SysApiKey, SysBusinessUnit, SysBusinessUnitMember, SysDeviceCode,
        SysInvitation, SysJwks, SysMember, SysOauthAccessToken, SysOauthApplication,
        SysOauthRefreshToken, SysOrganization, SysSession, SysSsoProvider, SysTeam,
        SysTeamMember, SysTwoFactor, SysUser, SysUserPreference, SysVerification,
      ];
      const offenders: string[] = [];
      let seeded = 0;
      for (const object of objects) {
        for (const action of object.actions ?? []) {
          if (!action.recordIdParam && !action.recordIdField) continue;
          seeded += 1;
          const field = action.recordIdField ?? 'id';
          const declared = (object.fields as Record<string, { internal?: unknown } | undefined>)[field];
          if (field !== 'id' && !declared) offenders.push(`${object.name}.${action.name}: '${field}' is not a field`);
          if (declared?.internal === true) offenders.push(`${object.name}.${action.name}: '${field}' is internal`);
        }
      }
      // Positive control: the sweep reaches real declarations.
      expect(seeded).toBeGreaterThan(0);
      expect(offenders).toEqual([]);
    });
  });

  describe('data portability — derived, not declared (#3025 / #3543)', () => {
    it('sys_business_unit is default-open and the derivation grants import/export', () => {
      // The Business Units list exposes Import/Export buttons for HRIS batch
      // sync (#3025). Since the enum shrink (#3543) neither verb is declarable:
      // the object carries NO whitelist (default-open) and the REST gate
      // derives import (⊆ create∨update) and export (⊆ list) from the
      // effective set. Regression guard: the whitelist must stay ABSENT — a
      // whitelist naming all six primitives is equivalent but stops tracking
      // future primitives, and any narrower whitelist would 405 the buttons.
      expect(SysBusinessUnit.enable?.apiMethods).toBeUndefined();
      const eff = resolveEffectiveApiMethods(SysBusinessUnit.enable);
      expect(eff.mode).toBe('unrestricted');
      expect(isApiOperationAllowed(eff, 'import')).toBe(true);
      expect(isApiOperationAllowed(eff, 'export')).toBe(true);
      expect(isApiOperationAllowed(eff, 'bulk', { bulkChild: 'create' })).toBe(true);
    });

    it('sys_business_unit_member is default-open and derives import/export (#3391 P0 pairing)', () => {
      // HRIS org-tree sync imports TWO tables together — the units (above) AND
      // their memberships. Both were reclaimed together in the #3543 audit.
      expect(SysBusinessUnitMember.enable?.apiMethods).toBeUndefined();
      const eff = resolveEffectiveApiMethods(SysBusinessUnitMember.enable);
      expect(eff.mode).toBe('unrestricted');
      expect(isApiOperationAllowed(eff, 'import')).toBe(true);
      expect(isApiOperationAllowed(eff, 'export')).toBe(true);
    });
  });

  describe('SETUP_APP (ADR-0029 D7 shell)', () => {
    it('parses cleanly through AppSchema', () => {
      expect(() => AppSchema.parse(SETUP_APP)).not.toThrow();
    });

    it('is a shell: the pinned overview entry, then group anchors with no enumerated objects', () => {
      const nav = SETUP_APP.navigation ?? [];
      expect(nav.length).toBeGreaterThan(0);
      // [#39053] The one non-group entry is the pinned System Overview, gated
      // as `group_overview` gated it.
      const [pinned, ...groups] = nav as Array<Record<string, unknown>>;
      expect(pinned).toMatchObject({
        id: 'nav_system_overview',
        type: 'dashboard',
        dashboardName: 'system_overview',
        requiredPermissions: ['manage_platform_settings'],
      });
      for (const item of groups) {
        expect(item.type).toBe('group');
        // Shell groups carry no children — entries come from contributions.
        expect(item.children).toEqual([]);
      }
    });

    it('[#39053] has the nine groups, in order, Company Settings and the last three closed (#47926)', () => {
      const parsed = AppSchema.parse(SETUP_APP);
      const groups = (parsed.navigation ?? []).filter((n) => n.type === 'group') as Array<{ id: string; expanded?: boolean }>;
      expect(groups.map((g) => [g.id, g.expanded])).toEqual([
        ['group_users_org', true],
        ['group_company', false],
        ['group_access_sharing', true],
        ['group_apps_ai', true],
        ['group_routing_approvals', true],
        ['group_audit_data', true],
        ['group_notifications', false],
        ['group_login_security', false],
        ['group_integrations_dev', false],
      ]);
    });

    it('[#39053] each retired anchor id is taken over by exactly one group, except group_overview', () => {
      const owner = new Map<string, string>();
      for (const item of SETUP_APP.navigation ?? []) {
        for (const old of (item as { renamedFrom?: string[] }).renamedFrom ?? []) {
          expect(owner.has(old)).toBe(false);
          owner.set(old, String(item.id));
        }
      }
      expect(Object.fromEntries(owner)).toEqual({
        group_people_org: 'group_users_org',
        group_access_control: 'group_access_sharing',
        group_apps: 'group_apps_ai',
        group_approvals: 'group_routing_approvals',
        group_diagnostics: 'group_audit_data',
        group_configuration: 'group_company',
        group_currency_units: 'group_company',
        group_integrations: 'group_integrations_dev',
        group_advanced: 'group_integrations_dev',
      });
    });

    it('keeps an anchor for plugin-webhooks: group_integrations_dev answers for group_integrations', () => {
      const group = SETUP_APP.navigation?.find((n) => n.id === 'group_integrations_dev');
      expect(group).toBeDefined();
      expect(group?.type).toBe('group');
      expect((group as { renamedFrom?: string[] }).renamedFrom).toContain('group_integrations');
      // The webhooks entries are no longer static here — plugin-webhooks
      // contributes them into this slot (ADR-0029 D7 / K2.a).
      expect((group as { children?: unknown[] }).children).toEqual([]);
    });
  });

  describe('platform app protection (ADR-0010 §3.7)', () => {
    // All three platform apps are core UI shipped by this package: a
    // tenant overlay that breaks Setup/Studio locks admins/implementers
    // out of the repair surface, and Account is every user's only
    // self-service security surface. The loader translates `protection`
    // into the `_lock` envelope; clients (e.g. objectui's
    // isNavigationSyncableApp) rely on `_lock` to skip automatic
    // navigation writes into these apps.
    it.each([
      ['SETUP_APP', SETUP_APP],
      ['STUDIO_APP', STUDIO_APP],
      ['ACCOUNT_APP', ACCOUNT_APP],
    ])('%s declares a full lock', (_name, app) => {
      expect(app.protection?.lock).toBe('full');
      expect(() => AppSchema.parse(app)).not.toThrow();
    });
  });

  describe('SETUP_NAV_CONTRIBUTIONS (ADR-0029 D7)', () => {
    // A shell group answers for its own id and, through `renamedFrom`, for the
    // retired ids it took over (#39053).
    const shellGroupIds = new Set(
      (SETUP_APP.navigation ?? [])
        .filter((n) => n.type === 'group')
        .flatMap((n) => [n.id, ...((n as { renamedFrom?: string[] }).renamedFrom ?? [])]),
    );

    it('all target the setup app and an existing shell group', () => {
      expect(SETUP_NAV_CONTRIBUTIONS.length).toBeGreaterThan(0);
      for (const c of SETUP_NAV_CONTRIBUTIONS) {
        expect(c.app).toBe('setup');
        expect(c.group).toBeDefined();
        expect(shellGroupIds.has(c.group!)).toBe(true);
        expect(Array.isArray(c.items)).toBe(true);
        expect(c.items.length).toBeGreaterThan(0);
      }
    });

    it('does not contribute slots owned by capability plugins', () => {
      // group_integrations → @objectstack/plugin-webhooks (K2.a)
      // group_approvals    → @objectstack/plugin-approvals (K2.b)
      for (const ownedSlot of ['group_integrations', 'group_approvals']) {
        const contrib = SETUP_NAV_CONTRIBUTIONS.find((c) => c.group === ownedSlot);
        expect(contrib).toBeUndefined();
      }
    });

    // ─────────────────────────────────────────────────────────────────────
    // [#7544] A `type: 'object'` entry promises a browsable list. Whether the
    // destination can serve one is decided by the OBJECT's own `enable` block
    // — `apiEnabled: false` → 404 `OBJECT_API_DISABLED`, an `apiMethods`
    // whitelist without `list` → 405 — resolved here through the same single
    // derivation source `rest-server.ts` gates on (#3391), in the same order.
    //
    // ⚠️ That decision takes NO user and NO permissions
    // (`apiAccessDenialFromEnable` is a pure function of `enable`), which is
    // why a `requiredPermissions` gate on the ENTRY cannot prune an entry
    // whose OBJECT is API-disabled: it is dead for every persona, platform
    // admin included. `nav_jwks` → `sys_jwks` was exactly that, and is gone.
    // ─────────────────────────────────────────────────────────────────────
    describe('object entries can actually serve a list (#7544)', () => {
      // Objects this package owns whose `enable` block is therefore importable
      // here: every current Setup nav target, PLUS `sys_jwks`. Keeping the
      // removed one listed is what makes the gate diagnose rather than merely
      // notice — a re-added `nav_jwks` fails on "cannot serve a list", the
      // actual reason, instead of falling into the unclassified branch below
      // and reporting only that this file has never heard of the object.
      const OWNED_NAV_OBJECTS: Record<string, { enable?: unknown }> = {
        sys_account: SysAccount,
        sys_api_key: SysApiKey,
        sys_business_unit: SysBusinessUnit,
        sys_exchange_rate: SysExchangeRate,
        sys_invitation: SysInvitation,
        sys_job_run: SysJobRun,
        sys_jwks: SysJwks,
        sys_oauth_application: SysOauthApplication,
        sys_organization: SysOrganization,
        sys_session: SysSession,
        sys_standard_unit_setting: SysStandardUnitSetting,
        sys_team: SysTeam,
        sys_unit: SysUnit,
        sys_user: SysUser,
        sys_user_preference: SysUserPreference,
        sys_work_calendar: SysWorkCalendar,
        sys_work_calendar_exception: SysWorkCalendarException,
      };
      // Targets owned by another package (contributed there, gated by
      // `requiresObject`), so nothing here can read their `enable`. Named
      // rather than skipped: a NEW unresolvable target must be classified by
      // hand instead of silently dropping out of this gate's coverage.
      // `sys_notification_delivery` is `@objectstack/service-messaging`'s (Setup's
      // Delivery Log, #39439); `service-messaging`'s
      // `notification-delivery-log-39439.test.ts` pins that it lists.
      // `sys_notification` (Setup's Notification Events) is declared here but
      // registered by `@objectstack/service-messaging` too, behind the same
      // `requiresObject`.
      const FOREIGN_NAV_OBJECTS = new Set(['sys_notification', 'sys_notification_delivery']);

      const objectEntries = (): Array<{ id: string; objectName: string }> => {
        const out: Array<{ id: string; objectName: string }> = [];
        const walk = (items: readonly unknown[]): void => {
          for (const raw of items) {
            const e = raw as { id?: string; type?: string; objectName?: string; children?: unknown[] };
            if (e?.type === 'object' && e.objectName) {
              out.push({ id: e.id ?? '(unnamed)', objectName: e.objectName });
            }
            if (Array.isArray(e?.children)) walk(e.children);
          }
        };
        for (const c of SETUP_NAV_CONTRIBUTIONS) walk(c.items);
        return out;
      };

      /**
       * The rest-server gate order, over an object's declared `enable`.
       *
       * [#7912] This USED to re-spell the two steps here. It no longer does:
       * the order is the spec's own `canServeApiOperation`, the single export
       * `filterAppForUser`'s nav prune and `os validate`'s
       * `nav-object-unservable` rule both read. A local copy would let this
       * gate keep passing while the server it claims to mirror had changed —
       * exactly the drift #7544 asked for a single source to prevent.
       */
      const canList = (enable: unknown): boolean =>
        canServeApiOperation(enable as never, 'list');

      it('every contributed object entry targets a listable object', () => {
        const entries = objectEntries();

        // Control: the walk really reads the contributions, so the assertions
        // below cannot pass by vacuity.
        expect(entries.length).toBeGreaterThan(0);
        expect(entries.map((e) => e.id)).toContain('nav_api_keys');

        const unclassified = entries
          .filter((e) => !(e.objectName in OWNED_NAV_OBJECTS) && !FOREIGN_NAV_OBJECTS.has(e.objectName))
          .map((e) => `${e.id} → ${e.objectName}`);
        expect(
          unclassified,
          'new nav target this package cannot check — add it to OWNED_NAV_OBJECTS or FOREIGN_NAV_OBJECTS',
        ).toEqual([]);

        const dead = entries
          .filter((e) => e.objectName in OWNED_NAV_OBJECTS)
          .filter((e) => !canList(OWNED_NAV_OBJECTS[e.objectName]!.enable))
          .map((e) => `${e.id} → ${e.objectName}`);
        expect(dead, 'nav entries whose destination answers 4xx on list — see #7544').toEqual([]);
      });

      it('nav_jwks is gone, and the nav_api_keys control still lists', () => {
        const entries = objectEntries();

        // The reported defect: no entry advertises the unreachable
        // destination any more, under this id or any other.
        expect(entries.find((e) => e.id === 'nav_jwks')).toBeUndefined();
        expect(entries.some((e) => e.objectName === 'sys_jwks')).toBe(false);

        // The NEGATIVE direction — the card's own control, from the same QA
        // run: `nav_api_keys` → `sys_api_key` rides the same machinery and
        // returns no 4xx. A fix that pruned this too would be over-reach, and
        // must fail here.
        expect(entries.find((e) => e.id === 'nav_api_keys')?.objectName).toBe('sys_api_key');
        expect(canList(SysApiKey.enable)).toBe(true);
      });

      it('the repair is the nav entry — sys_jwks stays API-disabled and private', () => {
        // ⛔ Opening a data-API read path onto private JWT signing-key material
        // would be a credential disclosure. `apiMethods: []` fails CLOSED
        // (#3391); the `private` posture is pinned above (ADR-0066 ④).
        expect(SysJwks.enable?.apiEnabled).toBe(false);
        expect(SysJwks.enable?.apiMethods).toEqual([]);
        expect(canList(SysJwks.enable)).toBe(false);
        expect((SysJwks as { access?: { default?: string } }).access?.default).toBe('private');
      });
    });
  });
});

// #2874 P2a — behavior-equivalence lock for the requiresFeature migration.
// Every hand-written `visible: 'features.*'` gate was replaced by the
// declarative `requiresFeature` sugar; these rows pin the LOWERED predicate
// to the exact CEL string that was previously hand-written, so the migration
// is provably behavior-neutral.
//
// The RESIDUAL row predicates are no longer byte-identical to the pre-#2874
// hand-written strings, and that is #8990 rather than drift in this lowering:
// each `record.*` read is now opened by a `has()` guard, because the action
// binding is sparse (a list row carries only the view's `$select` projection)
// and an unguarded read aborts the whole predicate at key resolution — silently
// dropping the button. What this matrix still pins is what it was built to pin:
// the GATE term, its `&&` composition, and the operand order — the guards sit
// inside the parenthesized residual, and `features.*` is untouched.
//
// Two rows also changed OPERATOR, not just guard: `disable_oauth_application`
// was `!record.disabled` and `enable_oauth_application` was a bare
// `record.disabled`. Both are operators that need a bool and fault on the
// projected-null column better-auth leaves on every never-toggled application,
// so they became `!= true` / `== true` — the equality form CEL answers rather
// than faults on. See sys-oauth-application.object.ts for the measurement.
describe('feature-gate lowering matrix (#2874)', () => {
  const ORG = 'features.organization != false';
  const MULTI_ORG = 'features.multiOrgEnabled != false';
  // The org-admin rows also carry `requiresMembershipReach`, whose lowering
  // runs FIRST and puts the membership-grade term ahead of the feature gate:
  // one `'<projected grade>' in current_user.positions` term per grade the
  // reach table admits to the endpoint (ADR-0108 D1). Spelled out here rather
  // than computed, so this matrix pins the bytes the console evaluates.
  const INVITE = "('org_owner' in current_user.positions || 'org_admin' in current_user.positions || 'delegated_admin' in current_user.positions)";
  const ADMINS = "('org_owner' in current_user.positions || 'org_admin' in current_user.positions)";
  const OWNER = "'org_owner' in current_user.positions";
  // The platform-admin standing: the authored `visible` of every action whose
  // door runs the platform-admin gate — the ADR-0095 D3 PLATFORM_ADMIN rung the
  // gate judges (ADR-0068 D4). Composed ahead of any feature gate. ⛔ Never a
  // `current_user.positions` read. The repo-wide enumeration of that family is
  // `platform-admin-affordance-standing.test.ts`; these rows pin the bytes.
  const STANDING = 'current_user.isPlatformAdmin == true';
  // The cloud-managed mode (`features.cloudManaged`, hide-when-on) takes the
  // doors that add people away. Each such action already names another flag
  // through `requiresFeature`, so this gate is authored in `visible` and both
  // lowerings compose after it.
  const MANAGED = 'features.cloudManaged != true';
  const AGENT_ROW = 'has(record.principal_kind) && record.principal_kind == "agent"';
  const PLAIN_PAIR_ROW = `!(has(features.cloudManaged) && features.cloudManaged == true && !(${AGENT_ROW}))`;
  // ...and offers the two doors that add a pending person, there only.
  const MANAGED_ON = 'has(features.cloudManaged) && features.cloudManaged == true';

  const rows: Array<[string, { actions?: readonly { name?: string; visible?: unknown; params?: readonly unknown[] }[] }, string, string]> = [
    // Hidden while cloud-managed: create makes the caller an owner, and
    // membership is the hosting organisation's there.
    ['SysOrganization', SysOrganization, 'create_organization', `(${MANAGED}) && ${MULTI_ORG}`],
    // Their doors are better-auth's `organization/update` (owner, admin) and
    // `organization/delete` (owner), so the grade term leads the feature gate.
    ['SysOrganization', SysOrganization, 'update_organization', `${ADMINS} && ${MULTI_ORG}`],
    // [#25347] The name/logo-only rename is on the capability: under `single`
    // it is the one organization's only name door.
    ['SysOrganization', SysOrganization, 'rename_organization', `${ADMINS} && ${ORG}`],
    ['SysOrganization', SysOrganization, 'delete_organization', `((${MANAGED}) && ${OWNER}) && ${MULTI_ORG}`],
    // Not on the organization that is already active (truth table in
    // `identity/action-state-visibility.test.ts`).
    ['SysOrganization', SysOrganization, 'set_active_organization', `(has(record.id) && record.id != current_user.organizationId) && ${MULTI_ORG}`],
    ['SysOrganization', SysOrganization, 'leave_organization', `(${MANAGED}) && ${MULTI_ORG}`],
    ['SysUser', SysUser, 'invite_user', `((${MANAGED}) && ${INVITE}) && ${ORG}`],
    ['SysUser', SysUser, 'create_user', `(${STANDING} && ${MANAGED}) && features.admin == true`],
    // Their managed counterparts carry no feature gate (their doors mount
    // without the admin plugin), so the authored predicate is served as
    // written: the standing, then the managed flag ON, guarded by `has()`.
    ['SysUser', SysUser, 'add_sso_user', `${STANDING} && ${MANAGED_ON}`],
    ['SysUser', SysUser, 'import_sso_users', `${STANDING} && ${MANAGED_ON}`],
    // [#11544] Third mirror of `invite_user` — the Members tab's own copy of
    // the email-invite entry. Same gate as the sys_user / sys_invitation rows.
    ['SysMember', SysMember, 'invite_user', `((${MANAGED}) && ${INVITE}) && ${ORG}`],
    // No grade term: add-member is gated on platform-admin standing, not on a
    // membership grade, so the action carries no `requiresMembershipReach`.
    // The standing term is the authored `visible` — the ADR-0095 D3
    // PLATFORM_ADMIN rung the door's gate judges (ADR-0068 D4) — composed
    // ahead of the feature gate. ⛔ Never a `current_user.positions` read.
    ['SysMember', SysMember, 'add_member', `(${STANDING}) && ${ORG}`],
    // The rest of the platform-admin family. Three carry no feature gate, so
    // the authored predicate is served as written — no lowering — and is
    // pinned here anyway, beside add_member, so every member has its row.
    // …and not on an AI service account's row (ADR-0151; truth table in
    // `identity/managed-user-lifecycle-visibility.test.ts`).
    ['SysUser', SysUser, 'set_user_manager', `${STANDING} && !(${AGENT_ROW})`],
    ['SysSsoProvider', SysSsoProvider, 'register_sso_provider', STANDING],
    ['SysSsoProvider', SysSsoProvider, 'register_saml_provider', STANDING],
    ['SysSsoProvider', SysSsoProvider, 'request_domain_verification', STANDING],
    ['SysSsoProvider', SysSsoProvider, 'verify_domain', STANDING],
    ['SysSsoProvider', SysSsoProvider, 'show_sso_groups_claim', STANDING],
    ['SysSsoProvider', SysSsoProvider, 'edit_sso_groups_claim', STANDING],
    ['SysSsoProvider', SysSsoProvider, 'show_sso_attribute_mapping', STANDING],
    ['SysSsoProvider', SysSsoProvider, 'edit_sso_attribute_mapping', STANDING],
    // Hidden while cloud-managed: membership and its tiers are the hosting
    // organisation's there, and both doors refuse.
    ['SysMember', SysMember, 'update_member_role', `((${MANAGED}) && ${ADMINS}) && ${ORG}`],
    ['SysMember', SysMember, 'remove_member', `((${MANAGED}) && ${ADMINS}) && ${ORG}`],
    ['SysMember', SysMember, 'transfer_ownership', `((has(record.role) && record.role != 'owner' && ${MANAGED}) && ${OWNER}) && ${ORG}`],
    ['SysInvitation', SysInvitation, 'invite_user', `((${MANAGED}) && ${INVITE}) && ${ORG}`],
    ['SysInvitation', SysInvitation, 'cancel_invitation', `${ADMINS} && ${ORG}`],
    ['SysInvitation', SysInvitation, 'resend_invitation', `((${MANAGED}) && ${INVITE}) && ${ORG}`],
    // No feature gate to lower: the authored pending-row predicate is served
    // as written, with the cloud-managed conjunct (accepting creates a
    // membership, which the hosting organisation manages there).
    ['SysInvitation', SysInvitation, 'accept_invitation', `has(record.email) && record.email == ctx.user.email && has(record.status) && record.status == 'pending' && ${MANAGED}`],
    ['SysTeam', SysTeam, 'create_team', `${ADMINS} && ${ORG}`],
    ['SysTeam', SysTeam, 'update_team', `${ADMINS} && ${ORG}`],
    ['SysTeam', SysTeam, 'remove_team', `${ADMINS} && ${ORG}`],
    ['SysTeam', SysTeam, 'add_team_member', `${ADMINS} && ${ORG}`],
    ['SysTeamMember', SysTeamMember, 'add_team_member', `${ADMINS} && ${ORG}`],
    ['SysTeamMember', SysTeamMember, 'remove_team_member', `${ADMINS} && ${ORG}`],
    // #2874 P2b — audit gates: capability-dependent actions that previously
    // shipped UNGATED (rendered even with the backing plugin off, then 404'd).
    // Their doors are platform-admin gated, so the standing leads.
    // The three also read the row's state after the standing (the
    // evaluated truth tables are `identity/action-state-visibility.test.ts`).
    // Ban / Unban / Unlock / Set Password carry no `admin` gate: their doors
    // work without the plugin, so nothing is lowered onto the hand-written
    // predicate.
    // …and, on a cloud-managed environment, only on an AI service account's
    // row: a person's row is offered the managed pair there (#41302; truth
    // table in `identity/managed-user-lifecycle-visibility.test.ts`).
    ['SysUser', SysUser, 'ban_user', `${STANDING} && has(record.banned) && record.banned != true && ${PLAIN_PAIR_ROW}`],
    // …and Unban never on an AI service account's row, whose door refuses it:
    // that row is offered Resume AI Service Account instead.
    ['SysUser', SysUser, 'unban_user', `${STANDING} && has(record.banned) && record.banned == true && ${PLAIN_PAIR_ROW} && !(${AGENT_ROW})`],
    ['SysUser', SysUser, 'unlock_user', `${STANDING} && ((has(record.locked_until) && record.locked_until != null) || (has(record.two_factor_enabled) && record.two_factor_enabled == true))`],
    // …and Set Password is not offered on a row SSO-only mode refuses (#34225;
    // truth table in `identity/sso-only-set-password-visibility.test.ts`).
    ['SysUser', SysUser, 'set_user_password', `${STANDING} && ${MANAGED} && !(has(features.ssoEnforced) && features.ssoEnforced == true && has(record.source) && record.source == 'idp_provisioned' && !(has(record.id) && record.id == current_user.id)) && !(${AGENT_ROW})`],
    ['SysUser', SysUser, 'impersonate_user', `(${STANDING} && !(${AGENT_ROW})) && features.admin == true`],
    ['SysUser', SysUser, 'enable_two_factor', '(has(record.id) && record.id == ctx.user.id && has(record.two_factor_enabled) && record.two_factor_enabled != true) && features.twoFactor == true'],
    ['SysUser', SysUser, 'disable_two_factor', '(has(record.id) && record.id == ctx.user.id && has(record.two_factor_enabled) && record.two_factor_enabled == true) && features.twoFactor == true'],
    ['SysUser', SysUser, 'generate_backup_codes', '(has(record.id) && record.id == ctx.user.id && has(record.two_factor_enabled) && record.two_factor_enabled == true) && features.twoFactor == true'],
    ['SysTwoFactor', SysTwoFactor, 'enable_two_factor', 'features.twoFactor == true'],
    ['SysTwoFactor', SysTwoFactor, 'disable_two_factor', 'features.twoFactor == true'],
    ['SysTwoFactor', SysTwoFactor, 'regenerate_backup_codes', 'features.twoFactor == true'],
    ['SysOauthApplication', SysOauthApplication, 'create_oauth_application', 'features.oidcProvider != false'],
    ['SysOauthApplication', SysOauthApplication, 'delete_oauth_application', 'features.oidcProvider != false'],
    ['SysOauthApplication', SysOauthApplication, 'disable_oauth_application', `(${STANDING} && has(record.disabled) && record.disabled != true) && features.oidcProvider != false`],
    ['SysOauthApplication', SysOauthApplication, 'enable_oauth_application', `(${STANDING} && has(record.disabled) && record.disabled == true) && features.oidcProvider != false`],
    ['SysOauthApplication', SysOauthApplication, 'rotate_client_secret', 'features.oidcProvider != false'],
  ];

  it.each(rows)('%s.%s#%s lowers to the previous hand-written predicate', (_export, object, actionName, expected) => {
    const action = (object.actions ?? []).find((a) => a.name === actionName);
    expect(action, `${actionName} exists`).toBeDefined();
    expect((action?.visible as { source?: string })?.source).toBe(expected);
  });

  // The multi-org rows above are the whole multi-org surface of
  // sys_organization: an action gated on `multiOrgEnabled` without a row here
  // is one this matrix never pinned. `change_slug` is not among them — its door
  // is the cloud orchestrator's, and the composition that mounts it declares
  // the action. `rename_organization` has a row on the capability gate instead
  // (#25347), so the pinned side reads the rows' gate too.
  it('the SysOrganization rows are every action it gates on multiOrgEnabled, and change_slug is none of them', () => {
    const gated = (SysOrganization.actions ?? [])
      .filter((a) => ((a.visible as { source?: string } | undefined)?.source ?? '').includes('features.multiOrgEnabled'))
      .map((a) => a.name);
    const pinned = rows
      .filter(([exported, , , expected]) => exported === 'SysOrganization' && expected.includes(MULTI_ORG))
      .map(([, , name]) => name);
    expect([...gated].sort()).toEqual([...pinned].sort());
    expect(gated).not.toContain('change_slug');
  });

  it('SysUser.create_user#phoneNumber param lowers to the previous hand-written predicate', () => {
    const create = (SysUser.actions ?? []).find((a) => a.name === 'create_user');
    const phone = (create?.params ?? []).find((p) => (p as { name?: string }).name === 'phoneNumber');
    expect(phone).toBeDefined();
    expect(((phone as { visible?: { source?: string } }).visible)?.source).toBe('features.phoneNumber == true');
  });

  it('the requiresFeature sugar never survives into parsed objects', () => {
    for (const [, object] of systemObjects) {
      for (const action of object.actions ?? []) {
        expect(action).not.toHaveProperty('requiresFeature');
        expect(action).not.toHaveProperty('requiresMembershipReach');
        for (const param of (action as { params?: readonly unknown[] }).params ?? []) {
          expect(param).not.toHaveProperty('requiresFeature');
        }
      }
    }
  });
});
