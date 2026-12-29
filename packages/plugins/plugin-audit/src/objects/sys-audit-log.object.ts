// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { SystemObjectName } from '@objectstack/spec/system';
import {
  SysMigration,
  SysMigrationJournal,
  SysPlatformSetting,
  SysPlatformSettingAudit,
  SysSecret,
  SysSetting,
  SysSettingAudit,
} from '@objectstack/platform-objects/system';
import { SIGN_IN_STAMP_EVENT } from '../sign-in-stamp.js';

/** The metadata version-history store (metadata-protocol's `METADATA_HISTORY_OBJECT`). */
const METADATA_HISTORY_OBJECT = 'sys_metadata_history';

/**
 * The platform objects whose rows the default `recent` view leaves out: the
 * rows one act writes beside the row that records it. Measured on a fresh
 * showcase boot:
 *
 *  - a settings write records `config_change`, and ALSO writes the stored
 *    setting (`sys_setting`, the global rung's `sys_platform_setting`, a
 *    secret's ciphertext in `sys_secret`) and the settings trail's own entry
 *    (`sys_setting_audit` / `sys_platform_setting_audit`), each mirrored here;
 *  - the first sign-in through the console mints the token-signing key
 *    (`sys_jwks`) under the signing-in person's id, beside its `login` row;
 *  - a boot writes the data-migration ledger (`sys_migration`,
 *    `sys_migration_journal`);
 *  - a metadata save writes its storage rows (`sys_metadata`, the draft row
 *    and the live row) and their version history (`sys_metadata_history`)
 *    beside the metadata service's own trail row, `sys_metadata_audit`, which
 *    stays: it is the row that records the save (#40300 measured one public
 *    form switch at seven rows, two of them that trail).
 *
 * The two settings stores are listed apart, in
 * {@link AUDIT_LOG_SETTINGS_STORE_OBJECTS}: the `config_change` row itself
 * names one of them as its object, so the view leaves out their other rows and
 * keeps that one.
 *
 * The sign-in stamp on `sys_user` is the third such row, and it is left out by
 * its mark instead (`sign-in-stamp.ts`): `sys_user` itself stays in, because an
 * administrator's edit of a user is an act.
 *
 * Read from the definitions and the protocol's name constants. Deliberately not
 * a name prefix and not the identity domain: `sys_*` also names objects whose
 * writes are acts (a member's role, a sharing rule, a user's ban).
 * `sys-audit-log-default-view.integration.test.ts` holds the view to it on a
 * real engine and driver.
 */
export const AUDIT_LOG_DEFAULT_VIEW_EXCLUDED_OBJECTS: readonly string[] = Object.freeze([
  SysSecret.name,
  SysSettingAudit.name,
  SysPlatformSettingAudit.name,
  SystemObjectName.JWKS,
  SysMigration.name,
  SysMigrationJournal.name,
  SystemObjectName.METADATA,
  METADATA_HISTORY_OBJECT,
]);

/**
 * The settings stores a `config_change` row names as its object
 * (`config-change-audit.ts` in service-settings): `sys_setting` for a tenant or
 * user value, `sys_platform_setting` for a global one. The default view keeps
 * the `config_change` row and leaves out the store's own mirrored write.
 */
export const AUDIT_LOG_SETTINGS_STORE_OBJECTS: readonly string[] = Object.freeze([
  SysSetting.name,
  SysPlatformSetting.name,
]);

/**
 * sys_audit_log — System Audit Log Object
 *
 * Audit trail for all significant platform events: who did what, when, and
 * the before/after state. The platform writes these rows, and they are
 * read-only through the data API and in Setup. The rows are sealed
 * (ADR-0154): each hour's rows are signed into a per-organization checkpoint,
 * a redaction leaves a signed redaction amendment, and rows past `archive.keep`
 * leave only by whole checkpoints after a signed expiry amendment, so a change
 * or delete made outside the platform shows in `os audit verify`.
 *
 * Every field is `readonly: true` — audit logs are written only by
 * internal system hooks, never via UI forms. API exposes only `get` + `list`.
 *
 * @namespace sys
 */
export const SysAuditLog = ObjectSchema.create({
  name: 'sys_audit_log',
  label: 'Audit Log',
  pluralLabel: 'Audit Logs',
  icon: 'scroll-text',
  color: 'amber',
  isSystem: true,
  managedBy: 'append-only',
  // [ADR-0131 D7] Deployment-level ledger: NO injected organization column.
  // Some rows are about actions no organization owns (`config_change` on the
  // settings global rung, `platform_admin_standing_change` at boot,
  // plugin-auth's run-level `import`), so the tenancy anchor cannot be this
  // object's. The organization a row is ABOUT is the plain attribution field
  // `tenant_id` below, which the tenant-field resolver does not claim: Layer 0
  // is inert here, and the read scope is object permission plus the platform
  // row policy `sys_audit_log_org` in plugin-security's default sets.
  systemFields: { tenant: false },
  // ADR-0057: compliance ledger — retain hot 90d, then archive-then-delete.
  // The LifecycleService NEVER hot-deletes rows with `archive` declared until
  // the archive copy succeeded; deployments without an 'archive' datasource
  // simply retain everything (today's behavior).
  lifecycle: {
    class: 'audit',
    retention: { maxAge: '90d' },
    archive: { after: '90d', to: 'archive', keep: '7y' },
    // [ADR-0154 D10] Tamper evidence. The before/after state, metadata and file name
    // enter each checkpoint as salted commitments, so a checkpoint never
    // carries them; every other column enters in clear. The chain column is
    // the default `tenant_id` (a lookup, so one text value on every store).
    // `file_name` is one of them: a name can carry personal data, and only a
    // committed column can be redacted.
    seal: { valueFields: ['old_value', 'new_value', 'metadata', 'file_name'] },
  },
  description: 'Audit trail of platform events. Rows are written only by the platform and are read-only through the data API and in Setup.',
  displayNameField: 'action',
  nameField: 'action', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  // [#24611] No `titleFormat`. It read `{action} · {object_name}`, but the
  // declared `action` pointer is required and outranks the template on every
  // title reader, so the template never titled a row; it only kept the target's
  // API name in the object's title declaration.
  //
  // Neither half of the `record_id` / `object_name` pointer pair is listed. The
  // record page's strip draws a listed field as its stored text, so the type
  // half read as an API name and the id half as a raw id; a field the strip
  // draws is also hidden from the Details tab, which is where `record_id`
  // draws as the pointer card headed by the target object's label
  // (`sys-audit-log-pointer-pair.test.ts`).
  highlightFields: ['created_at', 'action', 'user_id'],

  // A list names the target with the pointer's id half, `record_id`: the
  // console draws it as the target record and fetches the type half
  // `object_name` for that cell without a column (objectui#13036). A list
  // view never shows the type half, which would draw the stored API name as
  // text (`sys-audit-log-pointer-pair.test.ts`).
  //
  // `recent` is the FIRST declared view, so it is the list Setup's 审计日志
  // opens with no view named. It lists people's acts: a row with a `user_id`
  // (objectstack#39047 item 8, ruling 7618467217); a service or system
  // principal's row (`user_id` null, `actor` `svc:…` or none) is in
  // `all_events`, whose label says so. The view switcher is that toggle:
  // ADR-0047 §3.4a deprecates the `userFilters` toggle element. It also
  // leaves out the rows an act writes beside it (`AUDIT_LOG_DEFAULT_VIEW_EXCLUDED_OBJECTS`, the settings
  // stores' rows other than `config_change`, and the sign-in stamp by its
  // `metadata.event`). `metadata` is not a value-bearing column
  // (`parent-field-query-guard.ts` names only `old_value` / `new_value`), so
  // every reader may run the filter; the `or` keeps the rows with no metadata,
  // which a bare `not_contains` would drop. Nothing changes in what is written:
  // `all_events` lists every row.
  //
  // [#39270, ruling C] Every view below declares `showRecordCount: false` and no
  // `pagination`: the ledger lists by "more" and is never counted. The list view
  // loads such a view as it scrolls and sends the declined total (`count=false`),
  // so opening the audit log reads one window of rows at any ledger size instead
  // of a `count(*)` over the whole filtered table (seconds on a grown ledger, the
  // whole process stalled on SQLite). No exact "N records", no page numbers.
  listViews: {
    recent: {
      type: 'grid',
      name: 'recent',
      label: "People's actions",
      data: { provider: 'object', object: 'sys_audit_log' },
      columns: ['created_at', 'action', 'record_id', 'user_id'],
      filter: [
        { field: 'user_id', operator: 'is_not_null' },
        { field: 'object_name', operator: 'not_in', value: [...AUDIT_LOG_DEFAULT_VIEW_EXCLUDED_OBJECTS] },
        {
          or: [
            { field: 'object_name', operator: 'not_in', value: [...AUDIT_LOG_SETTINGS_STORE_OBJECTS] },
            { field: 'action', operator: 'equals', value: 'config_change' },
          ],
        },
        {
          or: [
            { field: 'metadata', operator: 'is_null' },
            { field: 'metadata', operator: 'not_contains', value: SIGN_IN_STAMP_EVENT },
          ],
        },
      ],
      sort: [{ field: 'created_at', order: 'desc' }],
      showRecordCount: false,
      emptyState: { title: 'No audit events', message: 'Activity will appear here as users interact with the platform.' },
    },
    writes_only: {
      type: 'grid',
      name: 'writes_only',
      label: 'Writes',
      data: { provider: 'object', object: 'sys_audit_log' },
      columns: ['created_at', 'action', 'record_id', 'user_id'],
      // `restore` was removed (#8315) while no writer emitted it, and came back
      // WITH its writer (#40300): `restore-audit.ts` records a recycle-bin
      // restore. `purge` joined with its writer (`recycle-bin-removal-audit.ts`):
      // the removal that cannot be undone belongs beside the delete it finishes.
      // The other three are what `actionFor()` in `audit-writers.ts` emits.
      filter: [{ field: 'action', operator: 'in', value: ['create', 'update', 'delete', 'restore', 'purge'] }],
      sort: [{ field: 'created_at', order: 'desc' }],
      showRecordCount: false,
    },
    auth_events: {
      type: 'grid',
      name: 'auth_events',
      label: 'Auth',
      data: { provider: 'object', object: 'sys_audit_log' },
      columns: ['created_at', 'action', 'user_id'],
      // `permission_change` removed (#8147): the value is retired from the enum,
      // so the filter would have matched nothing for the rest of time. Permission
      // object writes are already on the ledger as ordinary create/update rows.
      //
      // `login_failed` and `account_locked` joined WITH their writer (the
      // auth-event sink's account events, called from plugin-auth's password
      // sign-in outcome): a refused sign-in and an account entering the
      // ADR-0069 D2 lockout are auth events, and this preset is where an
      // administrator looks for them. `identity_linked` / `identity_unlinked`
      // joined the same way (ADR-0166 D5): a sign-in method bound to a person
      // or removed from them.
      filter: [
        {
          field: 'action',
          operator: 'in',
          value: ['login', 'logout', 'login_failed', 'account_locked', 'identity_linked', 'identity_unlinked'],
        },
      ],
      sort: [{ field: 'created_at', order: 'desc' }],
      showRecordCount: false,
    },
    // [#8992] The `read` action's shipped surface. A ledger value with no view
    // is half of the empty-widget defect the 2026-08-12 ruling named; this card
    // adds the action and the screen that answers its question in one stroke.
    // `record_views` is the "who viewed this record" query as a list: actor
    // first, because that is the column an auditor scans.
    //
    // [#9539, maintainer ruling 2026-08-18 + triage auto-adjudication
    // 2026-08-19, both Option 1] `ip_address` was dropped from this column
    // list: `buildRow` in `read-audit.ts` never stamps it (client-fingerprint
    // fields are populated on auth events only — see the README), so on every
    // `read` row this column could ever show, it was structurally empty. On a
    // compliance screen a blank cell reads as "captured, and none" rather than
    // "not captured" — 审计面宁窄勿谎, the same principle #7675/#8147/#8315
    // applied to enum values, one layer down on a column. Replaced with
    // `actor`, which the read writer DOES stamp on every row and which is the
    // one column that attributes a service principal (`svc:<name>`) rather
    // than just falling back to a null `user_id`. Pinned by
    // `sys-audit-log-record-views-columns.test.ts`: this view's columns must
    // stay a subset of the read writer's actually-stamped key set.
    record_views: {
      type: 'grid',
      name: 'record_views',
      label: 'Record Views',
      data: { provider: 'object', object: 'sys_audit_log' },
      columns: ['created_at', 'user_id', 'record_id', 'actor'],
      filter: [{ field: 'action', operator: 'in', value: ['read'] }],
      sort: [{ field: 'created_at', order: 'desc' }],
      showRecordCount: false,
      emptyState: {
        title: 'No record views recorded',
        message:
          'Record-view auditing is opt-in per object. Rows appear here once an object is added to the audit '
          + "plugin's readAudit.objects list and someone opens one of its records.",
      },
    },
    // The `download` action's shipped surface: who took a copy of which file,
    // and the record it belongs to.
    downloads: {
      type: 'grid',
      name: 'downloads',
      label: 'Downloads',
      data: { provider: 'object', object: 'sys_audit_log' },
      columns: ['created_at', 'user_id', 'file_name', 'record_id'],
      filter: [{ field: 'action', operator: 'equals', value: 'download' }],
      sort: [{ field: 'created_at', order: 'desc' }],
      showRecordCount: false,
      emptyState: {
        title: 'No downloads yet',
        message: 'A row appears here each time someone downloads a file. Opening a file to view it adds none.',
      },
    },
    config_changes: {
      type: 'grid',
      name: 'config_changes',
      label: 'Config',
      data: { provider: 'object', object: 'sys_audit_log' },
      // [#24611] No Object column: it drew one of three stored API names
      // (`sys_setting`, `sys_platform_setting` for a global-scope change,
      // `sys_user` for an import) as text. A `config_change` row names the
      // settings row it changed as its `record_id` (service-settings'
      // `config-change-audit.ts`), so the row's page draws that pair as the
      // setting's card and lists the ledger's other rows about the same
      // setting, the mirror's row with the value among them
      // (`sys-audit-log.page.ts`). An `import` row, and a `config_change` row
      // written before its writer recorded the id, carry no `record_id`.
      // Which setting changed is also in `metadata`, and the row's page shows
      // the `tenant_id` a global change leaves empty.
      columns: ['created_at', 'action', 'user_id'],
      // `import` KEPT deliberately: `plugin-auth`'s admin user-import writes a
      // real run-level row (`admin-import-users.ts`, `action: 'import'` with
      // `record_id: null`), pinned by the W4 case in
      // `packages/qa/dogfood/test/admin-identity-audit-trail.dogfood.test.ts`.
      // This view is the only shipped surface that lists those rows.
      //
      // [#30955] `export` is BACK, writer-first. #8147 took it out of this
      // filter (and the enum) because nothing wrote it; its writer is now
      // plugin-audit's `data-export-audit.ts` (`recordDataExport` on the
      // `audit` slot), called by the REST export door on every export it
      // streams. Its row has the `import` row's run-level shape (`record_id:
      // null`, the object in `object_name`), so it is listed here beside it;
      // the row's page shows the object, the format and the row count.
      filter: [{ field: 'action', operator: 'in', value: ['config_change', 'import', 'export'] }],
      sort: [{ field: 'created_at', order: 'desc' }],
      showRecordCount: false,
    },
    all_events: {
      type: 'grid',
      name: 'all_events',
      label: 'All, including system events',
      data: { provider: 'object', object: 'sys_audit_log' },
      columns: ['created_at', 'action', 'record_id', 'user_id'],
      sort: [{ field: 'created_at', order: 'desc' }],
      showRecordCount: false,
    },
  },

  // [ADR-0095 D1, 2026-10-18 note; ADR-0131 D7] This object's default row scope: the one
  // policy plugin-security's shipped permission sets spread for it today
  // (`auditLedgerRowScope` in `default-permission-sets.ts`), moved here verbatim. Layer
  // 0 is inert on the ledger (`systemFields: { tenant: false }` above), so Layer 1
  // silence means this scope, not no filter. The security plugin's row-policy collection
  // applies it when no set the caller holds carries a row policy for the object and
  // operation; the shipped sets still carry it, so their holders read as before. An
  // `extend` contribution cannot set or loosen it (refused at registration).
  defaultRowScope: {
    name: 'sys_audit_log_org',
    operation: 'select',
    using: 'tenant_id == current_user.organization_id',
  },

  fields: {
    // ── Event ────────────────────────────────────────────────────
    created_at: Field.datetime({
      label: 'Timestamp',
      required: true,
      defaultValue: 'NOW()',
      readonly: true,
      group: 'Event',
    }),

    // ADR-0087 retirement (#8147, ruling 2026-08-12): `export` and
    // `permission_change` left this enum. Neither had a writer anywhere in the
    // repo at the time — the only two `sys_audit_log` writers were
    // `audit-writers.ts` (whose `actionFor` emits create/update/delete and
    // nothing else) and `plugin-auth`'s admin user-import. A declared action
    // nothing ever writes is an empty widget and a filter that can never
    // match: 审计面宁窄勿谎. Permission-object writes are already on the ledger
    // as create/update rows, so `permission_change` stays retired.
    //
    // [#30955] `export` comes back WRITER-FIRST, the only way a value is
    // allowed back onto this surface. Its writer is `data-export-audit.ts`
    // (`createDataExportAuditWriter`, `recordDataExport` on the `audit` slot),
    // called by the REST export door (`GET /data/:object/export`, in
    // `@objectstack/rest`'s `data-action-routes.ts`): one run-level row
    // (`record_id: null`, the exported object in `object_name`) per export
    // that cleared the door's gates and began reading, for every object, this
    // ledger included. It records the format, the row count, the row limit and
    // whether the file was truncated at it, the filter as field names and
    // operators only, whether a search term applied (never the term) and the
    // outcome; never an exported value. A request the door refused writes no
    // row. Its shipped surface is the `config_changes` list view above, beside
    // the `import` row of the same shape, and the `all_events` view; `recent`
    // lists it too, except an export of an object that view leaves out
    // (`AUDIT_LOG_DEFAULT_VIEW_EXCLUDED_OBJECTS`, the settings stores).
    //
    // `restore` (#8315, then #40300): retired under ADR-0087 while no writer
    // could produce it, and back WRITER-FIRST once the recycle bin shipped
    // (ADR-0148 D2: "audit records a restore as a restore"). Its writer is
    // `restore-audit.ts`, an engine middleware on the `restore` operation (a
    // restore runs no hook, so the CRUD mirror never hears it): one row per
    // restored record, naming the recycle-bin entry, carrying no values. Its
    // list view is `writes_only`, beside `recent` and `all_events`.
    //
    // ⚠ `import` was named in the same ruling but is NOT retired: it has a live,
    // deliberate writer (`plugin-auth/src/admin-import-users.ts`, run-level row
    // with `record_id: null`) pinned by dogfood case W4. Retiring it would make
    // this enum deny a value the platform writes on every admin import run —
    // and silently, because every field here is `readonly: true` and
    // `validateRecord` skips readonly fields, so nothing would ever go red.
    // See #8147 for the escalation.
    // [#8992, maintainer ruling 2026-08-16] `read` joins the enum WRITER-FIRST,
    // which is the only way a value is allowed back onto this surface (the
    // docblock in `sys-audit-log-retired-actions.test.ts` states the rule and
    // the pin enforces it). Its writer is `read-audit.ts`'s `afterFind` hook,
    // its shipped surface is the `record_views` list view above, and both
    // landed in the same PR as this line. Scope is the ruling's MVP:
    // record-detail views on per-object opt-in, batched off the request path —
    // so a deployment that opts nothing in never writes one, and the value is
    // narrow rather than absent (审计面宁窄勿谎).
    // [#18412, maintainer ruling 2026-09-18 — director batch #153 item 2]
    // `platform_admin_standing_change` joins the enum WRITER-FIRST, the only
    // way a value is allowed onto this surface. Its writer is
    // `plugin-security/src/bootstrap-platform-admin.ts`
    // (`recordPlatformAdminStandingChange`, row shape in
    // `platform-admin-standing-audit.ts`), which records WHO holds
    // platform-administrator standing and from when — the property lost when
    // standing moved from a stored grant row to config-derived, request-time
    // resolution (#11663, ADR-0131). One entry per CHANGE of standing plus a
    // first-boot baseline, so a frequently restarted rig writes nothing.
    //
    // Its shipped surfaces are the unfiltered `recent` and `all_events` views
    // above: the rows are visible on both, so this value is not the empty
    // widget the 2026-08-12 ruling named (审计面宁窄勿谎). ⛔ It is deliberately
    // NOT added to the `config_changes` filter — that view's label and columns
    // answer 「which setting changed」, and standing is not a `sys_setting`.
    //
    // ⛔ Dotless `snake_case`, per Prime Directive #3 and every incumbent value
    // here; the ruling's illustrative `platform_admin_standing.changed` carried
    // a dot and was written 「e.g.」.
    //
    // `login_failed` and `account_locked` join the enum WRITER-FIRST. Their
    // writer is `auth-event-audit.ts` (`createAuthEventAuditSink`, the account
    // event class), called by plugin-auth from the password sign-in outcome
    // (`auth-session-audit.ts`): one `login_failed` row per refused sign-in
    // that names an existing account, and one `account_locked` row each time
    // the ADR-0069 D2 lockout is stamped. Each row names the account
    // (`user_id`, and `sys_user` + its id as the target), the outcome (the
    // action, plus the refusal's machine code in `metadata`), the time and the
    // client fingerprint; never the attempted credential. Their shipped
    // surface is the `auth_events` list view above.
    //
    // [#27908, maintainer ruling 6513869839 on #27681, parameter 3]
    // `action_invocation` joins the enum WRITER-FIRST. Its writer is
    // `action-invocation-audit.ts` (`createActionInvocationAuditWriter`, on the
    // `audit` slot), called by both action doors in `@objectstack/runtime` —
    // REST `POST /actions/:object/:action` and the `/mcp` bridge's
    // `run_action` / `resume_run` — on every branch (script, api, flow,
    // declarative update; the run-again door `POST /jobs/run-again` calls it
    // too, and names no surface): one row per invocation that reached its branch,
    // naming the door in `metadata.surface` (`rest` / `mcp`), so an
    // administrator tells an agent's call from a click without a second log.
    // Its shipped surfaces are the unfiltered `recent` and `all_events` views
    // above, as for `platform_admin_standing_change`. No new column: the
    // surface rides `metadata` beside `performed_by` / `on_behalf_of`.
    //
    // [#31186] `package_uninstall` joins the enum WRITER-FIRST. Its writer is
    // `package-lifecycle-audit.ts` (`createPackageLifecycleAuditWriter`, on the
    // `audit` slot), called by the uninstall verb (`deletePackage` in
    // `@objectstack/metadata-protocol`) once per package it uninstalled, from
    // every door that reaches the verb: one row about the package itself, which
    // `sys_packages`'s raw-SQL delete never produced. The row names no record
    // (`sys_packages` is not an object) and no organization (an uninstall is
    // environment-wide), so it is a deployment-level row; the package, its
    // version and the environment ride `metadata`. Its shipped surfaces are the
    // unfiltered `recent` and `all_events` views above, as for
    // `platform_admin_standing_change`.
    //
    // [#30964, cloud#3624 ruling A] `package_unmanaged_import` joins the enum
    // WRITER-FIRST. Its writer is the same `package-lifecycle-audit.ts`, called
    // by the install-local door's unmanaged branch (`installUnmanaged` in
    // `@objectstack/cloud-connection`) once per copy it attempted, from both
    // doors that reach it (`POST /marketplace/install-local` and the copy an
    // unmanaged grant on `POST /cloud-connection/install` hands it): one row
    // with the copy's result — the new base, its namespace, the items copied,
    // `success` or `failure` — which only the environment knows. Like
    // `package_uninstall`, it names no record and no organization (a
    // deployment-level row), and its shipped surfaces are the unfiltered
    // `recent` and `all_events` views above.
    //
    // [#31796] `credential_use` joins the enum WRITER-FIRST. Its writer is
    // `credential-use-audit.ts` (`createCredentialUseAuditWriter` on the
    // `audit` slot, fed by `installCredentialUseAudit`'s stamp hook): one row
    // per credential per use window, written when a credential's own throttled
    // use stamp lands — `sys_api_key.last_used_at` (the shared key-admission
    // seam, every door that admits a key) and `sys_oauth_consent.last_used_at`
    // (the `/mcp` door's OAuth token use) — plus, for a `skip_consent` OAuth
    // client with no consent row, plugin-auth's hand-off at the same stamp
    // point. The row names the credential's owner (`user_id`, `actor`), the
    // credential row (`object_name` / `record_id`), its kind and the window in
    // `metadata`; never a secret, a token, a hash or a prefix. Its shipped
    // surfaces are the unfiltered `recent` and `all_events` views above, as for
    // `platform_admin_standing_change`.
    //
    // [#31829] `scim_refused` joins the enum WRITER-FIRST. Its writer is
    // `scim-refusal-audit.ts` (`createScimRefusalAuditWriter`, on the `audit`
    // slot), called by plugin-auth's SCIM door for each `/scim/v2/*` request it
    // answered 400 or above, bounded per connection: one row naming the
    // connection (`actor` `svc:scim:CONNECTION_ID` and
    // `metadata.scim_connection_id`, or `unknown` when the bearer verified as
    // none), the resource and method, the status, the SCIM `scimType` or the
    // machine code, and the client address — never the body, the bearer or an
    // attribute value. It names no record and no organization (a
    // deployment-level row). Its shipped surfaces are the unfiltered `recent`
    // and `all_events` views above. ⛔ It is deliberately NOT added to the
    // `auth_events` filter: that view answers 「who signed in, out, or failed
    // to」 by `user_id`, and a SCIM refusal names no user — an identity
    // provider's provisioning call is not a sign-in.
    //
    // [#31908, ADR-0154 D6] `audit_signing_key_change` joins the enum
    // WRITER-FIRST. Its writer is `audit-signing-key-audit.ts`
    // (`writeAuditSigningKeyChange`), called by the sealer's default signer
    // (`audit-seal/signer.ts`) when it creates the deployment's checkpoint
    // signing key, before the key signs anything: one deployment-level row
    // (`tenant_id` NULL, no user, actor `svc:audit-sealer`) naming the new
    // fingerprint and the retired one (`metadata.new_fingerprint`,
    // `metadata.retired_fingerprint`, NULL for the first key) — never key
    // material or a handle. The row is sealed in the deployment chain like any
    // other. Its shipped surfaces are the unfiltered `recent` and `all_events`
    // views above.
    //
    // `dataset_query` joins the enum WRITER-FIRST. Its writer is
    // `dataset-query-audit.ts` (`createDatasetQueryAuditWriter`;
    // `recordDatasetQuery` on the `audit` slot), called by the REST analytics
    // dataset door (`analytics-routes.ts`) once per query of a saved dataset
    // that reached the read, for the datasets a deployment opts in through
    // `AuditPlugin`'s `datasetQueryAudit.datasets` (off by default). One
    // run-level row (`record_id` null, the dataset's base object in
    // `object_name`) naming the caller, the dataset, the dimensions and
    // measures selected, the filtered field names and operators, the row
    // count and the outcome in `metadata`; never a filtered value or a result
    // row. Its shipped surfaces are the unfiltered `recent` and `all_events`
    // views above.
    //
    // [#33918] `scim_manager_unresolved` joins the enum WRITER-FIRST. Its
    // writer is `scim-refusal-audit.ts` (`recordScimManagerUnresolved`, on the
    // `audit` slot beside `recordScimRefusal`, through the same write), called
    // by plugin-auth's SCIM door for a user write it SERVED whose Enterprise
    // `manager` reference named no User the connection provisioned (maintainer
    // ruling record 6909383114: served, `manager_id` unchanged, one operator
    // warn and one row), at the warn's rate: one per connection per window,
    // with the dropped count as `metadata.suppressed`. The row names the
    // connection (`actor` `svc:scim:CONNECTION_ID`), the user the write was
    // about (`object_name` `sys_user`, `record_id`), the connection's
    // organization and, in `metadata`, the reference kind and the reference
    // itself capped at 256 characters — nothing else of the request or the
    // user. Its shipped surfaces are the unfiltered `recent` and `all_events`
    // views above and the user's own ledger history.
    //
    // Each option carries a label (#27855): the list, the detail and the System
    // Overview "Audit Events by Action" chart (whose dimension resolves through
    // these options) read it, where the bare-array shorthand made the label the
    // stored code, `config_change`. The stored values are unchanged.
    action: Field.select(
      {
        options: [
          { label: 'Create', value: 'create' },
          { label: 'Read', value: 'read' },
          { label: 'Update', value: 'update' },
          { label: 'Delete', value: 'delete' },
          { label: 'Login', value: 'login' },
          { label: 'Logout', value: 'logout' },
          { label: 'Login Failed', value: 'login_failed' },
          { label: 'Account Locked', value: 'account_locked' },
          { label: 'Config Change', value: 'config_change' },
          { label: 'Import', value: 'import' },
          { label: 'Export', value: 'export' },
          { label: 'Platform Admin Standing Change', value: 'platform_admin_standing_change' },
          { label: 'Action Invocation', value: 'action_invocation' },
          { label: 'Package Uninstall', value: 'package_uninstall' },
          { label: 'Package Unmanaged Import', value: 'package_unmanaged_import' },
          { label: 'Credential Use', value: 'credential_use' },
          { label: 'SCIM Refused', value: 'scim_refused' },
          { label: 'Audit Signing Key Change', value: 'audit_signing_key_change' },
          { label: 'Dataset Query', value: 'dataset_query' },
          { label: 'SCIM Manager Unresolved', value: 'scim_manager_unresolved' },
          // #40300: back writer-first (`restore-audit.ts`), appended; no existing value moved.
          { label: 'Restore', value: 'restore' },
          // ADR-0166 D5, writer-first (`auth-event-audit.ts` binding events,
          // called from plugin-auth's account hooks), appended.
          { label: 'Identity Linked', value: 'identity_linked' },
          { label: 'Identity Unlinked', value: 'identity_unlinked' },
          // Writer-first (`recycle-bin-removal-audit.ts`), appended: a recycle-bin
          // entry purged, or an object's bin emptied, by a person. The label names
          // the bin: a permanent delete that skips the bin is a `delete` row.
          { label: 'Delete from Recycle Bin', value: 'purge' },
          // Writer-first (`file-download-audit.ts`, on the `audit` slot, called by
          // service-storage for each link it handed out as a download), appended.
          // Its shipped surface is the `downloads` list view above.
          { label: 'Download', value: 'download' },
        ],
        label: 'Action',
        required: true,
        readonly: true,
        searchable: true,
        description: 'What was done, for example “Create”, “Update” or “Login”.',
        group: 'Event',
      },
    ),

    user_id: Field.lookup('sys_user', {
      label: 'User',
      required: false,
      readonly: true,
      searchable: true,
      description: 'User who performed the action (null for non-user / service actions — see actor)',
      group: 'Event',
    }),

    // First-class principal label, independent of the sys_user lookup. Records
    // WHO acted even when there is no real user row: a user id, a service-token
    // principal (`svc:<name>`), or null/'system'. `user_id` stays a strict
    // sys_user lookup (a service principal can't be stuffed there), so this is
    // the field that makes service-token writes attributable (ADR-0014 D2).
    actor: Field.text({
      label: 'Actor',
      required: false,
      readonly: true,
      searchable: true,
      maxLength: 255,
      description: 'Principal that performed the action: a user id, svc:<name>, or null',
      group: 'Event',
    }),

    // ── Target record ────────────────────────────────────────────
    object_name: Field.text({
      label: 'Object',
      required: false,
      readonly: true,
      searchable: true,
      maxLength: 255,
      description: 'The object the event was about.',
      group: 'Target',
    }),

    // [commit f64668d3c, route A] The bound is derived by referenced-column transitivity
    // from the id this column holds, never guessed: `driver-sql` creates every
    // table's primary key as `table.string('id').primary()` — knex's
    // `varchar(255)`, which the driver spells out as
    // `DEFAULT_STRING_VARCHAR_CHARS = 255` and names in its own error text as
    // "built-in `id` (a varchar(255))". The writers enumerated below all stamp
    // a real record id of a stored row, so none of them can produce a value
    // wider than the column that id lives in. 255 is also <= the 768-character
    // utf8mb4 key ceiling, so the `(object_name, record_id)` index below is
    // expressible on MySQL — which is the whole point: unbounded, this column
    // was emitted TEXT, MySQL refused the index with
    // `ER_BLOB_KEY_WITHOUT_LENGTH`, and the object landed registered-but-broken
    // with the lookup its own `record_views` list view depends on absent.
    record_id: Field.text({
      label: 'Record',
      required: false,
      readonly: true,
      searchable: true,
      maxLength: 255,
      description: 'ID of the affected record',
      // [#11386] The id half of this object's ActivityPointer pair (ADR-0052
      // §5), adopting the #11339 carrier. VERIFIED for THIS object rather than
      // assumed from the shape: every writer of the pair stamps an object
      // MACHINE NAME beside a real record id of that object —
      // `audit-writers.ts` (`object_name: ctx.object`, `record_id: recordId`),
      // `read-audit.ts` (`event.objectName` / `event.recordId`),
      // `auth-event-audit.ts` (the session object + `event.sessionId` for a
      // session event, `sys_user` + the account's id for an account event) and
      // plugin-auth's admin user endpoints (`'sys_user'` + the affected user
      // id). The pair is also the object's own query key: the
      // `{object_name, record_id}` index and the `record_views` list view
      // answer "who touched THIS record", which only matches on the target's
      // real id.
      //
      // Consequence of declaring, accepted deliberately: a seeded ledger row
      // whose pointer names a record that cannot be resolved is now refused
      // loudly instead of stored verbatim — the verbatim row was one that
      // matched no pair query and rendered on no drill-down. A demo row ABOUT
      // A DELETED RECORD (an `action: 'delete'` row, whose target must NOT
      // exist) stays authorable through the landed escape hatch: an
      // internal-id-shaped value passes through untouched.
      //
      // ⚠️ ORDERING, and why this object differs from its three siblings
      // (commit 1cba33f16): this id half is OPTIONAL, so a seed that names a target
      // loaded later is genuinely order-independent — pass 1 inserts without
      // the column and pass 2 back-fills it through the internal id captured at
      // insert time, measured end-to-end against the real engine in
      // `packages/objectql/src/engine-seed-required-deferral.test.ts`. ⛔ Do not
      // carry that property over to `sys_approval_request`, `sys_record_share`
      // or `sys_share_link`: their id half is `required: true`, deferring
      // DELETES the column from the pass-1 insert, and required-validation
      // rejects the row before pass 2 can help. Those three must seed the
      // target dataset first; this one need not. Making this column `required`
      // would therefore also make its seeds order-dependent.
      referenceVia: 'object_name',
      group: 'Target',
    }),

    // Only a `download` row carries it (`file-download-audit.ts`): the name the
    // file had then, so the row still says which file it was after a rename or
    // a deletion. The file's id is in `metadata`.
    file_name: Field.text({
      label: 'File',
      required: false,
      readonly: true,
      searchable: true,
      maxLength: 255,
      description: 'Name of the file that was downloaded',
      group: 'Target',
    }),

    // ── Change payload ───────────────────────────────────────────
    old_value: Field.textarea({
      label: 'Old Value',
      required: false,
      readonly: true,
      description: 'JSON-serialized previous state',
      group: 'Changes',
    }),

    new_value: Field.textarea({
      label: 'New Value',
      required: false,
      readonly: true,
      description: 'JSON-serialized new state',
      group: 'Changes',
    }),

    // ── Client fingerprint ───────────────────────────────────────
    ip_address: Field.text({
      label: 'IP Address',
      required: false,
      readonly: true,
      maxLength: 45,
      group: 'Client',
    }),

    user_agent: Field.textarea({
      label: 'User Agent',
      required: false,
      readonly: true,
      group: 'Client',
    }),

    // ── Context ──────────────────────────────────────────────────
    // [ADR-0131 D7] The attribution field, never the tenancy anchor: every
    // writer stamps the organization the row is about here, and NULL means a
    // deployment-level action. Organization readers are scoped on it by the
    // `sys_audit_log_org` row policy; per-tenant retention partitions on it.
    tenant_id: Field.lookup('sys_organization', {
      label: 'Tenant',
      required: false,
      readonly: true,
      description: 'Organization this event is about; empty for a deployment-level action',
      group: 'Context',
    }),

    metadata: Field.textarea({
      label: 'Metadata',
      required: false,
      readonly: true,
      description: 'JSON-serialized additional context',
      group: 'Context',
    }),

    // ── System ───────────────────────────────────────────────────
    id: Field.text({
      label: 'Audit Log ID',
      required: true,
      readonly: true,
      group: 'System',
    }),
  },

  indexes: [
    { fields: ['created_at'] },
    { fields: ['user_id'] },
    { fields: ['object_name', 'record_id'] },
    { fields: ['action'] },
    { fields: ['tenant_id'] },
    // [#39267] The system overview dashboard counts a `created_at` window
    // grouped by `action` and by `user_id`; these keys answer it from the index
    // alone, without reading the wide rows (`old_value` / `new_value`).
    { fields: ['created_at', 'action'] },
    { fields: ['created_at', 'user_id'] },
  ],

  enable: {
    trackHistory: false, // Audit logs are themselves the audit trail
    fieldHistory: false, // [#36290] keeps this object's "no history": values off in the activity stream
    searchable: true,
    apiEnabled: true,
    apiMethods: ['get', 'list'], // Read-only — creation happens via internal system hooks only
    clone: false,
  },
});
