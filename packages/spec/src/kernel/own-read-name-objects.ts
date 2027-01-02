// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The platform tables whose row NAME is served by the table's own read and by
 * nothing else: the one set every consumer judges by.
 *
 * ## The rule
 *
 * A row's name (ADR-0079: `nameField ?? displayNameField ?? derivation`) is
 * normally a label the platform may show wherever the row is referenced: in a
 * `referenceNameVisible` reference whose reader was refused the row, and in
 * the sentence an activity row writes for a changed lookup. For the tables
 * below it is not. Each one's name holds a value of the row (text a person
 * wrote, or text composed from OTHER records' values), and each one's rows
 * are served per reader by rules of its own, past the object's CRUD grant.
 * Read anywhere else, the name would leave those rules. So a reference to a
 * row of these tables is named by the ADR-0079 floor (`Record #<id>`) at run
 * time, whatever a field declares, and whoever writes.
 *
 * ## What belongs here
 *
 * A table belongs when BOTH hold: its name holds a value of a record (a
 * person's text, or text composed from other records' values), and its rows
 * are served per reader by a rule of its own. Add the next such table here, in
 * the commit that gives it that name or that rule.
 *
 * Membership follows from the rule, not from a door. A table with no data
 * door is weighed too: the data door does not expand a reference into it, but
 * an engine read still reaches the name.
 *
 * ## Membership, table by table
 *
 * - `sys_activity`: the name is `summary`, a sentence composed from the values
 *   of the record the row is about; the stream is narrowed per reader by the
 *   parent record's visibility and by its own field rules.
 * - `sys_comment`: the name is `body`, the comment's text; a comment is served
 *   by its parent record's visibility.
 * - `sys_comment_reaction`: the name is `emoji`, what a person answered a
 *   comment with; a reaction is served by its comment's parent record.
 * - `sys_attachment`, `sys_attachment_version`: the name is `file_name`, the
 *   name its uploader gave the file, of each earlier version too; an
 *   attachment is served by its parent record's visibility, and a version by
 *   the storage service's own routes under the same rule (the table has no
 *   data door).
 * - `sys_email`, `sys_mail_message`: the name is `subject`, a mail's text; mail
 *   is served by rules of its own.
 * - `sys_mail_association`: the name is `matched_address`, an address taken
 *   from a mail; the row is served by the visibility of the record the mail
 *   was matched to.
 * - `sys_inbox_message`: the name is `title`, text the emitting code composes
 *   from records' values; a message is served to its recipient alone.
 * - `sys_user_device`: the name is `name`, what a person called their device;
 *   the table has no data door and a person reaches their own rows through
 *   the device routes alone.
 * - `sys_channel_user_link`: the name is `external_display_name`, a person's
 *   name in a chat workspace; the table has no data door and is reached
 *   through the link door alone.
 * - `sys_metadata`, `sys_metadata_history`: no name field is declared and the
 *   derivation answers `name`, the item's machine name; the rows are narrowed
 *   by the capability each row's type requires.
 *
 * Deliberately NOT members, though their rows are served per reader by a rule
 * of their own too, because the name holds no value of a record:
 *
 * - a word of a closed list: `sys_audit_log` (`action`),
 *   `sys_notification_receipt` (`state`);
 * - a key the code chose: `sys_notification` (`topic`), `sys_setting` and
 *   `sys_platform_setting` (`key`);
 * - text as authored in metadata: `sys_approval_request` (`process_label`, a
 *   flow's label), `sys_approval_action` (the action word and the step's
 *   label), `sys_automation_run` (the flow's name and a node id);
 * - ids alone: `sys_approval_approver`, `sys_session`, `sys_jwks`,
 *   `sys_setting_audit`, `sys_platform_setting_audit`;
 * - a formula over a lookup, which the name read never serves for a refused
 *   row: `sys_business_unit_member`, `sys_user_position`;
 * - `sys_user`: its name is a person's name, the platform's label for that
 *   person wherever a user is referenced.
 *
 * `sys_note` and `sys_task` are NOT members either: they hold a person's text
 * and are ordinary records, served by the object grant and the sharing model
 * like an application's own, which is the case `referenceNameVisible` is
 * declared for.
 *
 * A table with no data door (`enable.apiEnabled: false`) is served by its own
 * service's routes alone, which is a rule of its own. Three are members
 * (above). The others are NOT, for the same reason, the name holds no value
 * of a record:
 *
 * - ids alone: `sys_approval_token`, `sys_lifecycle_state`, `sys_recycle_bin`,
 *   `sys_write_receipt`, `sys_unmanaged_copy`, `sys_package_record`, `sys_oauth_access_token`,
 *   `sys_oauth_refresh_token`, `sys_oauth_consent`,
 *   `sys_oauth_client_assertion`, `sys_oauth_client_resource`;
 * - a key the code or a declaration chose: `sys_connector_credential` (`ref`),
 *   `sys_cloud_binding_credential` (`slot`), `sys_seed_landed_key`
 *   (`seed_key`);
 * - text as authored in metadata: `sys_connector_connection` (the connector's
 *   name), `sys_flow_credential` (the flow's name), `sys_sharing_rule_backfill`
 *   and `sys_sharing_rule_pass` (the rule's name);
 * - a label of an organization's configuration: `sys_channel_account` (the
 *   workspace name the chat app reports), `sys_oauth_resource` (the name an
 *   administrator gave the resource).
 *
 * `own-read-name-catalogue.dogfood.test.ts` holds these lists against the
 * platform's catalogue: a platform table that carries a read rule registered
 * for it by name, or that has no data door, is a member, or is named there
 * with its reason.
 *
 * ## Why a leaf module
 *
 * It imports nothing, on purpose (the `stored-metadata-body-objects.ts`
 * precedent): the engine (`@objectstack/objectql`), the audit writer
 * (`@objectstack/plugin-audit`) and the authoring rules (`@objectstack/lint`)
 * all judge by it, and all three already import `@objectstack/spec/kernel`.
 * ⛔ Never declare a second list of these tables anywhere.
 */
export const OWN_READ_NAME_OBJECTS: ReadonlySet<string> = new Set([
  'sys_activity',
  'sys_attachment',
  'sys_attachment_version',
  'sys_channel_user_link',
  'sys_comment',
  'sys_comment_reaction',
  'sys_email',
  'sys_inbox_message',
  'sys_mail_association',
  'sys_mail_message',
  'sys_metadata',
  'sys_metadata_history',
  'sys_user_device',
]);
