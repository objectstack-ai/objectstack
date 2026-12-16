// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The words Setup's positions pages say (objectstack#41276, phase 1), in the
 * designer locale (`useMetadataLocale`): `zh` for a Chinese session, `en` for
 * every other language, as the Studio string namespace answers.
 *
 * The `zh` values are the approved mockup's copy, word for word
 * (`mockups/positions-v6.html` at the evidence commit the epic names); the
 * few states the mockup does not draw (loading, empty, a failed save, a
 * concurrent edit, a refused suggestion) are said the way the other Setup
 * pages say them.
 *
 * Placeholders are `{token}`, filled by {@link fill}.
 */

import { isZhLocale } from '../../metadata-admin/schema-field-label.js';
import { useMetadataLocale } from '../../metadata-admin/i18n.js';

const EN = {
  'list.title': 'Positions',
  'list.subtitle':
    'Positions decide who gets which permissions. A person can hold several positions and gets the sum of all of them.',
  'list.search': 'Search positions or permission sets',
  'list.colPosition': 'Position',
  'list.colSource': 'Source',
  'list.colPeople': 'People',
  'list.colSets': 'Permission sets used',
  'list.none': 'None',
  'list.pending': '{n} app suggestions to review',
  'list.noMatch': 'No position matches.',
  'list.empty': 'There are no positions yet.',
  'list.loadFailed': 'Could not read the positions.',
  'list.retry': 'Try again',
  'list.loading': 'Loading…',
  'list.new': 'New position',
  'people.unknown': 'No count: you may not read who holds positions, or no organization is active.',
  'people.guest': 'No count: guests are visitors who are not signed in, so nobody holds this position by name.',

  'source.builtin': 'Built-in',
  'source.own': 'Own',
  'source.platform': 'Platform',
  'source.app': 'From {app}',

  'note.everyone': 'Every signed-in member',
  'note.guest': 'Visitors who are not signed in',

  'page.crumb': 'Positions',
  'page.people': '{n} people',
  'page.intro.everyone':
    'Every signed-in member holds this position. The permission sets here go to everyone; high privileges such as delete, export, view all and system functions cannot be placed here.',
  'page.intro.guest': 'Visitors who are not signed in. Only the read and submit access public pages need belongs here.',
  'page.intro.app':
    'Its name, description and permission sets are maintained by {app} and are read-only; you decide who holds it. To give more, let its holders also hold a position you created.',
  'page.intro.platform':
    'Its name, description and permission sets come with the platform and are read-only; you decide who holds it.',
  'page.intro.appReadOnly':
    'Its name, description and permission sets are maintained by {app} and are read-only. To give more, let its holders also hold a position you created.',
  'page.intro.platformReadOnly': 'Its name, description and permission sets come with the platform and are read-only.',
  'page.intro.own': 'A position you created: you can change all of it.',
  'page.intro.ownReadOnly': 'A position you created.',
  'page.readOnly':
    'You can view positions and permission sets but not change them: that needs the matching admin permission.',
  'page.notFound': 'Position “{name}” was not found.',
  'page.back': 'Back to positions',
  'page.edit': 'Edit',
  'page.more': 'More',
  'page.delete': 'Delete position',

  'tab.sets': 'Permission sets',
  'tab.members': 'Members',
  'tab.membersCount': 'Members ({n})',
  'tab.what': 'What they can do',
  'what.includeEveryone': 'Include what every member has',
  'what.readOnlyHint': 'A read-only summary. To change it, use the Permission sets tab.',
  'what.colObject': 'Object',
  'what.colRead': 'Read',
  'what.colCreate': 'Create',
  'what.colEdit': 'Edit',
  'what.colDelete': 'Delete',
  'what.colExport': 'Export',
  'what.colTransfer': 'Transfer',
  'what.colReadScope': 'Record scope (view)',
  'what.colWriteScope': 'Record scope (edit)',
  'what.colFrom': 'From',
  'what.scope.default': 'Object default',
  'what.scope.own': 'Own',
  'what.scope.own_and_reports': 'Own and reports',
  'what.scope.unit': 'Own department',
  'what.scope.unit_and_below': 'Own department and below',
  'what.scope.org': 'Whole organization',
  'what.scope.levelHint': 'Department levels need the enterprise edition’s hierarchy; the open-source edition falls back to Own.',
  'what.viaEveryone': '{set} (everyone)',
  'what.rulesNote': 'Record scope is further widened by each permission set’s record scope rules; rules are combined with OR.',
  'what.personNote': 'What a particular person can do also includes their other positions and personal exceptions: see their user page.',
  'what.empty': 'Holders of this position get no object access from it.',
  'what.platformAdmin': 'Administrators can always access everything, so it is not listed object by object.',
  'what.failed': 'Could not read what this position can do: {reason}',
  'what.unserved': 'This deployment cannot summarize a position’s access.',
  'what.colFields': 'Fields',
  'what.fieldsAll': 'All',
  'what.fieldsRestricted': '{n} restricted',
  'what.capabilities': 'System functions',
  'what.capabilityFrom': '(from {sets})',
  'what.capabilitiesNone': 'No additional system functions.',

  'sets.section': 'Holders of this position get the sum of all the permission sets below',
  'sets.sectionEveryone': 'Permission sets given to everyone',
  'sets.empty': 'No permission sets yet. Holders of this position only have what everyone has.',
  'sets.view': 'View',
  'sets.hide': 'Hide',
  'sets.remove': 'Remove',
  'sets.add': 'Add permission set',
  'sets.alsoUsedBy': 'Also used by: {positions}',
  'sets.state.platformEveryone': 'Platform baseline: everyone needs it, and it cannot be removed',
  'sets.state.platformGuest': 'Provided by the platform: the guest baseline',
  'sets.state.declared': 'Declared in the project’s code',
  'sets.state.accepted': 'Suggested by an app for everyone, accepted',
  'sets.state.notInForce': 'Not in force: holders do not get it now, because the set or this position is switched off',
  'sets.notFound': 'This permission set is not served.',
  'sets.summaryNone': 'Grants nothing on objects',
  'sets.summarySystem': 'System functions: {n}',
  'ops.read': 'read',
  'ops.create': 'create',
  'ops.edit': 'edit',
  'ops.delete': 'delete',
  'ops.sep': ', ',
  'ops.objSep': ', ',
  'ops.groupSep': '; ',
  'ops.colon': ': ',
  'ops.allObjects': 'All objects',
  'list.sep': ', ',

  'suggest.pending': 'Suggested by apps for everyone, waiting for you',
  'suggest.note': '{app} suggests giving it to every member. Nothing changes until you accept.',
  'suggest.accept': 'Accept',
  'suggest.decline': 'Decline',
  'suggest.declined': 'Declined ({n})',
  'suggest.reconsider': 'Reconsider',
  'suggest.accepted': 'Accepted: every member now has “{set}”',
  'suggest.acceptedNotInForce': 'Accepted and recorded, but everyone’s permissions did not change: the server withheld “{set}”.',
  'suggest.declinedToast': 'Declined. You can reconsider it under “Declined”',
  'suggest.reopened': '“{set}” is waiting for your decision again',
  'suggest.unavailable': 'App suggestions could not be read: {reason}',

  'remove.title': 'Remove “{set}” from “{position}”?',
  'remove.body': '{who} lose what this permission set grants at once, unless they also get it from another position.',
  'remove.whoEveryone': 'All members',
  'remove.whoCount': '{n} people',
  'remove.whoUnknown': 'Holders of this position',
  'remove.confirm': 'Remove',
  'remove.done': 'Removed “{set}”',

  'pick.title': 'Add a permission set to “{position}”',
  'pick.search': 'Search permission sets',
  'pick.effect': 'Once added, it applies to {n} people at once.',
  'pick.none': 'No permission set can be added.',
  'pick.confirm': 'Add',
  'pick.done': 'Added “{set}”',
  'pick.doneCount': 'Added “{set}”; it applies to {n} people now',

  'form.newTitle': 'New position',
  'form.editTitle': 'Edit position',
  'form.name': 'Name',
  'form.namePlaceholder': 'For example: South region manager',
  'form.description': 'Description',
  'form.descriptionPlaceholder': 'What holders of this position are responsible for',
  'form.sets': 'Permission sets (you can add them later)',
  'form.delegatable': 'Let holders hand this position to someone else temporarily (by default up to 30 days)',
  'form.key': 'System name: {key} (generated)',
  'form.keyHint': 'Used for import, export and code references. It cannot be changed after creation.',
  'form.keyInvalid': 'Use lowercase letters, digits and underscores, starting with a letter.',
  'form.keyReserved': '“{key}” is the address of the new-position form. Choose another system name.',
  'form.nameRequired': 'Enter a name.',
  'form.where': 'Saved in “Organization customization”.',
  'form.create': 'Create',
  'form.save': 'Save',
  'form.cancel': 'Cancel',
  'form.created': 'Created',
  'form.saved': 'Saved',

  'delete.title': 'Delete position “{position}”?',
  'delete.body':
    '{who} lose what this position grants at once. The permission sets themselves are not deleted. This cannot be undone.',
  'delete.whoCount': '{n} people',
  'delete.whoUnknown': 'Its holders',
  'delete.confirm': 'Delete position',
  'delete.done': 'Deleted position “{position}”',

  'write.failed': 'Not saved: {reason}',
  'write.conflict': 'Someone else changed this position just now. It has been read again; please try once more.',
  'write.draftUnreadable': 'Not saved: this position has a change waiting to be published that you cannot read, so nothing was written over it.',
  'write.pendingDraft':
    'This position has an unpublished change (for example from Studio or the assistant). Publish or discard it under Studio → Changes first; nothing was changed here.',
  'write.working': 'Saving…',
} as const;

export type PositionsCopyKey = keyof typeof EN;

const ZH: Record<PositionsCopyKey, string> = {
  'list.title': '岗位',
  'list.subtitle': '岗位决定谁拿到哪些权限。一个人可以有多个岗位，拿到的是所有岗位权限之和。',
  'list.search': '搜索岗位或权限集',
  'list.colPosition': '岗位',
  'list.colSource': '来源',
  'list.colPeople': '人数',
  'list.colSets': '使用的权限集',
  'list.none': '无',
  'list.pending': '{n} 条应用建议待确认',
  'list.noMatch': '没有匹配的岗位。',
  'list.empty': '还没有岗位。',
  'list.loadFailed': '无法读取岗位。',
  'list.retry': '重试',
  'list.loading': '正在加载…',
  'list.new': '新建岗位',
  'people.unknown': '无法统计：你不能查看谁担任岗位，或当前没有组织。',
  'people.guest': '不计人数：访客是未登录的访问者，没有具体的人担任这个岗位。',

  'source.builtin': '内置',
  'source.own': '自建',
  'source.platform': '平台',
  'source.app': '{app} 自带',

  'note.everyone': '每位登录成员都有',
  'note.guest': '未登录的访问者',

  'page.crumb': '岗位',
  'page.people': '{n} 人',
  'page.intro.everyone':
    '每位登录成员都有这个岗位。这里的权限集给所有人；删除、导出、查看全部、系统功能这类高权限不能放在这里。',
  'page.intro.guest': '未登录的访问者。只放公开页面需要的只读和提交权限。',
  'page.intro.app':
    '名称、说明和权限集由 {app} 维护，只读；谁担任由你决定。要多给权限，可以让担任者同时担任你创建的岗位。',
  'page.intro.platform': '名称、说明和权限集由平台提供，只读；谁担任由你决定。',
  'page.intro.appReadOnly': '名称、说明和权限集由 {app} 维护，只读。要多给权限，可以让担任者同时担任你创建的岗位。',
  'page.intro.platformReadOnly': '名称、说明和权限集由平台提供，只读。',
  'page.intro.own': '你创建的岗位，可以修改全部内容。',
  'page.intro.ownReadOnly': '你创建的岗位。',
  'page.readOnly': '你可以查看岗位和权限集，但不能修改：修改需要相应的管理权限。',
  'page.notFound': '没有找到岗位「{name}」。',
  'page.back': '返回岗位',
  'page.edit': '编辑',
  'page.more': '更多',
  'page.delete': '删除岗位',

  'tab.sets': '权限集',
  'tab.members': '成员',
  'tab.membersCount': '成员（{n}）',
  'tab.what': '能做什么',
  'what.includeEveryone': '包含全体成员的权限',
  'what.readOnlyHint': '只读汇总。要改，到「权限集」页签。',
  'what.colObject': '对象',
  'what.colRead': '读取',
  'what.colCreate': '创建',
  'what.colEdit': '编辑',
  'what.colDelete': '删除',
  'what.colExport': '导出',
  'what.colTransfer': '转移',
  'what.colReadScope': '记录范围（看）',
  'what.colWriteScope': '记录范围（改）',
  'what.colFrom': '来自',
  'what.scope.default': '按对象默认',
  'what.scope.own': '本人',
  'what.scope.own_and_reports': '本人及下属',
  'what.scope.unit': '本部门',
  'what.scope.unit_and_below': '本部门及下级',
  'what.scope.org': '全组织',
  'what.scope.levelHint': '「本部门 / 本部门及下级」需要企业版的层级解析，开源版退回「本人」。',
  'what.viaEveryone': '{set}（全体成员）',
  'what.rulesNote': '记录范围再叠加各权限集的「记录范围规则」，规则之间取并集。',
  'what.personNote': '某个人实际能做什么，还要加上这个人的其他岗位和个人例外：在用户页查看。',
  'what.empty': '担任这个岗位不会获得任何对象权限。',
  'what.platformAdmin': '管理员始终可以访问，不在此逐个对象列出。',
  'what.failed': '没能读取这个岗位能做什么：{reason}',
  'what.unserved': '当前部署无法汇总岗位的权限。',
  'what.colFields': '字段',
  'what.fieldsAll': '全部',
  'what.fieldsRestricted': '{n} 个受限',
  'what.capabilities': '系统功能',
  'what.capabilityFrom': '（来自 {sets}）',
  'what.capabilitiesNone': '没有额外的系统功能。',

  'sets.section': '这个岗位的人拿到下面所有权限集之和',
  'sets.sectionEveryone': '正在给全体成员的权限集',
  'sets.empty': '还没有权限集。担任这个岗位的人目前只有全体成员的权限。',
  'sets.view': '查看',
  'sets.hide': '收起',
  'sets.remove': '移除',
  'sets.add': '添加权限集',
  'sets.alsoUsedBy': '也用于：{positions}',
  'sets.state.platformEveryone': '平台基础权限，所有人都需要，不能移除',
  'sets.state.platformGuest': '平台提供，访客的基础权限',
  'sets.state.declared': '在项目代码中声明',
  'sets.state.accepted': '应用建议给全体成员，已接受',
  'sets.state.notInForce': '未生效：权限集或这个岗位已停用，担任者现在拿不到它',
  'sets.notFound': '服务器上没有这个权限集。',
  'sets.summaryNone': '没有对象权限',
  'sets.summarySystem': '系统功能 {n} 项',
  'ops.read': '读',
  'ops.create': '建',
  'ops.edit': '改',
  'ops.delete': '删',
  'ops.sep': '、',
  'ops.objSep': '、',
  'ops.groupSep': '；',
  'ops.colon': '：',
  'ops.allObjects': '所有对象',
  'list.sep': '、',

  'suggest.pending': '应用建议给全体成员，等你确认',
  'suggest.note': '{app} 建议把它给所有成员。接受前不会生效。',
  'suggest.accept': '接受',
  'suggest.decline': '不接受',
  'suggest.declined': '已不接受（{n}）',
  'suggest.reconsider': '重新考虑',
  'suggest.accepted': '已接受，所有成员现在拥有「{set}」',
  'suggest.acceptedNotInForce': '已记录接受，但全体成员的权限没有变化：服务器没有给出「{set}」。',
  'suggest.declinedToast': '已不接受。可以在「已不接受」里重新考虑',
  'suggest.reopened': '「{set}」已放回等你确认',
  'suggest.unavailable': '无法读取应用建议：{reason}',

  'remove.title': '从「{position}」移除「{set}」？',
  'remove.body': '{who}将立即失去这个权限集给的权限，除非他们从别的岗位也拿到它。',
  'remove.whoEveryone': '所有成员',
  'remove.whoCount': '{n} 人',
  'remove.whoUnknown': '担任这个岗位的人',
  'remove.confirm': '移除',
  'remove.done': '已移除「{set}」',

  'pick.title': '给「{position}」添加权限集',
  'pick.search': '搜索权限集',
  'pick.effect': '添加后 {n} 人立即生效。',
  'pick.none': '没有可以添加的权限集。',
  'pick.confirm': '添加',
  'pick.done': '已添加「{set}」',
  'pick.doneCount': '已添加「{set}」，{n} 人立即生效',

  'form.newTitle': '新建岗位',
  'form.editTitle': '编辑岗位',
  'form.name': '名称',
  'form.namePlaceholder': '例如：华南区域经理',
  'form.description': '说明',
  'form.descriptionPlaceholder': '这个岗位的人负责什么',
  'form.sets': '权限集（可以稍后再加）',
  'form.delegatable': '允许担任者把这个岗位临时代理给别人（默认最长 30 天）',
  'form.key': '系统名称：{key}（自动生成）',
  'form.keyHint': '用于导入导出和代码引用，创建后不能修改。',
  'form.keyInvalid': '只能用小写字母、数字和下划线，并以字母开头。',
  'form.keyReserved': '「{key}」是新建岗位表单的地址，请换一个系统名称。',
  'form.nameRequired': '请填写名称。',
  'form.where': '保存在「组织定制」。',
  'form.create': '创建',
  'form.save': '保存',
  'form.cancel': '取消',
  'form.created': '已创建',
  'form.saved': '已保存',

  'delete.title': '删除岗位「{position}」？',
  'delete.body': '{who}将立即失去这个岗位带来的权限。权限集本身不会删除。删除后无法恢复。',
  'delete.whoCount': '{n} 人',
  'delete.whoUnknown': '担任这个岗位的人',
  'delete.confirm': '删除岗位',
  'delete.done': '已删除岗位「{position}」',

  'write.failed': '保存没有成功：{reason}',
  'write.conflict': '这个岗位刚被别人改过，已重新读取。请再操作一次。',
  'write.draftUnreadable': '保存没有成功：这个岗位有一份你无法读取的待发布修改，没有覆盖它。',
  'write.pendingDraft': '这个岗位有一份还没发布的修改（比如来自 Studio 或 AI 助手）。请先在 Studio 的「更改」里发布或放弃它；这里没有做任何改动。',
  'write.working': '正在保存…',
};

/** The copy for one locale: `zh` for a Chinese locale, `en` otherwise. */
export function positionsCopy(locale: string): Record<PositionsCopyKey, string> {
  return isZhLocale(locale) ? ZH : EN;
}

/** Fill `{token}` placeholders; a token with no value is left as written. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : whole,
  );
}

/** The copy in the designer locale, and a formatter over it. */
export function usePositionsCopy(): {
  locale: string;
  c: (key: PositionsCopyKey, values?: Record<string, string | number>) => string;
} {
  const locale = useMetadataLocale();
  const table = positionsCopy(locale);
  return {
    locale,
    c: (key, values) => (values ? fill(table[key], values) : table[key]),
  };
}
