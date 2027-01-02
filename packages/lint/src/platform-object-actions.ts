// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { PLATFORM_OBJECTS_BY_PACKAGE } from '@objectstack/spec/system';

/**
 * The actions each platform object of this repository declares, by name
 * (objectstack#43746).
 *
 * A stack names a platform object without defining it, so its actions are not
 * in the stack a rule judges. Which platform objects exist is the contract
 * package's list (`PLATFORM_OBJECTS_BY_PACKAGE`); this is the same answer one
 * level down. It lives here and not in `@objectstack/spec` because one rule
 * reads it, so it stays off the published contract. Lint never imports a
 * platform package: `platform-object-actions.test.ts` reads the sources of
 * the owning packages and fails when an object declares an action this list
 * lacks, or lost one it has.
 *
 * An object with no entry declares no action. Every name a package declares is
 * listed, one a deployment may switch off (`invite_user`, by plugin-auth)
 * included. An action a package binds to a platform object by `objectName` is
 * not on the object and would not be listed; no package here binds one, and
 * the packages this list cannot see are why a miss is a `warning`.
 */
export const PLATFORM_OBJECT_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  sys_account: ['unlink_account'],
  sys_api_key: ['create_api_key', 'restore_api_key', 'revoke_api_key'],
  sys_approval_delegation: ['end_delegation'],
  sys_approval_request: [
    'approval_approve',
    'approval_comment',
    'approval_reassign',
    'approval_recall',
    'approval_reject',
    'approval_remind',
    'approval_request_info',
    'approval_resubmit',
    'approval_send_back',
  ],
  sys_calendar_feed: ['delete_calendar_feed', 'reset_calendar_feed'],
  sys_idp_group_mapping: ['delete_group_mapping', 'map_scim_group', 'map_sso_group'],
  sys_invitation: [
    'accept_invitation',
    'admit_invitation',
    'cancel_invitation',
    'copy_invitation_link',
    'invite_user',
    'reject_invitation',
    'resend_invitation',
  ],
  sys_job: ['run_again'],
  sys_job_run: ['open_failing_jobs', 'run_again'],
  sys_member: [
    'add_member',
    'invite_user',
    'remove_member',
    'transfer_ownership',
    'update_member_role',
  ],
  sys_notification: ['send_in_app_message'],
  sys_oauth_application: [
    'create_oauth_application',
    'delete_oauth_application',
    'disable_oauth_application',
    'enable_oauth_application',
    'rotate_client_secret',
  ],
  sys_organization: [
    'create_organization',
    'delete_organization',
    'invite_user',
    'leave_organization',
    'rename_organization',
    'set_active_organization',
    'update_organization',
  ],
  sys_queue: ['open_all_members'],
  sys_scim_connection_credential: ['mint_scim_credential', 'revoke_scim_credential'],
  sys_search_term: ['add_stop_word', 'preview_terms'],
  sys_session: ['revoke_my_other_sessions', 'revoke_session'],
  sys_sso_provider: [
    'delete_sso_provider',
    'edit_oidc_provider',
    'edit_saml_provider',
    'edit_sso_attribute_mapping',
    'edit_sso_groups_claim',
    'edit_sso_sign_in_options',
    'register_saml_provider',
    'register_sso_provider',
    'request_domain_verification',
    'show_sso_attribute_mapping',
    'show_sso_groups_claim',
    'verify_domain',
  ],
  sys_team: ['add_team_member', 'create_team', 'remove_team', 'update_team'],
  sys_team_member: ['add_team_member', 'remove_team_member'],
  sys_two_factor: ['disable_two_factor', 'enable_two_factor', 'regenerate_backup_codes'],
  sys_unit: ['open_standard_unit_decimals'],
  sys_user: [
    'add_sso_user',
    'ban_user',
    'change_my_email',
    'change_my_password',
    'create_service_account_key',
    'create_user',
    'deactivate_managed_user',
    'delete_my_account',
    'disable_two_factor',
    'enable_two_factor',
    'generate_backup_codes',
    'impersonate_user',
    'import_sso_users',
    'invite_user',
    'list_platform_admins',
    'reactivate_managed_user',
    'register_service_account',
    'remove_sso_user',
    'remove_user_manager',
    'resend_sso_invitation',
    'resend_verification_email',
    'resume_service_account',
    'set_service_account_owner',
    'set_user_manager',
    'set_user_password',
    'unban_user',
    'unlock_user',
    'update_my_profile',
  ],
  sys_webhook: ['send_test'],
};

const LISTED_PLATFORM_OBJECTS: ReadonlySet<string> = new Set(Object.values(PLATFORM_OBJECTS_BY_PACKAGE).flat());

/**
 * The names of the actions platform object `object` declares, empty when it
 * declares none; `undefined` when that is not known here. Another package's
 * object is one such, and so is one the cloud runtime provides: its source is
 * in another repository, and nothing here could hold a list of it true.
 */
export function platformObjectActions(object: string): readonly string[] | undefined {
  return LISTED_PLATFORM_OBJECTS.has(object) ? (PLATFORM_OBJECT_ACTIONS[object] ?? []) : undefined;
}
