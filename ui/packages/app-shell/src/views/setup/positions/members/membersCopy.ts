// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The words a position's Members tab says (objectstack#41278), in the designer
 * locale (`useMetadataLocale`): `zh` for a Chinese session, `en` for every
 * other language, as the rest of Setup's positions pages answer.
 *
 * The `zh` values are the approved mockup's copy, word for word
 * (`mockups/positions-v6.html` at the evidence commit the epic names), except
 * where the mockup states something phase 1 does not do — the PR's acceptance
 * notes name each such sentence. The phase-2 row actions (objectstack#41805)
 * are `mockups/positions-v8.html`'s words (「修改」, 「重新添加」, the `editMem`
 * dialog); the move, which the mockup describes and does not draw, follows the
 * design text of its scenario. The states the mockup does not draw (loading,
 * a refused read, a failed save, a concurrent edit) are said the way the other
 * Setup pages say them.
 *
 * Placeholders are `{token}`, filled by {@link fillMembers}.
 */

import { isZhLocale } from '../../../metadata-admin/schema-field-label.js';
import { useMetadataLocale } from '../../../metadata-admin/i18n.js';

const EN = {
  'filter.current': 'Current',
  'filter.endingSoon': 'Ending within 30 days',
  'filter.delegation': 'Delegates',
  'filter.ended': 'Ended',
  search: 'Search name or department',
  add: 'Add members',

  'col.member': 'Member',
  'col.department': 'Department',
  'col.validity': 'Valid',
  'col.note': 'Note',
  'col.addedBy': 'Added by',

  'validity.longTerm': 'Long-term',
  'validity.until': 'Until {date}',
  'validity.left': '({n} days left)',
  'validity.ended': 'Ended on {date}',
  'validity.from': 'From {date}',
  'department.follow': 'Follows the person ({unit})',
  'department.followUnknown': 'Follows the person',
  'delegation.tag': 'Delegate',
  'delegation.for': 'for {name}',
  'delegation.joiner': ', ',
  none: '—',

  remove: 'Remove',
  endEarly: 'End early',

  'empty.start': 'Nobody holds this position yet. Click “Add members” to start.',
  'empty.none': 'Nobody holds this position yet.',
  'empty.noMatch': 'No members match.',
  'footer.delegatable':
    'This position allows delegation: a holder can hand it to someone else for a while, and it ends by itself on the end date; here it can only be ended early.',
  'footer.notDelegatable': 'This position does not allow delegation.',
  readOnly: 'You can view the members but not add or remove them: managing members needs the matching admin permission.',
  loading: 'Loading…',
  loadFailed: 'Could not read the members of this position.',
  retry: 'Try again',
  truncated: 'Only the first {n} rows are listed.',

  'add.title': 'Add members to “{position}”',
  'add.members': 'Members',
  'add.validity': 'Valid',
  'add.longTerm': 'Long-term',
  'add.until': 'Until',
  'add.untilSuffix': '(that day included)',
  'add.department': 'Department',
  'add.departmentFollow': 'Follows each person',
  'add.departmentPick': 'Set to',
  'add.departmentHint': 'Decides which department “my department” and “my department and below” count from.',
  'add.departmentsFailed': 'Could not read the departments: {reason}',
  'add.departmentHintDelegate': 'You manage people only in your own departments: pick one of them. It decides which department “my department” and “my department and below” count from.',
  'add.departmentNoneDelegate': 'You manage no department where people can be placed, so you cannot add members here.',
  'add.note': 'Note (optional)',
  'add.notePlaceholder': 'For example: new hire, acting role',
  'add.where':
    'Each person’s department follows their own department by default, and moves when they move; set one when needed.',
  'add.whereDelegate': 'Each person you add is recorded under the department you pick, and stays there when they move.',
  'add.whereOrganization': 'Only members of this organization can be picked.',
  'add.confirm': 'Add',
  'add.loading': 'Loading the people you can add…',
  'add.candidatesFailed': 'Could not read the people you can add: {reason}',
  'add.noCandidates': 'Everyone who can be added already holds this position.',
  'add.noMatch': 'Nobody matches.',
  'add.truncated': 'Only the first {n} people are listed.',
  'add.pickDay': 'Pick today or a later day.',
  'add.done': 'Added {n} people, effective now',
  'add.someFailed': '{n} people were not added:',
  'add.failedLine': '{name}: {reason}',

  'remove.title': 'Remove {name} from “{position}”?',
  'remove.titleDelegation': 'End {name}’s delegation early?',
  'remove.body': '{name} loses what this position grants at once.',
  'remove.done': '{name} was removed',
  'remove.doneDelegation': '{name}’s delegation has ended',

  edit: 'Edit',
  reAdd: 'Add again',
  move: 'Move to another position…',
  'edit.title': 'Change {name}’s settings in “{position}”',
  'edit.titleReAdd': 'Add {name} to “{position}” again',
  'edit.save': 'Save',
  'edit.done': 'Saved',
  'edit.reAddDone': '{name} was added again, effective now',
  'edit.unchanged': 'Nothing was changed.',
  'edit.reAddWhere': 'The ended record is replaced by a new one in the same request: either both happen or nothing changes.',
  'move.title': 'Move {name} to another position',
  'move.from': 'Now holds “{position}”.',
  'move.to': 'Move to',
  'move.search': 'Search positions',
  'move.loading': 'Loading this person’s positions…',
  'move.loadFailed': 'Could not read this person’s positions: {reason}',
  'move.none': 'No other position to move to.',
  'move.holds': 'already holds it',
  'move.outsideScope': 'outside what you may assign',
  'move.where':
    'One request: {name} leaves “{position}” and joins the new position. If either step is refused, nothing changes.',
  'move.confirm': 'Move',
  'move.done': '{name} was moved to “{position}”',
  'step.removal': 'removing them from “{position}”',
  'step.endedRemoval': 'clearing their ended record in “{position}”',
  'step.assignment': 'the new assignment to “{position}”',
  'batch.failed': 'Nothing was changed: {step} was refused. {reason}',
  'batch.failedWhole': 'Nothing was changed. {reason}',

  cancel: 'Cancel',
  'write.failed': 'The change was not saved: {reason}',
  'write.refused': 'The server refused the change.',
  'write.outsideAuthority': 'This is outside what you may manage; an administrator of the whole organization can change it.',
  'write.outsideAuthorityDetail': 'This is outside what you may manage; an administrator of the whole organization can change it. (Server: {detail})',
  'write.conflict': 'Someone else just changed the members of this position; they have been read again. Please try once more.',
  'write.working': 'Saving…',
};

export type MembersCopyKey = keyof typeof EN;

const ZH: Record<MembersCopyKey, string> = {
  'filter.current': '当前有效',
  'filter.endingSoon': '30 天内到期',
  'filter.delegation': '代理',
  'filter.ended': '已结束',
  search: '搜索姓名或部门',
  add: '添加成员',

  'col.member': '成员',
  'col.department': '所属部门',
  'col.validity': '有效期',
  'col.note': '说明',
  'col.addedBy': '添加人',

  'validity.longTerm': '长期',
  'validity.until': '至 {date}',
  'validity.left': '（还剩 {n} 天）',
  'validity.ended': '已于 {date} 结束',
  'validity.from': '{date} 起',
  'department.follow': '跟随本人（{unit}）',
  'department.followUnknown': '跟随本人',
  'delegation.tag': '代理',
  'delegation.for': '替 {name}',
  'delegation.joiner': '，',
  none: '—',

  remove: '移除',
  endEarly: '提前结束',

  'empty.start': '还没有人担任这个岗位。点「添加成员」开始。',
  'empty.none': '还没有人担任这个岗位。',
  'empty.noMatch': '没有符合条件的成员。',
  'footer.delegatable': '这个岗位允许代理：担任者可以把它临时交给别人，到期自动结束；这里只能提前结束。',
  'footer.notDelegatable': '这个岗位不允许代理。',
  readOnly: '你可以查看成员，但不能添加或移除：管理成员需要相应的管理权限。',
  loading: '正在读取…',
  loadFailed: '没有读到这个岗位的成员。',
  retry: '重试',
  truncated: '只列出了前 {n} 条记录。',

  'add.title': '给「{position}」添加成员',
  'add.members': '成员',
  'add.validity': '有效期',
  'add.longTerm': '长期',
  'add.until': '到',
  'add.untilSuffix': '当天结束',
  'add.department': '所属部门',
  'add.departmentFollow': '跟随本人',
  'add.departmentPick': '指定为',
  'add.departmentHint': '决定「本部门」「本部门及下级」从哪个部门算。',
  'add.departmentsFailed': '没有读到部门：{reason}',
  'add.departmentHintDelegate': '你只能管理自己负责的部门里的人，请从中选一个。它决定「本部门」「本部门及下级」从哪个部门算。',
  'add.departmentNoneDelegate': '你没有可以安排人员的部门，所以不能在这里添加成员。',
  'add.note': '说明（可选）',
  'add.notePlaceholder': '例如：新入职、兼任',
  'add.where': '所属部门默认跟随每个人自己的部门，调部门后自动跟着变；需要时可单独指定。',
  'add.whereDelegate': '添加的成员会记在你选的部门下，本人调部门后也不会跟着变。',
  'add.whereOrganization': '只能选择本组织的成员。',
  'add.confirm': '添加',
  'add.loading': '正在读取可以添加的人…',
  'add.candidatesFailed': '没有读到可以添加的人：{reason}',
  'add.noCandidates': '可以添加的人都已担任这个岗位。',
  'add.noMatch': '没有符合条件的人。',
  'add.truncated': '只列出了前 {n} 人。',
  'add.pickDay': '请选择今天或之后的日期。',
  'add.done': '已添加 {n} 人，立即生效',
  'add.someFailed': '有 {n} 人没有添加成功：',
  'add.failedLine': '{name}：{reason}',

  'remove.title': '把 {name} 从「{position}」移除？',
  'remove.titleDelegation': '提前结束 {name} 的代理？',
  'remove.body': '{name} 将立即失去这个岗位带来的权限。',
  'remove.done': '{name} 已移除',
  'remove.doneDelegation': '{name} 已结束代理',

  edit: '修改',
  reAdd: '重新添加',
  move: '调到其他岗位…',
  'edit.title': '修改 {name} 在「{position}」中的设置',
  'edit.titleReAdd': '重新添加 {name} 到「{position}」',
  'edit.save': '保存',
  'edit.done': '已保存',
  'edit.reAddDone': '已重新添加 {name}，立即生效',
  'edit.unchanged': '没有任何修改。',
  'edit.reAddWhere': '已结束的记录会在同一次请求里换成新记录：要么都完成，要么什么都不变。',
  'move.title': '把 {name} 调到其他岗位',
  'move.from': '目前担任「{position}」。',
  'move.to': '调到',
  'move.search': '搜索岗位',
  'move.loading': '正在读取这个人担任的岗位…',
  'move.loadFailed': '没有读到这个人担任的岗位：{reason}',
  'move.none': '没有其他可以调到的岗位。',
  'move.holds': '已担任',
  'move.outsideScope': '不在你可以分配的范围内',
  'move.where': '一次完成：{name} 离开「{position}」并加入新岗位；任何一步被拒绝，什么都不会改变。',
  'move.confirm': '调岗',
  'move.done': '已把 {name} 调到「{position}」',
  'step.removal': '从「{position}」移除',
  'step.endedRemoval': '清除「{position}」中已结束的记录',
  'step.assignment': '加入「{position}」',
  'batch.failed': '什么都没有改变：{step}这一步被拒绝。{reason}',
  'batch.failedWhole': '什么都没有改变。{reason}',

  cancel: '取消',
  'write.failed': '保存没有成功：{reason}',
  'write.refused': '服务器拒绝了这次修改。',
  'write.outsideAuthority': '这超出了你能管理的范围，需要整个组织的管理员来修改。',
  'write.outsideAuthorityDetail': '这超出了你能管理的范围，需要整个组织的管理员来修改。（服务器说明：{detail}）',
  'write.conflict': '这个岗位的成员刚被别人改过，已重新读取。请再操作一次。',
  'write.working': '正在保存…',
};

/** The copy for one locale: `zh` for a Chinese locale, `en` otherwise. */
export function membersCopy(locale: string): Record<MembersCopyKey, string> {
  return isZhLocale(locale) ? ZH : EN;
}

/** Fill `{token}` placeholders; a token with no value is left as written. */
export function fillMembers(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : whole,
  );
}

export type MembersCopy = (key: MembersCopyKey, values?: Record<string, string | number>) => string;

/** The copy in the designer locale, and a formatter over it. */
export function useMembersCopy(): { locale: string; c: MembersCopy } {
  const locale = useMetadataLocale();
  const table = membersCopy(locale);
  return {
    locale,
    c: (key, values) => (values ? fillMembers(table[key], values) : table[key]),
  };
}
