// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Object field-name lists (`validate-object-field-refs.ts`) ──────────────

export const OBJECT_FIELD_REF_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'object-field-ref-unknown',
  covers: 'which field-name lists are judged, against which object',
  paragraphs: [
    'Every field name an object writes in one of its own field-name lists, and every name one of ' +
      'its fields writes in a field-level list, must name a field of the object that list ' +
      'addresses. The schema cannot judge one (each is a bare string) and every consumer degrades ' +
      'quietly, so a miss surfaced only when a user opened a page or a picker, or never. An error, ' +
      'on the CLI and at the runtime publish gate alike: the reference is parsed, unmarked and ' +
      'silently inert (ADR-0078), and a misspelling is refused loudly at authoring.',
    // The positions are held to the rule by its test, each fired.
    'Object-level: `highlightFields` (the default list columns, record cards, previews, the hover ' +
      'card and the record picker each skip the entry and render one field short); ' +
      '`publicSharing.redactFields` (the redaction fails OPEN: records served through a share link ' +
      'still carry the field, and a misspelled entry is indistinguishable from one never written); ' +
      'and `indexes[].fields` (the SQL driver skips the WHOLE index at sync, logged at error, ' +
      '`os migrate plan` reports it unbuildable, and the object keeps serving, so a `unique` index ' +
      'is then unenforced until the name is fixed). The retired `compactLayout` spelling is read at the ' +
      '`highlightFields` position on the raw `os lint` path; the parse refuses it.',
    'Field-level, each against the object its reader addresses: `lookupColumns` and ' +
      '`lookupFilters[].field` against the REFERENCED object ' +
      '(the record picker\'s columns and the filter on its query); `dependsOn` against the owning ' +
      'object (the form gates this field until that one has a value, and a field the record does ' +
      'not have never gets one, so it stays gated for good) and, through `param` or the bare name, ' +
      'against the referenced object ' +
      '(the picker scopes its candidates by that key). The referenced object is judged only on ' +
      '`lookup`, `master_detail` and `user` fields, the types that render the picker, except for the ' +
      '`dependsOn` filter key, which is also judged on a `tree` field, since an import scopes a tree ' +
      'cell by it too; a bare ' +
      '`dependsOn` name that misses on the owning object is reported once, there. The `dependsOn` ' +
      'filter key is refused too when it names a field of the referenced object computed on read, ' +
      'such as a `formula`: the engine cannot filter on it, so every picker query the entry scopes is ' +
      'refused and an import of the column fails every lookup (point it at a stored field holding ' +
      'the same value).',
    'On those picker fields a `lookupFilters[].value.$record` path is judged too, against the record ' +
      'being edited: a field of the object that owns the picker field, or at most one relationship hop ' +
      'from it (a ' +
      'relationship field of that object, then a field of the object it references, as in ' +
      '`account.cb_market`). The picker is declared to swap that value into its query and to leave ' +
      'an entry out while the value is empty, so a path the record does not have would drop the filter ' +
      'without a word. A miss names the segment: an unknown head, ' +
      'a hop through a field that is not a relationship, a leaf the referenced object lacks, or a ' +
      'second hop. A path that names real fields is refused too when it reads a list or an object rather ' +
      'than one value: a path whose first field, or whose leaf behind the hop, is a multi-valued field ' +
      '(one flagged `multiple: true`, or a `multiselect`, `checkboxes` or `tags` field) or a structured ' +
      'one (`json`, `address`, `location`, `repeater` and the like), because the comparand is one ' +
      'value under a scalar operator. Under `notIn` it is the other way round: the picker sends the whole list, so ' +
      'the path must end at a multi-valued field, and one that ends at a single value or hops through a list is ' +
      'refused. A `$record` nested inside a literal value is not a reference and is not judged.',
    'An action param\'s own `lookupFilters` are judged the same way, each against the object its reader ' +
      'addresses. A `value.$record` path is read off the one row the action\'s dialog was opened on, so it ' +
      'names a field of the action\'s object (its `objectName`, or the object that declares it), at most ' +
      'one relationship hop from it, or a leaf of a block the object declares under `attachedOnRead` ' +
      '(`viewer.reassign_refused_user_ids`); the refusals above apply too, and there a leaf declared `tags` is a ' +
      'list, for `notIn` alone, and a leaf of any other type is one value. ' +
      'A `field` names a column of the object the param\'s picker searches: the param\'s own `reference`, ' +
      'else the target of the field it borrows. And a field-backed param that states no `type` and borrows ' +
      'a field that is not a reference draws no picker, so its `lookupFilters` are refused: nothing reads them.',
    'A summary field\'s `summaryOperations.filter` is judged against the CHILD object ' +
      '`summaryOperations.object` names: the engine ANDs it with the parent-FK match and runs it as the ' +
      'query on that child, so every key (inside `$and` / `$or` / `$not` groups) is a field of the child. ' +
      'That query refuses what it cannot serve, and each refusal makes every child write answer a roll-up ' +
      'recompute failure (the row is still written) while the summary keeps a stale value. So the rule ' +
      'refuses a key the child lacks; a dotted key such as `account.status` (write the nested one-level ' +
      'form `{ account: { status: VALUE } }` instead); a field computed on read, such as a `formula` ' +
      '(denormalise it onto the child as a stored field); and, beneath a relation, a key the related ' +
      'object lacks, a dotted key or a second relation holding a condition of its own.',
    'Two scalar pointers of the object are judged too: the record title pointer `nameField` (and ' +
      'its deprecated alias `displayNameField`; a name the two share is reported once, at the alias), ' +
      'whose miss titles every record by its id, and each `activityMilestones[].field`, whose miss ' +
      'never transitions, so the milestone never fires. Each reader takes the name as a record key, so ' +
      'a column the platform injects on the object (`id`, `created_at`, `owner_id` on an owned object) ' +
      'is a correct name.',
    '`lookupColumns`, `dependsOn`, `indexes[].fields` and the two scalar pointers are read verbatim (a ' +
      'picker column key, a record key, a physical column), so a dotted name there is one name no field ' +
      'carries; the ' +
      'other positions resolve a relationship path. Not judged: an object this stack does not ' +
      'define, an object with no readable field map (`external`, an introspected schema), a ' +
      'registry-injected system column (resolved per object, so `owner_id` resolves on an owned ' +
      'object and misses under `ownership: \'none\'`), and the positions other rules own: ' +
      '`searchableFields` (`searchable-field-unknown`), list views (the list-view rules) and the ' +
      '`stageField` role pointer (`semantic-role-field-unknown`).',
    'The verdict names the nearest field of the addressed object when one is close ("Did you mean"), ' +
      'and the fix line names the position\'s remedy only, without listing that object\'s fields.',
  ],
};
