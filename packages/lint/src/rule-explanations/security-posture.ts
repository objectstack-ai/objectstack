// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Security posture (`validate-security-posture.ts`) ──────────────────────

export const SECURITY_OWD_UNSET_EXPLANATION: RuleExplanation = {
  rule: 'security-owd-unset',
  covers: 'why the baseline must be declared',
  paragraphs: [
    'Every custom object declares its organization-wide default, `sharingModel` (OWD): the ' +
      'record-level baseline that every permission set\'s object grant is read against. An object ' +
      'that declares none still runs — the runtime fails CLOSED to \'private\' (ADR-0090 D1) — and ' +
      'this rule refuses it anyway, because the baseline must be an authored decision, not an ' +
      'accident of a default.',
    'The shape it guards: an object with no `sharingModel`, granted ordinary read/write by a ' +
      'permission set, let that grant read and edit every other user\'s records. Failing closed is ' +
      'the runtime\'s half of the fix; declaring the value is the author\'s half, so the next reader ' +
      'of the object sees the decision instead of inferring it from a default.',
    'The values, for internal users: \'private\' — the owner plus explicit shares (the recommended ' +
      'default); \'public_read\' — everyone reads, the owner writes; \'public_read_write\' — everyone ' +
      'reads and writes; \'controlled_by_parent\' — access derives from the master record (a ' +
      'master-detail child).',
    'An external object with no provable owner is the exception to that recommendation. On a writable ' +
      'binding (`external.writable: true`) the remote row carries no `owner_id` or `created_by` the platform can read, so on \'private\' every ' +
      'member edit is refused, and where the object carries `owner_id` a member reads no row at all ' +
      '(`os explain security-external-owner-unmapped`). There the fix line names that rule\'s two ways out ' +
      'instead: \'public_read_write\' with a `beforeUpdate` hook that decides who may edit, or the ownership ' +
      'column (`owner_id`, or `created_by` on an object without one) declared in `fields` and returned by ' +
      'the driver, after which \'private\' or \'public_read\' admits edits by the user that column names. ' +
      'A read-only external binding (`external.writable` not `true`, or a datasource declared with ' +
      '`external.allowWrites: false`) whose `owner_id` no declared field or `external.columnMap` entry names ' +
      'is told to declare \'public_read\' instead: no member writes it, and on \'private\' a member reads none ' +
      'of its rows. An external object whose owner is provable (a declared field, or on a read-only binding ' +
      'a `columnMap` entry onto `owner_id`) keeps the usual fix line.',
    'System objects (`isSystem: true`, or a name starting with `sys_`) are not judged: the platform ' +
      'owns their posture.',
  ],
};

export const DATASET_MEMBER_NO_VOCABULARY_EXPLANATION: RuleExplanation = {
  rule: 'dataset-member-no-vocabulary',
  covers: 'what a member with no synonyms and no description loses',
  paragraphs: [
    'A dataset member (a measure or a dimension) carries its business vocabulary in two optional keys: ' +
      '`synonyms`, the words a person types for it in a question, and `description`, one or two sentences ' +
      'saying what it is in business terms. When an assistant is asked a business question it matches the ' +
      'words of the question against each member\'s `name`, `label` and `synonyms`, and reads the ' +
      '`description` to choose between members and to explain the number it returns.',
    'A member that declares neither answers only to its own name and label. A person who asks for ' +
      '"revenue" where the measure is labelled "Total Amount", or who asks in another language, matches ' +
      'nothing, and the assistant falls back to a plain object query: a number no dataset governs, for a ' +
      'metric this dataset does govern. Every check stays green and every dashboard still draws, so nothing ' +
      'else reports the loss.',
    'Reported once per member that has neither key. A `synonyms` list with at least one non-blank word, or a ' +
      'non-blank `description` (a string, or an inline locale map with one non-blank value), is enough to ' +
      'silence it; writing both is the complete form.',
    'To fix it, write the words a person types, in the language your users ask in. Synonyms are matched and ' +
      'never translated, so every language goes in the one list (`synonyms: [\'revenue\', \'sales\', \'营收\']`), ' +
      'and a list is not keyed by locale. Write the `description` as a plain business definition, what the ' +
      'number counts and what it leaves out, never as an instruction to a model; it is display text and is ' +
      'translated like `label`.',
    'One word names one member: within a dataset a synonym may not equal another member\'s name, label or ' +
      'synonym, compared with case, width, spacing, `_` and `-` folded, and the dataset schema refuses one ' +
      'that does. Give the shared word to the member people most often mean by it.',
    'The rule is advisory and stays a warning, at `os validate`, `os build`, `os lint` and on the save ' +
      'response of the metadata publish door. A dataset that only feeds charts, and that nobody asks ' +
      'questions of, loses nothing by leaving both keys out.',
  ],
};

export const SECURITY_CBP_AMBIGUOUS_RELATION_EXPLANATION: RuleExplanation = {
  rule: 'security-controlled-by-parent-ambiguous-relation',
  covers: 'why a controlled_by_parent object takes exactly one master',
  paragraphs: [
    'A `controlled_by_parent` object derives every row\'s record-level access from a master record. ' +
      'ADR-0055 §1 names that master by exactly one `master_detail` field declared `required: true`, ' +
      'with a `reference` to the master object.',
    'With two or more such fields the declaration does not say which master governs the rows, and the ' +
      'platform derives none: every read is DENIED and every write is refused with 422 INVALID_METADATA, ' +
      'exactly as for an object with no master at all. Picking one by field declaration order — what ' +
      'the runtime once did — would let a cosmetic reordering of the schema move a security boundary to ' +
      'another object. System objects are judged too: the ambiguity is a property of the document.',
    'To fix it, keep `master_detail` on the ONE master this object\'s rows belong to, and declare every ' +
      'other parent as a `lookup` field. `ObjectSchema.create()` makes every `master_detail` on such an ' +
      'object required, so a second parent declared as `master_detail` is always a second master.',
  ],
};

export const SECURITY_CBP_NO_RELATION_EXPLANATION: RuleExplanation = {
  rule: 'security-controlled-by-parent-no-relation',
  covers: 'why the object is unusable without a master',
  paragraphs: [
    'A `controlled_by_parent` object says its access comes from its master. ADR-0055 §1 names that ' +
      'master by exactly one `master_detail` field declared `required: true`, with a `reference` to the ' +
      'master object, or, as amended, with no such field, by the object\'s ONLY `master_detail` declared ' +
      '`required: false`, an optional master (a detail row with an empty master reference is read by its ' +
      'owner and by View All on the detail). Nothing else names it: a `master_detail` that declares no ' +
      '`required`, one declared `required: false` beside another, and a required `lookup` derive no access.',
    'Both runtime halves refuse an object without one: every read is DENIED, and every write is refused ' +
      'with 422 INVALID_METADATA — as a metadata defect rather than a permission denial — so the object ' +
      'is unusable rather than merely locked down. System objects are judged too, because the runtime ' +
      'refusal does not exempt them.',
    'To fix it, declare the master relation this object is derived from: a `master_detail` field with a ' +
      '`reference` and `required: true` (a lookup to the master becomes that field; a detail is deleted ' +
      'with its master unless it declares `deleteBehavior: \'restrict\'`). An object with no master decides ' +
      'its own baseline — and so does one whose rows must outlive their parent, which is not a detail: ' +
      '\'private\' (the owner plus explicit shares), \'public_read\' or \'public_read_write\'.',
  ],
};

export const SECURITY_CBP_OWNER_POLICY_WITHOUT_OPT_IN_EXPLANATION: RuleExplanation = {
  rule: 'security-controlled-by-parent-owner-policy-without-opt-in',
  covers: 'why a detail policy keyed on the caller cannot admit',
  paragraphs: [
    'A `controlled_by_parent` detail derives its record access from its master (ADR-0055). On a write, ' +
      'the master gate asks for EDIT access to the master row, and the detail\'s own row-level policies ' +
      'compose with that answer as an AND: they can take rows away from a caller the master gate admits, ' +
      'and they can never add one. So an `update` policy that keys a field on the caller — ' +
      '`owner_id == current_user.id` — narrows the callers who may edit the master to the row\'s owner, ' +
      'and admits nobody who merely reads the master. For a row whose owner is not a master editor ' +
      '(the common case: the person a task or an obligation is assigned to reads the account or the ' +
      'contract) the policy is dead, and the write is refused by the master gate as if it were absent.',
    'The opt-in `sharing: { controlledByParent: { ownerMayEdit: true } }` on the detail is what changes ' +
      'the gate\'s answer (ADR-0055 §3 as amended): the owner of a detail row — its `owner_id`, the ' +
      'platform\'s injected per-record owner — updates that row by id with READ access to the master, ' +
      'and the detail\'s own policies then decide as authored. Everyone else, and every insert, delete, ' +
      'multi-row update and on-behalf-of write, still needs edit access to the master. The opt-in ' +
      'reads the stored `owner_id` and nothing else, and only on a detail that carries that column ' +
      '(`ownership: \'user\'`, the default; never `\'org\'` or `\'none\'`). So the ' +
      'rule prescribes the opt-in only for a policy that keys the caller on `owner_id` there. A policy ' +
      'keyed only on another user field — `owner == current_user.id`, where `owner` is the detail\'s own ' +
      'accountable-person field — stays a narrowing with or without the opt-in, and the rule says so in ' +
      'both states instead of prescribing an opt-in that would not admit that user.',
    'The second opt-in, `sharing: { controlledByParent: { writeRequiresMasterRead: true } }`, makes READ ' +
      'access to the master the gate\'s question for every write of the detail: insert, update and delete, ' +
      'by anyone the detail\'s own permissions admit. On such a detail a policy keyed on the caller no longer ' +
      'narrows master editors; it decides among everyone who reads the master, as authored, whichever user ' +
      'field it keys. So the rule is not reported there. It is refused beside `ownerMayEdit: true`, which ' +
      'it already covers.',
    'This is a warning, not an error: a narrowing can be meant (only the owner among the master\'s ' +
      'editors may update), and no runtime door refuses the shape. To fix a policy keyed on `owner_id`, ' +
      'declare the opt-in on the detail when the owner is meant to write with read on the master, or ' +
      'drop the policy when the master gate alone is the intended rule. To fix a policy keyed on another ' +
      'user field, keep the accountable person in `owner_id` (the column the master gate compares the ' +
      'caller against) and key the policy on it, or drop the policy. The opt-in is refused by the parse ' +
      'on an object whose `sharingModel` is not `controlled_by_parent`, so it cannot be declared where ' +
      'nothing reads it.',
  ],
};

export const SECURITY_CBP_MASTER_REFERENCE_HIDDEN_EXPLANATION: RuleExplanation = {
  rule: 'security-controlled-by-parent-master-reference-hidden',
  covers: 'why a hidden master reference still decides a detail write',
  paragraphs: [
    'A `controlled_by_parent` detail derives its record access from its master (ADR-0055). Creating, ' +
      'editing or deleting a detail row needs edit access to the master record its master reference names ' +
      '(read access, on a detail that declares `writeRequiresMasterRead`), and the platform reads that reference from the stored row, whatever the writer may read. So a ' +
      'permission set\'s `readable: false` on the master reference hides the field from the set\'s holders ' +
      'and does not take it out of the decision: the master it names still decides whether each holder may ' +
      'write the row.',
    'What the field-level security does change is the refusal. A writer who can read the master reference ' +
      'is told which master\'s edit access the write needs and which check refused it. A writer who cannot ' +
      'read it gets the same `403 PERMISSION_DENIED` with a generic sentence, "no edit permission on the ' +
      'parent record of this detail" ("no read permission" where read is the question), which names no master object, no master record and no check. The ' +
      'writer has no way to tell from the refusal which record to ask for access to.',
    'Reported for each permission set whose own entry for the master reference reads `readable: false` (an ' +
      'omitted `readable` is `true`), on a detail this stack declares with one master. The set\'s own ' +
      '`readable: false` binds beside any object-wide bit the set holds: View All and Modify All cast no ' +
      'field vote, and a set\'s own row beats its own `viewAllFields`.',
    'This is a warning, not an error: hiding the reference is legal and no door refuses it. To fix it, make ' +
      'the reference readable (`readable: true`, or delete the entry) when the set\'s holders should see why ' +
      'a write is refused. Keep it hidden when a generic refusal is what is meant.',
  ],
};

export const SECURITY_PRIVATE_NO_READABLE_OWNER_EXPLANATION: RuleExplanation = {
  rule: 'security-private-no-readable-owner',
  covers: 'why an object whose records have no owner cannot be private',
  paragraphs: [
    '`sharingModel: \'private\'` means the owner of a record plus the people it is shared with, so a private ' +
      'object needs an owner the platform can read: the record\'s `owner_id`. `ownership: \'user\'` (the ' +
      'default) gives every record one. `ownership: \'org\'` and `\'none\'` declare a record with no owner. A ' +
      'stored object may still say `ownership: \'business_unit\'`, a value that is retired (ADR-0117): its ' +
      'owner is a unit, which is not an owner the platform can read. An object the platform manages (`managedBy: ' +
      '\'synced\'`, for one) or one with `systemFields: false` gets no `owner_id` either, unless it declares ' +
      'that field itself.',
    'So `private` on such an object is refused where it is saved live or published (Studio, the metadata ' +
      'API, MCP) and by `os validate`, `os build` and `os lint`. A draft still saves.',
    'Choose by who should read the records. For one person and the people they share with, declare ' +
      '`ownership: \'user\'`, or give a managed object an `owner_id` field of its own (a lookup to ' +
      '`sys_user`). For every member who holds read on the object, keep it without an owner and declare ' +
      '\'public_read\' or \'public_read_write\'. For a detail whose access follows its master, declare ' +
      '\'controlled_by_parent\'. An external member (a portal customer, a partner) reads a record without ' +
      'an owner only by a row rule in a permission set they hold, whichever model you choose.',
    'An object already stored or installed that way keeps loading, and the server names it in a warning ' +
      'at start; its next publish is refused until one of the keys changes. An object that would have no ' +
      'owner and declares no `sharingModel` is the `security-owd-unset` error, whose fix line names the same ' +
      'choices. A platform object (`sys_` name or `isSystem`) is judged only when a business unit owns it.',
  ],
};

export const SECURITY_SYNCED_PRIVATE_UNREADABLE_EXPLANATION: RuleExplanation = {
  rule: 'security-synced-private-unreadable',
  covers: 'why members read no row of a private synced object',
  paragraphs: [
    'A pull writes the rows of a `managedBy: \'synced\'` object with no person owner: the run is the ' +
      'attribution, never an owner (ADR-0153 D4). On `sharingModel: \'private\'` record sharing shows a ' +
      'member the rows they own plus the rows a share grants them, so with no share a member whose ' +
      'permission set grants `allowRead` lists no row at all. Members never write a synced object ' +
      'whatever the model says.',
    'A sharing rule grants read on the object when its `object` names it, it is not `active: false`, and ' +
      'its `accessLevel` is `read` or `edit` (absent reads as `read`). Any recipient and any `condition` ' +
      'count. A condition that does not lower grants nothing at runtime, and that is reported on the rule ' +
      'itself (`os explain sharing-rule-unlowerable-condition`), not here.',
    'There are two ways out. Declare `sharingModel: \'public_read\'` (recommended): every member who ' +
      'holds `allowRead` reads the pulled rows. Or keep \'private\' and declare a sharing rule that grants ' +
      'read to the members who should see the rows.',
    'Judged only on a synced object that declares an `owner_id` field of its own. Without one, \'private\' ' +
      'is an error whether or not a sharing rule grants read (`os explain security-private-no-readable-owner`).',
    'Not judged here: an object with no `sharingModel` (that is the `security-owd-unset` error, whose fix ' +
      'line for such an object names the same two ways out), any model other than \'private\', and a ' +
      'permission set\'s read depth (`readScope: \'org\'`, `viewAllRecords`), which also reaches owner-less ' +
      'rows. A sharing rule another installed package declares is not visible to this stack; if one ' +
      'grants read, ignore the warning.',
  ],
};

export const SECURITY_EXTERNAL_OWNER_UNMAPPED_EXPLANATION: RuleExplanation = {
  rule: 'security-external-owner-unmapped',
  covers: 'why members cannot write an external object',
  paragraphs: [
    'Before a member updates or deletes one record, the platform runs two row-level checks. Record ' +
      'sharing, on a `private` or `public_read` object that carries an `owner_id` column, asks for the ' +
      'row\'s `owner_id` and admits the owner (widened by write depth, an `edit` share or Modify All ' +
      'Data). The platform ownership floor, `created_by` equal to the caller, stays in force unless record ' +
      'sharing admits the write or the object declares `sharingModel: \'public_read_write\'`.',
    'The registry adds `owner_id` and `created_by` to an external object as it does to every object, but ' +
      'the remote database owns the table and the platform creates no column for either. So the remote row ' +
      'answers no `owner_id` (record sharing refuses) and no `created_by` equal to the caller (the floor ' +
      'refuses). A member whose permission set grants `allowEdit` is refused every edit and every delete ' +
      'with 403 `PERMISSION_DENIED` (404 on `private`, where reads are scoped by the same owner and no row is ' +
      'in reach), unless an app-authored row-level policy admits the row; otherwise only ' +
      'an administrator can write. An object with no `sharingModel` is ' +
      'judged as \'private\', the value the runtime falls back to.',
    '`ownership: \'none\'` (or `\'org\'`) is not a way out: without `owner_id` record ' +
      'sharing stops judging the row, and the floor\'s `created_by` check refuses the same write. Turning ' +
      'the audit columns off (`systemFields.audit: false`) does not help either: the floor then has no ' +
      'column to compare and refuses every row.',
    'There are two ways out. Declare `sharingModel: \'public_read_write\'`: every member who holds ' +
      '`allowEdit` may then edit, and a `beforeUpdate` hook decides who really may. Or serve the column ' +
      'the check reads: declare `owner_id` in `fields` and have the driver return the remote owner under ' +
      'that name, so the owner edits and deletes the row and other members are refused. A built-in SQL ' +
      'driver does that through `external.columnMap` (remote column to `owner_id`); `columnMap` is applied ' +
      'by those drivers, not by the engine, so a plugin driver must return the field itself. Declaring ' +
      'the field matters for reads too: the platform\'s own `owner_id`, with no field or `columnMap` entry ' +
      'naming it, proves no owner, so on `private` a member reads no row at all. On an object without ' +
      '`owner_id`, declare `created_by` the same way instead, ' +
      'so the creator writes the row.',
    'A `columnMap` entry for the column without a declared field is reported too, with its own wording: ' +
      'it serves the check on a built-in SQL driver and does nothing on a plugin driver, and the ' +
      'declaration is what holds on both.',
    'Deletes are not opened by `public_read_write`: that model opens edits, and the floor keeps deletes ' +
      'to the row\'s `created_by`. On an external object that column has no storage either, so member ' +
      'deletes stay refused unless the driver returns `created_by` or an authored policy or share grants them.',
    'The rule judges only a writable binding (`external.writable: true`, on a datasource this stack does ' +
      'not declare with `external.allowWrites: false`) on a model that keys writes to ' +
      'an owner (`private`, `public_read`, or none on a custom object). `controlled_by_parent` is not judged: ' +
      'the master record\'s gate decides its writes. It is a warning, not an error: the stack is valid and ' +
      'an administrator can still write.',
  ],
};

export const SECURITY_FLS_UNKNOWN_FIELD_EXPLANATION: RuleExplanation = {
  rule: 'security-fls-unknown-field',
  covers: 'how the runtime resolves a field-permission key',
  paragraphs: [
    'The runtime resolves a field-permission (FLS) key by stripping its object prefix and looking the ' +
      'remainder up as a column (`PermissionEvaluator.getFieldPermissions`). A remainder no column ' +
      'answers to contributes nothing, so the key matches NOTHING: the masking it declares never ' +
      'enforces, and the field it was meant to cover stays as readable and as editable as the ' +
      'object-level grant leaves it — for every holder of the set. Nothing reports that at runtime.',
    'Unlike an unqualified key (`security-fls-unqualified-key`) this one looks correct in review, and ' +
      'it is exactly what a field rename leaves behind; an empty remainder is what a half-finished edit ' +
      'leaves. A key with more dots is judged on its whole remainder, because FLS keys address columns, ' +
      'never joins. The columns are the object\'s as the registry serves it: the fields it declares and ' +
      'every field an `objectExtensions` entry adds to it, from any package of the same artifact.',
    'Not judged: an object this stack does not define, an object with no readable field map, and a ' +
      'registry-injected system column, which is real and addressable. To fix it, point the key at a ' +
      'field the object declares, or delete the entry: an entry that cannot match is not protection, ' +
      'and if the field was renamed the mask has been off since that rename. If the masking is still ' +
      'wanted, renaming the key is the fix; the `fix:` line names the nearest declared or injected ' +
      'column when one is close, rather than listing the object\'s fields.',
  ],
};

export const SECURITY_MASTER_DETAIL_UNGRANTED_EXPLANATION: RuleExplanation = {
  rule: 'security-master-detail-ungranted',
  covers: 'why a detail object needs its own CRUD grant',
  paragraphs: [
    'A master-detail child derives its RECORD-level access from the master (ADR-0055 ' +
      '`controlled_by_parent`), but object-level CRUD is a SEPARATE gate that is never derived: a ' +
      'permission set that grants the master and forgets the child denies role-bound non-admin users ' +
      '(403) before the parent-derived access is ever consulted — the silent "can\'t submit the ' +
      'subtable" trap.',
    'A child is an object with a master_detail field, or a `controlled_by_parent` object that resolves ' +
      'its master the way the runtime does (its one required master_detail). The rule is a warning, and it ' +
      'stays silent when the stack authors no permission sets or a `\'*\'` wildcard grant covers every ' +
      'object; one set granting the child while another forgets it is out of scope.',
    'To fix it, grant the object in at least one permission set that already grants its master — ' +
      'allowRead, allowCreate and allowEdit. A table no role should ever touch is named `sys_*` or set ' +
      '`isSystem: true`.',
  ],
};

export const SECURITY_WILDCARD_VAMA_EXPLANATION: RuleExplanation = {
  rule: 'security-wildcard-vama',
  covers: 'why the \'*\' entry cannot carry View All / Modify All',
  paragraphs: [
    'A permission set\'s `\'*\'` entry applies to every object, and `viewAllRecords` / `modifyAllRecords` ' +
      '(View All / Modify All Data) are the superuser bypass of ADR-0066: they skip read-side and write-side ' +
      'row-level security on every object whose posture permits it. Together they make a package-authored ' +
      'superuser over the whole deployment, objects other packages own included. Only the platform\'s own ' +
      'admin set may combine the two, and it lives outside every package, so the rule is an error on any ' +
      'set a stack authors.',
    '`viewAllFields` on the `\'*\'` entry is reported the same way. It is the field half of the same superuser: ' +
      'a read vote on every field of every object, other packages\' objects included, so a field another ' +
      'package hides with `readable: false` is read by every holder of the set that also reaches the object. ' +
      'The organization boundary refuses to distribute such a set as it refuses the two record bits, and the ' +
      'platform\'s own admin set carries it on its wildcard. On an object entry the bit is not reported here.',
    'An app needs no wildcard of its own: platform admins already reach every installed package\'s objects ' +
      'through that platform set. An app-level admin (`crm_admin`, say) is an ordinary set that names the ' +
      'objects it needs and that the customer binds to a position of their own choosing (ADR-0090 D9), ' +
      'because "who runs this app" and "who runs the platform" are rarely the same people.',
    'To fix it, enumerate the objects the set really needs, with `viewAllRecords` / `modifyAllRecords` only ' +
      'on the entries where the bypass is meant (and `viewAllFields` on the entries whose every field the set ' +
      'should read), or drop the flags from the `\'*\'` entry.',
  ],
};

export const SECURITY_MODIFY_ALL_DELETE_WITHHELD_EXPLANATION: RuleExplanation = {
  rule: 'security-modify-all-delete-withheld',
  covers: 'why Modify All cannot withhold delete, and what can',
  paragraphs: [
    '`modifyAllRecords` (Modify All Records) is the write bypass for edit, delete and transfer, as ' +
      'Salesforce\'s Modify All is. The permission evaluator grants delete on the bypass bit before it reads ' +
      '`allowDelete`, so `allowDelete: false` beside it is never enforced: the holder deletes every record ' +
      'while the stored set says they cannot.',
    'The schema refuses the pair at `objects.<object>.allowDelete`, so `os validate`, `os build`, ' +
      '`defineStack` and a metadata save stop before this rule runs. The rule reaches the doors that do not ' +
      'parse first: `os lint` on a raw object-literal config, and a direct call of `validateSecurityPosture`.',
    'To fix it, decide what the set means. If it should delete every record, delete `allowDelete` (an entry ' +
      'that sets `modifyAllRecords: true` and omits it parses to `allowDelete: true`). If it should edit records ' +
      'it does not own and delete none, remove `modifyAllRecords`, keep `allowEdit: true` and ' +
      '`allowDelete: false`, and grant the edit with a `criteria` sharing rule with `accessLevel: \'edit\'` ' +
      'shared with the position that holds the set. An edit share opens update and never delete (ADR-0111 D3). ' +
      'The object needs an owner field and an owner-write default (`private` or `public_read`), and the ' +
      'rule\'s `condition` must be a field predicate every row satisfies, such as `record.id != \'\'`: a literal ' +
      '`true` lowers to an empty filter, which the sharing service never serves.',
  ],
};

export const SECURITY_CROSS_SET_FIELD_REOPEN_EXPLANATION: RuleExplanation = {
  rule: 'security-cross-set-field-reopen',
  covers: 'why a field one set hides is still read through another set',
  paragraphs: [
    'Field permissions from every set a caller holds are merged as a union, with no deny. A set that holds ' +
      '`viewAllFields` on an object votes `readable: true` on every field of it, including fields added ' +
      'later. So when one set hides a field (`readable: false`), a caller who also holds a second set with ' +
      '`viewAllFields` on the object reads the field. The first set still reads as protecting the field, and ' +
      'nothing refuses the pair, which is why an author takes the field to be hidden.',
    '`viewAllRecords` (View All) and `modifyAllRecords` (Modify All) are not reported: they widen which ' +
      'records a caller reaches and cast no vote on any field, so they re-open nothing. `viewAllFields` never ' +
      'votes an edit, so an edit lock beside it binds and is not reported either.',
    'The bit is read the way the runtime reads it: the second set\'s own entry for the object when it has ' +
      'one, otherwise its `\'*\'` entry, as a lookup and never a merge. Inside one set the specific row beats ' +
      'the general bit: a second set whose own row declares the field `readable: false` beside its ' +
      '`viewAllFields` casts no read vote on it, so it is not reported.',
    'What is not reported: a field that declares `requiredPermissions` (ADR-0066 D3), because that AND-gate ' +
      'is applied after the merge and no set\'s bit opens it to a caller without the capabilities; a key on ' +
      'an object this stack does not define, or naming a field the object does not declare; and any field ' +
      'judged by its name. The rule reads only the declared two-set shape.',
    'This is a warning, not an error: the pair is legal and no door refuses it. To fix it, decide what the ' +
      'second set means. If it should not read the field, drop `viewAllFields` from its entry, or give it its ' +
      'own `readable: false` row on the field, which binds beside the bit. A field that must stay hidden from ' +
      'everyone without a capability, such as a salary or an ID number, is protected on the field itself: ' +
      'declare `requiredPermissions` on it (ADR-0066 D3), and add a `maskingRule` where a partial value is ' +
      'needed, so the rule no longer depends on which sets a caller holds.',
  ],
};

export const SECURITY_COMPANY_SCOPE_NO_COMPANY_EXPLANATION: RuleExplanation = {
  rule: 'security-company-scope-no-company',
  covers: 'where the record scope `company` has no effect',
  paragraphs: [
    'The record scope `company` reaches the records marked with a company of the position that grants it ' +
      '(ADR-0117 D6). The mark is the platform column `owning_company_id`, which an object carries exactly where ' +
      'it carries `owner_id`: its records belong to people (`ownership: \'user\'`, or none declared) and are ' +
      'stored here. On an object with another `ownership`, or one whose records are held in another system, no ' +
      'record names a company, so the scope adds nothing.',
    'Where the records do belong to people, declare `ownership: \'user\'`, and each new record is marked with a ' +
      'company. Where they have an owner and are held in another system, use `org` if the holders should reach ' +
      'every record, or a sharing rule for some of them: with fewer than two companies `company` reads as `org` ' +
      'there too, so the set stops reaching those records when the second company is created. Where they have no ' +
      'owner, leave the scope out: a record scope decides nothing on them.',
    'The finding is a `warning` and no door refuses the set. An object that another package provides is not judged.',
  ],
};

export const SECURITY_UPDATE_POLICY_NO_CHECK_EXPLANATION: RuleExplanation = {
  rule: 'security-update-policy-no-check',
  covers: 'why a caller-keyed update policy should declare a check',
  paragraphs: [
    'A row-level policy with no `check` also admits new rows the ownership floor admits; declare `check` to ' +
      'bound what an update may write. The write check is decided per operation across the applicable policies ' +
      '(ADR-0058 D4). When none of them declares `check`, each applicable policy\'s `using` stands in as its ' +
      'check and they are OR-combined, and the platform\'s ownership floor (`owner_only_writes`, ' +
      '`created_by == current_user.id`) joins that OR wherever the write\'s pre-image gate kept it. So an ' +
      '`update` or `all` policy whose `using` is `owner_id == current_user.id` admits a written row whose ' +
      '`owner_id` is the caller, and also one whose `created_by` is the caller. The same holds for any other ' +
      'caller column the policy keys, an assignee for example. Changing `owner_id` itself needs the transfer ' +
      'grant (`allowTransfer` or `modifyAllRecords`) whatever the check says.',
    'Declaring `check` changes the composition for every caller the policy applies to: when any applicable ' +
      'policy declares `check`, only the declared checks decide, OR-combined. The USING-only siblings and the ' +
      'ownership floor take no part in the check, so a creator who is not the owner loses update unless a ' +
      '`check` admits them. Decide which callers an update should admit, and write exactly that as the `check`.',
    'The finding is `info` tier: the composition is the published one and no door refuses a policy without ' +
      '`check`. `--strict` promotes warnings and never an `info` finding, so neither `os lint --strict` nor ' +
      '`os validate --strict` fails on it. A policy keyed on `created_by` alone is not reported, ' +
      'because on the new row its `using` admits exactly whom the floor admits. Each policy is judged as ' +
      'declared: whether a sibling policy declares `check` for a given caller depends on the sets and ' +
      'positions that caller holds, which the authored metadata does not settle.',
  ],
};

export const SECURITY_ROLLUP_SOURCE_UNREADABLE_EXPLANATION: RuleExplanation = {
  rule: 'security-rollup-source-unreadable',
  covers: 'why a roll-up shows child data its reader cannot read',
  paragraphs: [
    'A `summary` field is a column stored on the parent. The engine recomputes it after every child write, ' +
      'as the system and over the whole child collection, so the value is a property of the parent, never of ' +
      'one reader\'s view of the children. On read the column answers only to the parent field\'s own ' +
      'field-level security. A permission set that cannot read the child object, the aggregated child field, ' +
      'or a child field the roll-up\'s `filter` tests therefore still reads the roll-up: the sum, average, ' +
      'minimum, maximum or count of child values it cannot read one by one.',
    '"Can read" is judged as the runtime decides it, through three gates. The object grant: the set\'s own ' +
      'entry for the object, otherwise its `\'*\'` entry, which covers a private object only with View All ' +
      'or Modify All. The field entry: `readable: false` hides the field, whatever object-wide bit the set ' +
      'holds; a set with no entry for a field reads it. The capability gate: an object\'s ' +
      '`requiredPermissions` (the list, or the `read` bucket of the per-operation map) and a field\'s ' +
      '`requiredPermissions` refuse the read unless the set\'s `systemPermissions` hold every listed ' +
      'capability. View All and Modify All do not lift the capability gate, so a set holding them on the ' +
      'child is still reported for a gated child object or field.',
    'A computed child field is judged by what it is computed from as well. A field that declares an ' +
      '`expression` is not served to a reader who may not read a field the expression reads: on its own ' +
      'record, through another computed field, or on the record it reads through a reference. A stored ' +
      'computed field is still computed with the platform\'s rights, whoever saves, so the roll-up over it ' +
      'adds up every row. A set in that position is reported as a set whose own entry hides the field is, ' +
      'and the finding names the field or the object that withholds it. Read off the metadata: the fields ' +
      'the expression names on its record, and one step through a reference to an object this stack ' +
      'defines. An expression that does not parse is not judged.',
    'A stored home amount (`currencyConfig.homeAmount.field`) and a stored base quantity ' +
      '(`unitConfig.baseQuantity.field`) are computed fields in this sense: each is the conversion of the ' +
      'amount or quantity that declares it, and is not served to a reader who may not read that field. A ' +
      'roll-up over line home amounts, the usual consolidated total, is therefore reported for a set that may ' +
      'not read the line amount.',
    'Reported for each permission set and each summary field the set can see: it reads the parent object ' +
      'and the summary field through all three gates. A set that cannot see the column is not reported. A ' +
      '`count` reads no value, so its `field` is not judged; the fields its `filter` tests are. Only the ' +
      'top-level keys of a `filter` are judged: a dotted key reads through a lookup into another object and ' +
      'is not. A child object this stack does not define is not judged. Each set is judged on its own: a ' +
      'holder of two sets reads what their union grants, capabilities included.',
    'This is a warning, not an error: the pair is legal and is often meant, such as an order total shown to ' +
      'staff who may not see line costs. If the value should not be visible to the set, hide the summary ' +
      'column for it with `fields: { \'<object>.<summary>\': { readable: false } }`. That entry hides the ' +
      'column from every holder of the set, and a co-held set with no entry for the column does not restore ' +
      'it, because only sets that declare an entry vote in the field merge (`viewAllFields` on the parent in ' +
      'a co-held set does restore it); to keep the column for some holders, declare `readable: true` on it ' +
      'in the sets they hold. If the set may see the child data, grant the read on the child instead.',
    'If the pair is meant, say so on the set: `fields: { \'<object>.<summary>\': { readable: true, ' +
      'rollupSourceUnreadableReason: \'<why holders of this set read the total>\' } }`. That one finding, ' +
      'for this set and this column, is then reported as a note that quotes the reason, so `--strict` passes ' +
      'and a reviewer still sees the pair and why it stands. Another set reading the same column, another ' +
      'column of the same set and the row-scope note are judged as before. The runtime does not read the key, ' +
      'but the entry that carries it is an ordinary declaring entry and votes `readable: true` in the field ' +
      'merge: on a set that had no entry for the column, adding one restores the column for holders whose ' +
      'other sets mask it. A blank reason, or a reason beside `readable: false`, is refused.',
  ],
};

export const SECURITY_ROLLUP_SOURCE_ROW_SCOPED_EXPLANATION: RuleExplanation = {
  rule: 'security-rollup-source-row-scoped',
  covers: 'why a roll-up counts child rows its reader cannot see',
  paragraphs: [
    'A `summary` field is recomputed as the system over the whole child collection and, on read, answers ' +
      'only to the parent field\'s own field-level security. Row-level security on the child narrows which ' +
      'child rows a reader sees, not what the roll-up adds up, so a reader whose rows are scoped still reads ' +
      'a total, count or extreme taken over every child row of the parent.',
    'Reported as a note when the permission set can see the summary column and reads the child object, the ' +
      'aggregated field and the fields the roll-up\'s `filter` tests, and its reads of the child meet a row ' +
      'policy: one of its own `rowLevelSecurity` entries that applies to a read of the child (not ' +
      '`enabled: false`, `object` the child or `\'*\'`, `operation` `select` or `all`) with a `using` ' +
      'predicate, or, when it carries no such entry, the child\'s `defaultRowScope`. A set holding View All ' +
      'or Modify All on the child skips row security only where the runtime lets it: a private child, a ' +
      'child with tenancy off, or an auth-managed one. On any other child its policies still narrow its ' +
      'rows and are reported. Only the policy\'s presence is judged, never its predicate: whether a ' +
      'predicate admits every row a parent\'s roll-up reads depends on the data. A policy that lists ' +
      '`positions` narrows the rows of those holders only, and the note names them. Record sharing ' +
      '(`sharingModel`, `readScope`) on the child is not read.',
    'Also reported where the aggregated child field is a stored computed field that reads a linked record ' +
      '(`record.<reference>.<field>`) and the set reads only some rows of that linked object. A stored ' +
      'computed field holds a copy of what it read, computed with the platform\'s rights whoever saves, and ' +
      'every reader of the field is served that copy, also for a linked record that is not shared with them. ' +
      'The roll-up adds those copies up for every child row. The linked rows count as narrowed by a row ' +
      'policy read as above for the linked object, or by its sharing model: private in effect, without View ' +
      'All or Modify All on it in the set. A read of the reference\'s `id` alone copies nothing and is not ' +
      'reported, and neither is a `formula` field, which is computed on each read for its reader. The ' +
      'child\'s own row policy is reported first, one note for each set and summary field.',
    'If the roll-up should not be visible to the narrowed reader, hide the summary column for the set with ' +
      '`fields: { \'<object>.<summary>\': { readable: false } }`. That entry hides it from every holder of the ' +
      'set, and a co-held set with no entry does not restore it; declare `readable: true` on it in the sets ' +
      'whose holders should keep it. If the total over every row is meant, nothing needs to change.',
  ],
};

export const SECURITY_OWD_ALIAS_EXPLANATION: RuleExplanation = {
  rule: 'security-owd-alias',
  covers: 'which sharing values are retired or misplaced',
  paragraphs: [
    'ADR-0090 D4 retired three OWD spellings: \'read\' (now \'public_read\'), \'read_write\' and ' +
      '\'full\' (both now \'public_read_write\'). The runtime fails CLOSED to \'private\' on a value it ' +
      'does not know, so an object meant to be readable or writable org-wide is neither, with no notice ' +
      'on the read path.',
    '\'public\' is not an OWD value and never was, so nothing retired it: it is legal on the ' +
      'neighbouring keys \'access\' (its \'default\') and \'publicSharing\' (its \'allowedAudiences\'), ' +
      'just not on \'sharingModel\'. Its fix-it offers \'public_read_write\'.',
    'The parsed doors refuse these values at the schema enum before this rule runs; it reaches the ' +
      'unparsed ones — `os lint` on a raw config, a direct call of the rule.',
  ],
};

export const SECURITY_DELEGATION_MISSING_REASON_EXPLANATION: RuleExplanation = {
  rule: 'security-delegation-missing-reason',
  covers: 'why a delegation needs a reason',
  paragraphs: [
    'ADR-0091 D3 makes the reason mandatory on every delegation, for the dual audit trail: ' +
      '`granted_by` records the writer, `delegated_from` the authority source, and `reason` why. The ' +
      'runtime delegation gate rejects a delegation without one; this rule moves the failure to ' +
      'authoring.',
    'Judged on `sys_user_position` seed rows only: `delegated_from` is not declared on ' +
      '`sys_user_permission_set`, whose engine refuses it as an undeclared field.',
  ],
};
