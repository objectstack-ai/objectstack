// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { SysAuditLog } from './index.js';

/**
 * #8147 — `export` and `permission_change` are RETIRED from the
 * `sys_audit_log.action` enum (maintainer ruling 2026-08-12 on #7675, ADR-0049
 * enforce-or-remove, registered under ADR-0087 as `audit-log-action-enum-retired`).
 *
 * #30955 — `export` came back WRITER-FIRST, by the rule the last paragraph of
 * this docblock states: its writer is `data-export-audit.ts`, called by the
 * REST export door, and its list view is `config_changes`. It moved from
 * `RETIRED_ACTIONS` to `ACTIONS_WITH_WRITERS` in the same change.
 *
 * #40300 — `restore` came back WRITER-FIRST the same way: its writer is
 * `restore-audit.ts` (a recycle-bin restore, ADR-0148 D2), its list view
 * `writes_only`. It moved from `RETIRED_ACTIONS` to `ACTIONS_WITH_WRITERS`.
 *
 * #8315 — `restore` had joined them, under the same ruling carried by triage and
 * registered as `audit-log-action-restore-retired`. It was the last unresolved
 * value from #7675's survey, and the least ambiguous of the three: `actionFor()`
 * in `audit-writers.ts` returns `'create' | 'update' | 'delete' | null`, so the
 * record-level writer could not have produced it even by accident. What made it
 * worth a card rather than a tidy-up is that two shipped declarations asserted
 * the opposite — the `writes_only` list view offered it as a filter value, and
 * `auth-event-audit.ts`'s module docblock named it as one of the actions the
 * writer covers. Both are corrected here and in that file.
 *
 * This file exists because **nothing else in the repo can detect a regression
 * here.** The enum is not enforced on writes at all: `validateRecord` skips
 * `readonly` fields (`record-validator.ts`, insert branch) and every
 * `sys_audit_log` field is `readonly: true`, so re-adding a value refuses
 * nothing and rejects nothing. The generated translation bundles are the only
 * other committed artifact that moves with the enum, and they only pin that the
 * bundle and the enum AGREE — regenerate both and the drift disappears. An
 * object field has no `retiredKey()` tombstone to reject the name at authoring
 * time the way a spec property does, so this pin IS the tombstone for the
 * platform-owned declaration (the `sys_comment` retired-fields precedent, #4756).
 *
 * The expectations below are written as literals on purpose. A test that read
 * the allowed set out of the object and asserted the object matched it could
 * not fail — expectation and reality would derive from the same source.
 *
 * If a future change genuinely needs one of these actions back, it arrives
 * WRITER-FIRST — the emission point, its tests, and the list view/widget that
 * surfaces it — and updates this file deliberately, never as collateral.
 */

const RETIRED_ACTIONS: ReadonlyArray<readonly [action: string, prescription: string]> = [
  [
    'permission_change',
    'permission-object writes are already on the ledger as ordinary `create` / `update` '
      + 'rows written by the generic hook writer; a second semantically-duplicate row is '
      + 'not minted. Filter the permission objects by `object_name` instead.',
  ],
];

/**
 * The enum's positive half: every action this object declares, with the writer
 * that emits it. Written as literals — the whole point of #7675, #8147 and
 * #8315 is that a declared action with no writer is a permanently empty view,
 * and a list derived from the object itself could not detect one.
 *
 * Adding a row here is a claim that a writer exists at the named location. Add
 * the writer first.
 */
const ACTIONS_WITH_WRITERS: ReadonlyArray<readonly [action: string, writer: string]> = [
  ['create', 'plugin-audit/src/audit-writers.ts — actionFor(afterInsert)'],
  ['read', 'plugin-audit/src/read-audit.ts — installReadAuditWriter afterFind hook (#8992)'],
  ['update', 'plugin-audit/src/audit-writers.ts — actionFor(afterUpdate)'],
  ['delete', 'plugin-audit/src/audit-writers.ts — actionFor(afterDelete)'],
  ['restore', 'plugin-audit/src/restore-audit.ts — installRestoreAudit restore middleware (#40300)'],
  ['purge', 'plugin-audit/src/recycle-bin-removal-audit.ts — installRecycleBinRemovalAudit purge middleware'],
  ['login', 'plugin-audit/src/auth-event-audit.ts — createAuthEventAuditSink (#8144)'],
  ['logout', 'plugin-audit/src/auth-event-audit.ts — createAuthEventAuditSink (#8144)'],
  [
    'login_failed',
    'plugin-audit/src/auth-event-audit.ts — createAuthEventAuditSink, account event; called from '
      + 'plugin-auth/src/auth-manager.ts on a refused password sign-in (auth-session-audit.ts)',
  ],
  [
    'account_locked',
    'plugin-audit/src/auth-event-audit.ts — createAuthEventAuditSink, account event; called from '
      + 'plugin-auth/src/auth-manager.ts when the ADR-0069 D2 lockout is stamped (auth-session-audit.ts)',
  ],
  [
    'identity_linked',
    'plugin-audit/src/auth-event-audit.ts — createAuthEventAuditSink, binding event; called from '
      + 'plugin-auth/src/auth-manager-database-hooks.ts account.create.after (identityLinkedEventFor, ADR-0166 D5)',
  ],
  [
    'identity_unlinked',
    'plugin-audit/src/auth-event-audit.ts — createAuthEventAuditSink, binding event; called from '
      + 'plugin-auth/src/auth-manager-database-hooks.ts account.delete.after (identityUnlinkedEventFor, ADR-0166 D5)',
  ],
  ['config_change', 'service-settings/src/config-change-audit.ts — CONFIG_CHANGE_ACTION (#8145)'],
  ['import', 'plugin-auth/src/admin-import-users.ts — run-level row, record_id null'],
  [
    'export',
    'plugin-audit/src/data-export-audit.ts — createDataExportAuditWriter on the `audit` slot, run-level '
      + 'row with record_id null; called by rest/src/data-action-routes.ts (GET /data/:object/export) '
      + 'on every export it streams (#30955)',
  ],
  [
    'download',
    'plugin-audit/src/file-download-audit.ts — createFileDownloadAuditWriter on the `audit` slot; called by '
      + 'service-storage/src/storage-service-plugin.ts (recordFileDownload) once per file link it handed out '
      + 'as a download, at the storage doors and in readRecordFileAs (#46318)',
  ],
  [
    'platform_admin_standing_change',
    'plugin-security/src/bootstrap-platform-admin.ts — recordPlatformAdminStandingChange, '
      + 'row shape in plugin-security/src/platform-admin-standing-audit.ts (#18412)',
  ],
  [
    'action_invocation',
    'plugin-audit/src/action-invocation-audit.ts — createActionInvocationAuditWriter on the `audit` '
      + 'slot; called by runtime/src/domains/actions.ts (REST door) and runtime/src/action-execution.ts + '
      + 'runtime/src/domains/mcp.ts (MCP run_action / resume_run) (#27908)',
  ],
  [
    'package_uninstall',
    'plugin-audit/src/package-lifecycle-audit.ts — createPackageLifecycleAuditWriter on the `audit` slot; '
      + 'called by metadata-protocol/src/protocol-package-uninstall.ts (deletePackage, the uninstall verb '
      + 'every door reaches) once per package it uninstalled (#31186)',
  ],
  [
    'package_unmanaged_import',
    'plugin-audit/src/package-lifecycle-audit.ts — createPackageLifecycleAuditWriter on the `audit` slot; '
      + 'called by cloud-connection/src/marketplace-install-local-plugin.ts (installUnmanaged, the unmanaged '
      + 'branch both install doors reach) once per copy it attempted (#30964)',
  ],
  [
    'credential_use',
    'plugin-audit/src/credential-use-audit.ts — createCredentialUseAuditWriter on the `audit` slot, fed by '
      + 'installCredentialUseAudit\'s afterUpdate hook on the two credential use stamps (core/src/security/'
      + 'api-key.ts stampAdmittedKey, plugin-auth/src/mcp-client-last-use.ts) and by plugin-auth\'s hand-off '
      + 'for a skip_consent OAuth client (#31796)',
  ],
  [
    'scim_refused',
    'plugin-audit/src/scim-refusal-audit.ts — createScimRefusalAuditWriter on the `audit` slot; called by '
      + 'plugin-auth/src/auth-manager-request-routing.ts (handleRequest, the SCIM arm every /scim/v2/* request '
      + 'passes) through plugin-auth/src/scim-refusal-audit.ts for each request answered 400 or above, '
      + 'bounded per connection (#31829)',
  ],
  [
    'audit_signing_key_change',
    'plugin-audit/src/audit-signing-key-audit.ts — writeAuditSigningKeyChange; called by '
      + 'plugin-audit/src/audit-seal/signer.ts (LocalCheckpointSigner.createKey, which the audit sealer '
      + 'reaches on its first signature) once per deployment signing key created, before the key row (#31908)',
  ],
  [
    'dataset_query',
    'plugin-audit/src/dataset-query-audit.ts — createDatasetQueryAuditWriter; recordDatasetQuery on the '
      + '`audit` slot, called by rest/src/analytics-routes.ts (POST /analytics/dataset/query and each query of '
      + 'its batch door) once per saved-dataset query that reached the read, for the opted-in datasets (#31797)',
  ],
  [
    'scim_manager_unresolved',
    'plugin-audit/src/scim-refusal-audit.ts — recordScimManagerUnresolved on the `audit` slot; called by '
      + 'plugin-auth/src/auth-manager-request-routing.ts (handleRequest, the SCIM arm) through '
      + 'plugin-auth/src/scim-manager-projection.ts for a served user write whose manager reference named no '
      + 'User, at the operator warn\'s rate (#33918)',
  ],
];

/** Option values declared by the `action` select field. */
function actionValues(): string[] {
  const field = (SysAuditLog as { fields?: Record<string, { options?: unknown }> })
    .fields?.action;
  const options = (field?.options ?? []) as Array<string | { value?: string }>;
  return options.map((o) => (typeof o === 'string' ? o : String(o.value)));
}

/** Every value named by every `action` filter across every shipped list view. */
function filteredActionValues(): Array<{ view: string; value: string }> {
  const views = (SysAuditLog as {
    listViews?: Record<string, { filter?: Array<{ field?: string; value?: unknown }> }>;
  }).listViews ?? {};
  const out: Array<{ view: string; value: string }> = [];
  for (const [view, def] of Object.entries(views)) {
    for (const clause of def.filter ?? []) {
      if (clause.field !== 'action') continue;
      const values = Array.isArray(clause.value) ? clause.value : [clause.value];
      for (const v of values) out.push({ view, value: String(v) });
    }
  }
  return out;
}

describe('sys_audit_log — retired actions stay retired (#8147)', () => {
  it.each(RETIRED_ACTIONS)(
    '%s is not declared by the action enum',
    (action, prescription) => {
      expect(
        actionValues(),
        `sys_audit_log.action '${action}' was retired under ADR-0049 (#8147 / #8315) `
          + `— ${prescription}`,
      ).not.toContain(action);
    },
  );

  it.each(RETIRED_ACTIONS)(
    '%s is not named by any shipped list-view filter',
    (action, prescription) => {
      const offenders = filteredActionValues().filter((f) => f.value === action);
      expect(
        offenders,
        `a list view filters on the retired action '${action}' (${offenders
          .map((o) => o.view)
          .join(', ')}) — it can never match. ${prescription}`,
      ).toEqual([]);
    },
  );

  it('every list-view action filter names a value the enum still declares', () => {
    const declared = new Set(actionValues());
    const dangling = filteredActionValues().filter((f) => !declared.has(f.value));
    expect(
      dangling,
      'a list view filters `action` on a value the enum does not declare, so the view is '
        + 'permanently empty — the visible product defect the 2026-08-12 ruling named '
        + '(空 widget + 永远查不到东西的过滤器是可见产品缺陷). Narrow the filter with the enum.',
    ).toEqual([]);
  });

  /**
   * The positive invariant, and the one that would have caught this whole
   * family at the source (#8315). `auth-event-audit.ts` carried it as a
   * SENTENCE — "`create`/`update`/`delete`/`restore` and nothing else" — which
   * was false the day it was written and stayed false through two cards,
   * because a comment enforces nothing (#8011). This is the same claim with a
   * detector under it.
   *
   * Set equality on purpose, in both directions. Adding a value to the enum
   * without a writer goes red here, which is the defect #7675 surveyed; adding
   * a writer without declaring its action also goes red, which is the strictly
   * worse inverse — a row the platform writes and the object does not declare.
   */
  it('the action enum declares exactly the actions that have a writer', () => {
    const declared = [...actionValues()].sort();
    const withWriters = ACTIONS_WITH_WRITERS.map(([action]) => action).sort();
    expect(
      declared,
      'sys_audit_log.action and the writer inventory in this file disagree. A declared '
        + 'action with no writer is a permanently empty list view and a lie on a '
        + 'compliance surface (审计面宁窄勿谎, ruling 2026-08-12); an undeclared action '
        + 'that IS written is worse still, because the row exists and the contract '
        + 'denies it — and nothing rejects it, since every field here is `readonly` and '
        + '`validateRecord` skips readonly fields. Writers on record:\n'
        + ACTIONS_WITH_WRITERS.map(([a, w]) => `  ${a} ← ${w}`).join('\n'),
    ).toEqual(withWriters);
  });

  /**
   * The deliberate NON-retirement. The 2026-08-12 ruling named `import`
   * alongside the other two on the premise 无此 feature, and that premise is
   * false: `plugin-auth`'s admin user-import writes a run-level row
   * (`admin-import-users.ts` — `action: 'import'`, `record_id: null`,
   * `object_name: 'sys_user'`) on every run, and case W4 of
   * `packages/qa/dogfood/test/admin-identity-audit-trail.dogfood.test.ts`
   * asserts that row exists.
   *
   * Retiring it would make the enum deny a value the platform writes, silently
   * — see the file docblock on why nothing would go red. This assertion is the
   * detector. If a maintainer rules that `import` should go, the WRITER and the
   * dogfood case go first, and this line goes with them.
   */
  it('import is still declared — it has a live writer (#8147 escalation)', () => {
    expect(
      actionValues(),
      "sys_audit_log.action 'import' must stay declared: plugin-auth's admin user-import "
        + 'writes a real run-level row with this action on every run (admin-import-users.ts), '
        + 'pinned by dogfood case W4. Removing it makes the enum deny a value the platform '
        + 'writes — and silently, because readonly fields are never validated.',
    ).toContain('import');
  });
});
