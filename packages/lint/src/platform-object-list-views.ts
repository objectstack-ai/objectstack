// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { PLATFORM_OBJECTS_BY_PACKAGE } from '@objectstack/spec/system';

/**
 * The list views each platform object of this repository declares, by key.
 *
 * A stack names a platform object without defining it, so the lists the object
 * brings along are not in the stack a rule judges. This is the sibling of
 * `PLATFORM_OBJECT_ACTIONS` for `listViews`, and lives here for the same reason:
 * one rule reads it, so it stays off the published contract. Lint never imports
 * a platform package: `platform-object-actions.test.ts` reads the sources of the
 * owning packages and fails when an object declares a list view this list lacks,
 * or lost one it has.
 *
 * An object with no entry declares no list view.
 */
export const PLATFORM_OBJECT_LIST_VIEWS: Readonly<Record<string, readonly string[]>> = {
  sys_account: ['all_links', 'by_provider', 'mine'],
  sys_activity: ['all', 'recent'],
  sys_api_key: ['active', 'all_keys', 'mine', 'revoked'],
  sys_approval_action: ['all_actions', 'by_actor', 'recent'],
  sys_approval_delegation: ['active', 'mine'],
  sys_approval_request: ['all_requests', 'completed', 'my_pending', 'submitted_by_me'],
  sys_assignment_rule: ['by_object'],
  sys_audit_log: ['all_events', 'auth_events', 'config_changes', 'downloads', 'recent', 'record_views', 'writes_only'],
  sys_business_unit: ['active', 'all_departments', 'by_kind', 'inactive', 'org_chart'],
  sys_calendar_feed: ['mine'],
  sys_exchange_rate: ['all_rates'],
  sys_http_delivery: ['failures', 'pending', 'recent'],
  sys_idp_group_mapping: ['all'],
  sys_inbox_message: ['mine'],
  sys_invitation: ['accepted', 'all_invitations', 'expired', 'pending'],
  sys_job_run: ['recent'],
  sys_knowledge_sync_state: ['all_sources'],
  sys_member: ['mine'],
  sys_metadata: ['all_metadata', 'only_fields', 'only_objects'],
  sys_migration_journal: ['recent'],
  sys_note: ['all', 'mine'],
  sys_notification: ['by_topic', 'recent'],
  sys_notification_delivery: ['recent'],
  sys_notification_preference: ['all'],
  sys_notification_template: ['all'],
  sys_oauth_application: ['active', 'all_apps', 'disabled_apps', 'mine'],
  sys_organization: ['all_orgs'],
  sys_platform_setting_audit: ['recent'],
  sys_queue: ['all_queues'],
  sys_queue_member: ['by_queue'],
  sys_record_share: ['all_shares', 'by_object', 'granted_by_me', 'granted_to_me', 'manual_grants', 'rule_grants'],
  sys_scim_connection_binding: ['all'],
  sys_scim_connection_credential: ['all'],
  sys_scim_group: ['all'],
  sys_scim_group_member: ['all'],
  sys_scim_identity_tombstone: ['all'],
  sys_scim_projection_grant: ['all'],
  sys_scim_subject: ['all'],
  sys_scim_user: ['all'],
  sys_search_term: ['all_terms'],
  sys_secret: ['all'],
  sys_session: ['all_sessions', 'mine', 'revoked'],
  sys_setting: ['all_settings', 'by_namespace', 'tenant_only', 'user_only'],
  sys_setting_audit: ['recent'],
  sys_share_link: ['active_links', 'all_links', 'by_me', 'revoked'],
  sys_sharing_rule: ['active', 'all_rules', 'by_object', 'inactive'],
  sys_sso_provider: ['all'],
  sys_standard_unit_setting: ['all_settings'],
  sys_task: ['all', 'assigned_to_me', 'by_due_date', 'created_by_me'],
  sys_team: ['all_teams', 'by_org'],
  sys_trusted_key: ['all'],
  sys_two_factor: ['all_enrollments', 'mine'],
  sys_unit: ['all_units'],
  sys_user: ['all_users', 'banned', 'me', 'unverified'],
  sys_user_preference: ['all_preferences', 'by_user', 'mine'],
  sys_webhook: ['active', 'all_webhooks', 'by_object', 'inactive'],
  sys_work_calendar: ['all_calendars', 'needs_maintenance'],
  sys_work_calendar_exception: ['all_exceptions'],
};

const LISTED_PLATFORM_OBJECTS: ReadonlySet<string> = new Set(Object.values(PLATFORM_OBJECTS_BY_PACKAGE).flat());

/**
 * The keys of the list views platform object `object` declares, empty when it
 * declares none; `undefined` when that is not known here. Another package's
 * object is one such, and so is one the cloud runtime provides: its source is
 * in another repository, and nothing here could hold a list of it true.
 */
export function platformObjectListViews(object: string): readonly string[] | undefined {
  return LISTED_PLATFORM_OBJECTS.has(object) ? (PLATFORM_OBJECT_LIST_VIEWS[object] ?? []) : undefined;
}
