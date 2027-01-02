// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Canonical registry of PLATFORM-PROVIDED object names (issue #3583).
 *
 * A stack legitimately references objects it does not itself define — the
 * platform contributes `sys_user`, an installed plugin contributes
 * `sys_approval_request`, the cloud runtime contributes `sys_app`. Every
 * cross-reference check therefore needs an answer to "is this name real, or a
 * typo?", and until this module existed each one guessed with a **prefix
 * heuristic** (`name.startsWith('sys_')` in `validate-flow-trigger-readiness`
 * and `validate-security-posture`; `/^(sys_|cloud_|ai_)/` in `stack.zod.ts`).
 *
 * A prefix guess cannot distinguish `sys_user` (real) from
 * `sys_approval_process` (fictional — removed by ADR-0019, registered by
 * nothing), so every fictional platform-prefixed reference shipped silently.
 * That is exactly the bug class the HotCRM audit found, and the reason this
 * list is a **curated set of real names** rather than a pattern.
 *
 * Structure mirrors the {@link PLATFORM_CAPABILITIES} precedent: the contract
 * package owns the list (everything depends on spec, so no dependency
 * inversion), and the OWNING packages carry conformance tests asserting the
 * list matches what they actually register. Lint consumes it through the
 * documented `@objectstack/spec` dependency — it never imports
 * `platform-objects` or a plugin (see `@objectstack/lint`'s one-way rule).
 *
 * Maintenance contract: adding an object to a platform package means adding
 * its name here. The owning package's conformance test fails otherwise — an
 * out-of-date registry is worse than the heuristic it replaced, because
 * consumers now trust it.
 */

/** The value of {@link PLATFORM_OBJECTS_BY_PACKAGE}, with each name kept literal for {@link PlatformObjectName}. */
const OBJECTS_BY_PACKAGE = {
  /**
   * `@objectstack/cloud-connection` — the cloud binding credential every replica reads, registered only when several
   * replicas are declared over the Redis cluster driver; and the install-local door's record of the unmanaged copies it
   * made, registered wherever the door is mounted on a kernel with a `manifest` service; and the packages installed or
   * switched off while the deployment ran, registered by that door and by the shared package-state store.
   */
  'cloud-connection': ['sys_cloud_binding_credential', 'sys_package_record', 'sys_unmanaged_copy'],
  /** `@objectstack/metadata-core` — metadata storage & commit history. */
  'metadata-core': [
    'sys_metadata',
    'sys_metadata_audit',
    'sys_metadata_commit',
    'sys_metadata_history',
  ],
  /** `@objectstack/platform-objects` — identity, org, auth, settings, jobs. */
  'platform-objects': [
    'sys_account',
    'sys_api_key',
    'sys_attachment',
    'sys_business_unit',
    'sys_business_unit_member',
    'sys_calendar_feed',
    'sys_device_code',
    'sys_email',
    'sys_email_template',
    'sys_exchange_rate',
    'sys_identity_email',
    'sys_idp_group_mapping',
    'sys_import_job',
    'sys_invitation',
    'sys_job',
    'sys_job_queue',
    'sys_job_run',
    'sys_jwks',
    'sys_knowledge_sync_state',
    'sys_lifecycle_state',
    'sys_member',
    'sys_metadata_activation',
    'sys_migration',
    'sys_migration_journal',
    'sys_note',
    'sys_notification',
    'sys_oauth_access_token',
    'sys_oauth_application',
    'sys_oauth_client_assertion',
    'sys_oauth_client_resource',
    'sys_oauth_consent',
    'sys_oauth_refresh_token',
    'sys_oauth_resource',
    'sys_organization',
    'sys_personal_view',
    'sys_platform_setting',
    'sys_platform_setting_audit',
    'sys_recycle_bin',
    'sys_scim_connection_binding',
    'sys_scim_connection_credential',
    'sys_scim_group',
    'sys_scim_group_member',
    'sys_scim_identity_tombstone',
    'sys_scim_projection_grant',
    'sys_scim_subject',
    'sys_scim_user',
    'sys_search_term',
    'sys_secret',
    'sys_seed_landed_key',
    'sys_session',
    'sys_setting',
    'sys_setting_audit',
    'sys_sso_provider',
    'sys_standard_unit_setting',
    'sys_task',
    'sys_team',
    'sys_team_member',
    'sys_trusted_key',
    'sys_two_factor',
    'sys_unit',
    'sys_user',
    'sys_user_preference',
    'sys_verification',
    'sys_work_calendar',
    'sys_work_calendar_exception',
    'sys_write_receipt',
  ],
  /** `@objectstack/plugin-approvals` — ADR-0019 approval-as-flow-node runtime. */
  'plugin-approvals': [
    'sys_approval_action',
    'sys_approval_approver',
    'sys_approval_delegation',
    'sys_approval_request',
    'sys_approval_token',
  ],
  /**
   * `@objectstack/plugin-audit` — audit trail & activity feed (ADR-0052), and
   * the audit ledger's checkpoints, amendments and signing keys (ADR-0154).
   * The package registers every name in this group: the checkpoints and the
   * signing keys ahead of the sealer and signer that write them, and
   * `sys_audit_amendment` beside them for the redaction amendment writer.
   */
  'plugin-audit': [
    'sys_activity',
    'sys_audit_amendment',
    'sys_audit_checkpoint',
    'sys_audit_log',
    'sys_audit_signing_key',
    'sys_comment',
    'sys_comment_reaction',
  ],
  /** `@objectstack/plugin-security` — ADR-0090 permission model v2. */
  'plugin-security': [
    'sys_audience_binding_suggestion',
    'sys_user_permission_set',
    'sys_user_position',
  ],
  /** `@objectstack/plugin-sharing` — record shares & share links; ownership queues and the assignment cursor (ADR-0142). */
  'plugin-sharing': [
    'sys_assignment_cursor',
    'sys_assignment_rule',
    'sys_queue',
    'sys_queue_member',
    'sys_record_share',
    'sys_share_link',
    'sys_sharing_rule',
    'sys_sharing_rule_backfill',
    'sys_sharing_rule_pass',
  ],
  /** `@objectstack/plugin-webhooks` — outbound webhook registrations. */
  'plugin-webhooks': ['sys_webhook'],
  /** `@objectstack/service-automation` — flow run history, dispatch-idempotency ledger, write-only flow and connector credentials, connector connections (ADR-0143 D3), the sync-in pull's run record and read position (ADR-0153 D7). */
  'service-automation': ['sys_automation_run', 'sys_connector_connection', 'sys_connector_credential', 'sys_flow_credential', 'sys_flow_dispatch', 'sys_sync_run'],
  /** `@objectstack/service-mailbox` — inbound mail: mailboxes, mirrored messages, record associations. */
  'service-mailbox': ['sys_mail_association', 'sys_mail_message', 'sys_mailbox'],
  /** `@objectstack/service-messaging` — notification & delivery pipeline. */
  'service-messaging': [
    'sys_channel_account',
    'sys_channel_user_link',
    'sys_http_delivery',
    'sys_inbox_message',
    'sys_notification_delivery',
    'sys_notification_preference',
    'sys_notification_receipt',
    'sys_notification_template',
    'sys_user_device',
  ],
  /** `@objectstack/service-realtime` — presence state. */
  'service-realtime': ['sys_presence'],
  /** `@objectstack/service-storage` — file storage & upload sessions. */
  'service-storage': ['sys_attachment_version', 'sys_file', 'sys_upload_session'],
} as const satisfies Readonly<Record<string, readonly string[]>>;

/**
 * Objects contributed by packages IN THIS REPOSITORY, grouped by owning
 * package. Each group is the exact set that package registers.
 */
export const PLATFORM_OBJECTS_BY_PACKAGE: Readonly<Record<string, readonly string[]>> = OBJECTS_BY_PACKAGE;

/** The value of {@link CLOUD_PROVIDED_OBJECT_NAMES}, with each name kept literal for {@link PlatformObjectName}. */
const CLOUD_OBJECTS = [
  'sys_app',
  'sys_environment',
  'sys_environment_credential',
  'sys_environment_member',
  'sys_license',
  'sys_package',
  'sys_package_installation',
  'sys_package_version',
] as const;

/**
 * Objects contributed by the CLOUD runtime (`@objectstack/service-tenant`,
 * defined in the separate `cloud` repository). They do not exist in a
 * single-environment OSS runtime, which is precisely why `NavigationItem`
 * documents `requiresObject: 'sys_app'` as the way to reference one safely.
 *
 * Listed here so a cloud-targeted stack is not told its references are
 * fictional. They cannot be conformance-tested from this repo — the cloud repo
 * owns that half of the contract.
 */
export const CLOUD_PROVIDED_OBJECT_NAMES: readonly string[] = CLOUD_OBJECTS;

/** The name of an object the platform provides, as a literal type: the members of {@link PLATFORM_PROVIDED_OBJECT_NAMES}. */
export type PlatformObjectName =
  | (typeof OBJECTS_BY_PACKAGE)[keyof typeof OBJECTS_BY_PACKAGE][number]
  | (typeof CLOUD_OBJECTS)[number];

/**
 * Every platform-provided object name (this repo + cloud), for fast membership
 * checks in lint rules and cross-reference validation.
 */
export const PLATFORM_PROVIDED_OBJECT_NAMES: ReadonlySet<string> = new Set([
  ...Object.values(PLATFORM_OBJECTS_BY_PACKAGE).flat(),
  ...CLOUD_PROVIDED_OBJECT_NAMES,
]);

/**
 * Namespace prefixes reserved for platform-provided objects. A stack's own
 * objects may not use them (`defineStack` namespace rules), so an unresolved
 * name carrying one of these is "expected from elsewhere" rather than "surely a
 * typo" — the distinction that drives severity (see
 * {@link isPlatformProvidedObjectName}).
 */
export const PLATFORM_OBJECT_PREFIXES: readonly string[] = ['sys_', 'cloud_', 'ai_'];

/**
 * Does `name` carry a reserved platform namespace prefix?
 *
 * This is the OLD heuristic, kept as an explicit, named predicate because it
 * still answers a real question — "could this name legitimately come from
 * outside this stack?" — for third-party packages the registry cannot know
 * about. Callers must NOT use it as proof the object exists; pair it with
 * {@link isPlatformProvidedObjectName} to tell a real platform object from a
 * fictional one.
 */
export function hasPlatformObjectPrefix(name: string): boolean {
  return PLATFORM_OBJECT_PREFIXES.some((p) => name.startsWith(p));
}

/**
 * Is `name` a KNOWN platform-provided object (registered by a package in this
 * repo, or by the cloud runtime)?
 *
 * `true` means the reference resolves against a real object contributed
 * outside the stack. `false` for a platform-prefixed name means "no known
 * package registers this" — the `sys_approval_process` case: advisory, not
 * fatal, because a third-party package may legitimately provide it.
 */
export function isPlatformProvidedObjectName(name: string): boolean {
  return PLATFORM_PROVIDED_OBJECT_NAMES.has(name);
}
