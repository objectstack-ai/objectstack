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
 * Placeholders are `{token}`, filled by {@link fill}; an English noun that
 * follows a count is `{token|singular|plural}`.
 */

import { isZhLocale } from '../../metadata-admin/schema-field-label.js';
import { useMetadataLocale } from '../../metadata-admin/i18n.js';
import { fillAccessWord, isAccessWordKey, scopeWordValues, useAccessWords, type AccessWordKey } from '../accessVocabularyWords.js';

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
  'list.pending': '{n} app {n|suggestion|suggestions} to review',
  'list.noMatch': 'No position matches.',
  'list.empty': 'There are no positions yet.',
  'list.loadFailed': 'Could not read the positions.',
  'list.retry': 'Try again',
  'list.loading': 'Loading…',
  'list.new': 'New position',
  'people.unknown': 'No count: you may not read who holds positions, or no organization is active.',
  'people.guest': 'No count: guests are visitors who are not signed in, so nobody holds this position by name.',
  'people.platform': 'No count: the platform administrator is a platform operations identity, not a position members of this organization hold.',

  'source.builtin': 'Built-in',
  'source.own': 'Own',
  'source.platform': 'Platform',
  'source.app': 'From {app}',

  'note.everyone': 'Every signed-in member',
  'note.guest': 'Visitors who are not signed in',

  'page.crumb': 'Positions',
  'page.people': '{n} {n|person|people}',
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
  'page.intro.orgIdentity':
    "Its name, description and permission sets come with the platform and are read-only. Who holds it follows each member's role in the organization, which you change on the Members tab of Users & Organization → Organization.",
  'page.intro.platformAdmin':
    'A platform operations identity, not a position this organization assigns. Its name, description and permission sets come with the platform and are read-only.',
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
  'what.scope.levelHint': 'Department levels need the enterprise edition’s hierarchy; the open-source edition falls back to {scopeOwn}.',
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
  'sets.emptyGuest': 'No permission sets yet. Visitors are not members, so they don’t get what everyone has.',
  'sets.emptyPlatformAdmin': 'No permission sets here: platform administrators can always access everything.',
  'sets.emptyOrgAdmin':
    'No permission sets here: holders get an Organization Administrator permission set from their role in the organization, not from this position.',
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
  'ops.export': 'export',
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
  // Every `who` phrase stands in mid-sentence, here and in `save.effect` and `restore.effect`: no capital.
  'remove.body': 'What this permission set grants ends at once for {who}, unless they also get it from another position.',
  'remove.whoEveryone': 'all members',
  'remove.whoCount': '{n} {n|person|people}',
  'remove.whoUnknown': 'holders of this position',
  'remove.confirm': 'Remove',
  'remove.done': 'Removed “{set}”',

  'pick.title': 'Add a permission set to “{position}”',
  'pick.search': 'Search permission sets',
  'pick.effect': 'Once added, it applies to {n} {n|person|people} at once.',
  'pick.none': 'No permission set can be added.',
  'pick.confirm': 'Add',
  'pick.done': 'Added “{set}”',
  'pick.doneCount': 'Added “{set}”; it applies to {n} {n|person|people} now',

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
  'form.whereReadOnly': 'Not saved: “Organization customization” is read-only in this deployment, so no position can be created in it.',
  'form.whereRefused': 'Not saved: “Organization customization” could not be set up. {reason}',
  'form.create': 'Create',
  'form.save': 'Save',
  'form.cancel': 'Cancel',
  'form.created': 'Created',
  'form.saved': 'Saved',

  'delete.title': 'Delete position “{position}”?',
  'delete.body':
    'What this position grants ends at once for {who}. The permission sets themselves are not deleted. This cannot be undone.',
  'delete.whoCount': '{n} {n|person|people}',
  'delete.whoUnknown': 'its holders',
  'delete.confirm': 'Delete position',
  'delete.done': 'Deleted position “{position}”',
  'delete.heldBody': 'You can remove the assignments you can see ({n}) and delete it in one step. Those people lose what it grants at once. This cannot be undone.',
  'delete.heldConfirm': 'Remove {n} and delete',
  'delete.heldSomeRefused': 'Removed {n}. {m} could not be removed, so nothing was deleted: {reason}',
  'delete.heldLeft': 'Removed {n}, but it was kept because it is still in use: {reason} Assignments in other organizations are removed from there.',
  'delete.heldElsewhere':
    '{n}{more} of its assignments {n|is in another organization|are in other organizations}, and only an administrator of that organization can remove {n|it|them}. Until then it cannot be deleted.',
  'delete.heldRemovedOnly': 'Removed {n}, but it was not deleted: {reason}',

  'write.failed': 'Not saved: {reason}',
  'write.conflict': 'Someone else changed this position just now. It has been read again; please try once more.',
  'write.draftUnreadable': 'Not saved: this position has a change waiting to be published that you cannot read, so nothing was written over it.',
  'write.pendingDraft':
    'This position has an unpublished change (for example from Studio or the assistant). Publish or discard it under Studio → Changes first; nothing was changed here.',
  'write.working': 'Saving…',
  // Phase 2 (objectstack#41800): an app's position adjusted in place.
  'adjust.badge': 'Adjusted',
  'page.intro.appAdjust': 'Its name and description are maintained by {app}; you decide which permission sets it uses and who holds it.',
  'page.compare': 'Compare with app default',
  'page.restore': 'Restore app default',
  'adjust.banner': 'Compared with the {app} default: {diff}. Permission sets {app} adds in an upgrade still reach this position.',
  'adjust.bannerAdded': 'added {sets}',
  'adjust.bannerRemoved': 'removed {sets}',
  'adjust.bannerSep': '; ',
  'adjust.quoted': '“{set}”',
  'adjust.unreadable':
    'This position’s adjustment cannot be read, so it distributes no permission set until the adjustment is repaired or the app default is restored.',
  'sets.state.added': 'Added by your organization',
  'sets.state.supplemental': 'Used only by this position · added by your organization',
  'sets.removedLine': '{set} — removed from this position',
  'sets.restoreOne': 'Restore',
  'save.title': 'Save the change to “{position}”?',
  'save.add': 'Adds: {sets}',
  'save.remove': 'Removes: {sets}',
  'save.effect': 'It takes effect at once for {who}.',
  'save.confirm': 'Save',
  'save.done': 'Saved the change to “{position}”',
  'delegate.lose':
    'Delegated administrators holding “{delegate}” can no longer add, change or remove holders of this position: {sets} is not on the list of sets they may assign.',
  'delegate.waysBack':
    'To keep them managing it, leave that set off this position, or create a delegate permission set whose assignable list names every set this position distributes.',
  'delegate.holders': 'Who: {people}',
  'impact.title': 'Who is affected',
  'compare.title': 'Compare with app default: {position}',
  'compare.intro': 'Left: what is in force now, with your adjustment. Right: the {app} default. Only the permission sets that differ are listed. Read-only.',
  'compare.colSet': 'Permission set',
  'compare.colNow': 'Now',
  'compare.colDefault': 'App default',
  'compare.none': 'The same as the app default.',
  'compare.removedByOrg': 'Removed by your organization',
  'compare.close': 'Close',
  'restore.title': 'Restore “{position}” to the {app} default?',
  'restore.dropAdded': 'Takes off the {n} permission {n|set|sets} you added.',
  'restore.bringBack': 'Brings back the {n} permission {n|set|sets} of the app.',
  'restore.effect': 'It takes effect at once for {who}.',
  'restore.deleteSet': 'Also delete “{set}”, which no position will use any more',
  'restore.confirm': 'Restore app default',
  'restore.done': 'Restored the app default',
  'restore.setLeft': 'Restored the app default, but “{set}” was not deleted: {reason} No position uses it, so it grants nothing.',
  'single.add': 'Add permission',
  'single.title': 'Add a single permission to “{position}”',
  'single.object': 'Object',
  'single.objectPick': 'Choose an object',
  'single.ops': 'Operations',
  'single.scope': 'Record scope',
  'single.op.read': 'Read',
  'single.op.create': 'Create',
  'single.op.edit': 'Edit',
  'single.op.delete': 'Delete',
  'single.op.export': 'Export',
  'single.where': 'A supplemental permission set “{set}” is created for this position; only this position uses it.',
  'single.whereExisting': 'It goes into this position’s supplemental permission set “{set}”.',
  'single.label': '{position} · supplemental permissions',
  'single.confirm': 'Add',
  'single.done': 'Added {object} · {ops} to “{position}”',
  'single.partial':
    'The supplemental permission set “{set}” was saved but not yet added to this position: {reason} It grants nothing to anyone until it is.',
  'single.retry': 'Retry',
  'single.conflict': 'Someone else changed this position’s permissions just now. They have been read again and your choice is kept; please add once more.',
  'single.whereReadOnly': 'Not added: “Organization customization” is read-only in this deployment, so no permission can be added in it.',
  'single.whereRefused': 'Not added: “Organization customization” could not be set up. {reason}',
  'single.required': 'Choose an object and at least one operation.',
  'single.pendingDraft':
    'The supplemental permission set has a change that is not published yet (from Studio or the AI assistant, say). Publish or discard it first; nothing was changed here.',
  'single.scopeNotEnforced':
    'Not saved: this environment does not enforce the record scopes “{scopeOwnAndReports}”, “{scopeUnit}” and “{scopeUnitAndBelow}”. Set the record scope to “{scopeOwn}” or “{scopeOrg}”, here and on any object where the permission set “{set}” already uses one of them.',
  'single.section': 'Single permissions your organization added',
  'single.remove': 'Remove',
  'single.removed': 'Removed {object}',
  'single.setLeft': 'Removed, but the emptied set “{set}” was not deleted: {reason} No position uses it, so it grants nothing.',
  'single.pickLink': 'Or add a single permission',
} as const;

/** A key the tables above spell. */
export type PositionsTableKey = keyof typeof EN;

/**
 * Everything {@link usePositionsCopy}'s formatter answers: the tables above,
 * and the access words, which no table here holds. They come from the served
 * catalog, the one the permission-set pages read (objectstack#43150).
 */
export type PositionsCopyKey = PositionsTableKey | AccessWordKey;

const ZH: Record<PositionsTableKey, string> = {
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
  'people.platform': '不计人数：平台管理员是平台运维身份，不由本组织的成员担任。',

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
  'page.intro.orgIdentity': '名称、说明和权限集由平台提供，只读。谁担任取决于成员在组织中的角色，在「用户与组织 → 当前组织」的「成员」中修改。',
  'page.intro.platformAdmin': '平台运维身份，不由本组织分配。名称、说明和权限集由平台提供，只读。',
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
  'what.scope.levelHint': '「{scopeUnit} / {scopeUnitAndBelow}」需要企业版的层级解析，开源版退回「{scopeOwn}」。',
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
  'sets.emptyGuest': '还没有权限集。访客不是成员，不享有全体成员的权限。',
  'sets.emptyPlatformAdmin': '这里没有权限集：平台管理员始终可以访问一切。',
  'sets.emptyOrgAdmin': '这里没有权限集：担任者凭在组织中的角色获得「组织管理员」权限集，不来自这个岗位。',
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
  'ops.export': '导出',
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
  'form.whereReadOnly': '保存没有成功：「组织定制」在这个部署里是只读的，不能在其中新建岗位。',
  'form.whereRefused': '保存没有成功：「组织定制」没能准备好。{reason}',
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
  'delete.heldBody': '可以一步移除您能看到的 {n} 条分配并删除。这些人会立即失去它带来的权限，删除后无法恢复。',
  'delete.heldConfirm': '移除这 {n} 条并删除',
  'delete.heldSomeRefused': '已移除 {n} 条，另有 {m} 条无法移除，所以没有删除：{reason}',
  'delete.heldLeft': '已移除 {n} 条，但它仍在使用，所以保留了：{reason}其他组织里的分配要到那些组织里移除。',
  'delete.heldElsewhere': '其中 {n}{more} 条分配在其他组织，只能由那边的管理员移除。在那之前无法删除。',
  'delete.heldRemovedOnly': '已移除 {n} 条，但没有删除成功：{reason}',

  'write.failed': '保存没有成功：{reason}',
  'write.conflict': '这个岗位刚被别人改过，已重新读取。请再操作一次。',
  'write.draftUnreadable': '保存没有成功：这个岗位有一份你无法读取的待发布修改，没有覆盖它。',
  'write.pendingDraft': '这个岗位有一份还没发布的修改（比如来自 Studio 或 AI 助手）。请先在 Studio 的「更改」里发布或放弃它；这里没有做任何改动。',
  'write.working': '正在保存…',
  'adjust.badge': '已调整',
  'page.intro.appAdjust': '名称和说明由 {app} 维护；使用哪些权限集、谁担任由你决定。',
  'page.compare': '对照应用默认',
  'page.restore': '恢复为应用默认',
  'adjust.banner': '与 {app} 的默认相比：{diff}。{app} 升级时新加的权限集仍会加到这个岗位。',
  'adjust.bannerAdded': '加了{sets}',
  'adjust.bannerRemoved': '去了{sets}',
  'adjust.bannerSep': '；',
  'adjust.quoted': '「{set}」',
  'adjust.unreadable': '这个岗位的调整读不出来：在修复它或恢复为应用默认之前，这个岗位不发任何权限集。',
  'sets.state.added': '本组织添加',
  'sets.state.supplemental': '只给这个岗位用 · 本组织添加',
  'sets.removedLine': '{set} — 已从这个岗位移除',
  'sets.restoreOne': '恢复',
  'save.title': '保存对「{position}」的调整？',
  'save.add': '添加：{sets}',
  'save.remove': '移除：{sets}',
  'save.effect': '{who}立即生效。',
  'save.confirm': '保存',
  'save.done': '已保存对「{position}」的调整',
  'delegate.lose': '持有「{delegate}」的委派管理员将不能再给这个岗位安排、修改或移除成员：{sets} 不在他们可分配的权限集里。',
  'delegate.waysBack': '要让他们继续管理这个岗位，可以不加这份权限集，或新建一份委派权限集，让它的可分配清单包含这个岗位的全部权限集。',
  'delegate.holders': '涉及：{people}',
  'impact.title': '实际影响',
  'compare.title': '对照应用默认：{position}',
  'compare.intro': '左边是现在生效的（含你的调整），右边是 {app} 的默认。只列出不同的权限集。只读。',
  'compare.colSet': '权限集',
  'compare.colNow': '现在',
  'compare.colDefault': '应用默认',
  'compare.none': '与应用默认相同。',
  'compare.removedByOrg': '本组织移除',
  'compare.close': '关闭',
  'restore.title': '把「{position}」恢复为 {app} 的默认？',
  'restore.dropAdded': '去掉你添加的 {n} 份权限集。',
  'restore.bringBack': '恢复应用自带的 {n} 份权限集。',
  'restore.effect': '{who}立即生效。',
  'restore.deleteSet': '同时删除不再被任何岗位使用的「{set}」',
  'restore.confirm': '恢复为应用默认',
  'restore.done': '已恢复为应用默认',
  'restore.setLeft': '已恢复为应用默认，但「{set}」没有删除：{reason} 它不再被任何岗位使用，不给任何人权限。',
  'single.add': '添加权限',
  'single.title': '给「{position}」添加单项权限',
  'single.object': '对象',
  'single.objectPick': '选择对象',
  'single.ops': '操作',
  'single.scope': '记录范围',
  'single.op.read': '查看',
  'single.op.create': '创建',
  'single.op.edit': '编辑',
  'single.op.delete': '删除',
  'single.op.export': '导出',
  'single.where': '会为这个岗位建一份补充权限集「{set}」，只有这个岗位使用。',
  'single.whereExisting': '会放进这个岗位的补充权限集「{set}」。',
  'single.label': '{position} · 补充权限',
  'single.confirm': '添加',
  'single.done': '已给「{position}」加上 {object} · {ops}',
  'single.partial': '补充权限集「{set}」已保存，但还没有加到这个岗位上：{reason} 在加上之前，它不给任何人权限。',
  'single.retry': '重试',
  'single.conflict': '这个岗位的权限刚被别人改过，已重新读取，你选的内容还在。请再添加一次。',
  'single.whereReadOnly': '没有添加：「组织定制」在这个部署里是只读的，不能在其中添加权限。',
  'single.whereRefused': '没有添加：「组织定制」没能准备好。{reason}',
  'single.required': '请选择对象，并至少选一项操作。',
  'single.pendingDraft': '补充权限集有一份还没发布的修改（比如来自 Studio 或 AI 助手）。请先发布或放弃它；这里没有做任何改动。',
  'single.scopeNotEnforced':
    '保存没有成功：当前环境不支持「{scopeOwnAndReports}」「{scopeUnit}」「{scopeUnitAndBelow}」这几档记录范围。请把记录范围改为「{scopeOwn}」或「{scopeOrg}」；如果权限集「{set}」里已有对象用了这几档，也要一并改掉。',
  'single.section': '本组织添加的单项权限',
  'single.remove': '移除',
  'single.removed': '已移除 {object}',
  'single.setLeft': '已移除，但空了的「{set}」没有删除：{reason} 它不再被任何岗位使用，不给任何人权限。',
  'single.pickLink': '或者只加单项权限',
};

/** The copy for one locale: `zh` for a Chinese locale, `en` otherwise. */
export function positionsCopy(locale: string): Record<PositionsTableKey, string> {
  return isZhLocale(locale) ? ZH : EN;
}

/**
 * Fill `{token}` placeholders, and `{token|one|other}` with `one` when the
 * token's value is 1 and `other` when it is not ("1 person", "2 people"). A
 * token with no value is left as written.
 */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)(?:\|([^{}|]*)\|([^{}|]*))?\}/g, (whole, key: string, one?: string, other?: string) => {
    if (!Object.prototype.hasOwnProperty.call(values, key)) return whole;
    if (one === undefined || other === undefined) return String(values[key]);
    return Number(values[key]) === 1 ? one : other;
  });
}

/**
 * What stands between two whole sentences of one paragraph: a space in
 * English, nothing in Chinese, whose 「。」 already closes the sentence.
 */
export function sentenceGap(locale: string): string {
  return isZhLocale(locale) ? '' : ' ';
}

/** The copy in the designer locale, the access words in the console's, and a formatter over both. */
export function usePositionsCopy(): {
  locale: string;
  c: (key: PositionsCopyKey, values?: Record<string, string | number>) => string;
} {
  const locale = useMetadataLocale();
  const table = positionsCopy(locale);
  const words = useAccessWords();
  return {
    locale,
    c: (key, values) =>
      isAccessWordKey(key) ? fillAccessWord(words[key], values) : fill(table[key], { ...scopeWordValues(words), ...values }),
  };
}
