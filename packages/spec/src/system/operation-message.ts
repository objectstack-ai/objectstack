// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Operation Message Catalog
 *
 * The localized message templates for the data path's OPERATION-level
 * refusals — a write the engine declines as a whole, rather than a constraint
 * one field violated — and, for the four `record_*_unanswered*` keys, for a
 * write that was done and whose answer was refused. Members today: the referential-integrity refusal
 * (`409 DELETE_RESTRICTED`, `cascadeDeleteRelations`'s `restrict` branch, #7307),
 * three `403 PERMISSION_DENIED` gates in plugin-security — the object CRUD
 * grant and the capability AND-gate (#7414, #7451), the row-level pre-image
 * write denial and the row-level CHECK post-image denial (#7451) — and two
 * `403 FORBIDDEN` refusals whose keys land ahead of their emitters (commit aa5994e17):
 * the sharing middleware's by-id write denial (`record_write_denied`; emitter
 * conversion is #12260's half) and plugin-approvals' non-submitter recall
 * refusal (`approval_recall_not_submitter`; emitter conversion is #11993's
 * half) — and plugin-approvals' refusal to change another person's
 * out-of-office delegation (`403 FORBIDDEN`, `approval_delegation_not_delegator`)
 * — and the unique-constraint refusal (`409 UNIQUE_VIOLATION` on the
 * wire, the engine's `DuplicateRecordError`) — and the `userMessage` of the
 * master-detail write gate's `403 PERMISSION_DENIED` (ADR-0055 §3) — and the engine's
 * closed-state lock (`409 RECORD_LOCKED`, ADR-0162 D8). The catalog is the seat for the rest of the family as they are
 * localized — a second mechanism for the second producer is exactly what this
 * module exists to prevent.
 *
 * ## One key per SITUATION, not per wire code (#7451)
 *
 * `DELETE_RESTRICTED` already carries two keys, and `PERMISSION_DENIED` now
 * carries three. The unit is the situation the USER is in, because that is what
 * decides what they can do next:
 *
 * | Key | The user's situation | What they can do |
 * |---|---|---|
 * | `permission_denied` | their permissions do not cover this action, on this object, at all | ask an administrator |
 * | `agent_private_object` | they could do this themselves, but asked an assistant connected through a browser sign-in, and the object is marked private, which that connection never reaches | use the app itself |
 * | `cascade_delete_denied` / `cascade_delete_denied_opaque` | they may delete this record, but not the related records its delete removes with it | ask an administrator for access to those records |
 * | `record_access_denied` | they may work with this kind of record, but not with THIS one | ask its owner, or an administrator |
 * | `record_change_not_allowed` | they may edit this record, but not into the state they just asked for | change what they entered |
 * | `record_write_denied` | they can see this record, but changing or deleting it is beyond their access | ask its owner, or an administrator |
 * | `company_limit_one` / `company_limit_number` | they tried to add a company to an organization that has as many as it may have | get a licence for more |
 * | `company_limit_ended` | the same, after their licence ended | renew it |
 * | `company_limit_unconfirmed` | the same, where the licence could not be read | try again later |
 * | `unit_delete_primary_people` (and its `_named` and `_opaque` forms) | they tried to delete a business unit that is still the primary unit of some people | move those people to another unit, or switch the unit off |
 * | `approval_recall_not_submitter` | they asked to recall an approval request someone else submitted | ask the submitter, or an administrator |
 * | `approval_delegation_not_delegator` | they tried to change an out-of-office delegation that belongs to someone else | set an earlier end time and change nothing else, or delete it |
 * | `record_owner_change_denied` | they tried to give this record a different owner (a transfer, or taking an unowned record they are not admitted to) | ask an administrator |
 * | `record_owner_assign_denied` | they tried to create a record owned by someone else | leave the owner blank or set it to themselves, or ask an administrator |
 * | `record_owner_remove_denied` | they tried to leave this record with no owner | ask an administrator |
 * | `record_queue_change_denied` | they tried to change which queue an existing record is in (put it in one, take it out, or move it to another) without the right to | ask an administrator |
 * | `record_queue_assign_denied` | they tried to create a record in a queue they do not belong to | leave the queue blank or choose one they belong to, or ask an administrator |
 * | `record_company_change_denied` | they tried to move this record to another company without the right to | ask an administrator |
 * | `record_company_assign_denied` | they tried to create a record in a company they do not reach (ADR-0117 D2) | leave the company blank or choose one they reach, or ask an administrator |
 * | `record_company_unreached` | they tried to move a record out of, or into, a company they do not reach (ADR-0117 D4) | ask an administrator |
 * | `master_record_edit_denied` / `master_record_read_denied` (and their `_opaque` forms) | they wrote a `controlled_by_parent` record (a detail) without the edit access (or, where the detail asks it, the read access) its master record requires | ask the master record's owner, or an administrator |
 * | `field_edit_denied` / `field_edit_denied_opaque` | they changed a field their permissions do not let them edit | undo that change, or ask an administrator |
 * | `record_locked` (and its `_untitled`, `_unlabeled` and `_opaque` forms) | they tried to change a record an approval in progress holds | wait until that approval is complete |
 * | `record_closed` (and its `_untitled`, `_unlabeled` and `_opaque` forms) | they tried to change or delete a record, or a line of a record, that is in one of its object's closed states | nothing to the record as it stands: its status locks it, and only the app's own action or automation moves it on |
 * | `record_closed_delete_blocked` (and its `_untitled` and `_opaque` forms) | they tried to delete a record whose deletion would also remove a closed record, or a line of one | nothing: the status of the record in the way locks it |
 * | `delete_cleanup_refused` (and its `_opaque` form) | they tried to delete a record other records point at, and a validation rule on those records could not be judged while the delete cleared the references | ask an administrator: the rule or the reference's delete behaviour is the app's to change |
 * | `record_closed_unjudged` | they made a write the closed-state lock could not judge (a line naming its master by something other than one id, a failed read of the state, or a many-row write past the per-row ceiling), so it was refused rather than taken for open | ask an administrator if it keeps happening |
 * | `record_saved_unanswered` / `record_deleted_unanswered` (and their `_opaque` forms) | their save or delete was done, and only its answer could not be given to them | nothing to repeat: reload to see it, or ask an administrator if it keeps happening |
 * | `docs_sign_in_required` | they opened documentation that is not public, without being signed in | sign in |
 * | `docs_permission_set_required` | they opened documentation limited to a permission set they do not hold | ask an administrator for that set |
 * | `docs_capability_required` | they opened documentation limited to a capability they do not hold | ask an administrator for a set that grants it |
 * | `docs_permission_set_or_capability_required` | they opened documentation that either a permission set or a capability would open, and they hold neither | ask an administrator for one of them |
 *
 * `record_write_denied` (commit aa5994e17) is NOT `record_access_denied` restated: the
 * sharing middleware's by-id write gate fires on a row the READ path already
 * admitted — the user is typically looking at the record it refuses — so
 * "You do not have access to this record" would be false the moment it
 * rendered. The situation is read-yes/write-no, and the honest next step is
 * asking the owner for edit access. It is one key for both write verbs
 * (update and delete) because the user's situation and remedy are the same;
 * which verb was refused is a developer fact that stays on
 * `developerMessage` and the structured `details`.
 *
 * `approval_recall_not_submitter` (commit aa5994e17) names who CAN act because that is
 * the entire content of the refusal: recall belongs to the request's
 * submitter (a privileged administrator may also recall to release a stuck
 * record — the #3424 override), so the sentence sends the user to the
 * submitter or an administrator instead of dead-ending them.
 *
 * `approval_delegation_not_delegator` is the `userMessage` of
 * plugin-approvals' delegation write guard (`403 FORBIDDEN`). An out-of-office
 * delegation is managed by the person it belongs to; anyone else who can reach
 * it may only stop it, by ending it earlier or deleting it. The sentence names
 * both ways, because those are the next steps the user has.
 *
 * `master_record_edit_denied` / `master_record_read_denied` are the
 * master-detail write gate's refusals (ADR-0055 §3, plugin-security): the
 * record the user is saving takes its access from a master record, and the
 * access they lack is on THAT record, so the sentence names the master's
 * object LABEL (`{{master}}`) and sends them to its owner. The `_opaque` forms
 * name no master: the gate uses them for a writer who cannot read the
 * master reference (the refusal's diagnostic names no master to them either)
 * and for a master object with no label, since an API name never reaches a
 * user. Which check refused, and which master row, stay on the diagnostic.
 *
 * The distinction the copy does NOT make is the internal one: a caller blocked
 * by a missing CRUD bit and a caller blocked by a missing `requiredPermissions`
 * capability are in the SAME situation (their grants do not cover the action;
 * an administrator fixes it), so both render `permission_denied`. Which of the
 * two gates answered is a developer fact, and it survives verbatim on
 * `developerMessage` and in the structured `details` — the place for it.
 *
 * ## Why this is a SEPARATE catalog from `validation-message.ts`
 *
 * The sibling catalog renders `FieldValidationError.message` and is addressed
 * as `validation.field.<messageKey>`, because every one of its entries names a
 * field and a constraint that field broke. A `DELETE_RESTRICTED` names neither:
 * the offending field is on a DIFFERENT object from the one the caller acted
 * on, the caller supplied no value, and there is no `fields[]` entry to hang it
 * off. Filing it under `validation.field.*` would give a deployment an override
 * key that lies about what it overrides, and would put an operation refusal in
 * the namespace form UIs scan for per-field copy. Same machinery, honest
 * address: `errors.<messageKey>` (see {@link operationMessageTranslationKey}).
 *
 * ## Why it exists at all (#7307)
 *
 * The restrict branch composed one English sentence with the API names
 * concatenated in, and REST ships `error.message` verbatim in the flat 409
 * envelope — which Console renders as-is in a toast. A business user deleting a
 * 「部门」 in a fully Chinese app read:
 *
 *   `Cannot delete sys_business_unit (): 1 dependent
 *    os_tianshun_ehr_sporadic_application record(s) reference it via apply_dept
 *    … or set deleteBehavior:'cascade' on …`
 *
 * — an English sentence naming two tables and a column they have never seen,
 * ending in a metadata-authoring instruction they cannot act on. This is the
 * same defect #3957 fixed one layer down for field constraints, reached from
 * the operation side, and it is fixed the same way: the catalog renders the
 * user's half in the caller's locale against resolved LABELS, while the
 * developer's half moves to `developerMessage`, which no user-facing surface
 * reads.
 *
 * These strings are platform text, not authored metadata: they exist for every
 * deployment whether or not anyone wrote a `translation`, so they ship as
 * constants (same shape as `BUILTIN_VALIDATION_MESSAGES`) rather than through
 * the extract-and-gate bundle pipeline, which tracks *declared metadata labels*
 * and would read added keys as drift.
 *
 * ## Interpolation
 *
 * `{{name}}` placeholders, matching `II18nService.t()`'s convention; whitespace
 * inside the braces is allowed (`{{ name }}`), as the Console reads the same
 * translation string. An unknown placeholder is left exactly as written so a
 * broken override is visible rather than silently blank —
 * {@link interpolateValidationMessage} is shared with the sibling catalog so
 * the two cannot drift on this.
 */

import { resolveBundleLocale } from './i18n-resolver';
import { interpolateValidationMessage } from './validation-message';
import type { ValidationMessageTranslator } from './validation-message';

/** Prefix under which a deployment can override a built-in operation message. */
export const OPERATION_MESSAGE_KEY_PREFIX = 'errors';

/**
 * The i18n key a `messageKey` resolves under, e.g. `errors.delete_restricted`.
 * A `translation` metadata item that defines this key overrides the built-in
 * catalog for its locale.
 */
export function operationMessageTranslationKey(messageKey: string): string {
  return `${OPERATION_MESSAGE_KEY_PREFIX}.${messageKey}`;
}

/**
 * Built-in templates, `locale → messageKey → template`.
 *
 * Every language of the platform list (`PLATFORM_LOCALES`) has an entry, and
 * every entry defines every key with the English sentence's placeholders
 * (`operation-message.test.ts` reads the list). Locale keys match the platform
 * bundles: `zh-CN`, `ja-JP` and `es-ES` carry a region, the others are the
 * list's own tags. `en` is the last resort, for a language not on the list.
 *
 * The two `delete_restricted*` variants are one wire code with two sentences —
 * the `_required` form is emitted when the child's foreign key is `required`,
 * i.e. the case where reassigning is the only route because the reference
 * cannot simply be cleared. Splitting the SENTENCE, never the code, is the same
 * rule the field catalog states: `DELETE_RESTRICTED` stays one member of the
 * ADR-0112 vocabulary that clients match on.
 *
 * [#12166] Each has an `_opaque` twin — the SAME sentence with `{{count}}`
 * removed, and nothing else changed. Four templates, still one wire code.
 *
 * They exist because the delete-time reference check now runs under the SYSTEM
 * identity (maintainer ruling 2026-08-26): the engine's dependents probe sees
 * rows the caller may hold no read grant on, so the count in the counted
 * variants can be a number the caller could not have obtained. Shipping it
 * would turn the refusal into a cardinality oracle over a table the caller
 * cannot read. The ruling's second constraint — the error names the referenced
 * OBJECT, never record contents, "one notch more conservative than Salesforce"
 * — is what these serve.
 *
 * ⛔ They are NOT a general "shorter" variant, and the choice between the pairs
 * is not cosmetic. `ObjectQL.dependentCountIsDisclosable` owns it: the counted
 * form is used only when the caller's own identity would have produced the same
 * rows. Rendering a counted variant unconditionally re-opens the leak; making
 * the opaque one the default withholds an actionable number from every caller
 * who could always compute it. Both halves matter.
 *
 * The object and the relation field stay named in the opaque forms. They are
 * DECLARED METADATA, not rows, and they are the whole of what makes the refusal
 * self-diagnosable — the reporting deployment's admins could see a delete
 * button that always 403'd and had no way to learn which table was blocking it.
 *
 * Placeholders: `{{object}}` and `{{dependentObject}}` are LABELS in the
 * caller's locale (the API names live on `developerMessage` and on the
 * structured `object` / `dependentObject` fields), `{{field}}` is the
 * referencing field's label, `{{count}}` the number of dependent records.
 *
 * `delete_cleanup_refused` is the sentence of a delete refused one step later:
 * the reference may be cleared, and a validation rule on the referencing record
 * has no verdict on that write. The wire answer is the rule's own
 * `400 VALIDATION_FAILED`. `{{dependentObject}}` is the referencing object's
 * LABEL, named whatever the caller may read, as in `delete_restricted_opaque`.
 * It has no counted form: whether a count may be disclosed takes a read this
 * refusal does not make. Its own `_opaque` form is for an object with no
 * label, since an API name never reaches a user. Rule, reference and repairs
 * stay on `developerMessage`.
 *
 * `permission_denied` (#7414) takes NO placeholders, and that is a deliberate
 * divergence from its sibling rather than an omission. `delete_restricted`
 * names the objects because the user must know WHICH related records block
 * them — that is the action they can take. An object-permission refusal gives
 * the user nothing to act on by naming the object, and on a cascade delete the
 * object the gate refuses is a CHILD the operator never addressed and may not
 * know exists (`cascadeDeleteRelations` re-authorises every child
 * independently). Naming it would be accurate and still misleading, so the
 * sentence names nothing: no object, no operation, no `positions`. The machine
 * detail stays on the error's structured `details` and on `developerMessage`,
 * which is logged server-side (see `plugin-security`'s CRUD gate).
 *
 * The cascade case is the gate's view only. The gate judging a child cannot
 * tell the person which delete they asked for; the engine's cascade walk can,
 * and it rewords the refusal with `cascade_delete_denied`: the whole situation
 * (this record's delete removes those too), so naming the child no longer
 * misleads. It takes `{{dependentObject}}`, the LABEL of the refused object in
 * the caller's locale. `cascade_delete_denied_opaque` names nothing: for a
 * caller who cannot read every related record that is in the way, and for an
 * object with no label. Both hold whether the grant on the object or the access to one of its
 * records is what is missing. Code, status and `details` are unchanged.
 *
 * The three `PERMISSION_DENIED` keys take no placeholders EITHER, and #7451
 * re-derived that per site rather than inheriting it (the question "may this
 * sentence name anything?" is a per-site judgement, not a family rule):
 *
 *   - `permission_denied` — the #7414 reasoning above, unchanged, and it now
 *     also covers the capability AND-gate, whose only nameable facts are
 *     capability IDs: internal authorization vocabulary by construction.
 *   - `record_access_denied` — the refused record is the one the user just
 *     acted on, so naming it is the one case here that WOULD be honest. It
 *     still names nothing, because the only spellings available at the throw
 *     site are the object's API name and the row's opaque id; a label would
 *     need the ladder whose last rung is the API name — exactly what must not
 *     reach a toast (#7414). The user already knows which record they clicked.
 *   - `record_change_not_allowed` — the gate knows a post-image failed a
 *     policy predicate, not WHICH field carried the offending value (the
 *     predicate is an authored expression over the whole row). Naming the
 *     object without naming the field would send the user hunting.
 *
 * The two keys commit aa5994e17 added take no placeholders either, re-derived per site:
 *
 *   - `record_write_denied` — the sharing gate's nameable facts are the
 *     object's API name and the row's opaque id (the raw string interpolated
 *     exactly those), which is the #7414 vocabulary that must not reach a
 *     toast; the user already knows which record they tried to change.
 *   - `approval_recall_not_submitter` — the throw site knows the submitter
 *     only as an opaque user id; "the person who submitted this request" is
 *     the resolvable spelling, and the user's own screen shows who that is.
 *
 * `approval_delegation_not_delegator` takes none for the same reason: the guard
 * knows the delegator only as an opaque user id, and the delegation the user
 * just tried to change names that person on their own screen.
 *
 * The ownership, queue, company and field-edit keys are the `userMessage` of
 * plugin-security's owner-anchor, queue, company-move and field-write refusals. Those
 * refusals keep their developer sentence as `message`; these keys are the
 * end user's half beside it, so a client that shows `userMessage` shows them.
 * They name no grant and no API name, re-derived per site:
 *
 *   - the six ownership, queue and company keys take no placeholders: the user knows
 *     which record and which owner, queue or company they just entered, and the only
 *     other nameable facts are the transfer grants, which are internal
 *     authorization vocabulary.
 *   - the queue keys split by verb for the same reason the owner keys do
 *     (`record_owner_assign_denied` beside `record_owner_change_denied`): the
 *     user can do something different. A create naming a queue is admitted
 *     for a member of that queue, so the user refused there can leave the
 *     queue blank or choose one they belong to. A change of an existing
 *     record's queue is admitted for no member, so the only next step is an
 *     administrator. One wire code, two sentences.
 *   - `field_edit_denied` takes `{{fields}}`: the refused fields' LABELS in the
 *     caller's locale, as a list. A label is named only when the field has one
 *     (a translated or declared label, never the API name as the last rung)
 *     and the caller can read the field by the query read guard (a field the
 *     caller cannot read, or reads only partially masked, is not named to
 *     them). When any refused field fails either test,
 *     `field_edit_denied_opaque` is used and no field is named.
 *
 * `field_label_quoted` and `field_label_list_separator` are not sentences: they
 * are the locale's rules for spelling that `{{fields}}` list. Each label is
 * rendered through `field_label_quoted` (`{{label}}` is the one placeholder)
 * and the quoted labels are joined with `field_label_list_separator`. They
 * live here, beside the sentence they fill, so a locale added to this catalog
 * carries its list rules in the same edit — the every-locale-defines-every-key
 * test refuses a locale that omits them — and so they resolve by the same
 * ladder as the sentence, a deployment's `errors.<key>` override included.
 *
 * The four `docs_*_required` keys are the refusals of a book or a doc whose
 * audience does not admit the reader (ADR-0046 §6.7, `docs-audience` in
 * `@objectstack/rest` `meta-item-read-gate.ts`): `401 UNAUTHENTICATED` for the
 * sign-in key, `403 PERMISSION_DENIED` for the other three, one per kind of
 * gate, because each kind is lifted by a different grant. They take no
 * placeholders: no refusal names the permission set or the capability. Their
 * English is byte-identical to the fixed sentences it replaces.
 *
 * The three `duplicate_record*` keys are the end user's sentence of a
 * unique-constraint refusal — one wire code (`UNIQUE_VIOLATION`), three
 * sentences, chosen by how much of the key the engine can name honestly:
 *
 *   - `duplicate_record_field` takes `{{field}}`, the one conflicting field's
 *     LABEL in the caller's locale, named only when the store determinably
 *     named that column and the field has a label (a translation, else its
 *     declared `label`; never the API name);
 *   - `duplicate_record_fields` takes `{{fields}}`, the labels of a composite
 *     unique index's fields spelled by `field_label_quoted` and
 *     `field_label_list_separator`, named only when the columns the store
 *     named match a unique index the object declares and every one of those
 *     fields has a label;
 *   - `duplicate_record` names nothing — every other case, because a wrong
 *     field name is worse than none.
 *
 * The English sentences are byte-identical to the fixed text the HTTP doors
 * answered before they were localized, so an English deployment reads no
 * change for a single field or none.
 *
 * The four `record_locked*` keys are the end user's sentence of plugin-approvals'
 * per-row record lock (`409 RECORD_LOCKED`, the refusal a user reads in a toast
 * when they save a record a live approval holds). One wire code, four
 * sentences, chosen by what the refusing hook has in hand, and none of them
 * names the record id or the object's API name:
 *
 *   - `record_locked` takes `{{object}}` (the object's LABEL in the caller's
 *     locale) and `{{title}}` (the record's title as served to the writer);
 *   - `record_locked_untitled` takes `{{object}}` alone, for a record with no
 *     title the writer may be served;
 *   - `record_locked_unlabeled` takes `{{title}}` alone, for an object with no
 *     label;
 *   - `record_locked_opaque` names nothing.
 *
 * Their English is byte-identical to the fixed sentence the hook answered
 * before it was localized.
 *
 * [ADR-0162 D8] The four `record_closed*` keys are the end user's sentence of
 * the engine's closed-state lock (`409 RECORD_LOCKED`, `@objectstack/objectql`
 * `closed-state-lock.ts`): a record in one of its object's declared closed
 * states, or a line of one, refuses a caller's change or delete. Same code as
 * the pending lock, its own sentences, because "wait until that approval is
 * complete" is false for a closed document. The same four forms and the same
 * placeholder contract as `record_locked*`:
 *
 *   - `record_closed` takes `{{object}}` (the object's LABEL in the caller's
 *     locale) and `{{title}}` (the record's title as the WRITER would be
 *     served it under its own field permissions, never the title as stored);
 *   - `record_closed_untitled` takes `{{object}}` alone: for a record whose
 *     title the writer may not be served (its title field is one the
 *     writer's generic read does not return, or the security service is
 *     registered but cannot be resolved), for a title field whose value is
 *     not display text (a reference, or a field the object's `closedStates`
 *     names), for a write that matched rows by a predicate, and for a line
 *     write, where `{{object}}` is the MASTER's label (the engine reads the
 *     master's state to judge and reads nothing of it to word the refusal);
 *   - `record_closed_unlabeled` takes `{{title}}` alone, for an object with no
 *     label;
 *   - `record_closed_opaque` names nothing.
 *
 * The three `record_closed_delete_blocked*` keys are the same lock's
 * sentence for a delete refused for what it would also remove: a closed
 * record, or a line of one, in the set the delete was planned to remove. It
 * names the record the caller asked to delete and the label of the object
 * whose closed record stands in the way, and nothing else: no title, id or
 * count of the closed records.
 *
 *   - `record_closed_delete_blocked` takes `{{object}}` and `{{title}}` (the
 *     record asked to be deleted, its title as the caller is served it) and
 *     `{{blockingObject}}` (the label of the object in the way);
 *   - `record_closed_delete_blocked_untitled` drops `{{title}}`: where the
 *     caller is served no title for that record (its title field is one the
 *     caller's generic read does not return or is not display text, or the
 *     security service is registered but cannot be resolved), and where the
 *     delete names many records or names its rows by a predicate;
 *   - `record_closed_delete_blocked_opaque` names nothing, where either
 *     object has no label.
 *
 * None of the seven carries a record id, an API name or the state's value: a
 * reader who may see the state reads it off the record. And none calls the
 * record closed (#44310): an app locks a document in states of its own naming,
 * a confirmed order for one, and there "closed" may be another status. They say
 * that the record's current status locks it.
 *
 * `record_closed_unjudged` is the same lock's sentence for a write it could
 * not judge (ADR-0162 D4: a line that names its master by something other
 * than one id, a read of the state that fails, a many-row write past the
 * engine's per-row ceiling on a store with no line probe). It is set as that
 * refusal's `userMessage`, its `message` stays the developer sentence, and it
 * takes no placeholder. It does not say that the record's status locks it,
 * because the lock does not know that, and like the seven it names no record
 * id, API name or state value. It names no verb either ("this action", not "changed" or
 * "saved"): the refused write may be an edit, a create, a delete or a
 * restore. And it does not tell the reader to try again: two of the three
 * cases (a master named by something other than one id, the per-row ceiling)
 * answer the same on every retry.
 *
 * Besides `record_closed_unjudged` above, these keys are the `userMessage` of
 * refusals whose `message` stays the developer sentence (code, status and
 * `message` unchanged). None takes a placeholder, re-derived per site:
 *
 *   - `record_not_found` — `404 RECORD_NOT_FOUND` from `recordNotFoundError`
 *     (`@objectstack/core`). The by-id doors answer an id the caller cannot
 *     read exactly as an id naming no row (ruling of record 5985885287), so
 *     the sentence says both and tells the user neither. The only nameable
 *     facts at the throw site are the object's API name and the row's id,
 *     the #7414 vocabulary that must not reach a toast.
 *   - `query_field_not_readable` — plugin-security's `403 PERMISSION_DENIED`
 *     for a query that filters, sorts or groups by a field the caller may not
 *     read (the filter-oracle guard). The fields are the ones the caller may
 *     not see, so the sentence names none of them.
 *   - `aggregate_field_not_readable` — the same code and status for an
 *     aggregate whose measure or group names a field the caller may not read
 *     (the aggregate input gate, "Field read denied: not permitted to
 *     aggregate"). It names no field, for the same reason.
 *   - `increment_field_not_readable` — the same code and status for an update
 *     that adds an amount to a field the caller may not read (`increment`).
 *     They may be allowed to edit it: what is missing is the read access, so
 *     this is not `field_edit_denied`. It names no field, for the same reason.
 *   - `delegation_scope_violation` — `403 DELEGATION_SCOPE_VIOLATION`, a
 *     delegated administrator's write outside their own `adminScope`. The
 *     reason in `message` names business units and permission sets by their
 *     API names and ids; the user's half names none of them.
 *
 * The four `record_*_unanswered*` keys are the `userMessage` of a write that is
 * stored although its caller gets an error: a hook body changed `ctx.result`
 * after the write, and the change cannot be carried back
 * (`sandbox/hook-result-stored.ts`, `@objectstack/runtime`). They say that the
 * write was done, so that nobody sends it again, and are set only where no
 * transaction is open that could still take it back. `{{object}}` is the
 * object's LABEL in the caller's locale, because the write may be one an action
 * made; an object with no label reads the `_opaque` form, which names nothing. `record_saved_*` is one key for
 * an insert and an update: the user's situation is the same.
 *
 * The five `print_*` keys are the print door's own sentences for a print that
 * failed on the server (`POST /api/v1/print/records`, `@objectstack/service-print`):
 * the `message` of a 5xx whose producer declared no text for its caller. The
 * door writes them in the request's language (`Accept-Language`) through
 * `operationUserMessage` (`@objectstack/core`). None takes a placeholder: what
 * the engine or the host said is withheld from the wire and kept in the server
 * fault log, so the sentence can only name the situation.
 *
 *   - `print_engine_unconfigured` — `503`: no print engine is set up on this
 *     deployment at all. Not "temporarily": nothing will change until an
 *     administrator sets one up, so the sentence says to ask one.
 *   - `print_engine_unavailable` — `503`: an engine is set up and not ready
 *     (misconfigured, unreachable, or a service it needs is missing).
 *   - `print_timed_out` — `504`: the render ran past the time a print is allowed.
 *   - `print_failed` — any other 5xx, the door's fallback.
 *   - `print_caller_unresolved` — `500`: the door could not resolve who asked.
 *
 * Their English is byte-identical to the fixed sentences the door answered
 * before they were localized.
 *
 * How the door reads them, for whoever overrides or debugs them:
 *
 *   - The door holds no `i18n` service, so a `translation` item's
 *     `errors.print_*` entry is NOT consulted for these keys: the built-in
 *     catalog is the only source of their text.
 *   - `Accept-Language` is read by its top tag only
 *     (`preferredLocaleFromHeader`, no q-value negotiation), the platform's
 *     existing reading. The tag is matched to a catalog locale by language
 *     (`resolveBundleLocale`): `es-MX` reads `es-ES`, `zh` and `zh-TW` read
 *     `zh-CN`, `ja` reads `ja-JP`. Only a language the catalog holds no
 *     locale of (`fr`, `de`, …) answers English.
 *   - The server fault log records the thrown error's own message. Only a
 *     throw with an EMPTY message puts the localized sentence into the log line
 *     in its place (`serverFaultLogMessage`'s fallback); every other throw logs
 *     its own text, whatever language the caller was answered in.
 *
 * The `action_forward_*` keys are the `/actions` door's `503` for a same-origin
 * `type: 'api'` action it cannot forward (`apiActionForwardUnavailableError`,
 * `@objectstack/runtime`): the kernel exposes no in-process request path. They
 * are an operator's sentence, not a business user's, and they say so; they are
 * localized because the console shows the wire `message` of a refused action
 * to whoever clicked it (a print action whose forward is unavailable among
 * them). The door renders them in the caller's language through its execution
 * context (`locale`, which the dispatcher resolves from the request's top
 * `Accept-Language` tag, then `workspaceLocale`, then `en`), the reading every
 * other refusal of that door uses. `{{action}}` is the action's name,
 * `{{target}}` its quoted target, or `action_forward_target_unnamed` when it
 * declares none. Code and status are unchanged, and no `userMessage` is added
 * to the fault.
 *
 *   - `action_forward_unavailable` — the REST and MCP doors: the deployment's
 *     HTTP server is the remedy.
 *   - `action_forward_unavailable_host` — the host door (`dispatchAction`):
 *     the kernel the call was handed is the remedy.
 *
 * The `own_door_*` keys are the own-door bridge's `501 NOT_IMPLEMENTED` on a
 * kernel with no `http.server` (`own-door-bridge.ts`, `@objectstack/runtime`):
 * no service is registered for the door's slot, or the registered one lacks
 * the door's member. `{{door}}` is the door's noun, itself a key of this
 * catalog (`own_door_print`, `own_door_personal_view_delete`,
 * `own_door_attachment_mutate`, `own_door_task_note_delete`,
 * `own_door_calendar_feed`), capitalized;
 * `{{slot}}`, `{{producer}}` and `{{member}}` are the slot, package and
 * member names, never translated. The bridge reads the request's top
 * `Accept-Language` tag, as the print door does, and holds no `i18n` service
 * either, so no `errors.own_door_*` override is consulted. Every bridge names its noun key. A bridge whose noun
 * is plural (`own_door_attachment_mutate`) reads the `_plural` pair, so the
 * English verb agrees.
 *
 * The `comment_doors_*`, `webhook_redeliver_*`, `webhook_test_*`, `approvals_act_*` and
 * `automation_hooks_*` keys are the same `501` on the comment doors
 * (`comments.ts`), the webhook redelivery and test-send doors (`webhooks.ts`), the approval
 * action-page door (`approvals.ts`) and the inbound automation hooks
 * (`automation-hooks.ts`), which are not own-door bridges: each sentence is
 * whole, with its slot, member and package names written in, never
 * translated. Each door reads them as the bridge does: by the request's top
 * `Accept-Language` tag (`requestLocaleOf`, `own-door-bridge.ts`), matched to
 * a catalog locale by language as the print door's is (a language the catalog
 * holds no locale of answering English), and with no `i18n` service, so no
 * `errors.comment_doors_*`, `errors.webhook_redeliver_*`, `errors.webhook_test_*`,
 * `errors.approvals_act_*` or `errors.automation_hooks_*` override is
 * consulted. Their English is byte-identical to the fixed sentences the doors
 * answered before they were localized; the `webhook_test_*` pair was localized
 * from the start and never had an unlocalized sentence.
 *
 * The keys from `auth_service_unavailable` to `share_links_unconfigured` are
 * the remaining `501`s of the dispatcher's domain modules (`auth.ts`,
 * `i18n.ts`, `mcp.ts`, `meta.ts`, `packages.ts`, `automation.ts`,
 * `actions.ts`, `catalog-activation.ts`, `permission-set-clone.ts`,
 * `security.ts`, `share-links.ts`, #37811), read the same way: by the
 * request's top `Accept-Language` tag, with no `errors.*` override consulted.
 * Their English is byte-identical to the fixed sentences they replace.
 * `object_default_visibility_pair_unsupported` (`object-default-visibility.ts`,
 * ADR-0168) is read the same way and was localized from the start, as is
 * `permission_set_adjustment_pair_unsupported` (`permission-set-adjustment.ts`).
 * `{{member}}`, `{{table}}`, `{{name}}` and `{{packageId}}` are code, table,
 * item and package names, never translated; `{{noun}}` is one of the
 * `catalog_activation_noun_*` keys, rendered in the same locale.
 *
 * The `capability_unavailable_*` keys are the `501` a dispatcher domain
 * answers when its route is mounted and nothing implements the capability
 * behind it (`capabilityUnavailable`, `domains/unavailable.ts` and the
 * custom-endpoint flow target, `@objectstack/runtime`, #37864), read the same
 * way. Their English is byte-identical to `serviceUnavailableMessage(slot)`
 * (`core-services.zod.ts`), the sentence discovery reports for the slot under
 * `services.<slot>.message`: discovery is a machine-read surface and stays
 * English, so only the `501` follows the request's language, and a pin holds
 * the two English sentences equal for every slot. `_ui`, `_ai` and `_search`
 * carry the slots with a sentence of their own; every other slot reads
 * `_install` (`{{package}}`, the slot's provider package) or `_unshipped`
 * (`{{slot}}`); package, slot, plugin and route names are never translated.
 * The operator's fault log does not follow the request: the line a declared
 * capability absence earns once per route per process prints the English
 * (the answer's `faultLogMessage`), never the first caller's language.
 *
 * The `job_run_again_*` keys are the refusals of the door behind the "Run
 * Again" button on a background job (`domains/jobs.ts`, `@objectstack/runtime`,
 * #45722), one for each `JobRunAgainRefusal`. `{{job}}` is the job's name, never
 * translated; `{{startedAt}}` is the newest run's start, with its time zone.
 */
export const BUILTIN_OPERATION_MESSAGES: Record<string, Record<string, string>> = {
  en: {
    permission_denied:
      'You do not have permission to perform this action. Contact your administrator if you need access.',
    agent_private_object:
      'This app marks these records as private. An assistant connected through a browser sign-in cannot read or change them, even for a person who can. Use the app itself for these records.',
    docs_sign_in_required: 'This documentation requires sign-in',
    docs_permission_set_required: 'This documentation is limited to holders of a permission set you do not have',
    docs_capability_required: 'This documentation is limited to holders of a capability you do not have',
    docs_permission_set_or_capability_required:
      'This documentation is limited to holders of a permission set or a capability you do not have',
    record_access_denied:
      'You do not have access to this record. Contact the person who owns it, or your administrator, if you need access.',
    record_change_not_allowed:
      'You are not allowed to save this record with the values you entered. Change them and try again, or contact your administrator if you need access.',
    company_limit_one:
      'This edition allows one company in an organization. Adding a company needs an Enterprise licence. The companies you have are not affected.',
    company_limit_number:
      'Your licence allows {{allowed}} companies in an organization. Adding another one needs a licence for more. The companies you have are not affected.',
    company_limit_ended:
      'Your Enterprise licence has ended, so no company can be added. The companies you have are not affected.',
    company_limit_unconfirmed:
      'The licence could not be confirmed, so no company can be added now. The companies you have are not affected.',
    record_write_denied:
      'You do not have access to change or delete this record. Contact the person who owns it, or your administrator, if you need to make changes.',
    approval_recall_not_submitter:
      'Only the person who submitted this approval request can recall it. Contact the submitter, or your administrator, if it needs to be recalled.',
    approval_delegation_not_delegator:
      'Only the person this out-of-office delegation belongs to can change it. To stop it, set an earlier end time and change nothing else, or delete it.',
    record_owner_change_denied:
      'You do not have permission to change the owner of this record. Contact your administrator if it needs to be reassigned.',
    record_owner_assign_denied:
      'You do not have permission to create a record owned by someone else. Leave the owner blank or set it to yourself, or contact your administrator.',
    record_owner_remove_denied:
      'You do not have permission to remove the owner from this record. Contact your administrator if it needs a different owner.',
    record_queue_change_denied:
      'You do not have permission to change which queue this record is in. Contact your administrator if it needs to be moved.',
    record_queue_assign_denied:
      'You do not have permission to create a record in that queue. Leave the queue blank or choose a queue you belong to, or contact your administrator.',
    record_company_change_denied:
      'You do not have permission to move this record to another company. Contact your administrator if it needs to be moved.',
    record_company_assign_denied:
      'You can create a record only in a company you belong to, or in one your permissions for this kind of record cover. Leave the company blank or choose another, or contact your administrator.',
    record_company_unreached:
      'You can move a record only between companies you belong to, or that your permissions for this kind of record cover. Contact your administrator if it needs to be moved.',
    master_record_edit_denied:
      'You need edit access to the {{master}} this record belongs to. Contact the person who owns that {{master}}, or your administrator, if you need access.',
    master_record_edit_denied_opaque:
      'You need edit access to the parent record this record belongs to. Contact your administrator if you need access.',
    master_record_read_denied:
      'You need read access to the {{master}} this record belongs to. Contact the person who owns that {{master}}, or your administrator, if you need access.',
    master_record_read_denied_opaque:
      'You need read access to the parent record this record belongs to. Contact your administrator if you need access.',
    field_edit_denied:
      'You do not have permission to edit {{fields}}. Undo those changes and try again, or contact your administrator if you need access.',
    field_edit_denied_opaque:
      'You do not have permission to edit one or more of the fields you changed. Undo those changes and try again, or contact your administrator if you need access.',
    field_label_quoted: '“{{label}}”',
    field_label_list_separator: ', ',
    cascade_delete_denied:
      'This record cannot be deleted because its related {{dependentObject}} records would be deleted with it, and you do not have permission to delete them. Contact your administrator if you need access.',
    cascade_delete_denied_opaque:
      'This record cannot be deleted because related records would be deleted with it, and you do not have permission to delete them. Contact your administrator if you need access.',
    delete_restricted:
      'This {{object}} is still referenced by {{count}} {{dependentObject}} record(s) through “{{field}}”. Delete or reassign them first.',
    delete_restricted_required:
      'This {{object}} is still referenced by {{count}} {{dependentObject}} record(s) through “{{field}}”, which is required and cannot be cleared. Delete or reassign them first.',
    delete_restricted_opaque:
      'This {{object}} is still referenced by {{dependentObject}} record(s) through “{{field}}”. Delete or reassign them first.',
    delete_restricted_required_opaque:
      'This {{object}} is still referenced by {{dependentObject}} record(s) through “{{field}}”, which is required and cannot be cleared. Delete or reassign them first.',
    unit_delete_primary_people_named:
      'This business unit is still the primary unit of {{count}} user(s): {{names}}. Move them to another business unit first, or switch this one off instead of deleting it.',
    unit_delete_primary_people:
      'This business unit is still the primary unit of {{count}} user(s). Move them to another business unit first, or switch this one off instead of deleting it.',
    unit_delete_primary_people_opaque:
      'This business unit is still the primary unit of some users. Move them to another business unit first, or switch this one off instead of deleting it.',
    delete_cleanup_refused:
      'This record cannot be deleted because {{dependentObject}} records still depend on it. Contact your administrator.',
    delete_cleanup_refused_opaque:
      'This record cannot be deleted because other records still depend on it. Contact your administrator.',
    duplicate_record: 'A record with this value already exists',
    duplicate_record_field: 'A record with this {{field}} already exists',
    duplicate_record_fields: 'A record with the same {{fields}} already exists',
    record_locked:
      "{{object}} '{{title}}' is locked while an approval is in progress, and cannot be edited until that approval is complete",
    record_locked_unlabeled:
      "'{{title}}' is locked while an approval is in progress, and cannot be edited until that approval is complete",
    record_locked_untitled:
      'This {{object}} is locked while an approval is in progress, and cannot be edited until that approval is complete',
    record_locked_opaque:
      'This record is locked while an approval is in progress, and cannot be edited until that approval is complete',
    record_closed:
      "{{object}} '{{title}}' cannot be changed or deleted in its current status, and neither can its lines",
    record_closed_unlabeled:
      "'{{title}}' cannot be changed or deleted in its current status, and neither can its lines",
    record_closed_untitled:
      'This {{object}} cannot be changed or deleted in its current status, and neither can its lines',
    record_closed_opaque:
      'This record cannot be changed or deleted in its current status, and neither can its lines',
    record_closed_delete_blocked:
      "{{object}} '{{title}}' cannot be deleted: deleting it would also remove a related {{blockingObject}} that is locked by its current status, or one of its lines",
    record_closed_delete_blocked_untitled:
      'This {{object}} cannot be deleted: deleting it would also remove a related {{blockingObject}} that is locked by its current status, or one of its lines',
    record_closed_delete_blocked_opaque:
      'This record cannot be deleted: deleting it would also remove a related record that is locked by its current status, or one of its lines',
    record_closed_unjudged:
      'It could not be confirmed that this action is still allowed on this record, so nothing was done. If this keeps happening, contact your administrator.',
    record_saved_unanswered:
      'The {{object}} was saved, but the result could not be shown. Do not save it again: reload to see it. If this keeps happening, contact your administrator.',
    record_saved_unanswered_opaque:
      'The record was saved, but the result could not be shown. Do not save it again: reload to see it. If this keeps happening, contact your administrator.',
    record_deleted_unanswered:
      'The {{object}} was deleted, but the result could not be shown. There is no need to delete it again. If this keeps happening, contact your administrator.',
    record_deleted_unanswered_opaque:
      'The record was deleted, but the result could not be shown. There is no need to delete it again. If this keeps happening, contact your administrator.',
    record_not_found: 'This record does not exist, or you do not have access to it.',
    query_field_not_readable:
      'This request filters, sorts or groups by a field you do not have access to. Remove that condition and try again, or contact your administrator if you need access.',
    aggregate_field_not_readable:
      'This request totals, counts or groups a field you do not have access to. Remove that field and try again, or contact your administrator if you need access.',
    increment_field_not_readable:
      'This request adds to or takes from a field you do not have access to. Contact your administrator if you need access.',
    delegation_scope_violation:
      'This change is outside the scope you were delegated to administer. Contact your administrator if it needs to be made.',
    print_engine_unconfigured:
      'Records cannot be printed to a file: printing is not set up on this deployment. Ask an administrator to set it up.',
    print_engine_unavailable:
      'Records cannot be printed to a file right now: the print engine is not ready. The server log records why.',
    print_timed_out: 'The record could not be printed to a file in the time a print is allowed.',
    print_failed: 'The record could not be printed to a file because of an error on the server.',
    print_caller_unresolved: 'The caller of this print could not be resolved.',
    action_forward_unavailable:
      "Action '{{action}}' is a same-origin `type: 'api'` action whose `target` ({{target}}) this door forwards to in-process, but this deployment's HTTP server exposes no in-process request path (IHttpServer.getRawApp). Operator: run an HTTP server plugin that implements getRawApp; the action is not dispatched around the door.",
    action_forward_unavailable_host:
      "Action '{{action}}' is a same-origin `type: 'api'` action whose `target` ({{target}}) this door forwards to in-process, but the kernel dispatchAction was handed exposes no in-process request path (IHttpServer.getRawApp). Pass dispatchAction the kernel your HTTP door is served from: on a multi-kernel host, the kernel that registers `kernel-resolver`, with the call's `environmentId` (an environment's own kernel owns no socket). On a single kernel, run an HTTP server plugin that implements getRawApp. The action is not dispatched around the door.",
    action_forward_target_unnamed: 'endpoint',
    own_door_service_unregistered:
      '{{door}} is not available: no {{slot}} service is registered on this kernel. {{producer}} registers it.',
    own_door_member_missing: '{{door}} is not available: the registered {{slot}} service does not implement {{member}}.',
    own_door_print: 'the print door',
    own_door_personal_view_delete: 'the personal view delete door',
    own_door_attachment_mutate: 'the attachment doors',
    own_door_task_note_delete: 'the task and note delete doors',
    own_door_calendar_feed: 'the calendar subscription doors',
    own_door_service_unregistered_plural:
      '{{door}} are not available: no {{slot}} service is registered on this kernel. {{producer}} registers it.',
    own_door_member_missing_plural: '{{door}} are not available: the registered {{slot}} service does not implement {{member}}.',
    comment_doors_service_unregistered:
      'The comment doors are not available: no comments service is registered. @objectstack/plugin-audit registers it; compose AuditPlugin on this kernel.',
    comment_doors_member_missing:
      'The comment doors are not available: the registered comments service does not implement handleCommentDoor.',
    webhook_redeliver_service_unregistered:
      'Webhook redelivery is not available: no webhooks service is registered. @objectstack/plugin-webhooks registers it once its redelivery veto is installed, which needs the data engine and @objectstack/service-messaging; the boot log names the one that is missing.',
    webhook_redeliver_member_missing:
      'Webhook redelivery is not available: the registered webhooks service does not implement handleRedeliver.',
    webhook_test_service_unregistered:
      'Webhook test sends are not available: no webhooks service is registered. @objectstack/plugin-webhooks registers it once its redelivery veto is installed, which needs the data engine and @objectstack/service-messaging; the boot log names the one that is missing.',
    webhook_test_member_missing:
      'Webhook test sends are not available: the registered webhooks service does not implement handleTest.',
    approvals_act_service_unregistered:
      'Approval action pages are not available: no approvals service is registered. Register @objectstack/plugin-approvals to serve them.',
    approvals_act_member_missing:
      'Approval action pages are not available: the registered approvals service does not implement handleActionPage.',
    automation_hooks_service_unregistered:
      'Inbound automation hooks are not available: no trigger-api service is registered. The inbound-hook trigger (@objectstack/trigger-api) serves this route through that service; compose it on the environment that owns the flow.',
    automation_hooks_member_missing:
      'Inbound automation hooks are not available: the registered trigger-api service does not implement handleInboundHook.',
    auth_service_unavailable: 'Auth service not available — register @objectstack/plugin-auth to enable authentication',
    i18n_service_unavailable: 'i18n service not available',
    mcp_server_unavailable: 'MCP server is not available',
    meta_layered_view_unsupported: 'Layered metadata view not supported by protocol implementation',
    meta_save_conditions_unsupported:
      'This host has no protocol saveMetaItem, so it cannot honour If-Match, If-None-Match or ?mode=draft on a save. Send the save without them, or save through a host whose protocol implements saveMetaItem.',
    meta_save_unsupported: 'Save not supported',
    meta_draft_listing_unsupported: 'Draft listing not supported',
    meta_stored_migration_unsupported: 'Stored-metadata migration not supported',
    packages_draft_publish_unsupported: 'Draft publishing not supported',
    packages_draft_discard_unsupported: 'Draft discarding not supported',
    packages_commit_history_unsupported: 'Commit history not supported',
    packages_commit_revert_unsupported: 'Commit revert not supported',
    packages_commit_rollback_unsupported: 'Commit rollback not supported',
    packages_move_in_unsupported: 'Moving loose items into a package is not supported',
    packages_duplication_unsupported: 'Package duplication not supported',
    packages_customization_ensure_unsupported: 'Customization package ensure not supported',
    automation_connector_credentials_unsupported:
      'Connector credentials are not supported by the automation service this deployment mounts — it does not implement `{{member}}`, an optional member of `IAutomationService`. Nothing was read or changed.',
    automation_connector_connections_unsupported:
      'Connector connections are not supported by the automation service this deployment mounts — it does not implement `{{member}}`, an optional member of `IAutomationService`. Nothing was read or changed.',
    automation_flow_clone_unsupported:
      'Flow clone not supported: a copy lands in a package, and this deployment has no metadata protocol that can ensure a customization package and save a flow into it.',
    automation_resume_unsupported: 'Resume not supported',
    automation_run_cancel_unsupported:
      'Cancelling a run is not supported by the automation service this deployment mounts — it does not implement `cancelRun`, an optional member of `IAutomationService`. No run was cancelled.',
    automation_run_restore_unsupported:
      'Restoring a consumed suspension is not supported by the automation service this deployment mounts — it does not implement `restoreConsumedSuspension`, an optional member of `IAutomationService`. No suspension was restored.',
    automation_screen_lookup_unsupported: 'Screen lookup not supported',
    automation_runs_list_unsupported:
      'Listing the runs of a flow is not supported by the automation service this deployment mounts — it does not implement `listRunsPage`, an optional member of `IAutomationService`. No runs were listed.',
    automation_run_reads_within_unsupported:
      'The runs of a flow cannot be served to a member of an organization by the automation service this deployment mounts — it does not implement `runReadsWithin`, an optional member of `IAutomationService`. No runs were read.',
    action_activation_ledger_unsupported:
      "This deployment's data engine does not implement the packaged-metadata activation ledger (ADR-0126 §8), so a packaged action cannot be switched off here.",
    catalog_activation_ledger_missing_on:
      "This deployment does not carry the activation ledger ({{table}}, ADR-0126 §4), so {{noun}} '{{name}}' cannot be switched on here.",
    catalog_activation_ledger_missing_off:
      "This deployment does not carry the activation ledger ({{table}}, ADR-0126 §4), so {{noun}} '{{name}}' cannot be switched off here.",
    catalog_activation_noun_position: 'position',
    catalog_activation_noun_permission: 'permission set',
    catalog_activation_noun_sharing_rule: 'declared sharing rule',
    catalog_activation_noun_webhook: 'declared webhook',
    catalog_activation_noun_queue: 'declared queue',
    catalog_activation_noun_assignment_rule: 'declared assignment rule',
    catalog_activation_noun_agent: 'agent',
    permission_set_clone_pair_unsupported:
      "Permission set '{{name}}' is shipped by read-only package '{{packageId}}', so its copy belongs in that package's paired customization package, and this deployment's metadata protocol cannot ensure one.",
    permission_set_clone_no_protocol:
      'This deployment has no metadata protocol to save the copy through, so a permission set cannot be cloned here.',
    object_default_visibility_pair_unsupported:
      "Object '{{name}}' is shipped by package '{{packageId}}', so its adjusted default visibility belongs in that package's paired customization package, and this deployment's metadata protocol cannot ensure one. Nothing was saved.",
    permission_set_adjustment_pair_unsupported:
      "Permission set '{{name}}' is shipped by package '{{packageId}}', so its adjustment belongs in that package's paired customization package, and this deployment's metadata protocol cannot ensure one. Nothing was saved.",
    security_audience_reopen_unsupported:
      "This deployment's security service does not implement re-opening a dismissed audience-binding suggestion, so the dismissal stands.",
    share_links_unconfigured: 'Sharing is not configured',
    capability_unavailable_install: 'Install {{package}} to enable',
    capability_unavailable_unshipped: "No implementation ships for the '{{slot}}' slot — register a service under it to enable",
    capability_unavailable_ui:
      'Served by the protocol service — register MetadataPlugin (@objectstack/metadata-protocol) to enable',
    capability_unavailable_ai:
      'Provided by @objectstack/service-ai in ObjectOS Cloud/Enterprise — no implementation ships in the open framework',
    capability_unavailable_search:
      "No implementation ships for the 'search' slot — a dedicated search engine (Elasticsearch/Meilisearch); register a service under it to enable. Cross-object search does not depend on it: GET {basePath}/search is served by the protocol itself, and whether it is served on this host is reported by capabilities.search — not by this slot.",
    job_run_again_not_found:
      'This background job, or this run of it, does not exist any more.',
    job_run_again_inactive:
      '“{{job}}” is switched off, or its package is. Switch it on first, then run it again.',
    job_run_again_not_loaded:
      '“{{job}}” is not loaded on the server that answered, so nothing was started. Try again; if this stays, ask a developer.',
    job_run_again_running:
      '“{{job}}” is running right now, so nothing was started. Its result will be in the job runs.',
    job_run_again_last_run_succeeded:
      'The last run of “{{job}}” succeeded, so there is nothing to run again.',
    job_run_again_never_run:
      '“{{job}}” has no finished run yet, so there is nothing to run again.',
    job_run_again_newer_run:
      '“{{job}}” has a newer run, started {{startedAt}}, so nothing was started from this one. If that run failed too, run it again from there.',
    job_run_again_already_delivered:
      '“{{job}}” has already done its work for this period, so it was not run again. Another run would send everything a second time.',
    job_run_again_unavailable:
      'The server could not check the runs of this job, or could not record a new one, so nothing was started. Try again later.',
    job_run_again_unsupported:
      'Jobs cannot be run again on this deployment: its job service does not support it.',
  },
  'zh-CN': {
    permission_denied: '您没有执行此操作的权限，如需访问请联系管理员。',
    agent_private_object:
      '此应用将这些记录标记为私有。通过浏览器登录连接的助手无法读取或修改它们，即使您本人可以。请直接在应用中处理这些记录。',
    docs_sign_in_required: '请先登录再阅读这份文档。',
    docs_permission_set_required: '只有拥有指定权限集的人才能阅读这份文档，您没有该权限集。',
    docs_capability_required: '只有拥有指定能力的人才能阅读这份文档，您没有该能力。',
    docs_permission_set_or_capability_required: '只有拥有指定权限集或能力的人才能阅读这份文档，您没有该权限集或能力。',
    record_access_denied: '您无权访问这条记录，如需访问请联系该记录的负责人或管理员。',
    record_change_not_allowed: '您无权将这条记录保存为当前填写的内容，请修改后重试，或联系管理员。',
    company_limit_one: '这个版本一个组织只能有一家公司。要增加公司，需要企业版许可。已有的公司不受影响。',
    company_limit_number: '您的许可允许一个组织有 {{allowed}} 家公司。要再增加公司，需要允许更多公司的许可。已有的公司不受影响。',
    company_limit_ended: '您的企业版许可已经到期，不能再增加公司。已有的公司不受影响。',
    company_limit_unconfirmed: '现在确认不了许可，暂时不能增加公司。已有的公司不受影响。',
    record_write_denied: '您无权修改或删除这条记录，如需修改请联系该记录的负责人或管理员。',
    approval_recall_not_submitter: '只有提交人可以撤回这条审批请求，如需撤回请联系提交人或管理员。',
    approval_delegation_not_delegator: '只有这条外出委派的本人可以修改它。如需停止，请只把失效时间改为更早的时间，或删除这条委派。',
    record_owner_change_denied: '您无权更改这条记录的负责人，如需改派请联系管理员。',
    record_owner_assign_denied: '您无权创建负责人为他人的记录，请将负责人留空或设为自己，或联系管理员。',
    record_owner_remove_denied: '您无权清除这条记录的负责人，如需更换负责人请联系管理员。',
    record_queue_change_denied: '您无权更改这条记录所在的队列，如需调整请联系管理员。',
    record_queue_assign_denied: '您无权在该队列中创建记录，请将队列留空或选择您所属的队列，或联系管理员。',
    record_company_change_denied: '您无权把这条记录转到其他公司，如需调整请联系管理员。',
    record_company_assign_denied: '您只能把记录建在自己所属的公司，或您对这类记录的权限覆盖的公司。请将公司留空或选择其他公司，或联系管理员。',
    record_company_unreached: '您只能在自己所属的公司，或您对这类记录的权限覆盖的公司之间转移记录，如需调整请联系管理员。',
    master_record_edit_denied: '您需要拥有这条记录所属{{master}}的编辑权限，如需访问请联系该{{master}}的负责人或管理员。',
    master_record_edit_denied_opaque: '您需要拥有这条记录所属上级记录的编辑权限，如需访问请联系管理员。',
    master_record_read_denied: '您需要拥有这条记录所属{{master}}的查看权限，如需访问请联系该{{master}}的负责人或管理员。',
    master_record_read_denied_opaque: '您需要拥有这条记录所属上级记录的查看权限，如需访问请联系管理员。',
    field_edit_denied: '您无权编辑{{fields}}，请撤销这些修改后重试，或联系管理员。',
    field_edit_denied_opaque: '您无权编辑所修改的部分字段，请撤销这些修改后重试，或联系管理员。',
    field_label_quoted: '「{{label}}」',
    field_label_list_separator: '、',
    cascade_delete_denied:
      '无法删除该记录：相关的{{dependentObject}}记录会一并删除，而您没有删除这些记录的权限，如需访问请联系管理员。',
    cascade_delete_denied_opaque:
      '无法删除该记录：相关记录会一并删除，而您没有删除这些记录的权限，如需访问请联系管理员。',
    delete_restricted:
      '该{{object}}正被 {{count}} 条{{dependentObject}}记录通过「{{field}}」引用，请先删除或改派这些记录。',
    delete_restricted_required:
      '该{{object}}正被 {{count}} 条{{dependentObject}}记录通过「{{field}}」引用，且该字段为必填、无法清空，请先删除或改派这些记录。',
    delete_restricted_opaque:
      '该{{object}}正被{{dependentObject}}记录通过「{{field}}」引用，请先删除或改派这些记录。',
    delete_restricted_required_opaque:
      '该{{object}}正被{{dependentObject}}记录通过「{{field}}」引用，且该字段为必填、无法清空，请先删除或改派这些记录。',
    unit_delete_primary_people_named:
      '还有 {{count}} 人以这个业务单元为主属业务单元：{{names}}。请先把他们调到其他业务单元，或者停用它而不是删除。',
    unit_delete_primary_people:
      '还有 {{count}} 人以这个业务单元为主属业务单元。请先把他们调到其他业务单元，或者停用它而不是删除。',
    unit_delete_primary_people_opaque:
      '还有人以这个业务单元为主属业务单元。请先把他们调到其他业务单元，或者停用它而不是删除。',
    delete_cleanup_refused:
      '仍有{{dependentObject}}记录关联到该记录，无法删除，请联系管理员。',
    delete_cleanup_refused_opaque:
      '仍有其他记录关联到该记录，无法删除，请联系管理员。',
    duplicate_record: '已存在相同值的记录',
    duplicate_record_field: '已存在相同{{field}}的记录',
    duplicate_record_fields: '已存在{{fields}}均相同的记录',
    record_locked: '{{object}}「{{title}}」正在审批中，已被锁定，审批完成前无法编辑',
    record_locked_unlabeled: '「{{title}}」正在审批中，已被锁定，审批完成前无法编辑',
    record_locked_untitled: '该{{object}}正在审批中，已被锁定，审批完成前无法编辑',
    record_locked_opaque: '该记录正在审批中，已被锁定，审批完成前无法编辑',
    record_closed: '{{object}}「{{title}}」在当前状态下不能修改或删除，其明细行也不能',
    record_closed_unlabeled: '「{{title}}」在当前状态下不能修改或删除，其明细行也不能',
    record_closed_untitled: '该{{object}}在当前状态下不能修改或删除，其明细行也不能',
    record_closed_opaque: '该记录在当前状态下不能修改或删除，其明细行也不能',
    record_closed_delete_blocked: '无法删除{{object}}「{{title}}」：删除它会一并删除一条因当前状态而锁定的{{blockingObject}}或其明细行',
    record_closed_delete_blocked_untitled: '无法删除该{{object}}：删除它会一并删除一条因当前状态而锁定的{{blockingObject}}或其明细行',
    record_closed_delete_blocked_opaque: '无法删除该记录：删除它会一并删除一条因当前状态而锁定的记录或其明细行',
    record_closed_unjudged: '无法确认该记录当前是否仍允许此操作，本次操作未执行。如反复出现，请联系管理员。',
    record_saved_unanswered: '该{{object}}已保存，只是无法显示保存结果。请勿重复保存，刷新后即可查看。如反复出现，请联系管理员。',
    record_saved_unanswered_opaque: '该记录已保存，只是无法显示保存结果。请勿重复保存，刷新后即可查看。如反复出现，请联系管理员。',
    record_deleted_unanswered: '该{{object}}已删除，只是无法显示删除结果，无需再次删除。如反复出现，请联系管理员。',
    record_deleted_unanswered_opaque: '该记录已删除，只是无法显示删除结果，无需再次删除。如反复出现，请联系管理员。',
    record_not_found: '该记录不存在，或您无权访问它。',
    query_field_not_readable: '当前请求按您无权查看的字段筛选、排序或分组，请去掉该条件后重试，或联系管理员。',
    aggregate_field_not_readable: '当前请求对您无权查看的字段进行汇总、计数或分组，请去掉该字段后重试，或联系管理员。',
    increment_field_not_readable: '当前请求对您无权查看的字段进行增减，如需访问请联系管理员。',
    delegation_scope_violation: '此更改超出了您被委派管理的范围，如需更改请联系管理员。',
    print_engine_unconfigured: '无法将记录打印为文件：此部署尚未设置打印，请联系管理员设置。',
    print_engine_unavailable: '暂时无法将记录打印为文件：打印引擎尚未就绪，原因已记录在服务器日志中。',
    print_timed_out: '打印超时：记录未能在允许的时间内打印为文件。',
    print_failed: '服务器出错，记录未能打印为文件。',
    print_caller_unresolved: '无法确认发起此次打印的用户。',
    action_forward_unavailable:
      "动作 '{{action}}' 是同源的 `type: 'api'` 动作，本接口会在进程内将其转发到它的 `target`（{{target}}），但此部署的 HTTP 服务器未提供进程内请求通道（IHttpServer.getRawApp）。运维人员：请运行实现了 getRawApp 的 HTTP 服务器插件；该动作不会绕过本接口执行。",
    action_forward_unavailable_host:
      "动作 '{{action}}' 是同源的 `type: 'api'` 动作，本接口会在进程内将其转发到它的 `target`（{{target}}），但传给 dispatchAction 的内核未提供进程内请求通道（IHttpServer.getRawApp）。请把提供 HTTP 接口的内核传给 dispatchAction：在多内核主机上，传入注册了 `kernel-resolver` 的内核，并带上本次调用的 `environmentId`（环境自身的内核不持有套接字）。在单内核上，请运行实现了 getRawApp 的 HTTP 服务器插件。该动作不会绕过本接口执行。",
    action_forward_target_unnamed: '端点',
    own_door_service_unregistered: '{{door}}不可用：此内核上未注册 {{slot}} 服务。该服务由 {{producer}} 注册。',
    own_door_member_missing: '{{door}}不可用：已注册的 {{slot}} 服务未实现 {{member}}。',
    own_door_print: '打印接口',
    own_door_personal_view_delete: '个人视图删除接口',
    own_door_attachment_mutate: '附件接口',
    own_door_task_note_delete: '任务和备忘删除接口',
    own_door_calendar_feed: '日历订阅接口',
    own_door_service_unregistered_plural: '{{door}}不可用：此内核上未注册 {{slot}} 服务。该服务由 {{producer}} 注册。',
    own_door_member_missing_plural: '{{door}}不可用：已注册的 {{slot}} 服务未实现 {{member}}。',
    comment_doors_service_unregistered:
      '评论接口不可用：未注册 comments 服务。该服务由 @objectstack/plugin-audit 注册；请在此内核上组合 AuditPlugin。',
    comment_doors_member_missing: '评论接口不可用：已注册的 comments 服务未实现 handleCommentDoor。',
    webhook_redeliver_service_unregistered:
      'Webhook 重新投递不可用：未注册 webhooks 服务。@objectstack/plugin-webhooks 在安装其重新投递否决器后注册该服务，这需要数据引擎和 @objectstack/service-messaging；启动日志会指出缺少的是哪一个。',
    webhook_redeliver_member_missing: 'Webhook 重新投递不可用：已注册的 webhooks 服务未实现 handleRedeliver。',
    webhook_test_service_unregistered:
      'Webhook 测试发送不可用：未注册 webhooks 服务。@objectstack/plugin-webhooks 在安装其重新投递否决器后注册该服务，这需要数据引擎和 @objectstack/service-messaging；启动日志会指出缺少的是哪一个。',
    webhook_test_member_missing: 'Webhook 测试发送不可用：已注册的 webhooks 服务未实现 handleTest。',
    approvals_act_service_unregistered:
      '审批操作页不可用：未注册 approvals 服务。请注册 @objectstack/plugin-approvals 来提供这些页面。',
    approvals_act_member_missing: '审批操作页不可用：已注册的 approvals 服务未实现 handleActionPage。',
    automation_hooks_service_unregistered:
      '入站自动化钩子不可用：未注册 trigger-api 服务。入站钩子触发器（@objectstack/trigger-api）通过该服务提供此路由；请在拥有该流程的环境上组合它。',
    automation_hooks_member_missing: '入站自动化钩子不可用：已注册的 trigger-api 服务未实现 handleInboundHook。',
    auth_service_unavailable: '认证服务不可用：请注册 @objectstack/plugin-auth 以启用认证。',
    i18n_service_unavailable: 'i18n 服务不可用。',
    mcp_server_unavailable: 'MCP 服务器不可用。',
    meta_layered_view_unsupported: '不支持分层元数据视图：当前的协议实现未提供该功能。',
    meta_save_conditions_unsupported:
      '此主机的协议未提供 saveMetaItem，因此保存时无法遵循 If-Match、If-None-Match 或 ?mode=draft。请去掉这些条件后再保存，或通过协议实现了 saveMetaItem 的主机保存。',
    meta_save_unsupported: '不支持保存。',
    meta_draft_listing_unsupported: '不支持列出草稿。',
    meta_stored_migration_unsupported: '不支持迁移已存储的元数据。',
    packages_draft_publish_unsupported: '不支持发布草稿。',
    packages_draft_discard_unsupported: '不支持丢弃草稿。',
    packages_commit_history_unsupported: '不支持查看提交历史。',
    packages_commit_revert_unsupported: '不支持撤销提交。',
    packages_commit_rollback_unsupported: '不支持回滚到某次提交。',
    packages_move_in_unsupported: '不支持把散落项移入软件包。',
    packages_duplication_unsupported: '不支持复制软件包。',
    packages_customization_ensure_unsupported: '不支持确保定制包存在。',
    automation_connector_credentials_unsupported:
      '此部署挂载的自动化服务不支持连接器凭据：它未实现 `IAutomationService` 的可选成员 `{{member}}`。未读取或更改任何内容。',
    automation_connector_connections_unsupported:
      '此部署挂载的自动化服务不支持连接器连接：它未实现 `IAutomationService` 的可选成员 `{{member}}`。未读取或更改任何内容。',
    automation_flow_clone_unsupported: '不支持复制流程：副本要存入一个软件包，而此部署没有能够确保定制包存在并将流程保存进去的元数据协议。',
    automation_resume_unsupported: '不支持恢复运行。',
    automation_run_cancel_unsupported: '此部署挂载的自动化服务不支持取消运行：它未实现 `IAutomationService` 的可选成员 `cancelRun`。没有取消任何运行。',
    automation_run_restore_unsupported:
      '此部署挂载的自动化服务不支持恢复已消费的挂起：它未实现 `IAutomationService` 的可选成员 `restoreConsumedSuspension`。没有恢复任何挂起。',
    automation_screen_lookup_unsupported: '不支持查询屏幕。',
    automation_runs_list_unsupported: '此部署挂载的自动化服务不支持列出流程的运行：它未实现 `IAutomationService` 的可选成员 `listRunsPage`。没有列出任何运行。',
    automation_run_reads_within_unsupported:
      '此部署挂载的自动化服务无法向组织成员提供流程的运行：它未实现 `IAutomationService` 的可选成员 `runReadsWithin`。没有读取任何运行。',
    action_activation_ledger_unsupported: '此部署的数据引擎未实现软件包元数据的启用台账（ADR-0126 §8），因此无法在这里停用软件包中的动作。',
    catalog_activation_ledger_missing_on: "此部署没有启用台账（{{table}}，ADR-0126 §4），因此无法在这里启用{{noun}} '{{name}}'。",
    catalog_activation_ledger_missing_off: "此部署没有启用台账（{{table}}，ADR-0126 §4），因此无法在这里停用{{noun}} '{{name}}'。",
    catalog_activation_noun_position: '岗位',
    catalog_activation_noun_permission: '权限集',
    catalog_activation_noun_sharing_rule: '声明的共享规则',
    catalog_activation_noun_webhook: '声明的 webhook',
    catalog_activation_noun_queue: '声明的队列',
    catalog_activation_noun_assignment_rule: '声明的分配规则',
    catalog_activation_noun_agent: '智能体',
    permission_set_clone_pair_unsupported:
      "权限集 '{{name}}' 由只读软件包 '{{packageId}}' 提供，因此它的副本应存入该软件包配对的定制包，而此部署的元数据协议无法确保该定制包存在。",
    permission_set_clone_no_protocol: '此部署没有可用于保存副本的元数据协议，因此无法在这里复制权限集。',
    object_default_visibility_pair_unsupported:
      "对象 '{{name}}' 由软件包 '{{packageId}}' 提供，因此调整后的默认可见范围应存入该软件包配对的定制包，而此部署的元数据协议无法确保该定制包存在。未保存任何内容。",
    permission_set_adjustment_pair_unsupported:
      "权限集 '{{name}}' 由软件包 '{{packageId}}' 提供，因此对它的调整应存入该软件包配对的定制包，而此部署的元数据协议无法确保该定制包存在。未保存任何内容。",
    security_audience_reopen_unsupported: '此部署的安全服务未实现重新打开已忽略的受众绑定建议，因此该忽略保持有效。',
    share_links_unconfigured: '未配置共享。',
    capability_unavailable_install: '安装 {{package}} 即可启用。',
    capability_unavailable_unshipped: "'{{slot}}' 槽位没有随附的实现：在该槽位下注册一个服务即可启用。",
    capability_unavailable_ui: '由协议服务提供：注册 MetadataPlugin（@objectstack/metadata-protocol）即可启用。',
    capability_unavailable_ai: '由 ObjectOS Cloud/Enterprise 中的 @objectstack/service-ai 提供，开源框架没有随附的实现。',
    capability_unavailable_search:
      "'search' 槽位没有随附的实现：它对应专用搜索引擎（Elasticsearch/Meilisearch），在该槽位下注册一个服务即可启用。跨对象搜索不依赖它：GET {basePath}/search 由协议本身提供，本主机是否提供它由 capabilities.search 报告，而不是由这个槽位报告。",
    job_run_again_not_found:
      '该后台任务或这次执行已不存在。',
    job_run_again_inactive:
      '“{{job}}”已停用，或其所属软件包已停用。请先启用，再重新运行。',
    job_run_again_not_loaded:
      '当前响应的服务器没有加载“{{job}}”，因此没有启动。请重试；如仍如此，请联系开发人员。',
    job_run_again_running:
      '“{{job}}”正在运行，因此没有再次启动。结果会显示在任务执行列表中。',
    job_run_again_last_run_succeeded:
      '“{{job}}”最近一次执行已成功，无需重新运行。',
    job_run_again_never_run:
      '“{{job}}”还没有已结束的执行，无需重新运行。',
    job_run_again_newer_run:
      '“{{job}}”已有更新的执行，开始于 {{startedAt}}，因此没有从这次执行重新运行。如果那次也失败了，请从那次执行重新运行。',
    job_run_again_already_delivered:
      '“{{job}}”已完成本周期的工作，因此没有重新运行。再运行一次会把所有内容重复发送。',
    job_run_again_unavailable:
      '服务器无法查询该任务的执行记录，或无法记录新的执行，因此没有启动。请稍后重试。',
    job_run_again_unsupported:
      '此部署不能重新运行任务：其任务服务不支持此操作。',
  },
  'ja-JP': {
    permission_denied: 'この操作を実行する権限がありません。アクセスが必要な場合は管理者にお問い合わせください。',
    agent_private_object:
      'このアプリでは、これらのレコードは非公開に設定されています。ブラウザーのサインインで接続したアシスタントは、ご本人に権限があっても、読み取りも変更もできません。これらのレコードはアプリで直接操作してください。',
    docs_sign_in_required: 'このドキュメントを読むにはサインインしてください。',
    docs_permission_set_required:
      'このドキュメントを読めるのは、指定された権限セットを持つ人のみです。その権限セットが付与されていません。',
    docs_capability_required:
      'このドキュメントを読めるのは、指定されたケイパビリティを持つ人のみです。そのケイパビリティが付与されていません。',
    docs_permission_set_or_capability_required:
      'このドキュメントを読めるのは、指定された権限セットまたはケイパビリティを持つ人のみです。そのどちらも付与されていません。',
    record_access_denied:
      'このレコードにアクセスする権限がありません。アクセスが必要な場合は、レコードの担当者または管理者にお問い合わせください。',
    record_change_not_allowed:
      '入力された内容ではこのレコードを保存できません。内容を変更して再試行するか、管理者にお問い合わせください。',
    company_limit_one:
      'このエディションでは、1 つの組織に登録できる会社は 1 社です。会社を追加するには Enterprise ライセンスが必要です。既存の会社には影響しません。',
    company_limit_number:
      'お使いのライセンスで 1 つの組織に登録できる会社は {{allowed}} 社です。会社をさらに追加するには、より多くの会社を登録できるライセンスが必要です。既存の会社には影響しません。',
    company_limit_ended:
      'Enterprise ライセンスの有効期限が切れているため、会社を追加できません。既存の会社には影響しません。',
    company_limit_unconfirmed:
      'ライセンスを確認できないため、現在は会社を追加できません。既存の会社には影響しません。',
    record_write_denied:
      'このレコードを変更または削除する権限がありません。変更が必要な場合は、レコードの担当者または管理者にお問い合わせください。',
    approval_recall_not_submitter:
      'この承認申請を取り下げられるのは申請者本人のみです。取り下げが必要な場合は、申請者または管理者にお問い合わせください。',
    approval_delegation_not_delegator:
      'この不在時の委任を変更できるのは、委任した本人のみです。停止するには、終了日時だけを早い日時に変更するか、この委任を削除してください。',
    record_owner_change_denied:
      'このレコードの所有者を変更する権限がありません。再割り当てが必要な場合は管理者にお問い合わせください。',
    record_owner_assign_denied:
      '他のユーザーが所有するレコードを作成する権限がありません。所有者を空欄にするか自分に設定するか、管理者にお問い合わせください。',
    record_owner_remove_denied:
      'このレコードの所有者を削除する権限がありません。所有者の変更が必要な場合は管理者にお問い合わせください。',
    record_queue_change_denied:
      'このレコードのキューを変更する権限がありません。移動が必要な場合は管理者にお問い合わせください。',
    record_queue_assign_denied:
      '指定したキューにレコードを作成する権限がありません。キューを空欄にするか自分が所属するキューを選択するか、管理者にお問い合わせください。',
    record_company_change_denied:
      'このレコードを別の会社に移す権限がありません。移動が必要な場合は管理者にお問い合わせください。',
    record_company_assign_denied:
      'レコードを作成できるのは、自分が所属する会社、またはこの種類のレコードに対する自分の権限が及ぶ会社だけです。会社を空欄にするか別の会社を選択するか、管理者にお問い合わせください。',
    record_company_unreached:
      'レコードを移せるのは、自分が所属する会社、またはこの種類のレコードに対する自分の権限が及ぶ会社の間だけです。移動が必要な場合は管理者にお問い合わせください。',
    master_record_edit_denied:
      'このレコードが属する{{master}}の編集権限が必要です。アクセスが必要な場合は、その{{master}}の担当者または管理者にお問い合わせください。',
    master_record_edit_denied_opaque:
      'このレコードが属する親レコードの編集権限が必要です。アクセスが必要な場合は管理者にお問い合わせください。',
    master_record_read_denied:
      'このレコードが属する{{master}}の参照権限が必要です。アクセスが必要な場合は、その{{master}}の担当者または管理者にお問い合わせください。',
    master_record_read_denied_opaque:
      'このレコードが属する親レコードの参照権限が必要です。アクセスが必要な場合は管理者にお問い合わせください。',
    field_edit_denied:
      '{{fields}}を編集する権限がありません。その変更を取り消して再試行するか、管理者にお問い合わせください。',
    field_edit_denied_opaque:
      '変更した項目の一部を編集する権限がありません。その変更を取り消して再試行するか、管理者にお問い合わせください。',
    field_label_quoted: '「{{label}}」',
    field_label_list_separator: '、',
    cascade_delete_denied:
      'このレコードは削除できません。関連する{{dependentObject}}レコードも一緒に削除されますが、それらを削除する権限がありません。アクセスが必要な場合は管理者にお問い合わせください。',
    cascade_delete_denied_opaque:
      'このレコードは削除できません。関連するレコードも一緒に削除されますが、それらを削除する権限がありません。アクセスが必要な場合は管理者にお問い合わせください。',
    delete_restricted:
      'この{{object}}は {{count}} 件の{{dependentObject}}レコードから「{{field}}」で参照されています。先にそれらを削除するか、参照先を変更してください。',
    delete_restricted_required:
      'この{{object}}は {{count}} 件の{{dependentObject}}レコードから「{{field}}」で参照されています。この項目は必須のため空にできません。先にそれらを削除するか、参照先を変更してください。',
    delete_restricted_opaque:
      'この{{object}}は{{dependentObject}}レコードから「{{field}}」で参照されています。先にそれらを削除するか、参照先を変更してください。',
    delete_restricted_required_opaque:
      'この{{object}}は{{dependentObject}}レコードから「{{field}}」で参照されています。この項目は必須のため空にできません。先にそれらを削除するか、参照先を変更してください。',
    unit_delete_primary_people_named:
      'このビジネスユニットは、まだ {{count}} 人のユーザーの主所属ビジネスユニットです：{{names}}。先に別のビジネスユニットへ移すか、削除せずに無効にしてください。',
    unit_delete_primary_people:
      'このビジネスユニットは、まだ {{count}} 人のユーザーの主所属ビジネスユニットです。先に別のビジネスユニットへ移すか、削除せずに無効にしてください。',
    unit_delete_primary_people_opaque:
      'このビジネスユニットを主所属ビジネスユニットとするユーザーがまだいます。先に別のビジネスユニットへ移すか、削除せずに無効にしてください。',
    delete_cleanup_refused:
      '{{dependentObject}}レコードがこのレコードに依存しているため、削除できません。管理者にお問い合わせください。',
    delete_cleanup_refused_opaque:
      '他のレコードがこのレコードに依存しているため、削除できません。管理者にお問い合わせください。',
    duplicate_record: '同じ値のレコードがすでに存在します',
    duplicate_record_field: '同じ{{field}}のレコードがすでに存在します',
    duplicate_record_fields: '{{fields}}がすべて同じレコードがすでに存在します',
    record_locked: '{{object}}「{{title}}」は承認処理中のためロックされています。承認が完了するまで編集できません',
    record_locked_unlabeled: '「{{title}}」は承認処理中のためロックされています。承認が完了するまで編集できません',
    record_locked_untitled: 'この{{object}}は承認処理中のためロックされています。承認が完了するまで編集できません',
    record_locked_opaque: 'このレコードは承認処理中のためロックされています。承認が完了するまで編集できません',
    record_closed: '{{object}}「{{title}}」は現在のステータスでは変更も削除もできません。明細も同様です',
    record_closed_unlabeled: '「{{title}}」は現在のステータスでは変更も削除もできません。明細も同様です',
    record_closed_untitled: 'この{{object}}は現在のステータスでは変更も削除もできません。明細も同様です',
    record_closed_opaque: 'このレコードは現在のステータスでは変更も削除もできません。明細も同様です',
    record_closed_delete_blocked: '{{object}}「{{title}}」は削除できません。削除すると、現在のステータスによりロックされている{{blockingObject}}またはその明細も削除されます',
    record_closed_delete_blocked_untitled: 'この{{object}}は削除できません。削除すると、現在のステータスによりロックされている{{blockingObject}}またはその明細も削除されます',
    record_closed_delete_blocked_opaque: 'このレコードは削除できません。削除すると、現在のステータスによりロックされているレコードまたはその明細も削除されます',
    record_closed_unjudged:
      'このレコードに対してこの操作がまだ許可されているか確認できなかったため、何も実行されませんでした。繰り返し発生する場合は管理者にお問い合わせください。',
    record_saved_unanswered:
      'この{{object}}は保存されましたが、結果を表示できませんでした。もう一度保存せず、再読み込みして確認してください。繰り返し発生する場合は管理者にお問い合わせください。',
    record_saved_unanswered_opaque:
      'このレコードは保存されましたが、結果を表示できませんでした。もう一度保存せず、再読み込みして確認してください。繰り返し発生する場合は管理者にお問い合わせください。',
    record_deleted_unanswered:
      'この{{object}}は削除されましたが、結果を表示できませんでした。もう一度削除する必要はありません。繰り返し発生する場合は管理者にお問い合わせください。',
    record_deleted_unanswered_opaque:
      'このレコードは削除されましたが、結果を表示できませんでした。もう一度削除する必要はありません。繰り返し発生する場合は管理者にお問い合わせください。',
    record_not_found: 'このレコードは存在しないか、アクセスする権限がありません。',
    query_field_not_readable:
      'この要求は、閲覧権限のない項目で絞り込み、並べ替え、またはグループ化しています。その条件を削除して再試行するか、アクセスが必要な場合は管理者にお問い合わせください。',
    aggregate_field_not_readable:
      'この要求は、閲覧権限のない項目を集計、カウント、またはグループ化しています。その項目を削除して再試行するか、アクセスが必要な場合は管理者にお問い合わせください。',
    increment_field_not_readable:
      'この要求は、閲覧権限のない項目の数値を増減しています。アクセスが必要な場合は管理者にお問い合わせください。',
    delegation_scope_violation:
      'この変更は、管理を委任された範囲を超えています。変更が必要な場合は管理者にお問い合わせください。',
    print_engine_unconfigured:
      'このデプロイでは印刷が設定されていないため、レコードをファイルに印刷できません。管理者に設定を依頼してください。',
    print_engine_unavailable:
      '印刷エンジンの準備ができていないため、現在レコードをファイルに印刷できません。原因はサーバーログに記録されています。',
    print_timed_out: '制限時間内にレコードをファイルに印刷できませんでした。',
    print_failed: 'サーバーでエラーが発生したため、レコードをファイルに印刷できませんでした。',
    print_caller_unresolved: 'この印刷を要求したユーザーを特定できませんでした。',
    action_forward_unavailable:
      "アクション '{{action}}' は同一オリジンの `type: 'api'` アクションで、このエンドポイントはその `target`（{{target}}）へプロセス内で転送しますが、このデプロイメントの HTTP サーバーはプロセス内リクエスト経路（IHttpServer.getRawApp）を提供していません。運用担当者：getRawApp を実装した HTTP サーバープラグインを実行してください。アクションがこのエンドポイントを迂回して実行されることはありません。",
    action_forward_unavailable_host:
      "アクション '{{action}}' は同一オリジンの `type: 'api'` アクションで、このエンドポイントはその `target`（{{target}}）へプロセス内で転送しますが、dispatchAction に渡されたカーネルはプロセス内リクエスト経路（IHttpServer.getRawApp）を提供していません。HTTP エンドポイントを提供しているカーネルを dispatchAction に渡してください。マルチカーネルのホストでは、`kernel-resolver` を登録しているカーネルを呼び出しの `environmentId` とともに渡します（環境自身のカーネルはソケットを持ちません）。単一カーネルでは、getRawApp を実装した HTTP サーバープラグインを実行してください。アクションがこのエンドポイントを迂回して実行されることはありません。",
    action_forward_target_unnamed: 'エンドポイント',
    own_door_service_unregistered:
      '{{door}}は利用できません。このカーネルには {{slot}} サービスが登録されていません。このサービスは {{producer}} が登録します。',
    own_door_member_missing: '{{door}}は利用できません。登録されている {{slot}} サービスは {{member}} を実装していません。',
    own_door_print: '印刷エンドポイント',
    own_door_personal_view_delete: '個人ビュー削除エンドポイント',
    own_door_attachment_mutate: '添付ファイルのエンドポイント',
    own_door_task_note_delete: 'タスクとメモの削除エンドポイント',
    own_door_calendar_feed: 'カレンダー購読エンドポイント',
    own_door_service_unregistered_plural:
      '{{door}}は利用できません。このカーネルには {{slot}} サービスが登録されていません。このサービスは {{producer}} が登録します。',
    own_door_member_missing_plural: '{{door}}は利用できません。登録されている {{slot}} サービスは {{member}} を実装していません。',
    comment_doors_service_unregistered:
      'コメントエンドポイントは利用できません。comments サービスが登録されていません。このサービスは @objectstack/plugin-audit が登録します。このカーネルに AuditPlugin を組み込んでください。',
    comment_doors_member_missing:
      'コメントエンドポイントは利用できません。登録されている comments サービスは handleCommentDoor を実装していません。',
    webhook_redeliver_service_unregistered:
      'Webhook の再配信は利用できません。webhooks サービスが登録されていません。@objectstack/plugin-webhooks は再配信の拒否フックがインストールされると登録します。それにはデータエンジンと @objectstack/service-messaging が必要です。不足しているものは起動ログに示されます。',
    webhook_redeliver_member_missing:
      'Webhook の再配信は利用できません。登録されている webhooks サービスは handleRedeliver を実装していません。',
    webhook_test_service_unregistered:
      'Webhook のテスト送信は利用できません。webhooks サービスが登録されていません。@objectstack/plugin-webhooks は再配信の拒否フックをインストールした後にこのサービスを登録します。これにはデータエンジンと @objectstack/service-messaging が必要です。不足しているものは起動ログに示されます。',
    webhook_test_member_missing:
      'Webhook のテスト送信は利用できません。登録されている webhooks サービスは handleTest を実装していません。',
    approvals_act_service_unregistered:
      '承認アクションページは利用できません。approvals サービスが登録されていません。これらのページを提供するには @objectstack/plugin-approvals を登録してください。',
    approvals_act_member_missing:
      '承認アクションページは利用できません。登録されている approvals サービスは handleActionPage を実装していません。',
    automation_hooks_service_unregistered:
      '受信自動化フックは利用できません。trigger-api サービスが登録されていません。受信フックトリガー（@objectstack/trigger-api）がこのサービスを通じてこのルートを提供します。フローを所有する環境に組み込んでください。',
    automation_hooks_member_missing:
      '受信自動化フックは利用できません。登録されている trigger-api サービスは handleInboundHook を実装していません。',
    auth_service_unavailable: '認証サービスは利用できません。認証を有効にするには @objectstack/plugin-auth を登録してください。',
    i18n_service_unavailable: 'i18n サービスは利用できません。',
    mcp_server_unavailable: 'MCP サーバーは利用できません。',
    meta_layered_view_unsupported: 'レイヤー化されたメタデータビューはサポートされていません。プロトコル実装がこの機能を提供していません。',
    meta_save_conditions_unsupported:
      'このホストのプロトコルには saveMetaItem がないため、保存時に If-Match、If-None-Match、?mode=draft を適用できません。これらを付けずに保存するか、プロトコルが saveMetaItem を実装しているホストを通じて保存してください。',
    meta_save_unsupported: '保存はサポートされていません。',
    meta_draft_listing_unsupported: '下書きの一覧表示はサポートされていません。',
    meta_stored_migration_unsupported: '保存済みメタデータの移行はサポートされていません。',
    packages_draft_publish_unsupported: '下書きの公開はサポートされていません。',
    packages_draft_discard_unsupported: '下書きの破棄はサポートされていません。',
    packages_commit_history_unsupported: 'コミット履歴はサポートされていません。',
    packages_commit_revert_unsupported: 'コミットの取り消しはサポートされていません。',
    packages_commit_rollback_unsupported: 'コミットへのロールバックはサポートされていません。',
    packages_move_in_unsupported: '未所属のメタデータをパッケージへ移動する操作はサポートされていません。',
    packages_duplication_unsupported: 'パッケージの複製はサポートされていません。',
    packages_customization_ensure_unsupported: 'カスタマイズパッケージの確保はサポートされていません。',
    automation_connector_credentials_unsupported:
      'このデプロイメントに組み込まれた自動化サービスはコネクタ資格情報をサポートしていません。`IAutomationService` の任意メンバー `{{member}}` を実装していません。何も読み取り・変更されていません。',
    automation_connector_connections_unsupported:
      'このデプロイメントに組み込まれた自動化サービスはコネクタ接続をサポートしていません。`IAutomationService` の任意メンバー `{{member}}` を実装していません。何も読み取り・変更されていません。',
    automation_flow_clone_unsupported:
      'フローの複製はサポートされていません。コピーはパッケージに保存されますが、このデプロイメントにはカスタマイズパッケージを確保してフローを保存できるメタデータプロトコルがありません。',
    automation_resume_unsupported: '再開はサポートされていません。',
    automation_run_cancel_unsupported:
      'このデプロイメントに組み込まれた自動化サービスは実行のキャンセルをサポートしていません。`IAutomationService` の任意メンバー `cancelRun` を実装していません。実行はキャンセルされていません。',
    automation_run_restore_unsupported:
      'このデプロイメントに組み込まれた自動化サービスは消費済みの一時停止の復元をサポートしていません。`IAutomationService` の任意メンバー `restoreConsumedSuspension` を実装していません。一時停止は復元されていません。',
    automation_screen_lookup_unsupported: '画面の参照はサポートされていません。',
    automation_runs_list_unsupported:
      'このデプロイメントに組み込まれた自動化サービスはフローの実行一覧をサポートしていません。`IAutomationService` の任意メンバー `listRunsPage` を実装していません。実行は一覧表示されていません。',
    automation_run_reads_within_unsupported:
      'このデプロイメントに組み込まれた自動化サービスは組織のメンバーにフローの実行を提供できません。`IAutomationService` の任意メンバー `runReadsWithin` を実装していません。実行は読み取られていません。',
    action_activation_ledger_unsupported:
      'このデプロイメントのデータエンジンはパッケージ化されたメタデータの有効化台帳（ADR-0126 §8）を実装していないため、ここではパッケージ化されたアクションを無効にできません。',
    catalog_activation_ledger_missing_on:
      "このデプロイメントには有効化台帳（{{table}}、ADR-0126 §4）がないため、ここでは{{noun}} '{{name}}' を有効にできません。",
    catalog_activation_ledger_missing_off:
      "このデプロイメントには有効化台帳（{{table}}、ADR-0126 §4）がないため、ここでは{{noun}} '{{name}}' を無効にできません。",
    catalog_activation_noun_position: '役職',
    catalog_activation_noun_permission: '権限セット',
    catalog_activation_noun_sharing_rule: '宣言された共有ルール',
    catalog_activation_noun_webhook: '宣言された Webhook',
    catalog_activation_noun_queue: '宣言されたキュー',
    catalog_activation_noun_assignment_rule: '宣言された割り当てルール',
    catalog_activation_noun_agent: 'エージェント',
    permission_set_clone_pair_unsupported:
      "権限セット '{{name}}' は読み取り専用パッケージ '{{packageId}}' が提供しているため、そのコピーはこのパッケージと対になるカスタマイズパッケージに属しますが、このデプロイメントのメタデータプロトコルはそれを確保できません。",
    permission_set_clone_no_protocol: 'このデプロイメントにはコピーを保存するためのメタデータプロトコルがないため、ここでは権限セットを複製できません。',
    object_default_visibility_pair_unsupported:
      "オブジェクト '{{name}}' はパッケージ '{{packageId}}' が提供しているため、調整した既定の可視範囲はこのパッケージと対になるカスタマイズパッケージに属しますが、このデプロイメントのメタデータプロトコルはそれを確保できません。何も保存されていません。",
    permission_set_adjustment_pair_unsupported:
      "権限セット '{{name}}' はパッケージ '{{packageId}}' が提供しているため、その調整はこのパッケージと対になるカスタマイズパッケージに属しますが、このデプロイメントのメタデータプロトコルはそれを確保できません。何も保存されていません。",
    security_audience_reopen_unsupported: 'このデプロイメントのセキュリティサービスは却下された対象者バインドの提案を再度開く機能を実装していないため、却下はそのまま有効です。',
    share_links_unconfigured: '共有が構成されていません。',
    capability_unavailable_install: '有効にするには {{package}} をインストールしてください。',
    capability_unavailable_unshipped:
      "'{{slot}}' スロットには同梱の実装がありません。有効にするには、このスロットにサービスを登録してください。",
    capability_unavailable_ui:
      'プロトコルサービスが提供します。有効にするには MetadataPlugin（@objectstack/metadata-protocol）を登録してください。',
    capability_unavailable_ai:
      'ObjectOS Cloud/Enterprise の @objectstack/service-ai が提供します。オープンフレームワークには実装が同梱されていません。',
    capability_unavailable_search:
      "'search' スロットには同梱の実装がありません。これは専用の検索エンジン（Elasticsearch/Meilisearch）用のスロットで、有効にするにはこのスロットにサービスを登録してください。オブジェクト横断検索はこれに依存しません。GET {basePath}/search はプロトコル自体が提供し、このホストで提供されているかどうかはこのスロットではなく capabilities.search が報告します。",
    job_run_again_not_found:
      'このバックグラウンドジョブ、またはこの実行は、すでに存在しません。',
    job_run_again_inactive:
      '「{{job}}」またはそのパッケージは無効です。有効にしてから再実行してください。',
    job_run_again_not_loaded:
      '応答したサーバーには「{{job}}」が読み込まれていないため、何も開始していません。もう一度お試しください。解消しない場合は開発者に連絡してください。',
    job_run_again_running:
      '「{{job}}」は現在実行中のため、何も開始していません。結果はジョブ実行の一覧に表示されます。',
    job_run_again_last_run_succeeded:
      '「{{job}}」の前回の実行は成功しているため、再実行は不要です。',
    job_run_again_never_run:
      '「{{job}}」にはまだ完了した実行がないため、再実行するものがありません。',
    job_run_again_newer_run:
      '「{{job}}」には {{startedAt}} に開始した新しい実行があるため、この実行からは何も開始していません。その実行も失敗している場合は、そちらから再実行してください。',
    job_run_again_already_delivered:
      '「{{job}}」はこの期間の処理をすでに完了しているため、再実行しませんでした。もう一度実行すると、すべてが重複して送信されます。',
    job_run_again_unavailable:
      'サーバーがこのジョブの実行履歴を確認できないか、新しい実行を記録できないため、何も開始していません。しばらくしてからもう一度お試しください。',
    job_run_again_unsupported:
      'このデプロイメントではジョブを再実行できません。ジョブサービスが対応していません。',
  },
  'es-ES': {
    permission_denied:
      'No tiene permiso para realizar esta acción. Póngase en contacto con su administrador si necesita acceso.',
    agent_private_object:
      'Esta aplicación marca estos registros como privados. Un asistente conectado mediante un inicio de sesión en el navegador no puede leerlos ni modificarlos, aunque la persona sí pueda. Use la propia aplicación para estos registros.',
    docs_sign_in_required: 'Inicie sesión para leer esta documentación.',
    docs_permission_set_required:
      'Solo pueden leer esta documentación quienes tienen un conjunto de permisos determinado, y usted no lo tiene.',
    docs_capability_required:
      'Solo pueden leer esta documentación quienes tienen una capacidad determinada, y usted no la tiene.',
    docs_permission_set_or_capability_required:
      'Solo pueden leer esta documentación quienes tienen un conjunto de permisos o una capacidad determinados, y usted no tiene ninguno de los dos.',
    record_access_denied:
      'No tiene acceso a este registro. Póngase en contacto con la persona responsable del registro o con su administrador si necesita acceso.',
    record_change_not_allowed:
      'No puede guardar este registro con los valores que ha introducido. Modifíquelos e inténtelo de nuevo o póngase en contacto con su administrador si necesita acceso.',
    company_limit_one:
      'Esta edición permite una empresa en cada organización. Para añadir otra se necesita una licencia Enterprise. Las empresas existentes no se ven afectadas.',
    company_limit_number:
      'Su licencia permite {{allowed}} empresas en cada organización. Para añadir otra se necesita una licencia que permita más. Las empresas existentes no se ven afectadas.',
    company_limit_ended:
      'Su licencia Enterprise ha caducado, por lo que no se pueden añadir empresas. Las empresas existentes no se ven afectadas.',
    company_limit_unconfirmed:
      'No se ha podido confirmar la licencia, por lo que ahora no se pueden añadir empresas. Las empresas existentes no se ven afectadas.',
    record_write_denied:
      'No tiene acceso para modificar o eliminar este registro. Póngase en contacto con la persona responsable del registro o con su administrador si necesita hacer cambios.',
    approval_recall_not_submitter:
      'Solo la persona que envió esta solicitud de aprobación puede retirarla. Póngase en contacto con el remitente o con su administrador si es necesario retirarla.',
    approval_delegation_not_delegator:
      'Solo la persona a la que pertenece esta delegación por ausencia puede modificarla. Para detenerla, establezca una fecha de fin anterior sin cambiar nada más, o elimínela.',
    record_owner_change_denied:
      'No tiene permiso para cambiar el propietario de este registro. Póngase en contacto con su administrador si es necesario reasignarlo.',
    record_owner_assign_denied:
      'No tiene permiso para crear un registro cuyo propietario sea otra persona. Deje el propietario vacío o asígnese a sí mismo, o póngase en contacto con su administrador.',
    record_owner_remove_denied:
      'No tiene permiso para quitar el propietario de este registro. Póngase en contacto con su administrador si necesita otro propietario.',
    record_queue_change_denied:
      'No tiene permiso para cambiar la cola en la que está este registro. Póngase en contacto con su administrador si es necesario moverlo.',
    record_queue_assign_denied:
      'No tiene permiso para crear un registro en esa cola. Deje la cola vacía o elija una cola a la que pertenezca, o póngase en contacto con su administrador.',
    record_company_change_denied:
      'No tiene permiso para mover este registro a otra empresa. Póngase en contacto con su administrador si es necesario moverlo.',
    record_company_assign_denied:
      'Solo puede crear un registro en una empresa a la que pertenezca o en una que abarquen sus permisos para este tipo de registro. Deje la empresa vacía o elija otra, o póngase en contacto con su administrador.',
    record_company_unreached:
      'Solo puede mover un registro entre empresas a las que pertenezca o que abarquen sus permisos para este tipo de registro. Póngase en contacto con su administrador si es necesario moverlo.',
    master_record_edit_denied:
      'Necesita acceso de edición al registro de {{master}} al que pertenece este registro. Póngase en contacto con la persona responsable de ese registro de {{master}} o con su administrador si necesita acceso.',
    master_record_edit_denied_opaque:
      'Necesita acceso de edición al registro principal al que pertenece este registro. Póngase en contacto con su administrador si necesita acceso.',
    master_record_read_denied:
      'Necesita acceso de lectura al registro de {{master}} al que pertenece este registro. Póngase en contacto con la persona responsable de ese registro de {{master}} o con su administrador si necesita acceso.',
    master_record_read_denied_opaque:
      'Necesita acceso de lectura al registro principal al que pertenece este registro. Póngase en contacto con su administrador si necesita acceso.',
    field_edit_denied:
      'No tiene permiso para editar {{fields}}. Deshaga esos cambios e inténtelo de nuevo, o póngase en contacto con su administrador si necesita acceso.',
    field_edit_denied_opaque:
      'No tiene permiso para editar uno o varios de los campos que ha modificado. Deshaga esos cambios e inténtelo de nuevo, o póngase en contacto con su administrador si necesita acceso.',
    field_label_quoted: '«{{label}}»',
    field_label_list_separator: ', ',
    cascade_delete_denied:
      'No se puede eliminar este registro porque también se eliminarían sus registros relacionados de {{dependentObject}} y usted no tiene permiso para eliminarlos. Póngase en contacto con su administrador si necesita acceso.',
    cascade_delete_denied_opaque:
      'No se puede eliminar este registro porque también se eliminarían registros relacionados y usted no tiene permiso para eliminarlos. Póngase en contacto con su administrador si necesita acceso.',
    delete_restricted:
      '{{count}} registro(s) de {{dependentObject}} todavía hacen referencia a este {{object}} mediante «{{field}}». Elimínelos o reasígnelos primero.',
    delete_restricted_required:
      '{{count}} registro(s) de {{dependentObject}} todavía hacen referencia a este {{object}} mediante «{{field}}», un campo obligatorio que no puede vaciarse. Elimínelos o reasígnelos primero.',
    delete_restricted_opaque:
      'Todavía hay registros de {{dependentObject}} que hacen referencia a este {{object}} mediante «{{field}}». Elimínelos o reasígnelos primero.',
    delete_restricted_required_opaque:
      'Todavía hay registros de {{dependentObject}} que hacen referencia a este {{object}} mediante «{{field}}», un campo obligatorio que no puede vaciarse. Elimínelos o reasígnelos primero.',
    unit_delete_primary_people_named:
      'Esta unidad de negocio sigue siendo la unidad principal de {{count}} usuario(s): {{names}}. Trasládelos antes a otra unidad de negocio o desactive esta en lugar de eliminarla.',
    unit_delete_primary_people:
      'Esta unidad de negocio sigue siendo la unidad principal de {{count}} usuario(s). Trasládelos antes a otra unidad de negocio o desactive esta en lugar de eliminarla.',
    unit_delete_primary_people_opaque:
      'Esta unidad de negocio sigue siendo la unidad principal de algunos usuarios. Trasládelos antes a otra unidad de negocio o desactive esta en lugar de eliminarla.',
    delete_cleanup_refused:
      'No se puede eliminar este registro porque todavía hay registros de {{dependentObject}} que dependen de él. Póngase en contacto con su administrador.',
    delete_cleanup_refused_opaque:
      'No se puede eliminar este registro porque todavía hay otros registros que dependen de él. Póngase en contacto con su administrador.',
    duplicate_record: 'Ya existe un registro con este valor',
    duplicate_record_field: 'Ya existe un registro con el mismo valor de {{field}}',
    duplicate_record_fields: 'Ya existe un registro con los mismos valores de {{fields}}',
    record_locked:
      'El registro de {{object}} «{{title}}» está bloqueado mientras hay una aprobación en curso y no se puede editar hasta que esa aprobación finalice',
    record_locked_unlabeled:
      'El registro «{{title}}» está bloqueado mientras hay una aprobación en curso y no se puede editar hasta que esa aprobación finalice',
    record_locked_untitled:
      'Este registro de {{object}} está bloqueado mientras hay una aprobación en curso y no se puede editar hasta que esa aprobación finalice',
    record_locked_opaque:
      'Este registro está bloqueado mientras hay una aprobación en curso y no se puede editar hasta que esa aprobación finalice',
    record_closed:
      'El registro de {{object}} «{{title}}» no se puede modificar ni eliminar en su estado actual, y sus líneas tampoco',
    record_closed_unlabeled:
      'El registro «{{title}}» no se puede modificar ni eliminar en su estado actual, y sus líneas tampoco',
    record_closed_untitled:
      'Este registro de {{object}} no se puede modificar ni eliminar en su estado actual, y sus líneas tampoco',
    record_closed_opaque:
      'Este registro no se puede modificar ni eliminar en su estado actual, y sus líneas tampoco',
    record_closed_delete_blocked:
      'No se puede eliminar el registro de {{object}} «{{title}}»: al eliminarlo también se eliminaría un registro de {{blockingObject}} bloqueado por su estado actual, o una de sus líneas',
    record_closed_delete_blocked_untitled:
      'No se puede eliminar este registro de {{object}}: al eliminarlo también se eliminaría un registro de {{blockingObject}} bloqueado por su estado actual, o una de sus líneas',
    record_closed_delete_blocked_opaque:
      'No se puede eliminar este registro: al eliminarlo también se eliminaría un registro bloqueado por su estado actual, o una de sus líneas',
    record_closed_unjudged:
      'No se pudo confirmar que esta acción siga estando permitida en este registro, así que no se realizó nada. Si sigue ocurriendo, contacte con su administrador.',
    record_saved_unanswered:
      'Se guardó «{{object}}», pero no se pudo mostrar el resultado. No vuelva a guardar: recargue para verlo. Si sigue ocurriendo, contacte con su administrador.',
    record_saved_unanswered_opaque:
      'El registro se guardó, pero no se pudo mostrar el resultado. No vuelva a guardarlo: recargue para verlo. Si sigue ocurriendo, contacte con su administrador.',
    record_deleted_unanswered:
      'Se eliminó «{{object}}», pero no se pudo mostrar el resultado. No es necesario volver a eliminar. Si sigue ocurriendo, contacte con su administrador.',
    record_deleted_unanswered_opaque:
      'El registro se eliminó, pero no se pudo mostrar el resultado. No es necesario volver a eliminarlo. Si sigue ocurriendo, contacte con su administrador.',
    record_not_found: 'Este registro no existe o no tiene acceso a él.',
    query_field_not_readable:
      'Esta solicitud filtra, ordena o agrupa por un campo al que no tiene acceso. Quite esa condición e inténtelo de nuevo, o póngase en contacto con su administrador si necesita acceso.',
    aggregate_field_not_readable:
      'Esta solicitud totaliza, cuenta o agrupa un campo al que no tiene acceso. Quite ese campo e inténtelo de nuevo, o póngase en contacto con su administrador si necesita acceso.',
    increment_field_not_readable:
      'Esta solicitud suma o resta en un campo al que no tiene acceso. Póngase en contacto con su administrador si necesita acceso.',
    delegation_scope_violation:
      'Este cambio está fuera del ámbito que se le ha delegado para administrar. Póngase en contacto con su administrador si es necesario realizarlo.',
    print_engine_unconfigured:
      'No se pueden imprimir registros en un archivo: la impresión no está configurada en esta implementación. Pida a un administrador que la configure.',
    print_engine_unavailable:
      'En este momento no se pueden imprimir registros en un archivo: el motor de impresión no está listo. El motivo figura en el registro del servidor.',
    print_timed_out: 'No se pudo imprimir el registro en un archivo dentro del tiempo permitido.',
    print_failed: 'No se pudo imprimir el registro en un archivo debido a un error en el servidor.',
    print_caller_unresolved: 'No se pudo identificar a la persona que solicitó esta impresión.',
    action_forward_unavailable:
      "La acción '{{action}}' es una acción `type: 'api'` del mismo origen cuyo `target` ({{target}}) este punto de acceso reenvía dentro del proceso, pero el servidor HTTP de esta implementación no expone ninguna vía de solicitud en proceso (IHttpServer.getRawApp). Operador: ejecute un plugin de servidor HTTP que implemente getRawApp; la acción no se despacha eludiendo este punto de acceso.",
    action_forward_unavailable_host:
      "La acción '{{action}}' es una acción `type: 'api'` del mismo origen cuyo `target` ({{target}}) este punto de acceso reenvía dentro del proceso, pero el kernel que se pasó a dispatchAction no expone ninguna vía de solicitud en proceso (IHttpServer.getRawApp). Pase a dispatchAction el kernel desde el que se sirve su punto de acceso HTTP: en un host con varios kernels, el kernel que registra `kernel-resolver`, con el `environmentId` de la llamada (el kernel propio de un entorno no tiene socket). En un solo kernel, ejecute un plugin de servidor HTTP que implemente getRawApp. La acción no se despacha eludiendo este punto de acceso.",
    action_forward_target_unnamed: 'punto de acceso',
    own_door_service_unregistered:
      '{{door}} no está disponible: no hay ningún servicio {{slot}} registrado en este kernel. Lo registra {{producer}}.',
    own_door_member_missing: '{{door}} no está disponible: el servicio {{slot}} registrado no implementa {{member}}.',
    own_door_print: 'el punto de acceso de impresión',
    own_door_personal_view_delete: 'el punto de acceso para eliminar vistas personales',
    own_door_attachment_mutate: 'los puntos de acceso de adjuntos',
    own_door_task_note_delete: 'los puntos de acceso para eliminar tareas y notas',
    own_door_calendar_feed: 'los puntos de acceso de suscripción de calendario',
    own_door_service_unregistered_plural:
      '{{door}} no están disponibles: no hay ningún servicio {{slot}} registrado en este kernel. Lo registra {{producer}}.',
    own_door_member_missing_plural: '{{door}} no están disponibles: el servicio {{slot}} registrado no implementa {{member}}.',
    comment_doors_service_unregistered:
      'Los puntos de acceso de comentarios no están disponibles: no hay ningún servicio comments registrado. Lo registra @objectstack/plugin-audit; componga AuditPlugin en este kernel.',
    comment_doors_member_missing:
      'Los puntos de acceso de comentarios no están disponibles: el servicio comments registrado no implementa handleCommentDoor.',
    webhook_redeliver_service_unregistered:
      'El reenvío de webhooks no está disponible: no hay ningún servicio webhooks registrado. @objectstack/plugin-webhooks lo registra una vez instalado su veto de reenvío, que necesita el motor de datos y @objectstack/service-messaging; el registro de arranque indica cuál falta.',
    webhook_redeliver_member_missing:
      'El reenvío de webhooks no está disponible: el servicio webhooks registrado no implementa handleRedeliver.',
    webhook_test_service_unregistered:
      'El envío de prueba de webhooks no está disponible: no hay ningún servicio webhooks registrado. @objectstack/plugin-webhooks lo registra una vez instalado su veto de reenvío, que necesita el motor de datos y @objectstack/service-messaging; el registro de arranque indica cuál falta.',
    webhook_test_member_missing:
      'El envío de prueba de webhooks no está disponible: el servicio webhooks registrado no implementa handleTest.',
    approvals_act_service_unregistered:
      'Las páginas de acción de aprobación no están disponibles: no hay ningún servicio approvals registrado. Registre @objectstack/plugin-approvals para servirlas.',
    approvals_act_member_missing:
      'Las páginas de acción de aprobación no están disponibles: el servicio approvals registrado no implementa handleActionPage.',
    automation_hooks_service_unregistered:
      'Los ganchos de automatización entrantes no están disponibles: no hay ningún servicio trigger-api registrado. El disparador de ganchos entrantes (@objectstack/trigger-api) sirve esta ruta a través de ese servicio; compóngalo en el entorno al que pertenece el flujo.',
    automation_hooks_member_missing:
      'Los ganchos de automatización entrantes no están disponibles: el servicio trigger-api registrado no implementa handleInboundHook.',
    auth_service_unavailable:
      'El servicio de autenticación no está disponible: registre @objectstack/plugin-auth para habilitar la autenticación.',
    i18n_service_unavailable: 'El servicio i18n no está disponible.',
    mcp_server_unavailable: 'El servidor MCP no está disponible.',
    meta_layered_view_unsupported:
      'La vista de metadatos por capas no está disponible: la implementación del protocolo no la admite.',
    meta_save_conditions_unsupported:
      'Este host no tiene saveMetaItem en su protocolo, por lo que no puede respetar If-Match, If-None-Match ni ?mode=draft al guardar. Guarde sin ellos o guarde a través de un host cuyo protocolo implemente saveMetaItem.',
    meta_save_unsupported: 'No se admite guardar.',
    meta_draft_listing_unsupported: 'No se admite listar borradores.',
    meta_stored_migration_unsupported: 'No se admite migrar los metadatos almacenados.',
    packages_draft_publish_unsupported: 'No se admite publicar borradores.',
    packages_draft_discard_unsupported: 'No se admite descartar borradores.',
    packages_commit_history_unsupported: 'No se admite el historial de confirmaciones.',
    packages_commit_revert_unsupported: 'No se admite revertir una confirmación.',
    packages_commit_rollback_unsupported: 'No se admite restaurar una confirmación anterior.',
    packages_move_in_unsupported: 'No se admite mover metadatos sueltos a un paquete.',
    packages_duplication_unsupported: 'No se admite duplicar paquetes.',
    packages_customization_ensure_unsupported: 'No se admite asegurar el paquete de personalización.',
    automation_connector_credentials_unsupported:
      'El servicio de automatización que monta esta implementación no admite credenciales de conector: no implementa `{{member}}`, un miembro opcional de `IAutomationService`. No se leyó ni cambió nada.',
    automation_connector_connections_unsupported:
      'El servicio de automatización que monta esta implementación no admite conexiones de conector: no implementa `{{member}}`, un miembro opcional de `IAutomationService`. No se leyó ni cambió nada.',
    automation_flow_clone_unsupported:
      'No se admite clonar flujos: la copia se guarda en un paquete, y esta implementación no tiene un protocolo de metadatos que pueda asegurar un paquete de personalización y guardar en él un flujo.',
    automation_resume_unsupported: 'No se admite reanudar.',
    automation_run_cancel_unsupported:
      'El servicio de automatización que monta esta implementación no admite cancelar una ejecución: no implementa `cancelRun`, un miembro opcional de `IAutomationService`. No se canceló ninguna ejecución.',
    automation_run_restore_unsupported:
      'El servicio de automatización que monta esta implementación no admite restaurar una suspensión consumida: no implementa `restoreConsumedSuspension`, un miembro opcional de `IAutomationService`. No se restauró ninguna suspensión.',
    automation_screen_lookup_unsupported: 'No se admite consultar la pantalla.',
    automation_runs_list_unsupported:
      'El servicio de automatización que monta esta implementación no admite listar las ejecuciones de un flujo: no implementa `listRunsPage`, un miembro opcional de `IAutomationService`. No se listó ninguna ejecución.',
    automation_run_reads_within_unsupported:
      'El servicio de automatización que monta esta implementación no puede servir las ejecuciones de un flujo a un miembro de una organización: no implementa `runReadsWithin`, un miembro opcional de `IAutomationService`. No se leyó ninguna ejecución.',
    action_activation_ledger_unsupported:
      'El motor de datos de esta implementación no implementa el registro de activación de metadatos empaquetados (ADR-0126 §8), por lo que aquí no se puede desactivar una acción empaquetada.',
    catalog_activation_ledger_missing_on:
      "Esta implementación no tiene el registro de activación ({{table}}, ADR-0126 §4), por lo que aquí no se puede activar {{noun}} '{{name}}'.",
    catalog_activation_ledger_missing_off:
      "Esta implementación no tiene el registro de activación ({{table}}, ADR-0126 §4), por lo que aquí no se puede desactivar {{noun}} '{{name}}'.",
    catalog_activation_noun_position: 'el puesto',
    catalog_activation_noun_permission: 'el conjunto de permisos',
    catalog_activation_noun_sharing_rule: 'la regla de uso compartido declarada',
    catalog_activation_noun_webhook: 'el webhook declarado',
    catalog_activation_noun_queue: 'la cola declarada',
    catalog_activation_noun_assignment_rule: 'la regla de asignación declarada',
    catalog_activation_noun_agent: 'el agente',
    permission_set_clone_pair_unsupported:
      "El conjunto de permisos '{{name}}' lo proporciona el paquete de solo lectura '{{packageId}}', así que su copia pertenece al paquete de personalización emparejado con ese paquete, y el protocolo de metadatos de esta implementación no puede asegurarlo.",
    permission_set_clone_no_protocol:
      'Esta implementación no tiene un protocolo de metadatos con el que guardar la copia, por lo que aquí no se puede clonar un conjunto de permisos.',
    object_default_visibility_pair_unsupported:
      "El objeto '{{name}}' lo proporciona el paquete '{{packageId}}', así que su visibilidad predeterminada ajustada pertenece al paquete de personalización emparejado con ese paquete, y el protocolo de metadatos de esta implementación no puede asegurarlo. No se guardó nada.",
    permission_set_adjustment_pair_unsupported:
      "El conjunto de permisos '{{name}}' lo proporciona el paquete '{{packageId}}', así que su ajuste pertenece al paquete de personalización emparejado con ese paquete, y el protocolo de metadatos de esta implementación no puede asegurarlo. No se guardó nada.",
    security_audience_reopen_unsupported:
      'El servicio de seguridad de esta implementación no implementa reabrir una sugerencia de vinculación de audiencia descartada, por lo que el descarte se mantiene.',
    share_links_unconfigured: 'El uso compartido no está configurado.',
    capability_unavailable_install: 'Instale {{package}} para habilitarlo.',
    capability_unavailable_unshipped:
      "No se incluye ninguna implementación para la ranura '{{slot}}': registre un servicio en ella para habilitarla.",
    capability_unavailable_ui:
      'Lo proporciona el servicio de protocolo: registre MetadataPlugin (@objectstack/metadata-protocol) para habilitarlo.',
    capability_unavailable_ai:
      'Lo proporciona @objectstack/service-ai en ObjectOS Cloud/Enterprise; el framework abierto no incluye ninguna implementación.',
    capability_unavailable_search:
      "No se incluye ninguna implementación para la ranura 'search': corresponde a un motor de búsqueda dedicado (Elasticsearch/Meilisearch); registre un servicio en ella para habilitarla. La búsqueda entre objetos no depende de ella: GET {basePath}/search lo sirve el propio protocolo, y si se sirve en este host lo indica capabilities.search, no esta ranura.",
    job_run_again_not_found:
      'Esta tarea en segundo plano, o esta ejecución, ya no existe.',
    job_run_again_inactive:
      '«{{job}}» está desactivada, o lo está su paquete. Actívela primero y vuelva a ejecutarla.',
    job_run_again_not_loaded:
      '«{{job}}» no está cargada en el servidor que respondió, así que no se inició nada. Inténtelo de nuevo; si continúa así, consulte a un desarrollador.',
    job_run_again_running:
      '«{{job}}» se está ejecutando en este momento, así que no se inició nada. Su resultado aparecerá en las ejecuciones de tarea.',
    job_run_again_last_run_succeeded:
      'La última ejecución de «{{job}}» fue correcta, así que no hay nada que volver a ejecutar.',
    job_run_again_never_run:
      '«{{job}}» aún no tiene ninguna ejecución terminada, así que no hay nada que volver a ejecutar.',
    job_run_again_newer_run:
      '«{{job}}» tiene una ejecución más reciente, iniciada el {{startedAt}}, así que no se inició nada desde esta. Si esa también falló, vuelva a ejecutarla desde allí.',
    job_run_again_already_delivered:
      '«{{job}}» ya hizo su trabajo de este periodo, así que no se volvió a ejecutar. Otra ejecución lo enviaría todo por segunda vez.',
    job_run_again_unavailable:
      'El servidor no pudo consultar las ejecuciones de esta tarea, o no pudo registrar una nueva, así que no se inició nada. Inténtelo más tarde.',
    job_run_again_unsupported:
      'En esta implementación no se pueden volver a ejecutar tareas: su servicio de tareas no lo admite.',
  },
  'zh-Hant': {
    permission_denied: '您沒有執行此操作的權限，如需存取請聯絡管理員。',
    agent_private_object:
      '此應用程式將這些記錄標記為私人。透過瀏覽器登入連接的助理無法讀取或修改它們，即使您本人可以。請直接在應用程式中處理這些記錄。',
    docs_sign_in_required: '請先登入再閱讀這份文件。',
    docs_permission_set_required: '只有擁有指定權限集的人才能閱讀這份文件，您沒有該權限集。',
    docs_capability_required: '只有擁有指定能力的人才能閱讀這份文件，您沒有該能力。',
    docs_permission_set_or_capability_required: '只有擁有指定權限集或能力的人才能閱讀這份文件，您沒有該權限集或能力。',
    record_access_denied: '您無權存取這條記錄，如需存取請聯絡該記錄的負責人或管理員。',
    record_change_not_allowed: '您無權將這條記錄儲存為目前填寫的內容，請修改後再試，或聯絡管理員。',
    company_limit_one: '這個版本的每個組織只能有一家公司。要增加公司，需要企業版授權。已有的公司不受影響。',
    company_limit_number: '您的授權允許每個組織有 {{allowed}} 家公司。要再增加公司，需要允許更多公司的授權。已有的公司不受影響。',
    company_limit_ended: '您的企業版授權已經到期，不能再增加公司。已有的公司不受影響。',
    company_limit_unconfirmed: '目前無法確認授權，暫時不能增加公司。已有的公司不受影響。',
    record_write_denied: '您無權修改或刪除這條記錄，如需修改請聯絡該記錄的負責人或管理員。',
    approval_recall_not_submitter: '只有提交人可以撤回這條審批請求，如需撤回請聯絡提交人或管理員。',
    approval_delegation_not_delegator: '只有這則外出委派的本人可以修改它。如需停止，請只把結束時間改為更早的時間，或刪除這則委派。',
    record_owner_change_denied: '您無權變更這條記錄的負責人，如需重新指派請聯絡管理員。',
    record_owner_assign_denied: '您無權建立負責人為他人的記錄，請將負責人留空或設為自己，或聯絡管理員。',
    record_owner_remove_denied: '您無權清除這條記錄的負責人，如需更換負責人請聯絡管理員。',
    record_queue_change_denied: '您無權變更這條記錄所在的佇列，如需調整請聯絡管理員。',
    record_queue_assign_denied: '您無權在該佇列中建立記錄，請將佇列留空或選擇您所屬的佇列，或聯絡管理員。',
    record_company_change_denied: '您無權把這條記錄轉到其他公司，如需調整請聯絡管理員。',
    record_company_assign_denied: '您只能把記錄建在自己所屬的公司，或您對這類記錄的權限涵蓋的公司。請將公司留空或選擇其他公司，或聯絡管理員。',
    record_company_unreached: '您只能在自己所屬的公司，或您對這類記錄的權限涵蓋的公司之間轉移記錄，如需調整請聯絡管理員。',
    master_record_edit_denied: '您需要擁有這條記錄所屬{{master}}的編輯權限，如需存取請聯絡該{{master}}的負責人或管理員。',
    master_record_edit_denied_opaque: '您需要擁有這條記錄所屬上層記錄的編輯權限，如需存取請聯絡管理員。',
    master_record_read_denied: '您需要擁有這條記錄所屬{{master}}的檢視權限，如需存取請聯絡該{{master}}的負責人或管理員。',
    master_record_read_denied_opaque: '您需要擁有這條記錄所屬上層記錄的檢視權限，如需存取請聯絡管理員。',
    field_edit_denied: '您無權編輯{{fields}}，請復原這些修改後再試，或聯絡管理員。',
    field_edit_denied_opaque: '您無權編輯所修改的部分欄位，請復原這些修改後再試，或聯絡管理員。',
    field_label_quoted: '「{{label}}」',
    field_label_list_separator: '、',
    cascade_delete_denied: '無法刪除這條記錄：相關的{{dependentObject}}記錄會一併刪除，而您沒有刪除這些記錄的權限，如需存取請聯絡管理員。',
    cascade_delete_denied_opaque: '無法刪除這條記錄：相關記錄會一併刪除，而您沒有刪除這些記錄的權限，如需存取請聯絡管理員。',
    delete_restricted: '這筆{{object}}仍被 {{count}} 條{{dependentObject}}記錄透過「{{field}}」引用，請先刪除或重新指派這些記錄。',
    delete_restricted_required:
      '這筆{{object}}仍被 {{count}} 條{{dependentObject}}記錄透過「{{field}}」引用，且該欄位為必填、無法清空，請先刪除或重新指派這些記錄。',
    delete_restricted_opaque: '這筆{{object}}仍被{{dependentObject}}記錄透過「{{field}}」引用，請先刪除或重新指派這些記錄。',
    delete_restricted_required_opaque: '這筆{{object}}仍被{{dependentObject}}記錄透過「{{field}}」引用，且該欄位為必填、無法清空，請先刪除或重新指派這些記錄。',
    unit_delete_primary_people_named: '還有 {{count}} 人以這個業務單位為主屬業務單位：{{names}}。請先把他們調到其他業務單位，或者停用它而不是刪除。',
    unit_delete_primary_people: '還有 {{count}} 人以這個業務單位為主屬業務單位。請先把他們調到其他業務單位，或者停用它而不是刪除。',
    unit_delete_primary_people_opaque: '還有人以這個業務單位為主屬業務單位。請先把他們調到其他業務單位，或者停用它而不是刪除。',
    delete_cleanup_refused: '仍有{{dependentObject}}記錄關聯到這條記錄，無法刪除，請聯絡管理員。',
    delete_cleanup_refused_opaque: '仍有其他記錄關聯到這條記錄，無法刪除，請聯絡管理員。',
    duplicate_record: '已存在相同值的記錄',
    duplicate_record_field: '已存在相同{{field}}的記錄',
    duplicate_record_fields: '已存在{{fields}}均相同的記錄',
    record_locked: '{{object}}「{{title}}」正在審批中，已鎖定，審批完成前無法編輯',
    record_locked_unlabeled: '「{{title}}」正在審批中，已鎖定，審批完成前無法編輯',
    record_locked_untitled: '這筆{{object}}正在審批中，已鎖定，審批完成前無法編輯',
    record_locked_opaque: '這條記錄正在審批中，已鎖定，審批完成前無法編輯',
    record_closed: '{{object}}「{{title}}」在目前狀態下不能修改或刪除，其明細行也不能',
    record_closed_unlabeled: '「{{title}}」在目前狀態下不能修改或刪除，其明細行也不能',
    record_closed_untitled: '這筆{{object}}在目前狀態下不能修改或刪除，其明細行也不能',
    record_closed_opaque: '這條記錄在目前狀態下不能修改或刪除，其明細行也不能',
    record_closed_delete_blocked: '無法刪除{{object}}「{{title}}」：刪除它會一併刪除一條因目前狀態而鎖定的{{blockingObject}}或其明細行',
    record_closed_delete_blocked_untitled: '無法刪除這筆{{object}}：刪除它會一併刪除一條因目前狀態而鎖定的{{blockingObject}}或其明細行',
    record_closed_delete_blocked_opaque: '無法刪除這條記錄：刪除它會一併刪除一條因目前狀態而鎖定的記錄或其明細行',
    record_closed_unjudged: '無法確認這條記錄目前是否仍允許此操作，因此未執行任何動作。如果一再發生，請聯絡管理員。',
    record_saved_unanswered: '這筆{{object}}已儲存，只是無法顯示儲存結果。請勿重複儲存，重新整理後即可檢視。如果一再發生，請聯絡管理員。',
    record_saved_unanswered_opaque: '這條記錄已儲存，只是無法顯示儲存結果。請勿重複儲存，重新整理後即可檢視。如果一再發生，請聯絡管理員。',
    record_deleted_unanswered: '這筆{{object}}已刪除，只是無法顯示刪除結果，無需再次刪除。如果一再發生，請聯絡管理員。',
    record_deleted_unanswered_opaque: '這條記錄已刪除，只是無法顯示刪除結果，無需再次刪除。如果一再發生，請聯絡管理員。',
    record_not_found: '這條記錄不存在，或您無權存取它。',
    query_field_not_readable: '目前的請求依您無權檢視的欄位篩選、排序或分組，請移除該條件後再試，或聯絡管理員。',
    aggregate_field_not_readable: '目前的請求對您無權檢視的欄位進行彙總、計數或分組，請移除該欄位後再試，或聯絡管理員。',
    increment_field_not_readable: '目前的請求對您無權檢視的欄位進行增減，如需存取請聯絡管理員。',
    delegation_scope_violation: '此變更超出了您受委託管理的範圍，如需變更請聯絡管理員。',
    print_engine_unconfigured: '無法將記錄列印為檔案：此部署尚未設定列印，請聯絡管理員設定。',
    print_engine_unavailable: '暫時無法將記錄列印為檔案：列印引擎尚未就緒，原因已記錄在伺服器日誌中。',
    print_timed_out: '列印逾時：記錄未能在允許的時間內列印為檔案。',
    print_failed: '伺服器發生錯誤，記錄未能列印為檔案。',
    print_caller_unresolved: '無法確認發起此次列印的使用者。',
    action_forward_unavailable:
      "動作「{{action}}」是同源的 `type: 'api'` 動作，本介面會在程序內將其轉送到它的 `target`（{{target}}），但此部署的 HTTP 伺服器未提供程序內請求通道（IHttpServer.getRawApp）。維運人員：請執行實作了 getRawApp 的 HTTP 伺服器外掛；該動作不會繞過本介面執行。",
    action_forward_unavailable_host:
      "動作「{{action}}」是同源的 `type: 'api'` 動作，本介面會在程序內將其轉送到它的 `target`（{{target}}），但傳給 dispatchAction 的核心未提供程序內請求通道（IHttpServer.getRawApp）。請把提供 HTTP 介面的核心傳給 dispatchAction：在多核心主機上，傳入註冊了 `kernel-resolver` 的核心，並帶上本次呼叫的 `environmentId`（環境自身的核心不持有 socket）。在單一核心上，請執行實作了 getRawApp 的 HTTP 伺服器外掛。該動作不會繞過本介面執行。",
    action_forward_target_unnamed: '端點',
    own_door_service_unregistered: '{{door}}無法使用：此核心上未註冊 {{slot}} 服務。該服務由 {{producer}} 註冊。',
    own_door_member_missing: '{{door}}無法使用：已註冊的 {{slot}} 服務未實作 {{member}}。',
    own_door_print: '列印介面',
    own_door_personal_view_delete: '個人檢視刪除介面',
    own_door_attachment_mutate: '附件介面',
    own_door_task_note_delete: '任務和備忘刪除介面',
    own_door_calendar_feed: '行事曆訂閱介面',
    own_door_service_unregistered_plural: '{{door}}無法使用：此核心上未註冊 {{slot}} 服務。該服務由 {{producer}} 註冊。',
    own_door_member_missing_plural: '{{door}}無法使用：已註冊的 {{slot}} 服務未實作 {{member}}。',
    comment_doors_service_unregistered:
      '評論介面無法使用：未註冊 comments 服務。該服務由 @objectstack/plugin-audit 註冊；請在此核心上組合 AuditPlugin。',
    comment_doors_member_missing: '評論介面無法使用：已註冊的 comments 服務未實作 handleCommentDoor。',
    webhook_redeliver_service_unregistered:
      'Webhook 重新投遞無法使用：未註冊 webhooks 服務。@objectstack/plugin-webhooks 在安裝其重新投遞否決器後註冊該服務，這需要資料引擎和 @objectstack/service-messaging；啟動日誌會指出缺少的是哪一個。',
    webhook_redeliver_member_missing: 'Webhook 重新投遞無法使用：已註冊的 webhooks 服務未實作 handleRedeliver。',
    webhook_test_service_unregistered:
      'Webhook 測試傳送無法使用：未註冊 webhooks 服務。@objectstack/plugin-webhooks 在安裝其重新投遞否決器後註冊該服務，這需要資料引擎和 @objectstack/service-messaging；啟動日誌會指出缺少的是哪一個。',
    webhook_test_member_missing: 'Webhook 測試傳送無法使用：已註冊的 webhooks 服務未實作 handleTest。',
    approvals_act_service_unregistered: '審批操作頁無法使用：未註冊 approvals 服務。請註冊 @objectstack/plugin-approvals 來提供這些頁面。',
    approvals_act_member_missing: '審批操作頁無法使用：已註冊的 approvals 服務未實作 handleActionPage。',
    automation_hooks_service_unregistered:
      '傳入的自動化掛鉤無法使用：未註冊 trigger-api 服務。傳入掛鉤觸發器（@objectstack/trigger-api）透過該服務提供此路由；請在擁有該流程的環境上組合它。',
    automation_hooks_member_missing: '傳入的自動化掛鉤無法使用：已註冊的 trigger-api 服務未實作 handleInboundHook。',
    auth_service_unavailable: '驗證服務無法使用：請註冊 @objectstack/plugin-auth 以啟用驗證。',
    i18n_service_unavailable: 'i18n 服務無法使用。',
    mcp_server_unavailable: 'MCP 伺服器無法使用。',
    meta_layered_view_unsupported: '不支援分層中繼資料檢視：目前的協定實作未提供該功能。',
    meta_save_conditions_unsupported:
      '此主機的協定未提供 saveMetaItem，因此儲存時無法遵循 If-Match、If-None-Match 或 ?mode=draft。請去掉這些條件後再儲存，或透過協定實作了 saveMetaItem 的主機儲存。',
    meta_save_unsupported: '不支援儲存。',
    meta_draft_listing_unsupported: '不支援列出草稿。',
    meta_stored_migration_unsupported: '不支援遷移已儲存的中繼資料。',
    packages_draft_publish_unsupported: '不支援發布草稿。',
    packages_draft_discard_unsupported: '不支援捨棄草稿。',
    packages_commit_history_unsupported: '不支援檢視提交歷史。',
    packages_commit_revert_unsupported: '不支援撤銷提交。',
    packages_commit_rollback_unsupported: '不支援復原到某次提交。',
    packages_move_in_unsupported: '不支援把零散項目移入軟體包。',
    packages_duplication_unsupported: '不支援複製軟體包。',
    packages_customization_ensure_unsupported: '不支援確保定製包存在。',
    automation_connector_credentials_unsupported:
      '此部署掛載的自動化服務不支援聯結器憑據：它未實作 `IAutomationService` 的選用成員 `{{member}}`。未讀取或變更任何內容。',
    automation_connector_connections_unsupported:
      '此部署掛載的自動化服務不支援聯結器連線：它未實作 `IAutomationService` 的選用成員 `{{member}}`。未讀取或變更任何內容。',
    automation_flow_clone_unsupported: '不支援複製流程：副本要存入一個軟體包，而此部署沒有能夠確保定製包存在並將流程儲存進去的中繼資料協定。',
    automation_resume_unsupported: '不支援繼續執行。',
    automation_run_cancel_unsupported: '此部署掛載的自動化服務不支援取消執行：它未實作 `IAutomationService` 的選用成員 `cancelRun`。沒有取消任何執行。',
    automation_run_restore_unsupported:
      '此部署掛載的自動化服務不支援還原已使用的暫停點：它未實作 `IAutomationService` 的選用成員 `restoreConsumedSuspension`。沒有還原任何暫停點。',
    automation_screen_lookup_unsupported: '不支援查詢畫面。',
    automation_runs_list_unsupported: '此部署掛載的自動化服務不支援列出流程的執行：它未實作 `IAutomationService` 的選用成員 `listRunsPage`。沒有列出任何執行。',
    automation_run_reads_within_unsupported:
      '此部署掛載的自動化服務無法向組織成員提供流程的執行：它未實作 `IAutomationService` 的選用成員 `runReadsWithin`。沒有讀取任何執行。',
    action_activation_ledger_unsupported: '此部署的資料引擎未實作軟體包中繼資料的啟用台帳（ADR-0126 §8），因此無法在這裡停用軟體包中的動作。',
    catalog_activation_ledger_missing_on: '此部署沒有啟用台帳（{{table}}，ADR-0126 §4），因此無法在這裡啟用{{noun}}「{{name}}」。',
    catalog_activation_ledger_missing_off: '此部署沒有啟用台帳（{{table}}，ADR-0126 §4），因此無法在這裡停用{{noun}}「{{name}}」。',
    catalog_activation_noun_position: '職位',
    catalog_activation_noun_permission: '權限集',
    catalog_activation_noun_sharing_rule: '宣告的共用規則',
    catalog_activation_noun_webhook: '宣告的 webhook',
    catalog_activation_noun_queue: '宣告的佇列',
    catalog_activation_noun_assignment_rule: '宣告的指派規則',
    catalog_activation_noun_agent: '智慧助理',
    permission_set_clone_pair_unsupported:
      '權限集「{{name}}」由唯讀軟體包「{{packageId}}」提供，因此它的副本應存入該軟體包配對的定製包，而此部署的中繼資料協定無法確保該定製包存在。',
    permission_set_clone_no_protocol: '此部署沒有可用於儲存副本的中繼資料協定，因此無法在這裡複製權限集。',
    object_default_visibility_pair_unsupported:
      '物件「{{name}}」由軟體包「{{packageId}}」提供，因此調整後的預設可見範圍應存入該軟體包配對的定製包，而此部署的中繼資料協定無法確保該定製包存在。未儲存任何內容。',
    permission_set_adjustment_pair_unsupported:
      '權限集「{{name}}」由軟體包「{{packageId}}」提供，因此對它的調整應存入該軟體包配對的定製包，而此部署的中繼資料協定無法確保該定製包存在。未儲存任何內容。',
    security_audience_reopen_unsupported: '此部署的安全服務未實作重新開啟已忽略的受眾綁定建議，因此該忽略仍然有效。',
    share_links_unconfigured: '尚未設定共用。',
    capability_unavailable_install: '安裝 {{package}} 即可啟用。',
    capability_unavailable_unshipped: '「{{slot}}」插槽沒有隨附的實作：在該插槽下註冊一個服務即可啟用。',
    capability_unavailable_ui: '由協定服務提供：註冊 MetadataPlugin（@objectstack/metadata-protocol）即可啟用。',
    capability_unavailable_ai: '由 ObjectOS Cloud/Enterprise 中的 @objectstack/service-ai 提供，開源框架沒有隨附的實作。',
    capability_unavailable_search:
      '「search」插槽沒有隨附的實作：它對應專用搜尋引擎（Elasticsearch/Meilisearch），在該插槽下註冊一個服務即可啟用。跨物件搜尋不依賴它：GET {basePath}/search 由協定本身提供，本主機是否提供它由 capabilities.search 回報，而不是由這個插槽回報。',
    job_run_again_not_found: '這個背景工作或這次執行已不存在。',
    job_run_again_inactive: '「{{job}}」已停用，或其所屬軟體包已停用。請先啟用，再重新執行。',
    job_run_again_not_loaded: '回應的伺服器沒有載入「{{job}}」，因此沒有啟動任何執行。請再試一次；如果仍然如此，請聯絡開發人員。',
    job_run_again_running: '「{{job}}」正在執行，因此沒有再次啟動。結果會顯示在任務執行清單中。',
    job_run_again_last_run_succeeded: '「{{job}}」最近一次執行已成功，無需重新執行。',
    job_run_again_never_run: '「{{job}}」還沒有已結束的執行，無需重新執行。',
    job_run_again_newer_run: '「{{job}}」已有較新的執行，開始於 {{startedAt}}，因此沒有從這次執行重新啟動。如果那次也失敗了，請從那次執行重新執行。',
    job_run_again_already_delivered: '「{{job}}」已完成本週期的工作，因此沒有重新執行。再執行一次會把所有內容重複傳送。',
    job_run_again_unavailable: '伺服器無法查詢這個工作的執行記錄，或無法記錄新的執行，因此沒有啟動任何執行。請稍後再試。',
    job_run_again_unsupported: '此部署不能重新執行工作：其工作服務不支援此操作。',
  },
  ar: {
    permission_denied: 'ليس لديك إذن لتنفيذ هذا الإجراء. تواصل مع المسؤول إذا كنت بحاجة إلى الوصول.',
    agent_private_object:
      'يضع هذا التطبيق علامة «خاص» على هذه السجلات. لا يمكن لمساعد متصل عبر تسجيل الدخول من المتصفح قراءتها أو تغييرها، حتى لو كان الشخص نفسه يستطيع ذلك. استخدم التطبيق نفسه للعمل على هذه السجلات.',
    docs_sign_in_required: 'سجّل الدخول لقراءة هذه الوثائق.',
    docs_permission_set_required: 'لا يمكن قراءة هذه الوثائق إلا لمن لديه مجموعة أذونات محددة، وهي ليست لديك.',
    docs_capability_required: 'لا يمكن قراءة هذه الوثائق إلا لمن لديه قدرة محددة، وهي ليست لديك.',
    docs_permission_set_or_capability_required:
      'لا يمكن قراءة هذه الوثائق إلا لمن لديه مجموعة أذونات محددة أو قدرة محددة، وليس لديك أي منهما.',
    record_access_denied: 'ليس لديك وصول إلى هذا السجل. تواصل مع مالكه أو مع المسؤول إذا كنت بحاجة إلى الوصول.',
    record_change_not_allowed:
      'لا يمكنك حفظ هذا السجل بالقيم التي أدخلتها. غيّرها وحاول مرة أخرى، أو تواصل مع المسؤول إذا كنت بحاجة إلى الوصول.',
    company_limit_one:
      'يسمح هذا الإصدار بشركة واحدة لكل مؤسسة. تتطلب إضافة شركة أخرى ترخيص Enterprise. لا تتأثر الشركات الموجودة.',
    company_limit_number:
      'عدد الشركات الذي يسمح به ترخيصك لكل مؤسسة هو {{allowed}}. تتطلب إضافة شركة أخرى ترخيصًا يسمح بعدد أكبر. لا تتأثر الشركات الموجودة.',
    company_limit_ended: 'انتهت صلاحية ترخيص Enterprise لديك، لذلك لا يمكن إضافة شركة. لا تتأثر الشركات الموجودة.',
    company_limit_unconfirmed: 'تعذّر التأكد من الترخيص، لذلك لا يمكن إضافة شركة الآن. لا تتأثر الشركات الموجودة.',
    record_write_denied:
      'ليس لديك وصول يتيح تغيير هذا السجل أو حذفه. تواصل مع مالكه أو مع المسؤول إذا كنت بحاجة إلى إجراء تغييرات.',
    approval_recall_not_submitter:
      'لا يمكن سحب طلب الموافقة هذا إلا لمن قدّمه. تواصل مع مقدِّم الطلب أو مع المسؤول إذا لزم سحبه.',
    approval_delegation_not_delegator:
      'لا يمكن تغيير تفويض الغياب هذا إلا لصاحبه. لإيقافه، حدّد وقت انتهاء أبكر دون تغيير أي شيء آخر، أو احذفه.',
    record_owner_change_denied: 'ليس لديك إذن لتغيير مالك هذا السجل. تواصل مع المسؤول إذا لزمت إعادة إسناده.',
    record_owner_assign_denied:
      'ليس لديك إذن لإنشاء سجل يملكه شخص آخر. اترك المالك فارغًا أو عيّن نفسك، أو تواصل مع المسؤول.',
    record_owner_remove_denied:
      'ليس لديك إذن لإزالة مالك هذا السجل. تواصل مع المسؤول إذا كان السجل بحاجة إلى مالك آخر.',
    record_queue_change_denied:
      'ليس لديك إذن لتغيير قائمة الانتظار التي يوجد فيها هذا السجل. تواصل مع المسؤول إذا لزم نقله.',
    record_queue_assign_denied:
      'ليس لديك إذن لإنشاء سجل في قائمة الانتظار هذه. اترك قائمة الانتظار فارغة أو اختر قائمة تنتمي إليها، أو تواصل مع المسؤول.',
    record_company_change_denied: 'ليس لديك إذن لنقل هذا السجل إلى شركة أخرى. تواصل مع المسؤول إذا لزم نقله.',
    record_company_assign_denied:
      'لا يمكنك إنشاء سجل إلا في شركة تنتمي إليها أو تشملها أذوناتك على هذا النوع من السجلات. اترك الشركة فارغة أو اختر شركة أخرى، أو تواصل مع المسؤول.',
    record_company_unreached:
      'لا يمكنك نقل سجل إلا بين شركات تنتمي إليها أو تشملها أذوناتك على هذا النوع من السجلات. تواصل مع المسؤول إذا لزم نقله.',
    master_record_edit_denied:
      'تحتاج إلى وصول للتعديل على سجل «{{master}}» الذي ينتمي إليه هذا السجل. تواصل مع مالك سجل «{{master}}» أو مع المسؤول إذا كنت بحاجة إلى الوصول.',
    master_record_edit_denied_opaque:
      'تحتاج إلى وصول للتعديل على السجل الأصلي الذي ينتمي إليه هذا السجل. تواصل مع المسؤول إذا كنت بحاجة إلى الوصول.',
    master_record_read_denied:
      'تحتاج إلى وصول للقراءة على سجل «{{master}}» الذي ينتمي إليه هذا السجل. تواصل مع مالك سجل «{{master}}» أو مع المسؤول إذا كنت بحاجة إلى الوصول.',
    master_record_read_denied_opaque:
      'تحتاج إلى وصول للقراءة على السجل الأصلي الذي ينتمي إليه هذا السجل. تواصل مع المسؤول إذا كنت بحاجة إلى الوصول.',
    field_edit_denied:
      'ليس لديك إذن لتعديل {{fields}}. تراجع عن هذه التغييرات وحاول مرة أخرى، أو تواصل مع المسؤول إذا كنت بحاجة إلى الوصول.',
    field_edit_denied_opaque:
      'ليس لديك إذن لتعديل حقل أو أكثر من الحقول التي غيّرتها. تراجع عن هذه التغييرات وحاول مرة أخرى، أو تواصل مع المسؤول إذا كنت بحاجة إلى الوصول.',
    field_label_quoted: '«{{label}}»',
    field_label_list_separator: '، ',
    cascade_delete_denied:
      'لا يمكن حذف هذا السجل لأن سجلات «{{dependentObject}}» المرتبطة به ستُحذف معه، وليس لديك إذن لحذفها. تواصل مع المسؤول إذا كنت بحاجة إلى الوصول.',
    cascade_delete_denied_opaque:
      'لا يمكن حذف هذا السجل لأن سجلات مرتبطة به ستُحذف معه، وليس لديك إذن لحذفها. تواصل مع المسؤول إذا كنت بحاجة إلى الوصول.',
    delete_restricted:
      'لا تزال سجلات «{{dependentObject}}» تشير إلى سجل «{{object}}» هذا عبر الحقل «{{field}}» (العدد: {{count}}). احذفها أو أعد إسنادها أولًا.',
    delete_restricted_required:
      'لا تزال سجلات «{{dependentObject}}» تشير إلى سجل «{{object}}» هذا عبر الحقل «{{field}}» (العدد: {{count}})، وهو حقل مطلوب لا يمكن إفراغه. احذفها أو أعد إسنادها أولًا.',
    delete_restricted_opaque:
      'لا تزال سجلات «{{dependentObject}}» تشير إلى سجل «{{object}}» هذا عبر الحقل «{{field}}». احذفها أو أعد إسنادها أولًا.',
    delete_restricted_required_opaque:
      'لا تزال سجلات «{{dependentObject}}» تشير إلى سجل «{{object}}» هذا عبر الحقل «{{field}}»، وهو حقل مطلوب لا يمكن إفراغه. احذفها أو أعد إسنادها أولًا.',
    unit_delete_primary_people_named:
      'لا تزال وحدة الأعمال هذه الوحدة الأساسية لبعض المستخدمين ({{count}}): {{names}}. انقلهم أولًا إلى وحدة أعمال أخرى، أو أوقف هذه الوحدة بدلًا من حذفها.',
    unit_delete_primary_people:
      'لا تزال وحدة الأعمال هذه الوحدة الأساسية لبعض المستخدمين (العدد: {{count}}). انقلهم أولًا إلى وحدة أعمال أخرى، أو أوقف هذه الوحدة بدلًا من حذفها.',
    unit_delete_primary_people_opaque:
      'لا تزال وحدة الأعمال هذه الوحدة الأساسية لبعض المستخدمين. انقلهم أولًا إلى وحدة أعمال أخرى، أو أوقف هذه الوحدة بدلًا من حذفها.',
    delete_cleanup_refused:
      'لا يمكن حذف هذا السجل لأن سجلات «{{dependentObject}}» لا تزال تعتمد عليه. تواصل مع المسؤول.',
    delete_cleanup_refused_opaque: 'لا يمكن حذف هذا السجل لأن سجلات أخرى لا تزال تعتمد عليه. تواصل مع المسؤول.',
    duplicate_record: 'يوجد بالفعل سجل بهذه القيمة',
    duplicate_record_field: 'يوجد بالفعل سجل بالقيمة نفسها للحقل «{{field}}»',
    duplicate_record_fields: 'يوجد بالفعل سجل بالقيم نفسها للحقول {{fields}}',
    record_locked: 'سجل «{{object}}» بعنوان «{{title}}» مقفل أثناء سير الموافقة، ولا يمكن تعديله حتى تكتمل',
    record_locked_unlabeled: 'السجل «{{title}}» مقفل أثناء سير الموافقة، ولا يمكن تعديله حتى تكتمل',
    record_locked_untitled: 'سجل «{{object}}» هذا مقفل أثناء سير الموافقة، ولا يمكن تعديله حتى تكتمل',
    record_locked_opaque: 'هذا السجل مقفل أثناء سير الموافقة، ولا يمكن تعديله حتى تكتمل',
    record_closed: 'لا يمكن تغيير سجل «{{object}}» بعنوان «{{title}}» أو حذفه في حالته الحالية، ولا بنوده',
    record_closed_unlabeled: 'لا يمكن تغيير السجل «{{title}}» أو حذفه في حالته الحالية، ولا بنوده',
    record_closed_untitled: 'لا يمكن تغيير سجل «{{object}}» هذا أو حذفه في حالته الحالية، ولا بنوده',
    record_closed_opaque: 'لا يمكن تغيير هذا السجل أو حذفه في حالته الحالية، ولا بنوده',
    record_closed_delete_blocked:
      'لا يمكن حذف سجل «{{object}}» بعنوان «{{title}}»: سيؤدي حذفه أيضًا إلى إزالة سجل «{{blockingObject}}» مرتبط به ومقفل بسبب حالته الحالية، أو أحد بنوده',
    record_closed_delete_blocked_untitled:
      'لا يمكن حذف سجل «{{object}}» هذا: سيؤدي حذفه أيضًا إلى إزالة سجل «{{blockingObject}}» مرتبط به ومقفل بسبب حالته الحالية، أو أحد بنوده',
    record_closed_delete_blocked_opaque:
      'لا يمكن حذف هذا السجل: سيؤدي حذفه أيضًا إلى إزالة سجل مرتبط به ومقفل بسبب حالته الحالية، أو أحد بنوده',
    record_closed_unjudged:
      'تعذّر التأكد من أن هذا الإجراء لا يزال مسموحًا به على هذا السجل، لذلك لم يُنفَّذ أي شيء. إذا تكرر ذلك، فتواصل مع المسؤول.',
    record_saved_unanswered:
      'حُفظ سجل «{{object}}»، لكن تعذّر عرض النتيجة. لا تحفظه مرة أخرى: أعد تحميل الصفحة لرؤيته. إذا تكرر ذلك، فتواصل مع المسؤول.',
    record_saved_unanswered_opaque:
      'حُفظ السجل، لكن تعذّر عرض النتيجة. لا تحفظه مرة أخرى: أعد تحميل الصفحة لرؤيته. إذا تكرر ذلك، فتواصل مع المسؤول.',
    record_deleted_unanswered:
      'حُذف سجل «{{object}}»، لكن تعذّر عرض النتيجة. لا حاجة إلى حذفه مرة أخرى. إذا تكرر ذلك، فتواصل مع المسؤول.',
    record_deleted_unanswered_opaque:
      'حُذف السجل، لكن تعذّر عرض النتيجة. لا حاجة إلى حذفه مرة أخرى. إذا تكرر ذلك، فتواصل مع المسؤول.',
    record_not_found: 'هذا السجل غير موجود، أو ليس لديك وصول إليه.',
    query_field_not_readable:
      'يصفّي هذا الطلب أو يرتّب أو يجمّع حسب حقل ليس لديك وصول إليه. أزل هذا الشرط وحاول مرة أخرى، أو تواصل مع المسؤول إذا كنت بحاجة إلى الوصول.',
    aggregate_field_not_readable:
      'يجمع هذا الطلب قيم حقل ليس لديك وصول إليه أو يعدّها أو يجمّعها في مجموعات. أزل هذا الحقل وحاول مرة أخرى، أو تواصل مع المسؤول إذا كنت بحاجة إلى الوصول.',
    increment_field_not_readable:
      'يزيد هذا الطلب قيمة حقل ليس لديك وصول إليه أو ينقصها. تواصل مع المسؤول إذا كنت بحاجة إلى الوصول.',
    delegation_scope_violation: 'هذا التغيير خارج النطاق الذي فُوِّضت إليك إدارته. تواصل مع المسؤول إذا لزم إجراؤه.',
    print_engine_unconfigured:
      'لا يمكن طباعة السجلات إلى ملف: الطباعة غير مُعدّة في هذا النشر. اطلب من أحد المسؤولين إعدادها.',
    print_engine_unavailable: 'لا يمكن طباعة السجلات إلى ملف الآن: محرك الطباعة غير جاهز. السبب مدوّن في سجل الخادم.',
    print_timed_out: 'تعذّرت طباعة السجل إلى ملف خلال الوقت المسموح به.',
    print_failed: 'تعذّرت طباعة السجل إلى ملف بسبب خطأ في الخادم.',
    print_caller_unresolved: 'تعذّر تحديد من طلب هذه الطباعة.',
    action_forward_unavailable:
      "الإجراء «{{action}}» هو إجراء `type: 'api'` من المصدر نفسه، وتمرّر نقطة النهاية هذه `target` الخاص به ({{target}}) داخل العملية، لكن خادم HTTP في هذا النشر لا يوفّر مسار طلبات داخل العملية (IHttpServer.getRawApp). للمشغّل: شغّل إضافة خادم HTTP تنفّذ getRawApp؛ لا يُنفَّذ الإجراء بتجاوز نقطة النهاية هذه.",
    action_forward_unavailable_host:
      "الإجراء «{{action}}» هو إجراء `type: 'api'` من المصدر نفسه، وتمرّر نقطة النهاية هذه `target` الخاص به ({{target}}) داخل العملية، لكن النواة المُمرَّرة إلى dispatchAction لا توفّر مسار طلبات داخل العملية (IHttpServer.getRawApp). مرّر إلى dispatchAction النواة التي تخدم نقطة نهاية HTTP لديك: على مضيف متعدد الأنوية، النواة التي تسجّل `kernel-resolver` مع `environmentId` الخاص بالاستدعاء (النواة الخاصة ببيئة لا تملك مقبسًا). وعلى نواة واحدة، شغّل إضافة خادم HTTP تنفّذ getRawApp. لا يُنفَّذ الإجراء بتجاوز نقطة النهاية هذه.",
    action_forward_target_unnamed: 'نقطة النهاية',
    own_door_service_unregistered:
      '{{door}} غير متاحة: لا توجد خدمة {{slot}} مسجّلة في هذه النواة. يسجّلها {{producer}}.',
    own_door_member_missing: '{{door}} غير متاحة: خدمة {{slot}} المسجّلة لا تنفّذ {{member}}.',
    own_door_print: 'نقطة نهاية الطباعة',
    own_door_personal_view_delete: 'نقطة نهاية حذف طرق العرض الشخصية',
    own_door_attachment_mutate: 'نقاط نهاية المرفقات',
    own_door_task_note_delete: 'نقاط نهاية حذف المهام والملاحظات',
    own_door_calendar_feed: 'نقاط نهاية اشتراك التقويم',
    own_door_service_unregistered_plural:
      '{{door}} غير متاحة: لا توجد خدمة {{slot}} مسجّلة في هذه النواة. يسجّلها {{producer}}.',
    own_door_member_missing_plural: '{{door}} غير متاحة: خدمة {{slot}} المسجّلة لا تنفّذ {{member}}.',
    comment_doors_service_unregistered:
      'نقاط نهاية التعليقات غير متاحة: لا توجد خدمة comments مسجّلة. يسجّلها @objectstack/plugin-audit؛ أضف AuditPlugin إلى هذه النواة.',
    comment_doors_member_missing: 'نقاط نهاية التعليقات غير متاحة: خدمة comments المسجّلة لا تنفّذ handleCommentDoor.',
    webhook_redeliver_service_unregistered:
      'إعادة تسليم خطافات الويب غير متاحة: لا توجد خدمة webhooks مسجّلة. يسجّلها @objectstack/plugin-webhooks بعد تثبيت فحص إعادة التسليم الخاص به، وهو يحتاج إلى محرك البيانات و@objectstack/service-messaging؛ ويذكر سجل بدء التشغيل أيهما مفقود.',
    webhook_redeliver_member_missing:
      'إعادة تسليم خطافات الويب غير متاحة: خدمة webhooks المسجّلة لا تنفّذ handleRedeliver.',
    webhook_test_service_unregistered:
      'الإرسال التجريبي لخطافات الويب غير متاح: لا توجد خدمة webhooks مسجّلة. يسجّلها @objectstack/plugin-webhooks بعد تثبيت فحص إعادة التسليم الخاص به، وهو يحتاج إلى محرك البيانات و@objectstack/service-messaging؛ ويذكر سجل بدء التشغيل أيهما مفقود.',
    webhook_test_member_missing: 'الإرسال التجريبي لخطافات الويب غير متاح: خدمة webhooks المسجّلة لا تنفّذ handleTest.',
    approvals_act_service_unregistered:
      'صفحات البت في الموافقات غير متاحة: لا توجد خدمة approvals مسجّلة. سجّل @objectstack/plugin-approvals لتوفيرها.',
    approvals_act_member_missing:
      'صفحات البت في الموافقات غير متاحة: خدمة approvals المسجّلة لا تنفّذ handleActionPage.',
    automation_hooks_service_unregistered:
      'خطافات الأتمتة الواردة غير متاحة: لا توجد خدمة trigger-api مسجّلة. يخدم مشغّل الخطافات الواردة (@objectstack/trigger-api) هذا المسار عبر تلك الخدمة؛ أضفه إلى البيئة التي تملك التدفق.',
    automation_hooks_member_missing:
      'خطافات الأتمتة الواردة غير متاحة: خدمة trigger-api المسجّلة لا تنفّذ handleInboundHook.',
    auth_service_unavailable: 'خدمة المصادقة غير متاحة: سجّل @objectstack/plugin-auth لتفعيل المصادقة.',
    i18n_service_unavailable: 'خدمة i18n غير متاحة.',
    mcp_server_unavailable: 'خادم MCP غير متاح.',
    meta_layered_view_unsupported: 'عرض البيانات الوصفية على طبقات غير مدعوم في تنفيذ البروتوكول هذا.',
    meta_save_conditions_unsupported:
      'لا يتضمن بروتوكول هذا المضيف saveMetaItem، لذلك لا يمكنه مراعاة If-Match أو If-None-Match أو ?mode=draft عند الحفظ. أرسل الحفظ من دونها، أو احفظ عبر مضيف ينفّذ بروتوكوله saveMetaItem.',
    meta_save_unsupported: 'الحفظ غير مدعوم.',
    meta_draft_listing_unsupported: 'عرض قائمة المسودات غير مدعوم.',
    meta_stored_migration_unsupported: 'ترحيل البيانات الوصفية المخزَّنة غير مدعوم.',
    packages_draft_publish_unsupported: 'نشر المسودات غير مدعوم.',
    packages_draft_discard_unsupported: 'تجاهل المسودات غير مدعوم.',
    packages_commit_history_unsupported: 'سجل الإيداعات غير مدعوم.',
    packages_commit_revert_unsupported: 'التراجع عن إيداع غير مدعوم.',
    packages_commit_rollback_unsupported: 'الرجوع إلى إيداع سابق غير مدعوم.',
    packages_move_in_unsupported: 'نقل العناصر غير التابعة لحزمة إلى حزمة غير مدعوم.',
    packages_duplication_unsupported: 'تكرار الحزم غير مدعوم.',
    packages_customization_ensure_unsupported: 'ضمان وجود حزمة تخصيص غير مدعوم.',
    automation_connector_credentials_unsupported:
      'لا تدعم خدمة الأتمتة في هذا النشر بيانات اعتماد الموصلات: فهي لا تنفّذ `{{member}}`، وهو عضو اختياري في `IAutomationService`. لم يُقرأ أي شيء ولم يُغيَّر.',
    automation_connector_connections_unsupported:
      'لا تدعم خدمة الأتمتة في هذا النشر اتصالات الموصلات: فهي لا تنفّذ `{{member}}`، وهو عضو اختياري في `IAutomationService`. لم يُقرأ أي شيء ولم يُغيَّر.',
    automation_flow_clone_unsupported:
      'نسخ التدفقات غير مدعوم: تُوضع النسخة في حزمة، وليس لدى هذا النشر بروتوكول بيانات وصفية يمكنه ضمان وجود حزمة تخصيص وحفظ تدفق فيها.',
    automation_resume_unsupported: 'الاستئناف غير مدعوم.',
    automation_run_cancel_unsupported:
      'لا تدعم خدمة الأتمتة في هذا النشر إلغاء تشغيل: فهي لا تنفّذ `cancelRun`، وهو عضو اختياري في `IAutomationService`. لم يُلغَ أي تشغيل.',
    automation_run_restore_unsupported:
      'لا تدعم خدمة الأتمتة في هذا النشر استعادة تعليق مستهلَك: فهي لا تنفّذ `restoreConsumedSuspension`، وهو عضو اختياري في `IAutomationService`. لم يُستعَد أي تعليق.',
    automation_screen_lookup_unsupported: 'البحث عن الشاشات غير مدعوم.',
    automation_runs_list_unsupported:
      'لا تدعم خدمة الأتمتة في هذا النشر عرض قائمة عمليات تشغيل تدفق: فهي لا تنفّذ `listRunsPage`، وهو عضو اختياري في `IAutomationService`. لم تُعرض أي عمليات تشغيل.',
    automation_run_reads_within_unsupported:
      'لا يمكن لخدمة الأتمتة في هذا النشر تقديم عمليات تشغيل تدفق إلى عضو في مؤسسة: فهي لا تنفّذ `runReadsWithin`، وهو عضو اختياري في `IAutomationService`. لم تُقرأ أي عمليات تشغيل.',
    action_activation_ledger_unsupported:
      'لا ينفّذ محرك البيانات في هذا النشر سجل تفعيل البيانات الوصفية للحزم (ADR-0126 §8)، لذلك لا يمكن إيقاف إجراء تابع لحزمة من هنا.',
    catalog_activation_ledger_missing_on:
      'لا يتضمن هذا النشر سجل التفعيل ({{table}}، ADR-0126 §4)، لذلك لا يمكن تفعيل ما يلي من هنا: {{noun}} «{{name}}».',
    catalog_activation_ledger_missing_off:
      'لا يتضمن هذا النشر سجل التفعيل ({{table}}، ADR-0126 §4)، لذلك لا يمكن إيقاف ما يلي من هنا: {{noun}} «{{name}}».',
    catalog_activation_noun_position: 'المنصب',
    catalog_activation_noun_permission: 'مجموعة الأذونات',
    catalog_activation_noun_sharing_rule: 'قاعدة المشاركة المعلنة',
    catalog_activation_noun_webhook: 'خطاف الويب المعلن',
    catalog_activation_noun_queue: 'قائمة الانتظار المعلنة',
    catalog_activation_noun_assignment_rule: 'قاعدة الإسناد المعلنة',
    catalog_activation_noun_agent: 'الوكيل',
    permission_set_clone_pair_unsupported:
      'تأتي مجموعة الأذونات «{{name}}» من الحزمة «{{packageId}}» المخصصة للقراءة فقط، لذلك يجب حفظ نسختها في حزمة التخصيص المقترنة بتلك الحزمة، ولا يمكن لبروتوكول البيانات الوصفية في هذا النشر ضمان وجودها.',
    permission_set_clone_no_protocol:
      'ليس لدى هذا النشر بروتوكول بيانات وصفية يمكن حفظ النسخة عبره، لذلك لا يمكن نسخ مجموعة أذونات من هنا.',
    object_default_visibility_pair_unsupported:
      'يأتي الكائن «{{name}}» من الحزمة «{{packageId}}»، لذلك يجب حفظ الظهور الافتراضي المعدَّل له في حزمة التخصيص المقترنة بتلك الحزمة، ولا يمكن لبروتوكول البيانات الوصفية في هذا النشر ضمان وجودها. لم يُحفظ أي شيء.',
    permission_set_adjustment_pair_unsupported:
      'تأتي مجموعة الأذونات «{{name}}» من الحزمة «{{packageId}}»، لذلك يجب حفظ تعديلها في حزمة التخصيص المقترنة بتلك الحزمة، ولا يمكن لبروتوكول البيانات الوصفية في هذا النشر ضمان وجودها. لم يُحفظ أي شيء.',
    security_audience_reopen_unsupported:
      'لا تنفّذ خدمة الأمان في هذا النشر إعادة فتح اقتراح ربط جمهور سبق تجاهله، لذلك يبقى الاقتراح متجاهَلًا.',
    share_links_unconfigured: 'المشاركة غير مُعدّة.',
    capability_unavailable_install: 'ثبّت {{package}} للتفعيل.',
    capability_unavailable_unshipped: 'لا يأتي أي تنفيذ مرفق للفتحة «{{slot}}»: سجّل خدمة فيها لتفعيلها.',
    capability_unavailable_ui: 'توفّرها خدمة البروتوكول: سجّل MetadataPlugin (@objectstack/metadata-protocol) للتفعيل.',
    capability_unavailable_ai:
      'يوفّرها @objectstack/service-ai في ObjectOS Cloud/Enterprise؛ ولا يأتي أي تنفيذ مرفق في إطار العمل المفتوح.',
    capability_unavailable_search:
      'لا يأتي أي تنفيذ مرفق للفتحة «search»، وهي مخصصة لمحرك بحث مستقل (Elasticsearch/Meilisearch): سجّل خدمة فيها لتفعيلها. لا يعتمد البحث عبر الكائنات عليها: فالمسار GET {basePath}/search يخدمه البروتوكول نفسه، وما يبيّن هل هو متاح على هذا المضيف هو capabilities.search وليس هذه الفتحة.',
    job_run_again_not_found: 'لم تعد هذه المهمة الخلفية، أو عملية تشغيلها هذه، موجودة.',
    job_run_again_inactive: 'المهمة «{{job}}» متوقفة، أو حزمتها متوقفة. فعّلها أولًا ثم شغّلها مرة أخرى.',
    job_run_again_not_loaded:
      'المهمة «{{job}}» غير محمّلة على الخادم الذي استجاب، لذلك لم يبدأ أي شيء. حاول مرة أخرى؛ وإذا استمر ذلك، فاسأل مطوّرًا.',
    job_run_again_running:
      'المهمة «{{job}}» قيد التشغيل الآن، لذلك لم يبدأ أي شيء. ستظهر نتيجتها في عمليات تشغيل المهام.',
    job_run_again_last_run_succeeded: 'نجح آخر تشغيل للمهمة «{{job}}»، لذلك لا يوجد ما يُشغَّل مرة أخرى.',
    job_run_again_never_run: 'ليس للمهمة «{{job}}» أي تشغيل مكتمل بعد، لذلك لا يوجد ما يُشغَّل مرة أخرى.',
    job_run_again_newer_run:
      'للمهمة «{{job}}» تشغيل أحدث بدأ في {{startedAt}}، لذلك لم يبدأ أي شيء من هذا التشغيل. إذا فشل ذلك التشغيل أيضًا، فشغّلها مرة أخرى منه.',
    job_run_again_already_delivered:
      'أنجزت المهمة «{{job}}» عملها لهذه الفترة بالفعل، لذلك لم تُشغَّل مرة أخرى. سيؤدي تشغيل آخر إلى إرسال كل شيء مرة ثانية.',
    job_run_again_unavailable:
      'تعذّر على الخادم التحقق من عمليات تشغيل هذه المهمة أو تسجيل عملية جديدة، لذلك لم يبدأ أي شيء. حاول مرة أخرى لاحقًا.',
    job_run_again_unsupported: 'لا يمكن تشغيل المهام مرة أخرى في هذا النشر: خدمة المهام فيه لا تدعم ذلك.',
  },
  fr: {
    permission_denied:
      'Vous n’avez pas l’autorisation d’effectuer cette action. Contactez votre administrateur si vous avez besoin d’y accéder.',
    agent_private_object:
      'Cette application marque ces enregistrements comme privés. Un assistant connecté par une authentification dans le navigateur ne peut ni les lire ni les modifier, même pour une personne qui le peut. Utilisez l’application elle-même pour ces enregistrements.',
    docs_sign_in_required: 'Connectez-vous pour lire cette documentation.',
    docs_permission_set_required:
      'Cette documentation est réservée aux personnes qui ont un ensemble d’autorisations donné, et vous ne l’avez pas.',
    docs_capability_required:
      'Cette documentation est réservée aux personnes qui ont une capacité donnée, et vous ne l’avez pas.',
    docs_permission_set_or_capability_required:
      'Cette documentation est réservée aux personnes qui ont un ensemble d’autorisations ou une capacité donnés, et vous n’avez ni l’un ni l’autre.',
    record_access_denied:
      'Vous n’avez pas accès à cet enregistrement. Contactez son propriétaire ou votre administrateur si vous avez besoin d’y accéder.',
    record_change_not_allowed:
      'Vous ne pouvez pas enregistrer cet enregistrement avec les valeurs saisies. Modifiez-les et réessayez, ou contactez votre administrateur si vous avez besoin d’y accéder.',
    company_limit_one:
      'Cette édition permet une seule entreprise par organisation. Pour en ajouter une autre, il faut une licence Enterprise. Les entreprises existantes ne sont pas concernées.',
    company_limit_number:
      'Votre licence permet {{allowed}} entreprises par organisation. Pour en ajouter une autre, il faut une licence qui en permette davantage. Les entreprises existantes ne sont pas concernées.',
    company_limit_ended:
      'Votre licence Enterprise a expiré : aucune entreprise ne peut être ajoutée. Les entreprises existantes ne sont pas concernées.',
    company_limit_unconfirmed:
      'La licence n’a pas pu être confirmée : aucune entreprise ne peut être ajoutée pour le moment. Les entreprises existantes ne sont pas concernées.',
    record_write_denied:
      'Vous n’avez pas l’accès nécessaire pour modifier ou supprimer cet enregistrement. Contactez son propriétaire ou votre administrateur si vous devez le modifier.',
    approval_recall_not_submitter:
      'Seule la personne qui a envoyé cette demande d’approbation peut la retirer. Contactez le demandeur ou votre administrateur si elle doit être retirée.',
    approval_delegation_not_delegator:
      'Seule la personne à qui appartient cette délégation d’absence peut la modifier. Pour l’arrêter, avancez sa date de fin sans rien changer d’autre, ou supprimez-la.',
    record_owner_change_denied:
      'Vous n’avez pas l’autorisation de changer le propriétaire de cet enregistrement. Contactez votre administrateur s’il doit être réattribué.',
    record_owner_assign_denied:
      'Vous n’avez pas l’autorisation de créer un enregistrement dont le propriétaire est une autre personne. Laissez le propriétaire vide ou indiquez-vous vous-même, ou contactez votre administrateur.',
    record_owner_remove_denied:
      'Vous n’avez pas l’autorisation de retirer le propriétaire de cet enregistrement. Contactez votre administrateur s’il lui faut un autre propriétaire.',
    record_queue_change_denied:
      'Vous n’avez pas l’autorisation de changer la file d’attente de cet enregistrement. Contactez votre administrateur s’il doit être déplacé.',
    record_queue_assign_denied:
      'Vous n’avez pas l’autorisation de créer un enregistrement dans cette file d’attente. Laissez la file d’attente vide ou choisissez-en une dont vous faites partie, ou contactez votre administrateur.',
    record_company_change_denied:
      'Vous n’avez pas l’autorisation de déplacer cet enregistrement vers une autre entreprise. Contactez votre administrateur s’il doit être déplacé.',
    record_company_assign_denied:
      'Vous ne pouvez créer un enregistrement que dans une entreprise dont vous faites partie, ou que couvrent vos autorisations pour ce type d’enregistrement. Laissez l’entreprise vide ou choisissez-en une autre, ou contactez votre administrateur.',
    record_company_unreached:
      'Vous ne pouvez déplacer un enregistrement qu’entre des entreprises dont vous faites partie, ou que couvrent vos autorisations pour ce type d’enregistrement. Contactez votre administrateur s’il doit être déplacé.',
    master_record_edit_denied:
      'Il vous faut un accès en modification à l’enregistrement « {{master}} » auquel appartient cet enregistrement. Contactez le propriétaire de l’enregistrement « {{master}} » ou votre administrateur si vous avez besoin d’y accéder.',
    master_record_edit_denied_opaque:
      'Il vous faut un accès en modification à l’enregistrement parent auquel appartient cet enregistrement. Contactez votre administrateur si vous avez besoin d’y accéder.',
    master_record_read_denied:
      'Il vous faut un accès en lecture à l’enregistrement « {{master}} » auquel appartient cet enregistrement. Contactez le propriétaire de l’enregistrement « {{master}} » ou votre administrateur si vous avez besoin d’y accéder.',
    master_record_read_denied_opaque:
      'Il vous faut un accès en lecture à l’enregistrement parent auquel appartient cet enregistrement. Contactez votre administrateur si vous avez besoin d’y accéder.',
    field_edit_denied:
      'Vous n’avez pas l’autorisation de modifier {{fields}}. Annulez ces modifications et réessayez, ou contactez votre administrateur si vous avez besoin d’y accéder.',
    field_edit_denied_opaque:
      'Vous n’avez pas l’autorisation de modifier un ou plusieurs des champs que vous avez changés. Annulez ces modifications et réessayez, ou contactez votre administrateur si vous avez besoin d’y accéder.',
    field_label_quoted: '« {{label}} »',
    field_label_list_separator: ', ',
    cascade_delete_denied:
      'Cet enregistrement ne peut pas être supprimé : ses enregistrements associés « {{dependentObject}} » le seraient aussi, et vous n’avez pas l’autorisation de les supprimer. Contactez votre administrateur si vous avez besoin d’y accéder.',
    cascade_delete_denied_opaque:
      'Cet enregistrement ne peut pas être supprimé : des enregistrements associés le seraient aussi, et vous n’avez pas l’autorisation de les supprimer. Contactez votre administrateur si vous avez besoin d’y accéder.',
    delete_restricted:
      'Cet enregistrement « {{object}} » est encore référencé par {{count}} enregistrement(s) « {{dependentObject}} » via « {{field}} ». Supprimez-les ou réattribuez-les d’abord.',
    delete_restricted_required:
      'Cet enregistrement « {{object}} » est encore référencé par {{count}} enregistrement(s) « {{dependentObject}} » via « {{field}} », un champ obligatoire qui ne peut pas être vidé. Supprimez-les ou réattribuez-les d’abord.',
    delete_restricted_opaque:
      'Cet enregistrement « {{object}} » est encore référencé par des enregistrements « {{dependentObject}} » via « {{field}} ». Supprimez-les ou réattribuez-les d’abord.',
    delete_restricted_required_opaque:
      'Cet enregistrement « {{object}} » est encore référencé par des enregistrements « {{dependentObject}} » via « {{field}} », un champ obligatoire qui ne peut pas être vidé. Supprimez-les ou réattribuez-les d’abord.',
    unit_delete_primary_people_named:
      'Cette unité commerciale est encore l’unité principale de {{count}} utilisateur(s) : {{names}}. Affectez-les d’abord à une autre unité commerciale, ou désactivez celle-ci au lieu de la supprimer.',
    unit_delete_primary_people:
      'Cette unité commerciale est encore l’unité principale de {{count}} utilisateur(s). Affectez-les d’abord à une autre unité commerciale, ou désactivez celle-ci au lieu de la supprimer.',
    unit_delete_primary_people_opaque:
      'Cette unité commerciale est encore l’unité principale de certains utilisateurs. Affectez-les d’abord à une autre unité commerciale, ou désactivez celle-ci au lieu de la supprimer.',
    delete_cleanup_refused:
      'Cet enregistrement ne peut pas être supprimé, car des enregistrements « {{dependentObject}} » en dépendent encore. Contactez votre administrateur.',
    delete_cleanup_refused_opaque:
      'Cet enregistrement ne peut pas être supprimé, car d’autres enregistrements en dépendent encore. Contactez votre administrateur.',
    duplicate_record: 'Un enregistrement avec cette valeur existe déjà',
    duplicate_record_field: 'Un enregistrement avec la même valeur pour « {{field}} » existe déjà',
    duplicate_record_fields: 'Un enregistrement avec les mêmes valeurs pour {{fields}} existe déjà',
    record_locked:
      'L’enregistrement {{object}} « {{title}} » est verrouillé pendant qu’une approbation est en cours et ne pourra être modifié qu’une fois celle-ci terminée',
    record_locked_unlabeled:
      'L’enregistrement « {{title}} » est verrouillé pendant qu’une approbation est en cours et ne pourra être modifié qu’une fois celle-ci terminée',
    record_locked_untitled:
      'Cet enregistrement « {{object}} » est verrouillé pendant qu’une approbation est en cours et ne pourra être modifié qu’une fois celle-ci terminée',
    record_locked_opaque:
      'Cet enregistrement est verrouillé pendant qu’une approbation est en cours et ne pourra être modifié qu’une fois celle-ci terminée',
    record_closed:
      'L’enregistrement {{object}} « {{title}} » ne peut être ni modifié ni supprimé dans son statut actuel, et ses lignes non plus',
    record_closed_unlabeled:
      'L’enregistrement « {{title}} » ne peut être ni modifié ni supprimé dans son statut actuel, et ses lignes non plus',
    record_closed_untitled:
      'Cet enregistrement « {{object}} » ne peut être ni modifié ni supprimé dans son statut actuel, et ses lignes non plus',
    record_closed_opaque:
      'Cet enregistrement ne peut être ni modifié ni supprimé dans son statut actuel, et ses lignes non plus',
    record_closed_delete_blocked:
      'L’enregistrement {{object}} « {{title}} » ne peut pas être supprimé : sa suppression entraînerait aussi celle d’un enregistrement « {{blockingObject}} » que son statut actuel verrouille, ou de l’une de ses lignes',
    record_closed_delete_blocked_untitled:
      'Cet enregistrement « {{object}} » ne peut pas être supprimé : sa suppression entraînerait aussi celle d’un enregistrement « {{blockingObject}} » que son statut actuel verrouille, ou de l’une de ses lignes',
    record_closed_delete_blocked_opaque:
      'Cet enregistrement ne peut pas être supprimé : sa suppression entraînerait aussi celle d’un enregistrement associé que son statut actuel verrouille, ou de l’une de ses lignes',
    record_closed_unjudged:
      'Il n’a pas été possible de confirmer que cette action est encore permise sur cet enregistrement, donc rien n’a été fait. Si cela se reproduit, contactez votre administrateur.',
    record_saved_unanswered:
      'L’enregistrement « {{object}} » a été enregistré, mais le résultat n’a pas pu être affiché. Ne l’enregistrez pas à nouveau : rechargez la page pour le voir. Si cela se reproduit, contactez votre administrateur.',
    record_saved_unanswered_opaque:
      'L’enregistrement a été enregistré, mais le résultat n’a pas pu être affiché. Ne l’enregistrez pas à nouveau : rechargez la page pour le voir. Si cela se reproduit, contactez votre administrateur.',
    record_deleted_unanswered:
      'L’enregistrement « {{object}} » a été supprimé, mais le résultat n’a pas pu être affiché. Il est inutile de le supprimer à nouveau. Si cela se reproduit, contactez votre administrateur.',
    record_deleted_unanswered_opaque:
      'L’enregistrement a été supprimé, mais le résultat n’a pas pu être affiché. Il est inutile de le supprimer à nouveau. Si cela se reproduit, contactez votre administrateur.',
    record_not_found: 'Cet enregistrement n’existe pas, ou vous n’y avez pas accès.',
    query_field_not_readable:
      'Cette requête filtre, trie ou regroupe selon un champ auquel vous n’avez pas accès. Retirez cette condition et réessayez, ou contactez votre administrateur si vous avez besoin d’y accéder.',
    aggregate_field_not_readable:
      'Cette requête totalise, compte ou regroupe un champ auquel vous n’avez pas accès. Retirez ce champ et réessayez, ou contactez votre administrateur si vous avez besoin d’y accéder.',
    increment_field_not_readable:
      'Cette requête ajoute ou retranche une valeur à un champ auquel vous n’avez pas accès. Contactez votre administrateur si vous avez besoin d’y accéder.',
    delegation_scope_violation:
      'Cette modification sort du périmètre dont l’administration vous a été déléguée. Contactez votre administrateur si elle doit être faite.',
    print_engine_unconfigured:
      'Les enregistrements ne peuvent pas être imprimés dans un fichier : l’impression n’est pas configurée sur ce déploiement. Demandez à un administrateur de la configurer.',
    print_engine_unavailable:
      'Les enregistrements ne peuvent pas être imprimés dans un fichier pour le moment : le moteur d’impression n’est pas prêt. Le journal du serveur en indique la raison.',
    print_timed_out: 'L’enregistrement n’a pas pu être imprimé dans un fichier dans le délai permis.',
    print_failed: 'L’enregistrement n’a pas pu être imprimé dans un fichier à cause d’une erreur sur le serveur.',
    print_caller_unresolved: 'La personne qui a demandé cette impression n’a pas pu être identifiée.',
    action_forward_unavailable:
      "L’action « {{action}} » est une action `type: 'api'` de même origine que ce point d’accès transmet à son `target` ({{target}}) au sein du processus, mais le serveur HTTP de ce déploiement n’expose aucune voie de requête interne au processus (IHttpServer.getRawApp). Opérateur : exécutez un plugin de serveur HTTP qui implémente getRawApp ; l’action n’est pas exécutée en contournant ce point d’accès.",
    action_forward_unavailable_host:
      "L’action « {{action}} » est une action `type: 'api'` de même origine que ce point d’accès transmet à son `target` ({{target}}) au sein du processus, mais le noyau transmis à dispatchAction n’expose aucune voie de requête interne au processus (IHttpServer.getRawApp). Transmettez à dispatchAction le noyau qui sert votre point d’accès HTTP : sur un hôte à plusieurs noyaux, celui qui enregistre `kernel-resolver`, avec l’`environmentId` de l’appel (le noyau propre à un environnement ne possède pas de socket). Sur un noyau unique, exécutez un plugin de serveur HTTP qui implémente getRawApp. L’action n’est pas exécutée en contournant ce point d’accès.",
    action_forward_target_unnamed: 'point d’accès',
    own_door_service_unregistered:
      '{{door}} n’est pas disponible : aucun service {{slot}} n’est enregistré sur ce noyau. C’est {{producer}} qui l’enregistre.',
    own_door_member_missing:
      '{{door}} n’est pas disponible : le service {{slot}} enregistré n’implémente pas {{member}}.',
    own_door_print: 'le point d’accès d’impression',
    own_door_personal_view_delete: 'le point d’accès de suppression des vues personnelles',
    own_door_attachment_mutate: 'les points d’accès des pièces jointes',
    own_door_task_note_delete: 'les points d’accès de suppression des tâches et des notes',
    own_door_calendar_feed: 'les points d’accès de l’abonnement d’agenda',
    own_door_service_unregistered_plural:
      '{{door}} ne sont pas disponibles : aucun service {{slot}} n’est enregistré sur ce noyau. C’est {{producer}} qui l’enregistre.',
    own_door_member_missing_plural:
      '{{door}} ne sont pas disponibles : le service {{slot}} enregistré n’implémente pas {{member}}.',
    comment_doors_service_unregistered:
      'Les points d’accès des commentaires ne sont pas disponibles : aucun service comments n’est enregistré. C’est @objectstack/plugin-audit qui l’enregistre ; composez AuditPlugin sur ce noyau.',
    comment_doors_member_missing:
      'Les points d’accès des commentaires ne sont pas disponibles : le service comments enregistré n’implémente pas handleCommentDoor.',
    webhook_redeliver_service_unregistered:
      'La nouvelle livraison des webhooks n’est pas disponible : aucun service webhooks n’est enregistré. @objectstack/plugin-webhooks l’enregistre une fois installé son contrôle des nouvelles livraisons, qui nécessite le moteur de données et @objectstack/service-messaging ; le journal de démarrage indique lequel manque.',
    webhook_redeliver_member_missing:
      'La nouvelle livraison des webhooks n’est pas disponible : le service webhooks enregistré n’implémente pas handleRedeliver.',
    webhook_test_service_unregistered:
      'L’envoi de test des webhooks n’est pas disponible : aucun service webhooks n’est enregistré. @objectstack/plugin-webhooks l’enregistre une fois installé son contrôle des nouvelles livraisons, qui nécessite le moteur de données et @objectstack/service-messaging ; le journal de démarrage indique lequel manque.',
    webhook_test_member_missing:
      'L’envoi de test des webhooks n’est pas disponible : le service webhooks enregistré n’implémente pas handleTest.',
    approvals_act_service_unregistered:
      'Les pages de décision d’approbation ne sont pas disponibles : aucun service approvals n’est enregistré. Enregistrez @objectstack/plugin-approvals pour les servir.',
    approvals_act_member_missing:
      'Les pages de décision d’approbation ne sont pas disponibles : le service approvals enregistré n’implémente pas handleActionPage.',
    automation_hooks_service_unregistered:
      'Les hooks d’automatisation entrants ne sont pas disponibles : aucun service trigger-api n’est enregistré. Le déclencheur de hooks entrants (@objectstack/trigger-api) sert cette route par ce service ; composez-le sur l’environnement auquel appartient le flux.',
    automation_hooks_member_missing:
      'Les hooks d’automatisation entrants ne sont pas disponibles : le service trigger-api enregistré n’implémente pas handleInboundHook.',
    auth_service_unavailable:
      'Le service d’authentification n’est pas disponible : enregistrez @objectstack/plugin-auth pour activer l’authentification.',
    i18n_service_unavailable: 'Le service i18n n’est pas disponible.',
    mcp_server_unavailable: 'Le serveur MCP n’est pas disponible.',
    meta_layered_view_unsupported:
      'La vue en couches des métadonnées n’est pas prise en charge par cette implémentation du protocole.',
    meta_save_conditions_unsupported:
      'Cet hôte n’a pas de saveMetaItem dans son protocole et ne peut donc pas respecter If-Match, If-None-Match ni ?mode=draft lors d’un enregistrement. Envoyez l’enregistrement sans ces conditions, ou passez par un hôte dont le protocole implémente saveMetaItem.',
    meta_save_unsupported: 'L’enregistrement n’est pas pris en charge.',
    meta_draft_listing_unsupported: 'La liste des brouillons n’est pas prise en charge.',
    meta_stored_migration_unsupported: 'La migration des métadonnées stockées n’est pas prise en charge.',
    packages_draft_publish_unsupported: 'La publication des brouillons n’est pas prise en charge.',
    packages_draft_discard_unsupported: 'L’abandon des brouillons n’est pas pris en charge.',
    packages_commit_history_unsupported: 'L’historique des commits n’est pas pris en charge.',
    packages_commit_revert_unsupported: 'L’annulation d’un commit n’est pas prise en charge.',
    packages_commit_rollback_unsupported: 'Le retour à un commit antérieur n’est pas pris en charge.',
    packages_move_in_unsupported: 'Le déplacement d’éléments isolés dans un package n’est pas pris en charge.',
    packages_duplication_unsupported: 'La duplication de packages n’est pas prise en charge.',
    packages_customization_ensure_unsupported:
      'La création automatique du package de personnalisation n’est pas prise en charge.',
    automation_connector_credentials_unsupported:
      'Les identifiants de connecteur ne sont pas pris en charge par le service d’automatisation de ce déploiement : il n’implémente pas `{{member}}`, un membre facultatif de `IAutomationService`. Rien n’a été lu ni modifié.',
    automation_connector_connections_unsupported:
      'Les connexions de connecteur ne sont pas prises en charge par le service d’automatisation de ce déploiement : il n’implémente pas `{{member}}`, un membre facultatif de `IAutomationService`. Rien n’a été lu ni modifié.',
    automation_flow_clone_unsupported:
      'La copie de flux n’est pas prise en charge : une copie est placée dans un package, et ce déploiement n’a pas de protocole de métadonnées capable de garantir un package de personnalisation et d’y enregistrer un flux.',
    automation_resume_unsupported: 'La reprise n’est pas prise en charge.',
    automation_run_cancel_unsupported:
      'L’annulation d’une exécution n’est pas prise en charge par le service d’automatisation de ce déploiement : il n’implémente pas `cancelRun`, un membre facultatif de `IAutomationService`. Aucune exécution n’a été annulée.',
    automation_run_restore_unsupported:
      'La restauration d’une suspension consommée n’est pas prise en charge par le service d’automatisation de ce déploiement : il n’implémente pas `restoreConsumedSuspension`, un membre facultatif de `IAutomationService`. Aucune suspension n’a été restaurée.',
    automation_screen_lookup_unsupported: 'La consultation des écrans n’est pas prise en charge.',
    automation_runs_list_unsupported:
      'La liste des exécutions d’un flux n’est pas prise en charge par le service d’automatisation de ce déploiement : il n’implémente pas `listRunsPage`, un membre facultatif de `IAutomationService`. Aucune exécution n’a été listée.',
    automation_run_reads_within_unsupported:
      'Le service d’automatisation de ce déploiement ne peut pas fournir les exécutions d’un flux à un membre d’une organisation : il n’implémente pas `runReadsWithin`, un membre facultatif de `IAutomationService`. Aucune exécution n’a été lue.',
    action_activation_ledger_unsupported:
      'Le moteur de données de ce déploiement n’implémente pas le registre d’activation des métadonnées de package (ADR-0126 §8), une action issue d’un package ne peut donc pas être désactivée ici.',
    catalog_activation_ledger_missing_on:
      'Ce déploiement n’a pas de registre d’activation ({{table}}, ADR-0126 §4), cet élément ne peut donc pas être activé ici : {{noun}} « {{name}} ».',
    catalog_activation_ledger_missing_off:
      'Ce déploiement n’a pas de registre d’activation ({{table}}, ADR-0126 §4), cet élément ne peut donc pas être désactivé ici : {{noun}} « {{name}} ».',
    catalog_activation_noun_position: 'poste',
    catalog_activation_noun_permission: 'ensemble d’autorisations',
    catalog_activation_noun_sharing_rule: 'règle de partage déclarée',
    catalog_activation_noun_webhook: 'webhook déclaré',
    catalog_activation_noun_queue: 'file d’attente déclarée',
    catalog_activation_noun_assignment_rule: 'règle d’attribution déclarée',
    catalog_activation_noun_agent: 'agent IA',
    permission_set_clone_pair_unsupported:
      'L’ensemble d’autorisations « {{name}} » est fourni par le package en lecture seule « {{packageId}} » : sa copie doit donc aller dans le package de personnalisation associé, et le protocole de métadonnées de ce déploiement ne peut pas en garantir un.',
    permission_set_clone_no_protocol:
      'Ce déploiement n’a pas de protocole de métadonnées pour enregistrer la copie, un ensemble d’autorisations ne peut donc pas être copié ici.',
    object_default_visibility_pair_unsupported:
      'L’objet « {{name}} » est fourni par le package « {{packageId}} » : sa visibilité par défaut ajustée doit donc aller dans le package de personnalisation associé, et le protocole de métadonnées de ce déploiement ne peut pas en garantir un. Rien n’a été enregistré.',
    permission_set_adjustment_pair_unsupported:
      'L’ensemble d’autorisations « {{name}} » est fourni par le package « {{packageId}} » : son ajustement doit donc aller dans le package de personnalisation associé, et le protocole de métadonnées de ce déploiement ne peut pas en garantir un. Rien n’a été enregistré.',
    security_audience_reopen_unsupported:
      'Le service de sécurité de ce déploiement n’implémente pas la réouverture d’une suggestion d’audience ignorée, elle reste donc ignorée.',
    share_links_unconfigured: 'Le partage n’est pas configuré.',
    capability_unavailable_install: 'Installez {{package}} pour l’activer.',
    capability_unavailable_unshipped:
      'Aucune implémentation n’est fournie pour l’emplacement « {{slot}} » : enregistrez-y un service pour l’activer.',
    capability_unavailable_ui:
      'Assuré par le service de protocole : enregistrez MetadataPlugin (@objectstack/metadata-protocol) pour l’activer.',
    capability_unavailable_ai:
      'Fourni par @objectstack/service-ai dans ObjectOS Cloud/Enterprise ; aucune implémentation n’est fournie dans le framework ouvert.',
    capability_unavailable_search:
      'Aucune implémentation n’est fournie pour l’emplacement « search », destiné à un moteur de recherche dédié (Elasticsearch/Meilisearch) : enregistrez-y un service pour l’activer. La recherche entre objets n’en dépend pas : GET {basePath}/search est servi par le protocole lui-même, et c’est capabilities.search, et non cet emplacement, qui indique si cet hôte la propose.',
    job_run_again_not_found: 'Cette tâche en arrière-plan, ou cette exécution, n’existe plus.',
    job_run_again_inactive: '« {{job}} » est désactivée, ou son package l’est. Activez-la d’abord, puis relancez-la.',
    job_run_again_not_loaded:
      '« {{job}} » n’est pas chargée sur le serveur qui a répondu, donc rien n’a été lancé. Réessayez ; si cela persiste, adressez-vous à un développeur.',
    job_run_again_running:
      '« {{job}} » est en cours d’exécution, donc rien n’a été lancé. Son résultat figurera dans les exécutions de tâches.',
    job_run_again_last_run_succeeded: 'La dernière exécution de « {{job}} » a réussi, il n’y a donc rien à relancer.',
    job_run_again_never_run: '« {{job}} » n’a encore aucune exécution terminée, il n’y a donc rien à relancer.',
    job_run_again_newer_run:
      '« {{job}} » a une exécution plus récente, lancée le {{startedAt}}, donc rien n’a été lancé à partir de celle-ci. Si cette exécution plus récente a échoué aussi, relancez la tâche à partir d’elle.',
    job_run_again_already_delivered:
      '« {{job}} » a déjà fait son travail pour cette période et n’a donc pas été relancée. Une nouvelle exécution enverrait tout une seconde fois.',
    job_run_again_unavailable:
      'Le serveur n’a pas pu vérifier les exécutions de cette tâche, ou n’a pas pu en enregistrer une nouvelle, donc rien n’a été lancé. Réessayez plus tard.',
    job_run_again_unsupported:
      'Les tâches ne peuvent pas être relancées sur ce déploiement : son service de tâches ne le permet pas.',
  },
  'pt-BR': {
    permission_denied:
      'Você não tem permissão para realizar esta ação. Entre em contato com o administrador se precisar de acesso.',
    agent_private_object:
      'Este aplicativo marca estes registros como privados. Um assistente conectado por login no navegador não pode lê-los nem alterá-los, mesmo para uma pessoa que pode. Use o próprio aplicativo para estes registros.',
    docs_sign_in_required: 'Entre na sua conta para ler esta documentação.',
    docs_permission_set_required:
      'Somente quem tem um determinado conjunto de permissões pode ler esta documentação, e você não o tem.',
    docs_capability_required:
      'Somente quem tem uma determinada capacidade pode ler esta documentação, e você não a tem.',
    docs_permission_set_or_capability_required:
      'Somente quem tem um determinado conjunto de permissões ou uma determinada capacidade pode ler esta documentação, e você não tem nenhum dos dois.',
    record_access_denied:
      'Você não tem acesso a este registro. Entre em contato com o proprietário dele ou com o administrador se precisar de acesso.',
    record_change_not_allowed:
      'Você não pode salvar este registro com os valores informados. Altere-os e tente novamente, ou entre em contato com o administrador se precisar de acesso.',
    company_limit_one:
      'Esta edição permite uma empresa por organização. Para adicionar outra, é necessária uma licença Enterprise. As empresas existentes não são afetadas.',
    company_limit_number:
      'Sua licença permite {{allowed}} empresas por organização. Para adicionar outra, é necessária uma licença que permita mais. As empresas existentes não são afetadas.',
    company_limit_ended:
      'Sua licença Enterprise expirou, portanto não é possível adicionar empresas. As empresas existentes não são afetadas.',
    company_limit_unconfirmed:
      'Não foi possível confirmar a licença, portanto não é possível adicionar empresas agora. As empresas existentes não são afetadas.',
    record_write_denied:
      'Você não tem acesso para alterar ou excluir este registro. Entre em contato com o proprietário dele ou com o administrador se precisar fazer alterações.',
    approval_recall_not_submitter:
      'Somente a pessoa que enviou esta solicitação de aprovação pode retirá-la. Entre em contato com o solicitante ou com o administrador se for preciso retirá-la.',
    approval_delegation_not_delegator:
      'Somente a pessoa a quem pertence esta delegação de ausência pode alterá-la. Para interrompê-la, defina um término anterior sem mudar mais nada, ou exclua-a.',
    record_owner_change_denied:
      'Você não tem permissão para alterar o proprietário deste registro. Entre em contato com o administrador se for preciso reatribuí-lo.',
    record_owner_assign_denied:
      'Você não tem permissão para criar um registro cujo proprietário seja outra pessoa. Deixe o proprietário em branco ou indique a si mesmo, ou entre em contato com o administrador.',
    record_owner_remove_denied:
      'Você não tem permissão para remover o proprietário deste registro. Entre em contato com o administrador se ele precisar de outro proprietário.',
    record_queue_change_denied:
      'Você não tem permissão para alterar a fila em que este registro está. Entre em contato com o administrador se for preciso movê-lo.',
    record_queue_assign_denied:
      'Você não tem permissão para criar um registro nessa fila. Deixe a fila em branco ou escolha uma da qual você faça parte, ou entre em contato com o administrador.',
    record_company_change_denied:
      'Você não tem permissão para mover este registro para outra empresa. Entre em contato com o administrador se for preciso movê-lo.',
    record_company_assign_denied:
      'Você só pode criar um registro em uma empresa da qual faça parte ou que suas permissões para este tipo de registro abranjam. Deixe a empresa em branco ou escolha outra, ou entre em contato com o administrador.',
    record_company_unreached:
      'Você só pode mover um registro entre empresas das quais faça parte ou que suas permissões para este tipo de registro abranjam. Entre em contato com o administrador se for preciso movê-lo.',
    master_record_edit_denied:
      'Você precisa de acesso de edição ao registro de “{{master}}” ao qual este registro pertence. Entre em contato com o proprietário desse registro de “{{master}}” ou com o administrador se precisar de acesso.',
    master_record_edit_denied_opaque:
      'Você precisa de acesso de edição ao registro principal ao qual este registro pertence. Entre em contato com o administrador se precisar de acesso.',
    master_record_read_denied:
      'Você precisa de acesso de leitura ao registro de “{{master}}” ao qual este registro pertence. Entre em contato com o proprietário desse registro de “{{master}}” ou com o administrador se precisar de acesso.',
    master_record_read_denied_opaque:
      'Você precisa de acesso de leitura ao registro principal ao qual este registro pertence. Entre em contato com o administrador se precisar de acesso.',
    field_edit_denied:
      'Você não tem permissão para editar {{fields}}. Desfaça essas alterações e tente novamente, ou entre em contato com o administrador se precisar de acesso.',
    field_edit_denied_opaque:
      'Você não tem permissão para editar um ou mais dos campos que alterou. Desfaça essas alterações e tente novamente, ou entre em contato com o administrador se precisar de acesso.',
    field_label_quoted: '“{{label}}”',
    field_label_list_separator: ', ',
    cascade_delete_denied:
      'Não é possível excluir este registro porque os registros relacionados de “{{dependentObject}}” também seriam excluídos, e você não tem permissão para excluí-los. Entre em contato com o administrador se precisar de acesso.',
    cascade_delete_denied_opaque:
      'Não é possível excluir este registro porque registros relacionados também seriam excluídos, e você não tem permissão para excluí-los. Entre em contato com o administrador se precisar de acesso.',
    delete_restricted:
      'Este registro de “{{object}}” ainda é referenciado por {{count}} registro(s) de “{{dependentObject}}” por meio de “{{field}}”. Exclua-os ou reatribua-os primeiro.',
    delete_restricted_required:
      'Este registro de “{{object}}” ainda é referenciado por {{count}} registro(s) de “{{dependentObject}}” por meio de “{{field}}”, um campo obrigatório que não pode ficar em branco. Exclua-os ou reatribua-os primeiro.',
    delete_restricted_opaque:
      'Este registro de “{{object}}” ainda é referenciado por registros de “{{dependentObject}}” por meio de “{{field}}”. Exclua-os ou reatribua-os primeiro.',
    delete_restricted_required_opaque:
      'Este registro de “{{object}}” ainda é referenciado por registros de “{{dependentObject}}” por meio de “{{field}}”, um campo obrigatório que não pode ficar em branco. Exclua-os ou reatribua-os primeiro.',
    unit_delete_primary_people_named:
      'Esta unidade de negócios ainda é a unidade principal de {{count}} usuário(s): {{names}}. Transfira-os primeiro para outra unidade de negócios, ou desative esta em vez de excluí-la.',
    unit_delete_primary_people:
      'Esta unidade de negócios ainda é a unidade principal de {{count}} usuário(s). Transfira-os primeiro para outra unidade de negócios, ou desative esta em vez de excluí-la.',
    unit_delete_primary_people_opaque:
      'Esta unidade de negócios ainda é a unidade principal de alguns usuários. Transfira-os primeiro para outra unidade de negócios, ou desative esta em vez de excluí-la.',
    delete_cleanup_refused:
      'Não é possível excluir este registro porque registros de “{{dependentObject}}” ainda dependem dele. Entre em contato com o administrador.',
    delete_cleanup_refused_opaque:
      'Não é possível excluir este registro porque outros registros ainda dependem dele. Entre em contato com o administrador.',
    duplicate_record: 'Já existe um registro com este valor',
    duplicate_record_field: 'Já existe um registro com o mesmo valor em “{{field}}”',
    duplicate_record_fields: 'Já existe um registro com os mesmos valores em {{fields}}',
    record_locked:
      'O registro de {{object}} “{{title}}” está bloqueado enquanto há uma aprovação em andamento e só poderá ser editado quando ela for concluída',
    record_locked_unlabeled:
      'O registro “{{title}}” está bloqueado enquanto há uma aprovação em andamento e só poderá ser editado quando ela for concluída',
    record_locked_untitled:
      'Este registro de “{{object}}” está bloqueado enquanto há uma aprovação em andamento e só poderá ser editado quando ela for concluída',
    record_locked_opaque:
      'Este registro está bloqueado enquanto há uma aprovação em andamento e só poderá ser editado quando ela for concluída',
    record_closed:
      'O registro de {{object}} “{{title}}” não pode ser alterado nem excluído no status atual, e suas linhas também não',
    record_closed_unlabeled:
      'O registro “{{title}}” não pode ser alterado nem excluído no status atual, e suas linhas também não',
    record_closed_untitled:
      'Este registro de “{{object}}” não pode ser alterado nem excluído no status atual, e suas linhas também não',
    record_closed_opaque: 'Este registro não pode ser alterado nem excluído no status atual, e suas linhas também não',
    record_closed_delete_blocked:
      'O registro de {{object}} “{{title}}” não pode ser excluído: isso também excluiria um registro relacionado de “{{blockingObject}}” que está bloqueado pelo status atual, ou uma de suas linhas',
    record_closed_delete_blocked_untitled:
      'Este registro de “{{object}}” não pode ser excluído: isso também excluiria um registro relacionado de “{{blockingObject}}” que está bloqueado pelo status atual, ou uma de suas linhas',
    record_closed_delete_blocked_opaque:
      'Este registro não pode ser excluído: isso também excluiria um registro relacionado que está bloqueado pelo status atual, ou uma de suas linhas',
    record_closed_unjudged:
      'Não foi possível confirmar que esta ação ainda é permitida neste registro, portanto nada foi feito. Se isso continuar acontecendo, entre em contato com o administrador.',
    record_saved_unanswered:
      'O registro de “{{object}}” foi salvo, mas não foi possível mostrar o resultado. Não o salve de novo: recarregue a página para vê-lo. Se isso continuar acontecendo, entre em contato com o administrador.',
    record_saved_unanswered_opaque:
      'O registro foi salvo, mas não foi possível mostrar o resultado. Não o salve de novo: recarregue a página para vê-lo. Se isso continuar acontecendo, entre em contato com o administrador.',
    record_deleted_unanswered:
      'O registro de “{{object}}” foi excluído, mas não foi possível mostrar o resultado. Não é necessário excluí-lo de novo. Se isso continuar acontecendo, entre em contato com o administrador.',
    record_deleted_unanswered_opaque:
      'O registro foi excluído, mas não foi possível mostrar o resultado. Não é necessário excluí-lo de novo. Se isso continuar acontecendo, entre em contato com o administrador.',
    record_not_found: 'Este registro não existe ou você não tem acesso a ele.',
    query_field_not_readable:
      'Esta solicitação filtra, ordena ou agrupa por um campo ao qual você não tem acesso. Remova essa condição e tente novamente, ou entre em contato com o administrador se precisar de acesso.',
    aggregate_field_not_readable:
      'Esta solicitação totaliza, conta ou agrupa um campo ao qual você não tem acesso. Remova esse campo e tente novamente, ou entre em contato com o administrador se precisar de acesso.',
    increment_field_not_readable:
      'Esta solicitação soma ou subtrai em um campo ao qual você não tem acesso. Entre em contato com o administrador se precisar de acesso.',
    delegation_scope_violation:
      'Esta alteração está fora do escopo que lhe foi delegado para administrar. Entre em contato com o administrador se for preciso fazê-la.',
    print_engine_unconfigured:
      'Não é possível imprimir registros em um arquivo: a impressão não está configurada nesta implantação. Peça a um administrador que a configure.',
    print_engine_unavailable:
      'Não é possível imprimir registros em um arquivo no momento: o mecanismo de impressão não está pronto. O log do servidor registra o motivo.',
    print_timed_out: 'Não foi possível imprimir o registro em um arquivo dentro do tempo permitido.',
    print_failed: 'Não foi possível imprimir o registro em um arquivo por causa de um erro no servidor.',
    print_caller_unresolved: 'Não foi possível identificar quem solicitou esta impressão.',
    action_forward_unavailable:
      "A ação “{{action}}” é uma ação `type: 'api'` da mesma origem cujo `target` ({{target}}) este ponto de acesso encaminha dentro do processo, mas o servidor HTTP desta implantação não expõe nenhum caminho de requisição interno ao processo (IHttpServer.getRawApp). Operador: execute um plugin de servidor HTTP que implemente getRawApp; a ação não é executada contornando este ponto de acesso.",
    action_forward_unavailable_host:
      "A ação “{{action}}” é uma ação `type: 'api'` da mesma origem cujo `target` ({{target}}) este ponto de acesso encaminha dentro do processo, mas o kernel passado para dispatchAction não expõe nenhum caminho de requisição interno ao processo (IHttpServer.getRawApp). Passe para dispatchAction o kernel que atende o seu ponto de acesso HTTP: em um host com vários kernels, o kernel que registra `kernel-resolver`, com o `environmentId` da chamada (o kernel próprio de um ambiente não possui socket). Em um único kernel, execute um plugin de servidor HTTP que implemente getRawApp. A ação não é executada contornando este ponto de acesso.",
    action_forward_target_unnamed: 'ponto de acesso',
    own_door_service_unregistered:
      '{{door}} não está disponível: nenhum serviço {{slot}} está registrado neste kernel. Quem o registra é {{producer}}.',
    own_door_member_missing: '{{door}} não está disponível: o serviço {{slot}} registrado não implementa {{member}}.',
    own_door_print: 'a rota de impressão',
    own_door_personal_view_delete: 'a rota para excluir visualizações pessoais',
    own_door_attachment_mutate: 'as rotas de anexos',
    own_door_task_note_delete: 'as rotas para excluir tarefas e notas',
    own_door_calendar_feed: 'as rotas da assinatura de calendário',
    own_door_service_unregistered_plural:
      '{{door}} não estão disponíveis: nenhum serviço {{slot}} está registrado neste kernel. Quem o registra é {{producer}}.',
    own_door_member_missing_plural:
      '{{door}} não estão disponíveis: o serviço {{slot}} registrado não implementa {{member}}.',
    comment_doors_service_unregistered:
      'Os pontos de acesso de comentários não estão disponíveis: nenhum serviço comments está registrado. Quem o registra é @objectstack/plugin-audit; componha AuditPlugin neste kernel.',
    comment_doors_member_missing:
      'Os pontos de acesso de comentários não estão disponíveis: o serviço comments registrado não implementa handleCommentDoor.',
    webhook_redeliver_service_unregistered:
      'O reenvio de webhooks não está disponível: nenhum serviço webhooks está registrado. @objectstack/plugin-webhooks o registra depois de instalar sua verificação de reenvios, que precisa do mecanismo de dados e de @objectstack/service-messaging; o log de inicialização informa qual deles está faltando.',
    webhook_redeliver_member_missing:
      'O reenvio de webhooks não está disponível: o serviço webhooks registrado não implementa handleRedeliver.',
    webhook_test_service_unregistered:
      'O envio de teste de webhooks não está disponível: nenhum serviço webhooks está registrado. @objectstack/plugin-webhooks o registra depois de instalar sua verificação de reenvios, que precisa do mecanismo de dados e de @objectstack/service-messaging; o log de inicialização informa qual deles está faltando.',
    webhook_test_member_missing:
      'O envio de teste de webhooks não está disponível: o serviço webhooks registrado não implementa handleTest.',
    approvals_act_service_unregistered:
      'As páginas de decisão de aprovação não estão disponíveis: nenhum serviço approvals está registrado. Registre @objectstack/plugin-approvals para disponibilizá-las.',
    approvals_act_member_missing:
      'As páginas de decisão de aprovação não estão disponíveis: o serviço approvals registrado não implementa handleActionPage.',
    automation_hooks_service_unregistered:
      'Os hooks de automação de entrada não estão disponíveis: nenhum serviço trigger-api está registrado. O gatilho de hooks de entrada (@objectstack/trigger-api) atende esta rota por meio desse serviço; componha-o no ambiente ao qual o fluxo pertence.',
    automation_hooks_member_missing:
      'Os hooks de automação de entrada não estão disponíveis: o serviço trigger-api registrado não implementa handleInboundHook.',
    auth_service_unavailable:
      'O serviço de autenticação não está disponível: registre @objectstack/plugin-auth para ativar a autenticação.',
    i18n_service_unavailable: 'O serviço i18n não está disponível.',
    mcp_server_unavailable: 'O servidor MCP não está disponível.',
    meta_layered_view_unsupported:
      'A visualização de metadados em camadas não é compatível com esta implementação do protocolo.',
    meta_save_conditions_unsupported:
      'Este host não tem saveMetaItem no protocolo, portanto não consegue respeitar If-Match, If-None-Match nem ?mode=draft ao salvar. Envie o salvamento sem essas condições, ou salve por um host cujo protocolo implemente saveMetaItem.',
    meta_save_unsupported: 'Não há suporte para salvar.',
    meta_draft_listing_unsupported: 'Não há suporte para listar rascunhos.',
    meta_stored_migration_unsupported: 'Não há suporte para migrar metadados armazenados.',
    packages_draft_publish_unsupported: 'Não há suporte para publicar rascunhos.',
    packages_draft_discard_unsupported: 'Não há suporte para descartar rascunhos.',
    packages_commit_history_unsupported: 'Não há suporte para o histórico de commits.',
    packages_commit_revert_unsupported: 'Não há suporte para desfazer um commit.',
    packages_commit_rollback_unsupported: 'Não há suporte para voltar a um commit anterior.',
    packages_move_in_unsupported: 'Não há suporte para mover itens avulsos para um pacote.',
    packages_duplication_unsupported: 'Não há suporte para duplicar pacotes.',
    packages_customization_ensure_unsupported: 'Não há suporte para garantir um pacote de personalização.',
    automation_connector_credentials_unsupported:
      'O serviço de automação desta implantação não oferece suporte a credenciais de conectores: ele não implementa `{{member}}`, um membro opcional de `IAutomationService`. Nada foi lido nem alterado.',
    automation_connector_connections_unsupported:
      'O serviço de automação desta implantação não oferece suporte a conexões de conectores: ele não implementa `{{member}}`, um membro opcional de `IAutomationService`. Nada foi lido nem alterado.',
    automation_flow_clone_unsupported:
      'Não há suporte para copiar fluxos: a cópia fica em um pacote, e esta implantação não tem um protocolo de metadados capaz de garantir um pacote de personalização e salvar um fluxo nele.',
    automation_resume_unsupported: 'Não há suporte para retomar.',
    automation_run_cancel_unsupported:
      'O serviço de automação desta implantação não oferece suporte ao cancelamento de uma execução: ele não implementa `cancelRun`, um membro opcional de `IAutomationService`. Nenhuma execução foi cancelada.',
    automation_run_restore_unsupported:
      'O serviço de automação desta implantação não oferece suporte à restauração de uma suspensão consumida: ele não implementa `restoreConsumedSuspension`, um membro opcional de `IAutomationService`. Nenhuma suspensão foi restaurada.',
    automation_screen_lookup_unsupported: 'Não há suporte para consultar telas.',
    automation_runs_list_unsupported:
      'O serviço de automação desta implantação não oferece suporte à listagem das execuções de um fluxo: ele não implementa `listRunsPage`, um membro opcional de `IAutomationService`. Nenhuma execução foi listada.',
    automation_run_reads_within_unsupported:
      'O serviço de automação desta implantação não consegue fornecer as execuções de um fluxo a um membro de uma organização: ele não implementa `runReadsWithin`, um membro opcional de `IAutomationService`. Nenhuma execução foi lida.',
    action_activation_ledger_unsupported:
      'O mecanismo de dados desta implantação não implementa o registro de ativação de metadados de pacotes (ADR-0126 §8), portanto uma ação de um pacote não pode ser desativada aqui.',
    catalog_activation_ledger_missing_on:
      'Esta implantação não tem o registro de ativação ({{table}}, ADR-0126 §4), portanto este item não pode ser ativado aqui: {{noun}} “{{name}}”.',
    catalog_activation_ledger_missing_off:
      'Esta implantação não tem o registro de ativação ({{table}}, ADR-0126 §4), portanto este item não pode ser desativado aqui: {{noun}} “{{name}}”.',
    catalog_activation_noun_position: 'cargo',
    catalog_activation_noun_permission: 'conjunto de permissões',
    catalog_activation_noun_sharing_rule: 'regra de compartilhamento declarada',
    catalog_activation_noun_webhook: 'webhook declarado',
    catalog_activation_noun_queue: 'fila declarada',
    catalog_activation_noun_assignment_rule: 'regra de atribuição declarada',
    catalog_activation_noun_agent: 'agente',
    permission_set_clone_pair_unsupported:
      'O conjunto de permissões “{{name}}” é fornecido pelo pacote somente leitura “{{packageId}}”, portanto a cópia dele deve ficar no pacote de personalização correspondente, e o protocolo de metadados desta implantação não consegue garantir um.',
    permission_set_clone_no_protocol:
      'Esta implantação não tem um protocolo de metadados pelo qual salvar a cópia, portanto um conjunto de permissões não pode ser copiado aqui.',
    object_default_visibility_pair_unsupported:
      'O objeto “{{name}}” é fornecido pelo pacote “{{packageId}}”, portanto a visibilidade padrão ajustada dele deve ficar no pacote de personalização correspondente, e o protocolo de metadados desta implantação não consegue garantir um. Nada foi salvo.',
    permission_set_adjustment_pair_unsupported:
      'O conjunto de permissões “{{name}}” é fornecido pelo pacote “{{packageId}}”, portanto o ajuste dele deve ficar no pacote de personalização correspondente, e o protocolo de metadados desta implantação não consegue garantir um. Nada foi salvo.',
    security_audience_reopen_unsupported:
      'O serviço de segurança desta implantação não implementa a reabertura de uma sugestão de público dispensada, portanto ela continua dispensada.',
    share_links_unconfigured: 'O compartilhamento não está configurado.',
    capability_unavailable_install: 'Instale {{package}} para ativar.',
    capability_unavailable_unshipped:
      'Nenhuma implementação é fornecida para o slot “{{slot}}”: registre um serviço nele para ativá-lo.',
    capability_unavailable_ui:
      'Fornecido pelo serviço de protocolo: registre MetadataPlugin (@objectstack/metadata-protocol) para ativar.',
    capability_unavailable_ai:
      'Fornecido por @objectstack/service-ai no ObjectOS Cloud/Enterprise; nenhuma implementação é fornecida no framework aberto.',
    capability_unavailable_search:
      'Nenhuma implementação é fornecida para o slot “search”, destinado a um mecanismo de busca dedicado (Elasticsearch/Meilisearch): registre um serviço nele para ativá-lo. A busca entre objetos não depende dele: GET {basePath}/search é atendido pelo próprio protocolo, e quem informa se ela está disponível neste host é capabilities.search, não este slot.',
    job_run_again_not_found: 'Esta tarefa em segundo plano, ou esta execução dela, não existe mais.',
    job_run_again_inactive:
      '“{{job}}” está desativada, ou o pacote dela está. Ative-a primeiro e depois execute-a novamente.',
    job_run_again_not_loaded:
      '“{{job}}” não está carregada no servidor que respondeu, portanto nada foi iniciado. Tente novamente; se continuar assim, fale com um desenvolvedor.',
    job_run_again_running:
      '“{{job}}” está em execução agora, portanto nada foi iniciado. O resultado aparecerá nas execuções de tarefas.',
    job_run_again_last_run_succeeded:
      'A última execução de “{{job}}” foi bem-sucedida, portanto não há nada a executar novamente.',
    job_run_again_never_run:
      '“{{job}}” ainda não tem nenhuma execução concluída, portanto não há nada a executar novamente.',
    job_run_again_newer_run:
      '“{{job}}” tem uma execução mais recente, iniciada em {{startedAt}}, portanto nada foi iniciado a partir desta. Se aquela também falhou, execute novamente a partir dela.',
    job_run_again_already_delivered:
      '“{{job}}” já fez seu trabalho neste período, portanto não foi executada novamente. Outra execução enviaria tudo uma segunda vez.',
    job_run_again_unavailable:
      'O servidor não conseguiu verificar as execuções desta tarefa, ou não conseguiu registrar uma nova, portanto nada foi iniciado. Tente novamente mais tarde.',
    job_run_again_unsupported:
      'Não é possível executar tarefas novamente nesta implantação: o serviço de tarefas dela não oferece suporte a isso.',
  },
  ru: {
    permission_denied: 'У вас нет прав на это действие. Если вам нужен доступ, обратитесь к администратору.',
    agent_private_object:
      'Это приложение помечает эти записи как закрытые. Помощник, подключённый через вход в браузере, не может читать или изменять их, даже если это может сам человек. Работайте с этими записями в самом приложении.',
    docs_sign_in_required: 'Войдите, чтобы прочитать эту документацию.',
    docs_permission_set_required:
      'Эту документацию могут читать только те, у кого есть определённый набор разрешений, а у вас его нет.',
    docs_capability_required:
      'Эту документацию могут читать только те, у кого есть определённая возможность, а у вас её нет.',
    docs_permission_set_or_capability_required:
      'Эту документацию могут читать только те, у кого есть определённый набор разрешений или возможность, а у вас нет ни того, ни другого.',
    record_access_denied:
      'У вас нет доступа к этой записи. Если вам нужен доступ, обратитесь к её владельцу или к администратору.',
    record_change_not_allowed:
      'Вы не можете сохранить эту запись с введёнными значениями. Измените их и повторите попытку или обратитесь к администратору, если вам нужен доступ.',
    company_limit_one:
      'В этой редакции у организации может быть одна компания. Чтобы добавить ещё одну, нужна лицензия Enterprise. На существующие компании это не влияет.',
    company_limit_number:
      'Ваша лицензия допускает такое число компаний в организации: {{allowed}}. Чтобы добавить ещё одну, нужна лицензия на большее число. На существующие компании это не влияет.',
    company_limit_ended:
      'Срок действия вашей лицензии Enterprise истёк, поэтому добавить компанию нельзя. На существующие компании это не влияет.',
    company_limit_unconfirmed:
      'Не удалось подтвердить лицензию, поэтому сейчас добавить компанию нельзя. На существующие компании это не влияет.',
    record_write_denied:
      'У вас нет доступа, чтобы изменить или удалить эту запись. Если нужно внести изменения, обратитесь к её владельцу или к администратору.',
    approval_recall_not_submitter:
      'Отозвать этот запрос на согласование может только тот, кто его отправил. Если запрос нужно отозвать, обратитесь к отправителю или к администратору.',
    approval_delegation_not_delegator:
      'Изменить это делегирование на время отсутствия может только тот, кому оно принадлежит. Чтобы прекратить его, укажите более раннее время окончания, больше ничего не меняя, или удалите его.',
    record_owner_change_denied:
      'У вас нет прав менять владельца этой записи. Если её нужно передать, обратитесь к администратору.',
    record_owner_assign_denied:
      'У вас нет прав создавать запись, владельцем которой будет кто-то другой. Оставьте владельца пустым или укажите себя либо обратитесь к администратору.',
    record_owner_remove_denied:
      'У вас нет прав убирать владельца этой записи. Если ей нужен другой владелец, обратитесь к администратору.',
    record_queue_change_denied:
      'У вас нет прав менять очередь этой записи. Если её нужно переместить, обратитесь к администратору.',
    record_queue_assign_denied:
      'У вас нет прав создавать запись в этой очереди. Оставьте очередь пустой или выберите ту, в которой вы состоите, либо обратитесь к администратору.',
    record_company_change_denied:
      'У вас нет прав переносить эту запись в другую компанию. Если её нужно перенести, обратитесь к администратору.',
    record_company_assign_denied:
      'Создать запись можно только в компании, к которой вы относитесь или на которую распространяются ваши права на записи этого вида. Оставьте компанию пустой или выберите другую либо обратитесь к администратору.',
    record_company_unreached:
      'Переносить запись можно только между компаниями, к которым вы относитесь или на которые распространяются ваши права на записи этого вида. Если её нужно перенести, обратитесь к администратору.',
    master_record_edit_denied:
      'Вам нужен доступ на редактирование записи «{{master}}», к которой относится эта запись. Если вам нужен доступ, обратитесь к владельцу записи «{{master}}» или к администратору.',
    master_record_edit_denied_opaque:
      'Вам нужен доступ на редактирование родительской записи, к которой относится эта запись. Если вам нужен доступ, обратитесь к администратору.',
    master_record_read_denied:
      'Вам нужен доступ на чтение записи «{{master}}», к которой относится эта запись. Если вам нужен доступ, обратитесь к владельцу записи «{{master}}» или к администратору.',
    master_record_read_denied_opaque:
      'Вам нужен доступ на чтение родительской записи, к которой относится эта запись. Если вам нужен доступ, обратитесь к администратору.',
    field_edit_denied:
      'У вас нет прав редактировать {{fields}}. Отмените эти изменения и повторите попытку или обратитесь к администратору, если вам нужен доступ.',
    field_edit_denied_opaque:
      'У вас нет прав редактировать одно или несколько изменённых полей. Отмените эти изменения и повторите попытку или обратитесь к администратору, если вам нужен доступ.',
    field_label_quoted: '«{{label}}»',
    field_label_list_separator: ', ',
    cascade_delete_denied:
      'Эту запись нельзя удалить: вместе с ней будут удалены связанные записи «{{dependentObject}}», а у вас нет прав на их удаление. Если вам нужен доступ, обратитесь к администратору.',
    cascade_delete_denied_opaque:
      'Эту запись нельзя удалить: вместе с ней будут удалены связанные записи, а у вас нет прав на их удаление. Если вам нужен доступ, обратитесь к администратору.',
    delete_restricted:
      'На эту запись «{{object}}» ещё ссылаются записи «{{dependentObject}}» через поле «{{field}}» (количество: {{count}}). Сначала удалите или переназначьте их.',
    delete_restricted_required:
      'На эту запись «{{object}}» ещё ссылаются записи «{{dependentObject}}» через поле «{{field}}» (количество: {{count}}). Это поле обязательное, и очистить его нельзя. Сначала удалите или переназначьте эти записи.',
    delete_restricted_opaque:
      'На эту запись «{{object}}» ещё ссылаются записи «{{dependentObject}}» через поле «{{field}}». Сначала удалите или переназначьте их.',
    delete_restricted_required_opaque:
      'На эту запись «{{object}}» ещё ссылаются записи «{{dependentObject}}» через поле «{{field}}». Это поле обязательное, и очистить его нельзя. Сначала удалите или переназначьте эти записи.',
    unit_delete_primary_people_named:
      'Для некоторых пользователей это бизнес-подразделение всё ещё основное ({{count}}): {{names}}. Сначала переведите их в другое подразделение или отключите это, не удаляя.',
    unit_delete_primary_people:
      'Для некоторых пользователей это бизнес-подразделение всё ещё основное (количество: {{count}}). Сначала переведите их в другое подразделение или отключите это, не удаляя.',
    unit_delete_primary_people_opaque:
      'Для некоторых пользователей это бизнес-подразделение всё ещё основное. Сначала переведите их в другое подразделение или отключите это, не удаляя.',
    delete_cleanup_refused:
      'Эту запись нельзя удалить: от неё ещё зависят записи «{{dependentObject}}». Обратитесь к администратору.',
    delete_cleanup_refused_opaque:
      'Эту запись нельзя удалить: от неё ещё зависят другие записи. Обратитесь к администратору.',
    duplicate_record: 'Запись с таким значением уже существует',
    duplicate_record_field: 'Запись с таким же значением поля «{{field}}» уже существует',
    duplicate_record_fields: 'Запись с такими же значениями полей {{fields}} уже существует',
    record_locked:
      '{{object}} «{{title}}»: запись заблокирована, пока идёт согласование, и её нельзя редактировать до его завершения',
    record_locked_unlabeled:
      'Запись «{{title}}» заблокирована, пока идёт согласование, и её нельзя редактировать до его завершения',
    record_locked_untitled:
      'Эта запись «{{object}}» заблокирована, пока идёт согласование, и её нельзя редактировать до его завершения',
    record_locked_opaque:
      'Эта запись заблокирована, пока идёт согласование, и её нельзя редактировать до его завершения',
    record_closed: '{{object}} «{{title}}»: в текущем статусе запись нельзя ни изменить, ни удалить, и её строки тоже',
    record_closed_unlabeled: 'Запись «{{title}}» в текущем статусе нельзя ни изменить, ни удалить, и её строки тоже',
    record_closed_untitled:
      'Эту запись «{{object}}» в текущем статусе нельзя ни изменить, ни удалить, и её строки тоже',
    record_closed_opaque: 'Эту запись в текущем статусе нельзя ни изменить, ни удалить, и её строки тоже',
    record_closed_delete_blocked:
      '{{object}} «{{title}}»: запись нельзя удалить. Вместе с ней была бы удалена связанная запись «{{blockingObject}}», которая заблокирована в её текущем статусе, или одна из её строк',
    record_closed_delete_blocked_untitled:
      'Эту запись «{{object}}» нельзя удалить. Вместе с ней была бы удалена связанная запись «{{blockingObject}}», которая заблокирована в её текущем статусе, или одна из её строк',
    record_closed_delete_blocked_opaque:
      'Эту запись нельзя удалить. Вместе с ней была бы удалена связанная запись, которая заблокирована в её текущем статусе, или одна из её строк',
    record_closed_unjudged:
      'Не удалось подтвердить, что это действие с записью всё ещё разрешено, поэтому ничего не было сделано. Если это повторяется, обратитесь к администратору.',
    record_saved_unanswered:
      'Запись «{{object}}» сохранена, но показать результат не удалось. Не сохраняйте её ещё раз: обновите страницу, чтобы её увидеть. Если это повторяется, обратитесь к администратору.',
    record_saved_unanswered_opaque:
      'Запись сохранена, но показать результат не удалось. Не сохраняйте её ещё раз: обновите страницу, чтобы её увидеть. Если это повторяется, обратитесь к администратору.',
    record_deleted_unanswered:
      'Запись «{{object}}» удалена, но показать результат не удалось. Удалять её ещё раз не нужно. Если это повторяется, обратитесь к администратору.',
    record_deleted_unanswered_opaque:
      'Запись удалена, но показать результат не удалось. Удалять её ещё раз не нужно. Если это повторяется, обратитесь к администратору.',
    record_not_found: 'Этой записи не существует, или у вас нет к ней доступа.',
    query_field_not_readable:
      'Этот запрос фильтрует, сортирует или группирует по полю, к которому у вас нет доступа. Уберите это условие и повторите попытку или обратитесь к администратору, если вам нужен доступ.',
    aggregate_field_not_readable:
      'Этот запрос суммирует, подсчитывает или группирует поле, к которому у вас нет доступа. Уберите это поле и повторите попытку или обратитесь к администратору, если вам нужен доступ.',
    increment_field_not_readable:
      'Этот запрос увеличивает или уменьшает значение поля, к которому у вас нет доступа. Если вам нужен доступ, обратитесь к администратору.',
    delegation_scope_violation:
      'Это изменение выходит за пределы области, управление которой вам делегировано. Если его нужно внести, обратитесь к администратору.',
    print_engine_unconfigured:
      'Записи нельзя напечатать в файл: печать в этом развёртывании не настроена. Попросите администратора настроить её.',
    print_engine_unavailable:
      'Сейчас записи нельзя напечатать в файл: механизм печати не готов. Причина указана в журнале сервера.',
    print_timed_out: 'Не удалось напечатать запись в файл за отведённое время.',
    print_failed: 'Не удалось напечатать запись в файл из-за ошибки на сервере.',
    print_caller_unresolved: 'Не удалось определить, кто запросил эту печать.',
    action_forward_unavailable:
      "Действие «{{action}}» — это действие `type: 'api'` того же источника, `target` ({{target}}) которого эта точка доступа вызывает внутри процесса, но HTTP-сервер этого развёртывания не предоставляет пути для запросов внутри процесса (IHttpServer.getRawApp). Оператору: запустите плагин HTTP-сервера, который реализует getRawApp; в обход этой точки доступа действие не выполняется.",
    action_forward_unavailable_host:
      "Действие «{{action}}» — это действие `type: 'api'` того же источника, `target` ({{target}}) которого эта точка доступа вызывает внутри процесса, но ядро, переданное в dispatchAction, не предоставляет пути для запросов внутри процесса (IHttpServer.getRawApp). Передайте в dispatchAction ядро, которое обслуживает вашу точку доступа HTTP: на хосте с несколькими ядрами — ядро, которое регистрирует `kernel-resolver`, вместе с `environmentId` вызова (собственное ядро среды не владеет сокетом). На одном ядре запустите плагин HTTP-сервера, который реализует getRawApp. В обход этой точки доступа действие не выполняется.",
    action_forward_target_unnamed: 'точка доступа',
    own_door_service_unregistered:
      '{{door}} недоступна: в этом ядре не зарегистрирована служба {{slot}}. Её регистрирует {{producer}}.',
    own_door_member_missing: '{{door}} недоступна: зарегистрированная служба {{slot}} не реализует {{member}}.',
    own_door_print: 'точка доступа для печати',
    own_door_personal_view_delete: 'точка доступа для удаления личных представлений',
    own_door_attachment_mutate: 'точки доступа для вложений',
    own_door_task_note_delete: 'точки доступа для удаления задач и заметок',
    own_door_calendar_feed: 'точки доступа для подписки на календарь',
    own_door_service_unregistered_plural:
      '{{door}} недоступны: в этом ядре не зарегистрирована служба {{slot}}. Её регистрирует {{producer}}.',
    own_door_member_missing_plural: '{{door}} недоступны: зарегистрированная служба {{slot}} не реализует {{member}}.',
    comment_doors_service_unregistered:
      'Точки доступа для комментариев недоступны: служба comments не зарегистрирована. Её регистрирует @objectstack/plugin-audit; подключите AuditPlugin в этом ядре.',
    comment_doors_member_missing:
      'Точки доступа для комментариев недоступны: зарегистрированная служба comments не реализует handleCommentDoor.',
    webhook_redeliver_service_unregistered:
      'Повторная доставка вебхуков недоступна: служба webhooks не зарегистрирована. @objectstack/plugin-webhooks регистрирует её после установки своей проверки повторных доставок, для которой нужны механизм данных и @objectstack/service-messaging; в журнале запуска указано, чего не хватает.',
    webhook_redeliver_member_missing:
      'Повторная доставка вебхуков недоступна: зарегистрированная служба webhooks не реализует handleRedeliver.',
    webhook_test_service_unregistered:
      'Тестовая отправка вебхуков недоступна: служба webhooks не зарегистрирована. @objectstack/plugin-webhooks регистрирует её после установки своей проверки повторных доставок, для которой нужны механизм данных и @objectstack/service-messaging; в журнале запуска указано, чего не хватает.',
    webhook_test_member_missing:
      'Тестовая отправка вебхуков недоступна: зарегистрированная служба webhooks не реализует handleTest.',
    approvals_act_service_unregistered:
      'Страницы решений по согласованиям недоступны: служба approvals не зарегистрирована. Чтобы они работали, зарегистрируйте @objectstack/plugin-approvals.',
    approvals_act_member_missing:
      'Страницы решений по согласованиям недоступны: зарегистрированная служба approvals не реализует handleActionPage.',
    automation_hooks_service_unregistered:
      'Входящие хуки автоматизации недоступны: служба trigger-api не зарегистрирована. Триггер входящих хуков (@objectstack/trigger-api) обслуживает этот маршрут через неё; подключите его в среде, которой принадлежит поток.',
    automation_hooks_member_missing:
      'Входящие хуки автоматизации недоступны: зарегистрированная служба trigger-api не реализует handleInboundHook.',
    auth_service_unavailable:
      'Служба аутентификации недоступна: чтобы включить аутентификацию, зарегистрируйте @objectstack/plugin-auth.',
    i18n_service_unavailable: 'Служба i18n недоступна.',
    mcp_server_unavailable: 'Сервер MCP недоступен.',
    meta_layered_view_unsupported:
      'Многослойное представление метаданных не поддерживается этой реализацией протокола.',
    meta_save_conditions_unsupported:
      'В протоколе этого хоста нет saveMetaItem, поэтому при сохранении он не может учесть If-Match, If-None-Match или ?mode=draft. Отправьте сохранение без них или сохраните через хост, протокол которого реализует saveMetaItem.',
    meta_save_unsupported: 'Сохранение не поддерживается.',
    meta_draft_listing_unsupported: 'Список черновиков не поддерживается.',
    meta_stored_migration_unsupported: 'Перенос сохранённых метаданных не поддерживается.',
    packages_draft_publish_unsupported: 'Публикация черновиков не поддерживается.',
    packages_draft_discard_unsupported: 'Отмена черновиков не поддерживается.',
    packages_commit_history_unsupported: 'История коммитов не поддерживается.',
    packages_commit_revert_unsupported: 'Отмена коммита не поддерживается.',
    packages_commit_rollback_unsupported: 'Возврат к более раннему коммиту не поддерживается.',
    packages_move_in_unsupported: 'Перемещение отдельных элементов в пакет не поддерживается.',
    packages_duplication_unsupported: 'Создание копии пакета не поддерживается.',
    packages_customization_ensure_unsupported: 'Обеспечение пакета настроек не поддерживается.',
    automation_connector_credentials_unsupported:
      'Служба автоматизации этого развёртывания не поддерживает учётные данные коннекторов: она не реализует `{{member}}`, необязательный член `IAutomationService`. Ничего не было прочитано или изменено.',
    automation_connector_connections_unsupported:
      'Служба автоматизации этого развёртывания не поддерживает подключения коннекторов: она не реализует `{{member}}`, необязательный член `IAutomationService`. Ничего не было прочитано или изменено.',
    automation_flow_clone_unsupported:
      'Копирование потоков не поддерживается: копия помещается в пакет, а в этом развёртывании нет протокола метаданных, который может обеспечить пакет настроек и сохранить в него поток.',
    automation_resume_unsupported: 'Возобновление не поддерживается.',
    automation_run_cancel_unsupported:
      'Служба автоматизации этого развёртывания не поддерживает отмену запуска: она не реализует `cancelRun`, необязательный член `IAutomationService`. Ни один запуск не был отменён.',
    automation_run_restore_unsupported:
      'Служба автоматизации этого развёртывания не поддерживает восстановление использованной приостановки: она не реализует `restoreConsumedSuspension`, необязательный член `IAutomationService`. Ни одна приостановка не была восстановлена.',
    automation_screen_lookup_unsupported: 'Поиск экранов не поддерживается.',
    automation_runs_list_unsupported:
      'Служба автоматизации этого развёртывания не поддерживает список запусков потока: она не реализует `listRunsPage`, необязательный член `IAutomationService`. Запуски не были перечислены.',
    automation_run_reads_within_unsupported:
      'Служба автоматизации этого развёртывания не может предоставить запуски потока участнику организации: она не реализует `runReadsWithin`, необязательный член `IAutomationService`. Запуски не были прочитаны.',
    action_activation_ledger_unsupported:
      'Механизм данных этого развёртывания не реализует реестр включения метаданных пакетов (ADR-0126 §8), поэтому действие из пакета нельзя выключить здесь.',
    catalog_activation_ledger_missing_on:
      'В этом развёртывании нет реестра включения ({{table}}, ADR-0126 §4), поэтому здесь нельзя включить: {{noun}} «{{name}}».',
    catalog_activation_ledger_missing_off:
      'В этом развёртывании нет реестра включения ({{table}}, ADR-0126 §4), поэтому здесь нельзя выключить: {{noun}} «{{name}}».',
    catalog_activation_noun_position: 'должность',
    catalog_activation_noun_permission: 'набор разрешений',
    catalog_activation_noun_sharing_rule: 'объявленное правило общего доступа',
    catalog_activation_noun_webhook: 'объявленный вебхук',
    catalog_activation_noun_queue: 'объявленная очередь',
    catalog_activation_noun_assignment_rule: 'объявленное правило назначения',
    catalog_activation_noun_agent: 'агент',
    permission_set_clone_pair_unsupported:
      'Набор разрешений «{{name}}» поставляется пакетом «{{packageId}}», доступным только для чтения, поэтому его копия должна храниться в парном пакете настроек, а протокол метаданных этого развёртывания не может его обеспечить.',
    permission_set_clone_no_protocol:
      'В этом развёртывании нет протокола метаданных, через который можно сохранить копию, поэтому скопировать набор разрешений здесь нельзя.',
    object_default_visibility_pair_unsupported:
      'Объект «{{name}}» поставляется пакетом «{{packageId}}», поэтому его изменённая видимость по умолчанию должна храниться в парном пакете настроек, а протокол метаданных этого развёртывания не может его обеспечить. Ничего не сохранено.',
    permission_set_adjustment_pair_unsupported:
      'Набор разрешений «{{name}}» поставляется пакетом «{{packageId}}», поэтому его изменение должно храниться в парном пакете настроек, а протокол метаданных этого развёртывания не может его обеспечить. Ничего не сохранено.',
    security_audience_reopen_unsupported:
      'Служба безопасности этого развёртывания не реализует повторное открытие отклонённого предложения по привязке аудитории, поэтому оно остаётся отклонённым.',
    share_links_unconfigured: 'Общий доступ не настроен.',
    capability_unavailable_install: 'Чтобы включить, установите {{package}}.',
    capability_unavailable_unshipped:
      'Для слота «{{slot}}» реализация не поставляется: чтобы включить его, зарегистрируйте в нём службу.',
    capability_unavailable_ui:
      'Предоставляется службой протокола: чтобы включить, зарегистрируйте MetadataPlugin (@objectstack/metadata-protocol).',
    capability_unavailable_ai:
      'Предоставляется @objectstack/service-ai в ObjectOS Cloud/Enterprise; в открытом фреймворке реализация не поставляется.',
    capability_unavailable_search:
      'Для слота «search» реализация не поставляется: он предназначен для отдельной поисковой системы (Elasticsearch/Meilisearch); чтобы включить его, зарегистрируйте в нём службу. Поиск по всем объектам от него не зависит: GET {basePath}/search обслуживает сам протокол, а доступен ли он на этом хосте, сообщает capabilities.search, а не этот слот.',
    job_run_again_not_found: 'Этого фонового задания или этого его запуска больше нет.',
    job_run_again_inactive:
      'Задание «{{job}}» или его пакет выключены. Сначала включите их, затем запустите задание снова.',
    job_run_again_not_loaded:
      'Задание «{{job}}» не загружено на ответившем сервере, поэтому ничего не запущено. Повторите попытку; если это не пройдёт, обратитесь к разработчику.',
    job_run_again_running:
      'Задание «{{job}}» сейчас выполняется, поэтому ничего не запущено. Результат появится в запусках заданий.',
    job_run_again_last_run_succeeded:
      'Последний запуск задания «{{job}}» завершился успешно, поэтому запускать снова нечего.',
    job_run_again_never_run: 'У задания «{{job}}» ещё нет завершённых запусков, поэтому запускать снова нечего.',
    job_run_again_newer_run:
      'У задания «{{job}}» есть более новый запуск, начатый {{startedAt}}, поэтому из этого ничего не запущено. Если и тот завершился с ошибкой, запустите задание снова из него.',
    job_run_again_already_delivered:
      'Задание «{{job}}» уже выполнило свою работу за этот период, поэтому снова не запущено. Ещё один запуск отправил бы всё второй раз.',
    job_run_again_unavailable:
      'Сервер не смог проверить запуски этого задания или записать новый, поэтому ничего не запущено. Повторите попытку позже.',
    job_run_again_unsupported:
      'В этом развёртывании нельзя запускать задания повторно: его служба заданий этого не поддерживает.',
  },
  de: {
    permission_denied:
      'Sie haben keine Berechtigung, diese Aktion auszuführen. Wenden Sie sich an Ihren Administrator, wenn Sie Zugriff benötigen.',
    agent_private_object:
      'Diese App kennzeichnet diese Datensätze als privat. Ein Assistent, der über eine Anmeldung im Browser verbunden ist, kann sie weder lesen noch ändern, auch nicht für eine Person, die es darf. Verwenden Sie für diese Datensätze die App selbst.',
    docs_sign_in_required: 'Melden Sie sich an, um diese Dokumentation zu lesen.',
    docs_permission_set_required:
      'Diese Dokumentation können nur Personen mit einem bestimmten Berechtigungssatz lesen, und Sie haben ihn nicht.',
    docs_capability_required:
      'Diese Dokumentation können nur Personen mit einer bestimmten Systemberechtigung lesen, und Sie haben sie nicht.',
    docs_permission_set_or_capability_required:
      'Diese Dokumentation können nur Personen mit einem bestimmten Berechtigungssatz oder einer bestimmten Systemberechtigung lesen, und Sie haben keines von beiden.',
    record_access_denied:
      'Sie haben keinen Zugriff auf diesen Datensatz. Wenden Sie sich an dessen Eigentümer oder an Ihren Administrator, wenn Sie Zugriff benötigen.',
    record_change_not_allowed:
      'Sie dürfen diesen Datensatz nicht mit den eingegebenen Werten speichern. Ändern Sie die Werte und versuchen Sie es erneut, oder wenden Sie sich an Ihren Administrator, wenn Sie Zugriff benötigen.',
    company_limit_one:
      'In dieser Edition kann eine Organisation ein Unternehmen haben. Um ein weiteres hinzuzufügen, ist eine Enterprise-Lizenz erforderlich. Die vorhandenen Unternehmen sind nicht betroffen.',
    company_limit_number:
      'Ihre Lizenz erlaubt {{allowed}} Unternehmen pro Organisation. Um ein weiteres hinzuzufügen, ist eine Lizenz für mehr Unternehmen erforderlich. Die vorhandenen Unternehmen sind nicht betroffen.',
    company_limit_ended:
      'Ihre Enterprise-Lizenz ist abgelaufen, daher kann kein Unternehmen hinzugefügt werden. Die vorhandenen Unternehmen sind nicht betroffen.',
    company_limit_unconfirmed:
      'Die Lizenz konnte nicht bestätigt werden, daher kann derzeit kein Unternehmen hinzugefügt werden. Die vorhandenen Unternehmen sind nicht betroffen.',
    record_write_denied:
      'Sie haben keinen Zugriff, um diesen Datensatz zu ändern oder zu löschen. Wenden Sie sich an dessen Eigentümer oder an Ihren Administrator, wenn Sie Änderungen vornehmen müssen.',
    approval_recall_not_submitter:
      'Nur die Person, die diese Genehmigungsanfrage eingereicht hat, kann sie zurückziehen. Wenden Sie sich an den Einreicher oder an Ihren Administrator, wenn sie zurückgezogen werden muss.',
    approval_delegation_not_delegator:
      'Nur die Person, zu der diese Abwesenheitsvertretung gehört, kann sie ändern. Um sie zu beenden, legen Sie ein früheres Ende fest und ändern sonst nichts, oder löschen Sie sie.',
    record_owner_change_denied:
      'Sie haben keine Berechtigung, den Eigentümer dieses Datensatzes zu ändern. Wenden Sie sich an Ihren Administrator, wenn er neu zugewiesen werden muss.',
    record_owner_assign_denied:
      'Sie haben keine Berechtigung, einen Datensatz anzulegen, der jemand anderem gehört. Lassen Sie den Eigentümer leer oder tragen Sie sich selbst ein, oder wenden Sie sich an Ihren Administrator.',
    record_owner_remove_denied:
      'Sie haben keine Berechtigung, den Eigentümer dieses Datensatzes zu entfernen. Wenden Sie sich an Ihren Administrator, wenn er einen anderen Eigentümer braucht.',
    record_queue_change_denied:
      'Sie haben keine Berechtigung, die Warteschlange dieses Datensatzes zu ändern. Wenden Sie sich an Ihren Administrator, wenn er verschoben werden muss.',
    record_queue_assign_denied:
      'Sie haben keine Berechtigung, einen Datensatz in dieser Warteschlange anzulegen. Lassen Sie die Warteschlange leer oder wählen Sie eine, zu der Sie gehören, oder wenden Sie sich an Ihren Administrator.',
    record_company_change_denied:
      'Sie haben keine Berechtigung, diesen Datensatz in ein anderes Unternehmen zu verschieben. Wenden Sie sich an Ihren Administrator, wenn er verschoben werden muss.',
    record_company_assign_denied:
      'Sie können einen Datensatz nur in einem Unternehmen anlegen, zu dem Sie gehören oder das Ihre Berechtigungen für diese Art von Datensatz abdecken. Lassen Sie das Unternehmen leer oder wählen Sie ein anderes, oder wenden Sie sich an Ihren Administrator.',
    record_company_unreached:
      'Sie können einen Datensatz nur zwischen Unternehmen verschieben, zu denen Sie gehören oder die Ihre Berechtigungen für diese Art von Datensatz abdecken. Wenden Sie sich an Ihren Administrator, wenn er verschoben werden muss.',
    master_record_edit_denied:
      'Sie benötigen Bearbeitungszugriff auf den Datensatz „{{master}}“, zu dem dieser Datensatz gehört. Wenden Sie sich an den Eigentümer des Datensatzes „{{master}}“ oder an Ihren Administrator, wenn Sie Zugriff benötigen.',
    master_record_edit_denied_opaque:
      'Sie benötigen Bearbeitungszugriff auf den übergeordneten Datensatz, zu dem dieser Datensatz gehört. Wenden Sie sich an Ihren Administrator, wenn Sie Zugriff benötigen.',
    master_record_read_denied:
      'Sie benötigen Lesezugriff auf den Datensatz „{{master}}“, zu dem dieser Datensatz gehört. Wenden Sie sich an den Eigentümer des Datensatzes „{{master}}“ oder an Ihren Administrator, wenn Sie Zugriff benötigen.',
    master_record_read_denied_opaque:
      'Sie benötigen Lesezugriff auf den übergeordneten Datensatz, zu dem dieser Datensatz gehört. Wenden Sie sich an Ihren Administrator, wenn Sie Zugriff benötigen.',
    field_edit_denied:
      'Sie haben keine Berechtigung, {{fields}} zu bearbeiten. Machen Sie diese Änderungen rückgängig und versuchen Sie es erneut, oder wenden Sie sich an Ihren Administrator, wenn Sie Zugriff benötigen.',
    field_edit_denied_opaque:
      'Sie haben keine Berechtigung, eines oder mehrere der geänderten Felder zu bearbeiten. Machen Sie diese Änderungen rückgängig und versuchen Sie es erneut, oder wenden Sie sich an Ihren Administrator, wenn Sie Zugriff benötigen.',
    field_label_quoted: '„{{label}}“',
    field_label_list_separator: ', ',
    cascade_delete_denied:
      'Dieser Datensatz kann nicht gelöscht werden, weil damit auch die zugehörigen Datensätze von „{{dependentObject}}“ gelöscht würden und Sie keine Berechtigung haben, diese zu löschen. Wenden Sie sich an Ihren Administrator, wenn Sie Zugriff benötigen.',
    cascade_delete_denied_opaque:
      'Dieser Datensatz kann nicht gelöscht werden, weil damit auch zugehörige Datensätze gelöscht würden und Sie keine Berechtigung haben, diese zu löschen. Wenden Sie sich an Ihren Administrator, wenn Sie Zugriff benötigen.',
    delete_restricted:
      'Dieser Datensatz „{{object}}“ wird noch über „{{field}}“ referenziert (Datensätze von „{{dependentObject}}“: {{count}}). Löschen Sie diese zuerst oder weisen Sie sie neu zu.',
    delete_restricted_required:
      'Dieser Datensatz „{{object}}“ wird noch über „{{field}}“ referenziert (Datensätze von „{{dependentObject}}“: {{count}}). Dieses Feld ist erforderlich und kann nicht geleert werden. Löschen Sie diese Datensätze zuerst oder weisen Sie sie neu zu.',
    delete_restricted_opaque:
      'Dieser Datensatz „{{object}}“ wird noch von Datensätzen von „{{dependentObject}}“ über „{{field}}“ referenziert. Löschen Sie diese zuerst oder weisen Sie sie neu zu.',
    delete_restricted_required_opaque:
      'Dieser Datensatz „{{object}}“ wird noch von Datensätzen von „{{dependentObject}}“ über „{{field}}“ referenziert. Dieses Feld ist erforderlich und kann nicht geleert werden. Löschen Sie diese Datensätze zuerst oder weisen Sie sie neu zu.',
    unit_delete_primary_people_named:
      'Diese Geschäftseinheit ist noch die primäre Geschäftseinheit von {{count}} Benutzer(n): {{names}}. Ordnen Sie sie zuerst einer anderen Geschäftseinheit zu, oder deaktivieren Sie diese, statt sie zu löschen.',
    unit_delete_primary_people:
      'Diese Geschäftseinheit ist noch die primäre Geschäftseinheit von {{count}} Benutzer(n). Ordnen Sie sie zuerst einer anderen Geschäftseinheit zu, oder deaktivieren Sie diese, statt sie zu löschen.',
    unit_delete_primary_people_opaque:
      'Diese Geschäftseinheit ist noch die primäre Geschäftseinheit einiger Benutzer. Ordnen Sie sie zuerst einer anderen Geschäftseinheit zu, oder deaktivieren Sie diese, statt sie zu löschen.',
    delete_cleanup_refused:
      'Dieser Datensatz kann nicht gelöscht werden, weil noch Datensätze von „{{dependentObject}}“ von ihm abhängen. Wenden Sie sich an Ihren Administrator.',
    delete_cleanup_refused_opaque:
      'Dieser Datensatz kann nicht gelöscht werden, weil noch andere Datensätze von ihm abhängen. Wenden Sie sich an Ihren Administrator.',
    duplicate_record: 'Ein Datensatz mit diesem Wert existiert bereits',
    duplicate_record_field: 'Ein Datensatz mit demselben Wert für „{{field}}“ existiert bereits',
    duplicate_record_fields: 'Ein Datensatz mit denselben Werten für {{fields}} existiert bereits',
    record_locked:
      '{{object}} „{{title}}“ ist gesperrt, solange eine Genehmigung läuft, und kann erst nach deren Abschluss bearbeitet werden',
    record_locked_unlabeled:
      '„{{title}}“ ist gesperrt, solange eine Genehmigung läuft, und kann erst nach deren Abschluss bearbeitet werden',
    record_locked_untitled:
      'Dieser Datensatz „{{object}}“ ist gesperrt, solange eine Genehmigung läuft, und kann erst nach deren Abschluss bearbeitet werden',
    record_locked_opaque:
      'Dieser Datensatz ist gesperrt, solange eine Genehmigung läuft, und kann erst nach deren Abschluss bearbeitet werden',
    record_closed:
      '{{object}} „{{title}}“ kann im aktuellen Status weder geändert noch gelöscht werden, und die zugehörigen Positionen auch nicht',
    record_closed_unlabeled:
      '„{{title}}“ kann im aktuellen Status weder geändert noch gelöscht werden, und die zugehörigen Positionen auch nicht',
    record_closed_untitled:
      'Dieser Datensatz „{{object}}“ kann im aktuellen Status weder geändert noch gelöscht werden, und die zugehörigen Positionen auch nicht',
    record_closed_opaque:
      'Dieser Datensatz kann im aktuellen Status weder geändert noch gelöscht werden, und die zugehörigen Positionen auch nicht',
    record_closed_delete_blocked:
      '{{object}} „{{title}}“ kann nicht gelöscht werden: Dabei würde auch ein zugehöriger Datensatz „{{blockingObject}}“, den sein aktueller Status sperrt, oder eine seiner Positionen entfernt',
    record_closed_delete_blocked_untitled:
      'Dieser Datensatz „{{object}}“ kann nicht gelöscht werden: Dabei würde auch ein zugehöriger Datensatz „{{blockingObject}}“, den sein aktueller Status sperrt, oder eine seiner Positionen entfernt',
    record_closed_delete_blocked_opaque:
      'Dieser Datensatz kann nicht gelöscht werden: Dabei würde auch ein zugehöriger Datensatz, den sein aktueller Status sperrt, oder eine seiner Positionen entfernt',
    record_closed_unjudged:
      'Es konnte nicht bestätigt werden, dass diese Aktion für diesen Datensatz noch erlaubt ist, daher wurde nichts ausgeführt. Wenn das wiederholt vorkommt, wenden Sie sich an Ihren Administrator.',
    record_saved_unanswered:
      'Der Datensatz „{{object}}“ wurde gespeichert, aber das Ergebnis konnte nicht angezeigt werden. Speichern Sie nicht noch einmal: Laden Sie neu, um ihn zu sehen. Wenn das wiederholt vorkommt, wenden Sie sich an Ihren Administrator.',
    record_saved_unanswered_opaque:
      'Der Datensatz wurde gespeichert, aber das Ergebnis konnte nicht angezeigt werden. Speichern Sie nicht noch einmal: Laden Sie neu, um ihn zu sehen. Wenn das wiederholt vorkommt, wenden Sie sich an Ihren Administrator.',
    record_deleted_unanswered:
      'Der Datensatz „{{object}}“ wurde gelöscht, aber das Ergebnis konnte nicht angezeigt werden. Sie müssen ihn nicht noch einmal löschen. Wenn das wiederholt vorkommt, wenden Sie sich an Ihren Administrator.',
    record_deleted_unanswered_opaque:
      'Der Datensatz wurde gelöscht, aber das Ergebnis konnte nicht angezeigt werden. Sie müssen ihn nicht noch einmal löschen. Wenn das wiederholt vorkommt, wenden Sie sich an Ihren Administrator.',
    record_not_found: 'Dieser Datensatz existiert nicht, oder Sie haben keinen Zugriff darauf.',
    query_field_not_readable:
      'Diese Anfrage filtert, sortiert oder gruppiert nach einem Feld, auf das Sie keinen Zugriff haben. Entfernen Sie diese Bedingung und versuchen Sie es erneut, oder wenden Sie sich an Ihren Administrator, wenn Sie Zugriff benötigen.',
    aggregate_field_not_readable:
      'Diese Anfrage summiert, zählt oder gruppiert ein Feld, auf das Sie keinen Zugriff haben. Entfernen Sie dieses Feld und versuchen Sie es erneut, oder wenden Sie sich an Ihren Administrator, wenn Sie Zugriff benötigen.',
    increment_field_not_readable:
      'Diese Anfrage erhöht oder verringert den Wert eines Feldes, auf das Sie keinen Zugriff haben. Wenden Sie sich an Ihren Administrator, wenn Sie Zugriff benötigen.',
    delegation_scope_violation:
      'Diese Änderung liegt außerhalb des Bereichs, dessen Verwaltung Ihnen übertragen wurde. Wenden Sie sich an Ihren Administrator, wenn sie vorgenommen werden muss.',
    print_engine_unconfigured:
      'Datensätze können nicht in eine Datei gedruckt werden: Der Druck ist in dieser Bereitstellung nicht eingerichtet. Bitten Sie einen Administrator, ihn einzurichten.',
    print_engine_unavailable:
      'Datensätze können derzeit nicht in eine Datei gedruckt werden: Die Druck-Engine ist nicht bereit. Der Grund steht im Serverprotokoll.',
    print_timed_out: 'Der Datensatz konnte nicht in der zulässigen Zeit in eine Datei gedruckt werden.',
    print_failed: 'Der Datensatz konnte wegen eines Fehlers auf dem Server nicht in eine Datei gedruckt werden.',
    print_caller_unresolved: 'Es konnte nicht ermittelt werden, wer diesen Druck angefordert hat.',
    action_forward_unavailable:
      "Die Aktion „{{action}}“ ist eine `type: 'api'`-Aktion desselben Ursprungs, deren `target` ({{target}}) dieser Endpunkt prozessintern weiterleitet, aber der HTTP-Server dieser Bereitstellung stellt keinen prozessinternen Anfrageweg bereit (IHttpServer.getRawApp). Betreiber: Betreiben Sie ein HTTP-Server-Plugin, das getRawApp implementiert; die Aktion wird nicht an diesem Endpunkt vorbei ausgeführt.",
    action_forward_unavailable_host:
      "Die Aktion „{{action}}“ ist eine `type: 'api'`-Aktion desselben Ursprungs, deren `target` ({{target}}) dieser Endpunkt prozessintern weiterleitet, aber der an dispatchAction übergebene Kernel stellt keinen prozessinternen Anfrageweg bereit (IHttpServer.getRawApp). Übergeben Sie dispatchAction den Kernel, der Ihren HTTP-Endpunkt bedient: auf einem Host mit mehreren Kerneln den Kernel, der `kernel-resolver` registriert, zusammen mit der `environmentId` des Aufrufs (der eigene Kernel einer Umgebung besitzt keinen Socket). Bei einem einzelnen Kernel betreiben Sie ein HTTP-Server-Plugin, das getRawApp implementiert. Die Aktion wird nicht an diesem Endpunkt vorbei ausgeführt.",
    action_forward_target_unnamed: 'Endpunkt',
    own_door_service_unregistered:
      '{{door}} ist nicht verfügbar: In diesem Kernel ist kein {{slot}}-Dienst registriert. Registriert wird er von {{producer}}.',
    own_door_member_missing:
      '{{door}} ist nicht verfügbar: Der registrierte {{slot}}-Dienst implementiert {{member}} nicht.',
    own_door_print: 'der Endpunkt zum Drucken',
    own_door_personal_view_delete: 'der Endpunkt zum Löschen persönlicher Ansichten',
    own_door_attachment_mutate: 'die Endpunkte für Anhänge',
    own_door_task_note_delete: 'die Endpunkte zum Löschen von Aufgaben und Notizen',
    own_door_calendar_feed: 'die Endpunkte für das Kalenderabonnement',
    own_door_service_unregistered_plural:
      '{{door}} sind nicht verfügbar: In diesem Kernel ist kein {{slot}}-Dienst registriert. Registriert wird er von {{producer}}.',
    own_door_member_missing_plural:
      '{{door}} sind nicht verfügbar: Der registrierte {{slot}}-Dienst implementiert {{member}} nicht.',
    comment_doors_service_unregistered:
      'Die Endpunkte für Kommentare sind nicht verfügbar: Es ist kein comments-Dienst registriert. Registriert wird er von @objectstack/plugin-audit; binden Sie AuditPlugin in diesen Kernel ein.',
    comment_doors_member_missing:
      'Die Endpunkte für Kommentare sind nicht verfügbar: Der registrierte comments-Dienst implementiert handleCommentDoor nicht.',
    webhook_redeliver_service_unregistered:
      'Die erneute Zustellung von Webhooks ist nicht verfügbar: Es ist kein webhooks-Dienst registriert. @objectstack/plugin-webhooks registriert ihn, sobald seine Prüfung für erneute Zustellungen installiert ist; dafür werden die Daten-Engine und @objectstack/service-messaging benötigt. Das Startprotokoll nennt, was davon fehlt.',
    webhook_redeliver_member_missing:
      'Die erneute Zustellung von Webhooks ist nicht verfügbar: Der registrierte webhooks-Dienst implementiert handleRedeliver nicht.',
    webhook_test_service_unregistered:
      'Der Testversand von Webhooks ist nicht verfügbar: Es ist kein webhooks-Dienst registriert. @objectstack/plugin-webhooks registriert ihn, sobald seine Prüfung für erneute Zustellungen installiert ist; dafür werden die Daten-Engine und @objectstack/service-messaging benötigt. Das Startprotokoll nennt, was davon fehlt.',
    webhook_test_member_missing:
      'Der Testversand von Webhooks ist nicht verfügbar: Der registrierte webhooks-Dienst implementiert handleTest nicht.',
    approvals_act_service_unregistered:
      'Die Seiten zum Entscheiden über Genehmigungen sind nicht verfügbar: Es ist kein approvals-Dienst registriert. Registrieren Sie @objectstack/plugin-approvals, um sie bereitzustellen.',
    approvals_act_member_missing:
      'Die Seiten zum Entscheiden über Genehmigungen sind nicht verfügbar: Der registrierte approvals-Dienst implementiert handleActionPage nicht.',
    automation_hooks_service_unregistered:
      'Eingehende Automatisierungs-Hooks sind nicht verfügbar: Es ist kein trigger-api-Dienst registriert. Der Trigger für eingehende Hooks (@objectstack/trigger-api) bedient diese Route über diesen Dienst; binden Sie ihn in die Umgebung ein, der der Flow gehört.',
    automation_hooks_member_missing:
      'Eingehende Automatisierungs-Hooks sind nicht verfügbar: Der registrierte trigger-api-Dienst implementiert handleInboundHook nicht.',
    auth_service_unavailable:
      'Der Authentifizierungsdienst ist nicht verfügbar: Registrieren Sie @objectstack/plugin-auth, um die Authentifizierung zu aktivieren.',
    i18n_service_unavailable: 'Der i18n-Dienst ist nicht verfügbar.',
    mcp_server_unavailable: 'Der MCP-Server ist nicht verfügbar.',
    meta_layered_view_unsupported:
      'Die geschichtete Metadatenansicht wird von dieser Protokollimplementierung nicht unterstützt.',
    meta_save_conditions_unsupported:
      'Dieser Host hat kein saveMetaItem im Protokoll und kann daher If-Match, If-None-Match oder ?mode=draft beim Speichern nicht berücksichtigen. Senden Sie das Speichern ohne diese Angaben, oder speichern Sie über einen Host, dessen Protokoll saveMetaItem implementiert.',
    meta_save_unsupported: 'Speichern wird nicht unterstützt.',
    meta_draft_listing_unsupported: 'Das Auflisten von Entwürfen wird nicht unterstützt.',
    meta_stored_migration_unsupported: 'Die Migration gespeicherter Metadaten wird nicht unterstützt.',
    packages_draft_publish_unsupported: 'Das Veröffentlichen von Entwürfen wird nicht unterstützt.',
    packages_draft_discard_unsupported: 'Das Verwerfen von Entwürfen wird nicht unterstützt.',
    packages_commit_history_unsupported: 'Der Commit-Verlauf wird nicht unterstützt.',
    packages_commit_revert_unsupported: 'Das Rückgängigmachen eines Commits wird nicht unterstützt.',
    packages_commit_rollback_unsupported: 'Das Zurücksetzen auf einen Commit wird nicht unterstützt.',
    packages_move_in_unsupported: 'Das Verschieben loser Elemente in ein Paket wird nicht unterstützt.',
    packages_duplication_unsupported: 'Das Duplizieren von Paketen wird nicht unterstützt.',
    packages_customization_ensure_unsupported: 'Das Sicherstellen eines Anpassungspakets wird nicht unterstützt.',
    automation_connector_credentials_unsupported:
      'Connector-Zugangsdaten werden vom Automatisierungsdienst dieser Bereitstellung nicht unterstützt: Er implementiert `{{member}}`, ein optionales Mitglied von `IAutomationService`, nicht. Es wurde nichts gelesen oder geändert.',
    automation_connector_connections_unsupported:
      'Connector-Verbindungen werden vom Automatisierungsdienst dieser Bereitstellung nicht unterstützt: Er implementiert `{{member}}`, ein optionales Mitglied von `IAutomationService`, nicht. Es wurde nichts gelesen oder geändert.',
    automation_flow_clone_unsupported:
      'Das Kopieren von Flows wird nicht unterstützt: Eine Kopie wird in einem Paket abgelegt, und diese Bereitstellung hat kein Metadatenprotokoll, das ein Anpassungspaket sicherstellen und einen Flow darin speichern kann.',
    automation_resume_unsupported: 'Das Fortsetzen wird nicht unterstützt.',
    automation_run_cancel_unsupported:
      'Das Abbrechen eines Laufs wird vom Automatisierungsdienst dieser Bereitstellung nicht unterstützt: Er implementiert `cancelRun`, ein optionales Mitglied von `IAutomationService`, nicht. Es wurde kein Lauf abgebrochen.',
    automation_run_restore_unsupported:
      'Das Wiederherstellen einer verbrauchten Unterbrechung wird vom Automatisierungsdienst dieser Bereitstellung nicht unterstützt: Er implementiert `restoreConsumedSuspension`, ein optionales Mitglied von `IAutomationService`, nicht. Es wurde keine Unterbrechung wiederhergestellt.',
    automation_screen_lookup_unsupported: 'Das Abrufen von Bildschirmen wird nicht unterstützt.',
    automation_runs_list_unsupported:
      'Das Auflisten der Läufe eines Flows wird vom Automatisierungsdienst dieser Bereitstellung nicht unterstützt: Er implementiert `listRunsPage`, ein optionales Mitglied von `IAutomationService`, nicht. Es wurden keine Läufe aufgelistet.',
    automation_run_reads_within_unsupported:
      'Der Automatisierungsdienst dieser Bereitstellung kann einem Mitglied einer Organisation die Läufe eines Flows nicht bereitstellen: Er implementiert `runReadsWithin`, ein optionales Mitglied von `IAutomationService`, nicht. Es wurden keine Läufe gelesen.',
    action_activation_ledger_unsupported:
      'Die Daten-Engine dieser Bereitstellung implementiert das Aktivierungsverzeichnis für Paket-Metadaten (ADR-0126 §8) nicht, daher kann eine Aktion aus einem Paket hier nicht ausgeschaltet werden.',
    catalog_activation_ledger_missing_on:
      'Diese Bereitstellung hat kein Aktivierungsverzeichnis ({{table}}, ADR-0126 §4), daher kann Folgendes hier nicht eingeschaltet werden: {{noun}} „{{name}}“.',
    catalog_activation_ledger_missing_off:
      'Diese Bereitstellung hat kein Aktivierungsverzeichnis ({{table}}, ADR-0126 §4), daher kann Folgendes hier nicht ausgeschaltet werden: {{noun}} „{{name}}“.',
    catalog_activation_noun_position: 'Position',
    catalog_activation_noun_permission: 'Berechtigungssatz',
    catalog_activation_noun_sharing_rule: 'deklarierte Freigaberegel',
    catalog_activation_noun_webhook: 'deklarierter Webhook',
    catalog_activation_noun_queue: 'deklarierte Warteschlange',
    catalog_activation_noun_assignment_rule: 'deklarierte Zuweisungsregel',
    catalog_activation_noun_agent: 'KI-Agent',
    permission_set_clone_pair_unsupported:
      'Der Berechtigungssatz „{{name}}“ stammt aus dem schreibgeschützten Paket „{{packageId}}“, daher gehört seine Kopie in das zugehörige Anpassungspaket, und das Metadatenprotokoll dieser Bereitstellung kann keines sicherstellen.',
    permission_set_clone_no_protocol:
      'Diese Bereitstellung hat kein Metadatenprotokoll, über das die Kopie gespeichert werden könnte, daher kann ein Berechtigungssatz hier nicht kopiert werden.',
    object_default_visibility_pair_unsupported:
      'Das Objekt „{{name}}“ stammt aus dem Paket „{{packageId}}“, daher gehört seine angepasste Standardsichtbarkeit in das zugehörige Anpassungspaket, und das Metadatenprotokoll dieser Bereitstellung kann keines sicherstellen. Es wurde nichts gespeichert.',
    permission_set_adjustment_pair_unsupported:
      'Der Berechtigungssatz „{{name}}“ stammt aus dem Paket „{{packageId}}“, daher gehört seine Anpassung in das zugehörige Anpassungspaket, und das Metadatenprotokoll dieser Bereitstellung kann keines sicherstellen. Es wurde nichts gespeichert.',
    security_audience_reopen_unsupported:
      'Der Sicherheitsdienst dieser Bereitstellung implementiert das erneute Öffnen eines verworfenen Vorschlags zur Zielgruppenbindung nicht, daher bleibt er verworfen.',
    share_links_unconfigured: 'Die Freigabe ist nicht konfiguriert.',
    capability_unavailable_install: 'Installieren Sie {{package}}, um dies zu aktivieren.',
    capability_unavailable_unshipped:
      'Für den Slot „{{slot}}“ wird keine Implementierung mitgeliefert: Registrieren Sie dort einen Dienst, um ihn zu aktivieren.',
    capability_unavailable_ui:
      'Wird vom Protokolldienst bereitgestellt: Registrieren Sie MetadataPlugin (@objectstack/metadata-protocol), um dies zu aktivieren.',
    capability_unavailable_ai:
      'Wird von @objectstack/service-ai in ObjectOS Cloud/Enterprise bereitgestellt; im offenen Framework wird keine Implementierung mitgeliefert.',
    capability_unavailable_search:
      'Für den Slot „search“ wird keine Implementierung mitgeliefert: Er ist für eine eigene Suchmaschine (Elasticsearch/Meilisearch) vorgesehen; registrieren Sie dort einen Dienst, um ihn zu aktivieren. Die objektübergreifende Suche hängt nicht davon ab: GET {basePath}/search bedient das Protokoll selbst, und ob sie auf diesem Host verfügbar ist, meldet capabilities.search und nicht dieser Slot.',
    job_run_again_not_found: 'Dieser Hintergrundjob oder diese Ausführung existiert nicht mehr.',
    job_run_again_inactive:
      '„{{job}}“ oder das zugehörige Paket ist ausgeschaltet. Schalten Sie es zuerst ein und führen Sie den Job dann erneut aus.',
    job_run_again_not_loaded:
      '„{{job}}“ ist auf dem Server, der geantwortet hat, nicht geladen, daher wurde nichts gestartet. Versuchen Sie es erneut; wenn es so bleibt, wenden Sie sich an einen Entwickler.',
    job_run_again_running:
      '„{{job}}“ wird gerade ausgeführt, daher wurde nichts gestartet. Das Ergebnis erscheint in den Jobausführungen.',
    job_run_again_last_run_succeeded:
      'Die letzte Ausführung von „{{job}}“ war erfolgreich, daher gibt es nichts erneut auszuführen.',
    job_run_again_never_run:
      '„{{job}}“ hat noch keine abgeschlossene Ausführung, daher gibt es nichts erneut auszuführen.',
    job_run_again_newer_run:
      '„{{job}}“ hat eine neuere Ausführung, gestartet {{startedAt}}, daher wurde von dieser aus nichts gestartet. Wenn auch jene fehlgeschlagen ist, führen Sie den Job von dort erneut aus.',
    job_run_again_already_delivered:
      '„{{job}}“ hat seine Arbeit für diesen Zeitraum bereits erledigt und wurde daher nicht erneut ausgeführt. Eine weitere Ausführung würde alles ein zweites Mal senden.',
    job_run_again_unavailable:
      'Der Server konnte die Ausführungen dieses Jobs nicht prüfen oder keine neue erfassen, daher wurde nichts gestartet. Versuchen Sie es später erneut.',
    job_run_again_unsupported:
      'Jobs können in dieser Bereitstellung nicht erneut ausgeführt werden: Der Jobdienst unterstützt es nicht.',
  },
  ko: {
    permission_denied: '이 작업을 수행할 권한이 없습니다. 액세스가 필요하면 관리자에게 문의하세요.',
    agent_private_object:
      '이 앱은 이 레코드를 비공개로 표시합니다. 브라우저 로그인으로 연결된 어시스턴트는 본인에게 권한이 있더라도 이 레코드를 읽거나 변경할 수 없습니다. 이 레코드는 앱에서 직접 처리하세요.',
    docs_sign_in_required: '이 문서를 읽으려면 로그인하세요.',
    docs_permission_set_required: '이 문서는 특정 권한 세트가 있는 사람만 읽을 수 있으며, 귀하에게는 그 권한 세트가 없습니다.',
    docs_capability_required: '이 문서는 특정 시스템 권한이 있는 사람만 읽을 수 있으며, 귀하에게는 그 시스템 권한이 없습니다.',
    docs_permission_set_or_capability_required: '이 문서는 특정 권한 세트나 시스템 권한이 있는 사람만 읽을 수 있으며, 귀하에게는 둘 다 없습니다.',
    record_access_denied: '이 레코드에 대한 액세스 권한이 없습니다. 액세스가 필요하면 레코드 소유자나 관리자에게 문의하세요.',
    record_change_not_allowed: '입력한 값으로는 이 레코드를 저장할 수 없습니다. 값을 바꿔 다시 시도하거나, 액세스가 필요하면 관리자에게 문의하세요.',
    company_limit_one: '이 에디션에서는 조직마다 회사를 하나만 둘 수 있습니다. 회사를 더 추가하려면 Enterprise 라이선스가 필요합니다. 기존 회사에는 영향이 없습니다.',
    company_limit_number:
      '현재 라이선스로는 조직마다 회사를 {{allowed}}개까지 둘 수 있습니다. 더 추가하려면 더 많은 회사를 허용하는 라이선스가 필요합니다. 기존 회사에는 영향이 없습니다.',
    company_limit_ended: 'Enterprise 라이선스가 만료되어 회사를 추가할 수 없습니다. 기존 회사에는 영향이 없습니다.',
    company_limit_unconfirmed: '라이선스를 확인할 수 없어 지금은 회사를 추가할 수 없습니다. 기존 회사에는 영향이 없습니다.',
    record_write_denied: '이 레코드를 변경하거나 삭제할 액세스 권한이 없습니다. 변경이 필요하면 레코드 소유자나 관리자에게 문의하세요.',
    approval_recall_not_submitter: '이 승인 요청은 제출한 사람만 회수할 수 있습니다. 회수가 필요하면 제출자나 관리자에게 문의하세요.',
    approval_delegation_not_delegator: '이 부재 위임은 위임한 본인만 변경할 수 있습니다. 중지하려면 다른 내용은 바꾸지 말고 종료 시각만 앞당기거나 위임을 삭제하세요.',
    record_owner_change_denied: '이 레코드의 소유자를 변경할 권한이 없습니다. 재할당이 필요하면 관리자에게 문의하세요.',
    record_owner_assign_denied: '다른 사람이 소유하는 레코드를 만들 권한이 없습니다. 소유자를 비워 두거나 본인으로 지정하거나, 관리자에게 문의하세요.',
    record_owner_remove_denied: '이 레코드의 소유자를 제거할 권한이 없습니다. 다른 소유자가 필요하면 관리자에게 문의하세요.',
    record_queue_change_denied: '이 레코드가 속한 대기열을 변경할 권한이 없습니다. 옮겨야 하면 관리자에게 문의하세요.',
    record_queue_assign_denied: '해당 대기열에 레코드를 만들 권한이 없습니다. 대기열을 비워 두거나 본인이 속한 대기열을 선택하거나, 관리자에게 문의하세요.',
    record_company_change_denied: '이 레코드를 다른 회사로 옮길 권한이 없습니다. 옮겨야 하면 관리자에게 문의하세요.',
    record_company_assign_denied:
      '레코드는 본인이 속한 회사나, 이 종류의 레코드에 대한 권한이 적용되는 회사에만 만들 수 있습니다. 회사를 비워 두거나 다른 회사를 선택하거나, 관리자에게 문의하세요.',
    record_company_unreached: '레코드는 본인이 속한 회사나, 이 종류의 레코드에 대한 권한이 적용되는 회사 사이에서만 옮길 수 있습니다. 옮겨야 하면 관리자에게 문의하세요.',
    master_record_edit_denied:
      '이 레코드가 속한 “{{master}}” 레코드의 편집 권한이 필요합니다. 액세스가 필요하면 해당 “{{master}}” 레코드의 소유자나 관리자에게 문의하세요.',
    master_record_edit_denied_opaque: '이 레코드가 속한 상위 레코드의 편집 권한이 필요합니다. 액세스가 필요하면 관리자에게 문의하세요.',
    master_record_read_denied:
      '이 레코드가 속한 “{{master}}” 레코드의 읽기 권한이 필요합니다. 액세스가 필요하면 해당 “{{master}}” 레코드의 소유자나 관리자에게 문의하세요.',
    master_record_read_denied_opaque: '이 레코드가 속한 상위 레코드의 읽기 권한이 필요합니다. 액세스가 필요하면 관리자에게 문의하세요.',
    field_edit_denied: '{{fields}}을(를) 편집할 권한이 없습니다. 해당 변경을 되돌린 뒤 다시 시도하거나, 액세스가 필요하면 관리자에게 문의하세요.',
    field_edit_denied_opaque: '변경한 필드 중 하나 이상을 편집할 권한이 없습니다. 해당 변경을 되돌린 뒤 다시 시도하거나, 액세스가 필요하면 관리자에게 문의하세요.',
    field_label_quoted: '“{{label}}”',
    field_label_list_separator: ', ',
    cascade_delete_denied:
      '이 레코드를 삭제할 수 없습니다. 관련 “{{dependentObject}}” 레코드도 함께 삭제되는데, 이를 삭제할 권한이 없습니다. 액세스가 필요하면 관리자에게 문의하세요.',
    cascade_delete_denied_opaque: '이 레코드를 삭제할 수 없습니다. 관련 레코드도 함께 삭제되는데, 이를 삭제할 권한이 없습니다. 액세스가 필요하면 관리자에게 문의하세요.',
    delete_restricted:
      '“{{dependentObject}}” 레코드 {{count}}개가 “{{field}}” 필드로 이 “{{object}}” 레코드를 아직 참조하고 있습니다. 먼저 해당 레코드를 삭제하거나 재할당하세요.',
    delete_restricted_required:
      '“{{dependentObject}}” 레코드 {{count}}개가 “{{field}}” 필드로 이 “{{object}}” 레코드를 아직 참조하고 있습니다. 이 필드는 필수라서 비울 수 없습니다. 먼저 해당 레코드를 삭제하거나 재할당하세요.',
    delete_restricted_opaque:
      '“{{dependentObject}}” 레코드가 “{{field}}” 필드로 이 “{{object}}” 레코드를 아직 참조하고 있습니다. 먼저 해당 레코드를 삭제하거나 재할당하세요.',
    delete_restricted_required_opaque:
      '“{{dependentObject}}” 레코드가 “{{field}}” 필드로 이 “{{object}}” 레코드를 아직 참조하고 있습니다. 이 필드는 필수라서 비울 수 없습니다. 먼저 해당 레코드를 삭제하거나 재할당하세요.',
    unit_delete_primary_people_named:
      '이 사업부를 주 사업부로 둔 사용자가 아직 {{count}}명 있습니다: {{names}}. 먼저 이들을 다른 사업부로 옮기거나, 삭제하는 대신 이 사업부를 비활성화하세요.',
    unit_delete_primary_people: '이 사업부를 주 사업부로 둔 사용자가 아직 {{count}}명 있습니다. 먼저 이들을 다른 사업부로 옮기거나, 삭제하는 대신 이 사업부를 비활성화하세요.',
    unit_delete_primary_people_opaque: '이 사업부를 주 사업부로 둔 사용자가 아직 있습니다. 먼저 이들을 다른 사업부로 옮기거나, 삭제하는 대신 이 사업부를 비활성화하세요.',
    delete_cleanup_refused: '“{{dependentObject}}” 레코드가 아직 이 레코드에 의존하고 있어 삭제할 수 없습니다. 관리자에게 문의하세요.',
    delete_cleanup_refused_opaque: '다른 레코드가 아직 이 레코드에 의존하고 있어 삭제할 수 없습니다. 관리자에게 문의하세요.',
    duplicate_record: '이 값을 가진 레코드가 이미 있습니다',
    duplicate_record_field: '“{{field}}” 값이 같은 레코드가 이미 있습니다',
    duplicate_record_fields: '{{fields}} 값이 모두 같은 레코드가 이미 있습니다',
    record_locked: '{{object}} “{{title}}”은(는) 승인이 진행 중이어서 잠겨 있으며, 승인이 끝날 때까지 편집할 수 없습니다',
    record_locked_unlabeled: '“{{title}}”은(는) 승인이 진행 중이어서 잠겨 있으며, 승인이 끝날 때까지 편집할 수 없습니다',
    record_locked_untitled: '이 “{{object}}” 레코드는 승인이 진행 중이어서 잠겨 있으며, 승인이 끝날 때까지 편집할 수 없습니다',
    record_locked_opaque: '이 레코드는 승인이 진행 중이어서 잠겨 있으며, 승인이 끝날 때까지 편집할 수 없습니다',
    record_closed: '{{object}} “{{title}}”은(는) 현재 상태에서 변경하거나 삭제할 수 없으며, 라인 항목도 마찬가지입니다',
    record_closed_unlabeled: '“{{title}}”은(는) 현재 상태에서 변경하거나 삭제할 수 없으며, 라인 항목도 마찬가지입니다',
    record_closed_untitled: '이 “{{object}}” 레코드는 현재 상태에서 변경하거나 삭제할 수 없으며, 라인 항목도 마찬가지입니다',
    record_closed_opaque: '이 레코드는 현재 상태에서 변경하거나 삭제할 수 없으며, 라인 항목도 마찬가지입니다',
    record_closed_delete_blocked:
      '{{object}} “{{title}}”을(를) 삭제할 수 없습니다. 삭제하면 현재 상태 때문에 잠긴 관련 “{{blockingObject}}” 레코드나 그 라인 항목도 함께 삭제됩니다',
    record_closed_delete_blocked_untitled:
      '이 “{{object}}” 레코드를 삭제할 수 없습니다. 삭제하면 현재 상태 때문에 잠긴 관련 “{{blockingObject}}” 레코드나 그 라인 항목도 함께 삭제됩니다',
    record_closed_delete_blocked_opaque: '이 레코드를 삭제할 수 없습니다. 삭제하면 현재 상태 때문에 잠긴 관련 레코드나 그 라인 항목도 함께 삭제됩니다',
    record_closed_unjudged: '이 레코드에 이 작업이 아직 허용되는지 확인할 수 없어 아무 작업도 하지 않았습니다. 계속 발생하면 관리자에게 문의하세요.',
    record_saved_unanswered: '“{{object}}” 레코드가 저장되었지만 결과를 표시할 수 없습니다. 다시 저장하지 말고 새로 고쳐 확인하세요. 계속 발생하면 관리자에게 문의하세요.',
    record_saved_unanswered_opaque: '레코드가 저장되었지만 결과를 표시할 수 없습니다. 다시 저장하지 말고 새로 고쳐 확인하세요. 계속 발생하면 관리자에게 문의하세요.',
    record_deleted_unanswered: '“{{object}}” 레코드가 삭제되었지만 결과를 표시할 수 없습니다. 다시 삭제할 필요는 없습니다. 계속 발생하면 관리자에게 문의하세요.',
    record_deleted_unanswered_opaque: '레코드가 삭제되었지만 결과를 표시할 수 없습니다. 다시 삭제할 필요는 없습니다. 계속 발생하면 관리자에게 문의하세요.',
    record_not_found: '이 레코드가 없거나, 레코드에 대한 액세스 권한이 없습니다.',
    query_field_not_readable: '이 요청은 액세스 권한이 없는 필드로 필터링, 정렬 또는 그룹화합니다. 해당 조건을 제거한 뒤 다시 시도하거나, 액세스가 필요하면 관리자에게 문의하세요.',
    aggregate_field_not_readable:
      '이 요청은 액세스 권한이 없는 필드를 합산하거나 개수를 세거나 그룹화합니다. 해당 필드를 제거한 뒤 다시 시도하거나, 액세스가 필요하면 관리자에게 문의하세요.',
    increment_field_not_readable: '이 요청은 액세스 권한이 없는 필드의 값을 늘리거나 줄입니다. 액세스가 필요하면 관리자에게 문의하세요.',
    delegation_scope_violation: '이 변경은 관리하도록 위임받은 범위를 벗어납니다. 변경이 필요하면 관리자에게 문의하세요.',
    print_engine_unconfigured: '레코드를 파일로 인쇄할 수 없습니다. 이 배포에는 인쇄가 설정되어 있지 않습니다. 관리자에게 설정을 요청하세요.',
    print_engine_unavailable: '지금은 레코드를 파일로 인쇄할 수 없습니다. 인쇄 엔진이 준비되지 않았습니다. 이유는 서버 로그에 기록되어 있습니다.',
    print_timed_out: '허용된 시간 안에 레코드를 파일로 인쇄하지 못했습니다.',
    print_failed: '서버 오류로 레코드를 파일로 인쇄하지 못했습니다.',
    print_caller_unresolved: '이 인쇄를 요청한 사용자를 확인할 수 없습니다.',
    action_forward_unavailable:
      "“{{action}}” 액션은 동일 출처의 `type: 'api'` 액션이며, 이 엔드포인트가 프로세스 안에서 해당 `target`({{target}})으로 전달합니다. 그러나 이 배포의 HTTP 서버는 프로세스 내 요청 경로(IHttpServer.getRawApp)를 제공하지 않습니다. 운영자: getRawApp을 구현한 HTTP 서버 플러그인을 실행하세요. 이 엔드포인트를 우회해 액션을 실행하지 않습니다.",
    action_forward_unavailable_host:
      "“{{action}}” 액션은 동일 출처의 `type: 'api'` 액션이며, 이 엔드포인트가 프로세스 안에서 해당 `target`({{target}})으로 전달합니다. 그러나 dispatchAction에 전달된 커널은 프로세스 내 요청 경로(IHttpServer.getRawApp)를 제공하지 않습니다. HTTP 엔드포인트를 제공하는 커널을 dispatchAction에 전달하세요. 커널이 여러 개인 호스트에서는 `kernel-resolver`를 등록한 커널을 호출의 `environmentId`와 함께 전달합니다(환경 자체의 커널에는 소켓이 없습니다). 커널이 하나이면 getRawApp을 구현한 HTTP 서버 플러그인을 실행하세요. 이 엔드포인트를 우회해 액션을 실행하지 않습니다.",
    action_forward_target_unnamed: '엔드포인트',
    own_door_service_unregistered:
      '{{door}}를 사용할 수 없습니다. 이 커널에 {{slot}} 서비스가 등록되어 있지 않습니다. 이 서비스는 {{producer}}에서 등록합니다.',
    own_door_member_missing: '{{door}}를 사용할 수 없습니다. 등록된 {{slot}} 서비스가 {{member}}을(를) 구현하지 않습니다.',
    own_door_print: '인쇄 엔드포인트',
    own_door_personal_view_delete: '개인 뷰 삭제 엔드포인트',
    own_door_attachment_mutate: '첨부 파일 엔드포인트',
    own_door_task_note_delete: '작업 및 메모 삭제 엔드포인트',
    own_door_calendar_feed: '캘린더 구독 엔드포인트',
    own_door_service_unregistered_plural:
      '{{door}}를 사용할 수 없습니다. 이 커널에 {{slot}} 서비스가 등록되어 있지 않습니다. 이 서비스는 {{producer}}에서 등록합니다.',
    own_door_member_missing_plural: '{{door}}를 사용할 수 없습니다. 등록된 {{slot}} 서비스가 {{member}}을(를) 구현하지 않습니다.',
    comment_doors_service_unregistered:
      '댓글 엔드포인트를 사용할 수 없습니다. comments 서비스가 등록되어 있지 않습니다. 이 서비스는 @objectstack/plugin-audit에서 등록합니다. 이 커널에 AuditPlugin을 구성하세요.',
    comment_doors_member_missing: '댓글 엔드포인트를 사용할 수 없습니다. 등록된 comments 서비스가 handleCommentDoor를 구현하지 않습니다.',
    webhook_redeliver_service_unregistered:
      '웹훅 재전송을 사용할 수 없습니다. webhooks 서비스가 등록되어 있지 않습니다. @objectstack/plugin-webhooks는 재전송 검사를 설치한 뒤 이 서비스를 등록하며, 이를 위해 데이터 엔진과 @objectstack/service-messaging이 필요합니다. 빠진 항목은 시작 로그에 표시됩니다.',
    webhook_redeliver_member_missing: '웹훅 재전송을 사용할 수 없습니다. 등록된 webhooks 서비스가 handleRedeliver를 구현하지 않습니다.',
    webhook_test_service_unregistered:
      '웹훅 테스트 전송을 사용할 수 없습니다. webhooks 서비스가 등록되어 있지 않습니다. @objectstack/plugin-webhooks는 재전송 검사를 설치한 뒤 이 서비스를 등록하며, 이를 위해 데이터 엔진과 @objectstack/service-messaging이 필요합니다. 빠진 항목은 시작 로그에 표시됩니다.',
    webhook_test_member_missing: '웹훅 테스트 전송을 사용할 수 없습니다. 등록된 webhooks 서비스가 handleTest를 구현하지 않습니다.',
    approvals_act_service_unregistered:
      '승인 처리 페이지를 사용할 수 없습니다. approvals 서비스가 등록되어 있지 않습니다. 이 페이지를 제공하려면 @objectstack/plugin-approvals를 등록하세요.',
    approvals_act_member_missing: '승인 처리 페이지를 사용할 수 없습니다. 등록된 approvals 서비스가 handleActionPage를 구현하지 않습니다.',
    automation_hooks_service_unregistered:
      '인바운드 자동화 훅을 사용할 수 없습니다. trigger-api 서비스가 등록되어 있지 않습니다. 인바운드 훅 트리거(@objectstack/trigger-api)가 이 서비스를 통해 이 경로를 제공합니다. 플로우를 소유한 환경에 구성하세요.',
    automation_hooks_member_missing: '인바운드 자동화 훅을 사용할 수 없습니다. 등록된 trigger-api 서비스가 handleInboundHook을 구현하지 않습니다.',
    auth_service_unavailable: '인증 서비스를 사용할 수 없습니다. 인증을 사용하려면 @objectstack/plugin-auth를 등록하세요.',
    i18n_service_unavailable: 'i18n 서비스를 사용할 수 없습니다.',
    mcp_server_unavailable: 'MCP 서버를 사용할 수 없습니다.',
    meta_layered_view_unsupported: '현재 프로토콜 구현은 계층별 메타데이터 보기를 지원하지 않습니다.',
    meta_save_conditions_unsupported:
      '이 호스트의 프로토콜에는 saveMetaItem이 없어 저장할 때 If-Match, If-None-Match 또는 ?mode=draft를 따를 수 없습니다. 이 조건 없이 저장을 보내거나, 프로토콜이 saveMetaItem을 구현한 호스트를 통해 저장하세요.',
    meta_save_unsupported: '저장은 지원되지 않습니다.',
    meta_draft_listing_unsupported: '초안 목록은 지원되지 않습니다.',
    meta_stored_migration_unsupported: '저장된 메타데이터의 마이그레이션은 지원되지 않습니다.',
    packages_draft_publish_unsupported: '초안 게시는 지원되지 않습니다.',
    packages_draft_discard_unsupported: '초안 버리기는 지원되지 않습니다.',
    packages_commit_history_unsupported: '커밋 기록은 지원되지 않습니다.',
    packages_commit_revert_unsupported: '커밋 되돌리기는 지원되지 않습니다.',
    packages_commit_rollback_unsupported: '이전 커밋으로의 롤백은 지원되지 않습니다.',
    packages_move_in_unsupported: '패키지에 속하지 않은 항목을 패키지로 옮기는 기능은 지원되지 않습니다.',
    packages_duplication_unsupported: '패키지 복제는 지원되지 않습니다.',
    packages_customization_ensure_unsupported: '사용자 지정 패키지 확보는 지원되지 않습니다.',
    automation_connector_credentials_unsupported:
      '이 배포의 자동화 서비스는 커넥터 자격 증명을 지원하지 않습니다. `IAutomationService`의 선택적 멤버 `{{member}}`을(를) 구현하지 않습니다. 읽거나 변경한 내용은 없습니다.',
    automation_connector_connections_unsupported:
      '이 배포의 자동화 서비스는 커넥터 연결을 지원하지 않습니다. `IAutomationService`의 선택적 멤버 `{{member}}`을(를) 구현하지 않습니다. 읽거나 변경한 내용은 없습니다.',
    automation_flow_clone_unsupported:
      '플로우 복사는 지원되지 않습니다. 사본은 패키지에 저장되는데, 이 배포에는 사용자 지정 패키지를 확보하고 그 안에 플로우를 저장할 수 있는 메타데이터 프로토콜이 없습니다.',
    automation_resume_unsupported: '재개는 지원되지 않습니다.',
    automation_run_cancel_unsupported:
      '이 배포의 자동화 서비스는 실행 취소를 지원하지 않습니다. `IAutomationService`의 선택적 멤버 `cancelRun`을 구현하지 않습니다. 취소된 실행은 없습니다.',
    automation_run_restore_unsupported:
      '이 배포의 자동화 서비스는 이미 사용된 일시 중단의 복원을 지원하지 않습니다. `IAutomationService`의 선택적 멤버 `restoreConsumedSuspension`을 구현하지 않습니다. 복원된 일시 중단은 없습니다.',
    automation_screen_lookup_unsupported: '화면 조회는 지원되지 않습니다.',
    automation_runs_list_unsupported:
      '이 배포의 자동화 서비스는 플로우 실행 목록을 지원하지 않습니다. `IAutomationService`의 선택적 멤버 `listRunsPage`를 구현하지 않습니다. 나열된 실행은 없습니다.',
    automation_run_reads_within_unsupported:
      '이 배포의 자동화 서비스는 조직 구성원에게 플로우 실행을 제공할 수 없습니다. `IAutomationService`의 선택적 멤버 `runReadsWithin`을 구현하지 않습니다. 읽은 실행은 없습니다.',
    action_activation_ledger_unsupported:
      '이 배포의 데이터 엔진은 패키지 메타데이터의 활성화 대장(ADR-0126 §8)을 구현하지 않으므로, 패키지의 액션을 여기서 끌 수 없습니다.',
    catalog_activation_ledger_missing_on:
      '이 배포에는 활성화 대장({{table}}, ADR-0126 §4)이 없어 {{noun}} “{{name}}”을(를) 여기서 켤 수 없습니다.',
    catalog_activation_ledger_missing_off:
      '이 배포에는 활성화 대장({{table}}, ADR-0126 §4)이 없어 {{noun}} “{{name}}”을(를) 여기서 끌 수 없습니다.',
    catalog_activation_noun_position: '직위',
    catalog_activation_noun_permission: '권한 세트',
    catalog_activation_noun_sharing_rule: '선언된 공유 규칙',
    catalog_activation_noun_webhook: '선언된 웹훅',
    catalog_activation_noun_queue: '선언된 대기열',
    catalog_activation_noun_assignment_rule: '선언된 배정 규칙',
    catalog_activation_noun_agent: '에이전트',
    permission_set_clone_pair_unsupported:
      '권한 세트 “{{name}}”은(는) 읽기 전용 패키지 “{{packageId}}”에서 제공하므로 사본은 해당 패키지와 짝을 이루는 사용자 지정 패키지에 저장해야 합니다. 그러나 이 배포의 메타데이터 프로토콜은 그 패키지를 확보할 수 없습니다.',
    permission_set_clone_no_protocol: '이 배포에는 사본을 저장할 메타데이터 프로토콜이 없어 여기서 권한 세트를 복사할 수 없습니다.',
    object_default_visibility_pair_unsupported:
      '오브젝트 “{{name}}”은(는) 패키지 “{{packageId}}”에서 제공하므로 조정한 기본 공개 범위는 해당 패키지와 짝을 이루는 사용자 지정 패키지에 저장해야 합니다. 그러나 이 배포의 메타데이터 프로토콜은 그 패키지를 확보할 수 없습니다. 저장된 내용은 없습니다.',
    permission_set_adjustment_pair_unsupported:
      '권한 세트 “{{name}}”은(는) 패키지 “{{packageId}}”에서 제공하므로 조정 내용은 해당 패키지와 짝을 이루는 사용자 지정 패키지에 저장해야 합니다. 그러나 이 배포의 메타데이터 프로토콜은 그 패키지를 확보할 수 없습니다. 저장된 내용은 없습니다.',
    security_audience_reopen_unsupported: '이 배포의 보안 서비스는 닫은 대상 연결 제안을 다시 여는 기능을 구현하지 않으므로 제안은 닫힌 상태로 유지됩니다.',
    share_links_unconfigured: '공유가 구성되어 있지 않습니다.',
    capability_unavailable_install: '사용하려면 {{package}}을(를) 설치하세요.',
    capability_unavailable_unshipped: '“{{slot}}” 슬롯에는 기본 제공 구현이 없습니다. 사용하려면 이 슬롯에 서비스를 등록하세요.',
    capability_unavailable_ui: '프로토콜 서비스에서 제공합니다. 사용하려면 MetadataPlugin(@objectstack/metadata-protocol)을 등록하세요.',
    capability_unavailable_ai: 'ObjectOS Cloud/Enterprise의 @objectstack/service-ai에서 제공합니다. 오픈 프레임워크에는 기본 제공 구현이 없습니다.',
    capability_unavailable_search:
      '“search” 슬롯에는 기본 제공 구현이 없습니다. 이 슬롯은 전용 검색 엔진(Elasticsearch/Meilisearch)을 위한 것이며, 사용하려면 이 슬롯에 서비스를 등록하세요. 오브젝트 간 검색은 이 슬롯에 의존하지 않습니다. GET {basePath}/search는 프로토콜이 직접 제공하며, 이 호스트에서 제공되는지는 이 슬롯이 아니라 capabilities.search가 알려 줍니다.',
    job_run_again_not_found: '이 백그라운드 작업이나 이 실행은 더 이상 존재하지 않습니다.',
    job_run_again_inactive: '“{{job}}” 또는 해당 패키지가 꺼져 있습니다. 먼저 켠 다음 다시 실행하세요.',
    job_run_again_not_loaded: '응답한 서버에 “{{job}}”이(가) 로드되어 있지 않아 아무것도 시작하지 않았습니다. 다시 시도하고, 계속되면 개발자에게 문의하세요.',
    job_run_again_running: '“{{job}}”이(가) 지금 실행 중이어서 아무것도 시작하지 않았습니다. 결과는 작업 실행 목록에 표시됩니다.',
    job_run_again_last_run_succeeded: '“{{job}}”의 마지막 실행이 성공했으므로 다시 실행할 것이 없습니다.',
    job_run_again_never_run: '“{{job}}”에는 아직 완료된 실행이 없어 다시 실행할 것이 없습니다.',
    job_run_again_newer_run:
      '“{{job}}”에는 {{startedAt}}에 시작된 더 최근 실행이 있어 이 실행에서는 아무것도 시작하지 않았습니다. 그 실행도 실패했다면 거기에서 다시 실행하세요.',
    job_run_again_already_delivered: '“{{job}}”은(는) 이 기간의 작업을 이미 마쳐 다시 실행하지 않았습니다. 한 번 더 실행하면 모든 내용이 다시 전송됩니다.',
    job_run_again_unavailable: '서버가 이 작업의 실행을 확인하거나 새 실행을 기록할 수 없어 아무것도 시작하지 않았습니다. 나중에 다시 시도하세요.',
    job_run_again_unsupported: '이 배포에서는 작업을 다시 실행할 수 없습니다. 작업 서비스가 이를 지원하지 않습니다.',
  },
};

/** Locale whose catalog is guaranteed complete and used as the last resort. */
export const OPERATION_MESSAGE_FALLBACK_LOCALE = 'en';

export interface RenderOperationMessageInput {
  /** Catalog key, e.g. `delete_restricted`. */
  messageKey: string;
  /** Placeholder values — labels, counts. */
  params?: Record<string, unknown>;
}

export interface RenderOperationMessageOptions {
  /** BCP-47 locale; defaults to `en`. */
  locale?: string;
  /**
   * Deployment override hook — an `II18nService.t`-compatible lookup. It is
   * asked for the override TEMPLATE with no params (`translate(key, locale)`);
   * the renderer fills the placeholders once.
   */
  translate?: ValidationMessageTranslator;
}

/**
 * Render one built-in operation message in the caller's locale.
 *
 * Resolution order (identical to {@link renderValidationMessage}, deliberately
 * — two resolution orders for two catalogs is how a deployment's overrides
 * start behaving differently depending on which layer refused):
 *   1. `translate('errors.<messageKey>', locale)` — a deployment's
 *      `translation` override. A miss is detected by the II18nService contract
 *      of echoing the key back.
 *   2. the built-in catalog for the locale (BCP-47 matched).
 *   3. the built-in catalog for `en`.
 *   4. the messageKey itself — only reachable for a key absent from even the
 *      English catalog, i.e. a coding error; still returns something a human
 *      can act on rather than an empty string.
 */
export function renderOperationMessage(
  input: RenderOperationMessageInput,
  opts: RenderOperationMessageOptions = {},
): string {
  const locale = opts.locale ?? OPERATION_MESSAGE_FALLBACK_LOCALE;
  const params = input.params ?? {};

  if (opts.translate) {
    const key = operationMessageTranslationKey(input.messageKey);
    let override: string | undefined;
    try {
      // [#34454] The override TEMPLATE is asked for, without `params`, and
      // interpolated once below. An `II18nService.t` handed `params`
      // interpolates them itself, and a second pass here would then expand a
      // placeholder that arrived inside a VALUE (a record title such as
      // `Q{{object}}`) instead of printing it as written.
      override = opts.translate(key, locale);
    } catch {
      // A misbehaving i18n service must never turn a 409 into a 500.
      override = undefined;
    }
    if (typeof override === 'string' && override.length > 0 && override !== key) {
      return interpolateValidationMessage(override, params);
    }
  }

  const matched = resolveBundleLocale(BUILTIN_OPERATION_MESSAGES, locale);
  const template = (matched !== undefined
    ? BUILTIN_OPERATION_MESSAGES[matched][input.messageKey]
    : undefined)
    ?? BUILTIN_OPERATION_MESSAGES[OPERATION_MESSAGE_FALLBACK_LOCALE][input.messageKey];

  if (template === undefined) return input.messageKey;
  return interpolateValidationMessage(template, params);
}
