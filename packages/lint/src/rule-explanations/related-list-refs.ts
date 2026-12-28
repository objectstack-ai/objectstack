// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Related-list names (`validate-related-list-refs.ts`) ───────────────────

export const RELATED_LIST_REF_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'related-list-ref-unknown',
  covers: 'what a related-list entry may name',
  paragraphs: [
    'An object names its related lists in two places: `relatedLists`, the business order of its ' +
      'record page\'s related lists, and a field group\'s `relatedList`, which places one list\'s table ' +
      'in the record body. Each name must match an INBOUND relationship: a `lookup` or ' +
      '`master_detail` field of a child object whose `reference` is this object. A bare child name ' +
      'matches every such field of that child; `object.field` matches that one FK, which is how to ' +
      'pick one when a child points at this object more than once.',
    'A name that matches nothing places nothing, silently: the record page keeps its derived order ' +
      'and the group draws no table. So it is an error, the verdict `defineStack` gives on ' +
      '`os validate` and `os build`, and at the runtime publish gate, which runs no `defineStack`. ' +
      'The audit and ownership FKs (`created_by`, `updated_by`, `owner_id`) never become a related ' +
      'list, so they are not names an entry may use.',
    'A child the stack does not declare is judged only where the stack is everything the host ' +
      'serves: at the publish gate with no package closure in force. Under a closure, and on the ' +
      'CLI, such a child may belong to another package, so this rule does not judge it; on the ' +
      'CLI `defineStack` does, against the artifact\'s packages.',
  ],
};

export const RELATED_LIST_GROUP_NOT_BODY_EXPLANATION: RuleExplanation = {
  rule: 'related-list-group-not-body',
  covers: 'which related list a field group may place',
  paragraphs: [
    'A field group\'s `relatedList` places one related list\'s table among the field sections of the ' +
      'record\'s details column. Where a child\'s table sits is the parent\'s declaration, never the ' +
      'child FK\'s: a group may place the list of any `lookup` or `master_detail` FK, which is a tab of ' +
      'the record page until a group names it and then a body table at the group, inlined in the ' +
      'parent\'s entry form too. Only a FK declaring `relatedList: false` derives no list, and a group ' +
      'cannot place it.',
    'A group naming a list its FK suppresses draws nothing at the group, silently, so it is an ' +
      'error, the verdict `defineStack` gives on `os validate` and `os build` and the runtime publish ' +
      'gate gives too. A bare child name names every FK of that child, so it is refused when any of ' +
      'them declares `relatedList: false`. The fix is on the relationship (remove `relatedList: false`), ' +
      'in the name (`object.field` for a FK that derives a list), or removing the group\'s ' +
      '`relatedList`.',
    'Judged on the children this rule can see, the same ones `related-list-ref-unknown` judges: a ' +
      'child outside the stack (another package\'s object) is not judged here.',
  ],
};

export const RELATED_LIST_COLUMN_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'related-list-column-unknown',
  covers: 'the columns a related list or placing group may name',
  paragraphs: [
    'A `relatedLists` entry may be written `{ list, label, columns }` to give that related list its own ' +
      'title and columns on the parent object. The columns are field names of the CHILD object, the one ' +
      'whose rows the list shows; they serve wherever the list is drawn (its tab, and the table a field ' +
      'group places unless the group declares its own `tableColumns`).',
    'A column that is no field of the child draws an empty column, silently, so it is an error on ' +
      '`os validate`, `os build` and at the runtime publish gate. Judged against every child the entry ' +
      'names whose fields this rule can see (the authored fields and the registry-injected columns); a ' +
      'child outside the stack is not judged here.',
    'An object extension\'s list placement (`place: [{ list, columns }]`) carries its columns the same way, ' +
      'and they are judged the same way, against the child the placement names.',
    'An entry\'s `recordLink: { recordId }` names the lookup whose record a row leads to, so it must be a ' +
      'reference of the child (`lookup`, `master_detail`, `user`, `tree`) that holds one record, and not the ' +
      'relationship the list hangs on. Any other name is refused under this rule: no row could lead there. ' +
      'An extension\'s list placement and a paired `.custom` package\'s entry are judged the same way, and the ' +
      '`record:related_list` page block under `page-field-unknown`.',
    'A field group that places a child (its `relatedList`) names that child\'s fields too, and each is judged ' +
      'against the child: `tableColumns` are read columns, so a dotted path through a relationship of the child ' +
      'is accepted where it resolves; `formColumns[].name` and `amountField` must be plain fields of the child ' +
      'itself (or an injected column), never a dotted path, because an entry cell writes a field of the child ' +
      'row and the total sums a field of the child row, so a dotted one is a cell never saved and a total never ' +
      'drawn. An object extension\'s placing groups, its `fieldGroups` and each `place[].group`, are judged the ' +
      'same way on `os validate`, `os build` and `os lint`, with the extended object as the parent.',
  ],
};

export const RELATED_LIST_ATTACHMENTS_OFF_EXPLANATION: RuleExplanation = {
  rule: 'related-list-attachments-off',
  covers: "'sys_attachment' in relatedLists without files enabled",
  paragraphs: [
    "`'sys_attachment'` in `relatedLists` places the record page's attachments tab. The tab is drawn only " +
      'for an object that enables files (`enable.files: true`), the same gate the server enforces on ' +
      'attachment rows, so on an object without files the entry places nothing.',
    'A warning, not an error: the entry is not wrong in itself and becomes live the moment the object ' +
      "turns files on. Enable files to show the tab, or remove `'sys_attachment'`.",
  ],
};

export const RELATED_LIST_STREAM_PART_EXPLANATION: RuleExplanation = {
  rule: 'related-list-stream-part',
  covers: 'a relatedLists entry naming a part of the activity stream',
  paragraphs: [
    "The record page draws activities, the discussion and field changes as ONE stream, whose tab " +
      "`relatedLists` names `'sys_activity'`. `'sys_comment'` and `'sys_audit_log'` are parts of that " +
      'stream, not tabs of their own, so an entry naming one places nothing.',
    "A warning, prescribing `'sys_activity'`. Which parts the stream shows is still the object's own " +
      'switches (`enable.feeds`, `enable.activities`, `trackHistory`).',
  ],
};

export const EXTENSION_PLACEMENT_NOT_APPLIED_EXPLANATION: RuleExplanation = {
  rule: 'extension-placement-not-applied',
  covers: 'an object extension placement the target does not arrange',
  paragraphs: [
    "An object extension's `place` arranges what the extended object declares: a list placement applies when " +
      'it declares `relatedLists`, a group or field placement when it declares `fieldGroups`. Where it declares ' +
      'none, its automatic arrangement stays: the list shows in the automatic tab order and the field among the ' +
      'fields, after the object\'s own. Nothing is dropped.',
    "A list entry's `label` and `columns` are not applied either. They apply, with the position, once the " +
      "extended object declares `relatedLists`: `['*']` keeps every other list in the automatic order and places " +
      "this one first among them. Ask the extended object's owner to declare it when the object is not yours.",
    "Where the extended object's `relatedLists` already covers the list (its bare child entry for `child.field`, " +
      "or a relationship of the child for a bare child placement), that entry's position and display stand, and " +
      "the placement's `label` and `columns` are not applied. An entry naming the list itself takes the " +
      "`label` / `columns` it leaves out from the placement.",
    'A warning: the placement applies, unchanged, once the extended object declares its tab list or groups. ' +
      'This check sees the extended object only when it is in the same stack; the boot log names the same ' +
      'placement wherever the object comes from.',
  ],
};

export const EXTENSION_PLACEMENT_ANCHOR_MISSING_EXPLANATION: RuleExplanation = {
  rule: 'extension-placement-anchor-missing',
  covers: 'an object extension placement whose anchor is missing',
  paragraphs: [
    "A placement's `after` / `before` names a tab, group or group member of the extended object. One the " +
      'object does not have (and no extension of it in the stack places) puts the item at the end of the tabs ' +
      '(before the approvals and activity-stream tabs; right before the bare entry `*`, first among the ' +
      'remaining lists, when its relatedLists holds one), of the groups, or of the group. A field placed in a ' +
      'group the object does not have shows among the ungrouped fields.',
    'A warning: the item still shows. Name an anchor the object has, or drop the anchor to place the item at ' +
      'the end on purpose.',
  ],
};
