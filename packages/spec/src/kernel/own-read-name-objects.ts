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
 * ## Membership, table by table
 *
 * - `sys_activity`: the name is `summary`, a sentence composed from the values
 *   of the record the row is about; the stream is narrowed per reader by the
 *   parent record's visibility and by its own field rules.
 * - `sys_comment`: the name is `body`, the comment's text; a comment is served
 *   by its parent record's visibility.
 * - `sys_email`, `sys_mail_message`: the name is `subject`, a mail's text; mail
 *   is served by rules of its own.
 * - `sys_metadata`, `sys_metadata_history`: no name field is declared and the
 *   derivation answers `name`, the item's machine name; the rows are narrowed
 *   by the capability each row's type requires.
 *
 * Deliberately NOT members: `sys_audit_log` (its name is `action`, a word of a
 * closed list), `sys_notification` (`topic`, a key the emitting code chose) and
 * `sys_approval_request` (`process_label`, a flow's label as authored). Their
 * rows are served per reader too, but the name holds no value of a record.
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
  'sys_comment',
  'sys_email',
  'sys_mail_message',
  'sys_metadata',
  'sys_metadata_history',
]);
