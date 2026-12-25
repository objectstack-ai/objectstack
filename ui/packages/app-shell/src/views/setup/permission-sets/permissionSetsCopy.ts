// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The words Setup's permission-set pages say (objectstack#41280, epic
 * objectstack#41276 phase 1).
 *
 * The list, its dialogs and what a set's page says outside its editor are
 * `setupAccess.permissionSets.*` of the lazy `setup-access` namespace
 * (`@object-ui/i18n`), read through `../positions/setupAccessWords.tsx`
 * (objectstack#44832): in the console's language under a `SetupAccessFrame`,
 * in two languages where none stands.
 *
 * What the editor and the adjustments say is still the table below, in the
 * designer locale (`useMetadataLocale`): `zh` for a Chinese session, `en` for
 * every other language. ⛔ So a page that says any of it (one set's page) stands
 * under no frame, and speaks one language throughout. No key is added here.
 *
 * The `zh` values are the approved mockup's copy, word for word
 * (`mockups/positions-v6.html`, phase 1, at the evidence commit the epic
 * names); the states the mockup does not draw (loading, a failed read, a
 * refused or concurrent save) are said the way the positions pages say them.
 *
 * Placeholders of the table are `{token}`, filled by `fill`.
 *
 * The operation words (`obj.allowRead`, `obj.fieldReadable`, …), the record
 * scopes (`scope.own`, …) and the app visibility values (`apps.hidden`, …) are
 * in neither: they are the served access vocabulary
 * (`../accessVocabularyWords.ts`), the words the upgrade notices and the
 * server's access notice say too, and the formatter answers them from it.
 */

import * as React from 'react';
import { isZhLocale } from '../../metadata-admin/schema-field-label.js';
import { useMetadataLocale } from '../../metadata-admin/i18n.js';
import { fill, twoLanguageTable, useSetupAccessWords, type SetupAccessKey, type WordValues } from '../positions/setupAccessWords.js';
import { fillAccessWord, isAccessWordKey, scopeWordValues, useAccessWords, type AccessWordKey } from '../accessVocabularyWords.js';

const EN = {
  'obj.object': 'Object',
  'obj.allTitle': 'Not limited by sharing rules',
  'obj.fields': 'Fields',
  'obj.all': 'All',
  'obj.fieldsAll': 'All visible',
  'obj.fieldsRestricted': '{n} {n|field|fields} restricted',
  'obj.field': 'Field',
  'obj.fieldDefault': '(fields not set individually follow the object permission)',
  'obj.restrictField': '+ Restrict a field',
  'obj.restrictPick': 'Choose a field',
  'obj.fieldRemove': 'Remove restriction',
  'obj.add': '+ Add object',
  'obj.addPick': 'Choose an object',
  'obj.empty': 'No object permissions yet.',
  'obj.hint': '“Object default” = the object’s “who sees records by default” in the access overview.',
  'obj.wildcard': 'All objects',
  'scope.default': 'Object default',

  'sys.hint':
    'System functions all count as high privilege and cannot go into a set given to every member or to visitors, except functions an app declares. The list comes from the functions the platform and installed apps declare.',
  'sys.declaredBy': 'Declared by {app}',
  'sys.empty': 'No system functions are declared.',
  'sys.unknown': 'Not declared by the platform or any installed app',

  'rules.hint':
    'Open up records by condition: records that meet the condition are visible to holders. When a person has several permission sets, the records each opens add up, so a rule here can only widen, never narrow what another set already gives. “Check on write” checks the condition when a record is saved and refuses it when not met.',
  'rules.object': 'Object',
  'rules.kind': 'Type',
  'rules.condition': 'Condition',
  'rules.kindSelect': 'Can see',
  'rules.kindCheck': 'Check on write',
  'rules.kindOther': 'Other',
  'rules.change': 'Change',
  'rules.remove': 'Delete',
  'rules.empty': 'No record access rules.',
  'rules.add': '+ Add rule',
  'rules.notSimple': 'Written by hand; change it in code',
  'rules.addTitle': 'Add record access rule',
  'rules.editTitle': 'Change record access rule',
  'rules.equals': 'equals',
  'rules.notEquals': 'does not equal',
  'rules.currentUser': 'current user’s…',
  'rules.currentAttr': 'Current user’s {attr}',
  'rules.attr.id': 'ID',
  'rules.attr.email': 'email',
  'rules.attr.organization_id': 'organization',
  'rules.current': 'Current: {text}',
  'rules.pickObject': 'Choose an object',
  'rules.pickField': 'Choose a field',
  'rules.done': 'OK',
  'rules.deleteTitle': 'Delete this rule?',
  'rules.deleteSelect': '“{obj}: {cond}”. After deleting, holders no longer see these records through this rule.',
  'rules.deleteCheck': '“{obj}: {cond}”. After deleting, saving a record no longer checks this condition, which may loosen changes.',

  'apps.hint':
    'Decides whether the app appears in holders’ app list; it grants no data permission. When a person has several permission sets the widest wins: hidden < shown < shown and opened first.',
  'apps.app': 'App',
  'apps.visibility': 'Visibility',
  'apps.unset': 'Not set',
  'apps.empty': 'No apps are installed.',

  'save.dirty': 'Unsaved changes. Saving takes effect at once for {n} {n|person|people}.',
  'save.dirtyHere':
    'Unsaved changes. Saving takes effect at once for {n} {n|person|people} in this organization, and for anyone who holds it in another.',
  'save.dirtyNoCount': 'Unsaved changes. Saving takes effect at once.',
  'save.becameHigh': 'This change makes it high privilege (holds {what}).',
  'save.blocked': 'Cannot save: {reason}. Remove it, or first take this permission set out of Every member.',
  'save.blockedGuest': 'Cannot save: {reason}. Remove it, or first take this permission set out of Visitors.',
  'save.discard': 'Discard changes',
  'save.save': 'Save',
  'save.saving': 'Saving…',
  'save.saved': 'Saved',
  'save.failed': 'The save did not go through: {reason}',
  'save.scopeNotEnforced':
    'Not saved: at least one object here uses the record scope “{scopeOwnAndReports}”, “{scopeUnit}” or “{scopeUnitAndBelow}”, and this environment does not enforce them. Set those scopes to “{scopeOwn}” or “{scopeOrg}” under “Object permissions”, and save again.',
  'save.conflict': 'Someone else just changed this permission set; it has been read again. Please make your change again.',
  'save.pendingDraft':
    'This permission set has an unpublished change (for example from Studio or the assistant). Publish or discard it under Studio → Changes first; nothing was saved here.',
  'save.leave': 'You have unsaved changes. Leave and discard them?',

  'guard.everyone': 'this permission set is in Every member, so it cannot hold {what}',
  'guard.guest': 'this permission set is in Visitors, so it cannot hold {what}',
  'bit.system': 'system functions',
  'bit.viewModifyAll': 'view all or modify all on “{obj}”',
  'bit.viewAllFields': 'all fields of “{obj}”',
  'bit.deleteTransfer': 'delete, manage recycle bin or transfer on “{obj}”',
  'bit.export': 'export on “{obj}”',
  'bit.guestWildcard': 'access to every object',
  'bit.guestEdit': 'edit on “{obj}”',

  'adj.adjust': 'Adjust',
  'adj.done': 'Finish adjusting',
  'adj.badge': '{n} adjusted',
  'adj.intro': '{n} adjusted on top of the {app} default',
  'adj.header': '{n} {n|cell|cells} adjusted',
  'adj.compare': 'Compare with app default',
  'adj.restoreAll': 'Restore all',
  'adj.banner': 'Adjusting. Only the cells you change are recorded (purple frame); every other cell keeps following {app} updates. The name stays the same, so the positions, approvals and sharing that use it work as before.',
  'adj.unreadable': 'Your organization’s adjustment of this set cannot be read ({reason}), so the set grants nothing until it is repaired. “Restore all” puts the app default back.',
  'adj.mark.adjusted': 'App default: {value}',
  'adj.mark.added': 'Added by your organization',
  'adj.restore': 'Restore',
  'adj.restoreCell': 'Restore “{what}” to the app default ({value})',
  'adj.removeCell': 'Take out “{what}”, which your organization added',
  'adj.row.adjusted': 'Adjusted',
  'adj.row.added': 'Added by your organization',
  'adj.row.remove': 'Remove',
  'adj.value.on': 'allowed',
  'adj.value.off': 'not allowed',
  'adj.value.unset': 'not set',
  'adj.value.default': 'object default',
  'adj.cell.object': '{obj} × {cell}',
  'adj.cell.field': '{obj} · {field} × {cell}',
  'adj.cell.wholeField': '{obj} · {field}',
  'adj.cell.tab': '{app} × visibility',
  'adj.rulesReadOnly': 'Record access rules come with the app and cannot be switched in an adjustment. To change them, make a separate copy with “New similar”.',
  'adj.addHint': 'Need another app’s objects? Add that app’s permission set to the position instead of adding its objects here one by one.',
  'adj.addSearch': 'Search objects by name',
  'adj.addNone': 'No object matches.',
  'adj.addCancel': 'Cancel',

  'adj.compare.title': 'Compare with app default: {label}',
  'adj.compare.intro': 'On the left is what is in force now (with your adjustments); on the right is the {app} default. Only the cells that differ are listed. Read-only.',
  'adj.compare.cell': 'Cell',
  'adj.compare.now': 'In force now',
  'adj.compare.app': 'App default',
  'adj.compare.none': 'Nothing differs from the app default.',
  'adj.close': 'Close',

  'adj.restoreAll.title': 'Restore “{label}” to the app default?',
  'adj.restoreAll.body': 'The {n} {n|cell|cells} you adjusted {n|goes|go} back to the app default: {cells}.',
  'adj.restoreAll.people': ' The {people} {people|person|people} who {people|uses|use} it {people|gets|get} the app default at once, and from then on it follows app updates.',
  'adj.restoreAll.peopleHere':
    ' The {people} {people|person|people} in this organization who {people|uses|use} it, and anyone who holds it in another, get the app default at once, and from then on it follows app updates.',
  'adj.restoreAll.peopleNoCount': ' Everyone who uses it gets the app default at once, and from then on it follows app updates.',
  'adj.restoreAll.confirm': 'Restore all',
  'adj.restoreAll.done': 'Restored to the app default',
  'adj.listSep': '; ',
  'adj.nameSep': ', ',

  'adj.save.title': 'Save the adjustment of “{label}”?',
  'adj.save.checking': 'Checking the change…',
  'adj.save.changes': 'This save changes:',
  'adj.save.alsoChanges': 'This save also changes:',
  'adj.save.restrictIntro': 'This save takes away:',
  'adj.save.change': '“{what}”: {from} → {to}',
  'adj.save.widened': 'Gives more',
  'adj.save.used': 'This permission set is used by {positions} {positions|position|positions}: {names}, {people} {people|person|people} in all. The change reaches all of them at once.',
  'adj.save.usedHere':
    'This permission set is used by {positions} {positions|position|positions}: {names}, {people} {people|person|people} in this organization. The change reaches all of them at once, and anyone who holds it in another.',
  'adj.save.usedNoCount': 'This permission set is used by {positions} {positions|position|positions}: {names}. The change reaches everyone in them at once.',
  'adj.save.unused': 'No position uses this permission set yet.',
  'adj.save.external': 'External members hold this permission set ({positions}). External members only see records they own or that are shared with them; record defaults are not opened to them.',
  'adj.save.externalPosition': 'position “{position}”, {people} {people|person|people}',
  'adj.save.externalPositionHere': 'position “{position}”, {people} {people|person|people} in this organization',
  'adj.save.delegated': 'This permission set is on a delegated admin’s list of sets they may hand out, so what they can hand out changes with it.',
  'adj.save.everyone': 'Every member holds this permission set.',
  'adj.save.split': 'Only want to take it away from some positions? Take it away from the whole set first, then add it back for the positions that need it.',
  'adj.save.note': 'Note (optional)',
  'adj.save.notePlaceholder': 'For example: compliance requirement',
  'adj.save.confirmWiden': 'Confirm and save',
  'adj.save.confirmRestrict': 'Restrict and save',
  'adj.save.recordsRead':
    'Saving also records that this permission set lets its holders read “{fields}”. Anyone whose other permission set hides it will be able to read it.',
  'adj.save.lifts':
    'Saving also takes out the restriction on “{cells}”. What this permission set gives there does not change, but anyone whose other permission set allows it will be able to do it.',
  'adj.save.widenIntro': 'This change gives the holders more than they have now:',
  'adj.save.saved': 'Adjustment saved',
  'adj.save.unchanged': 'Nothing differs from what is in force; nothing was saved.',
  'adj.audienceFloor.everyone':
    'this permission set is in Every member, and adjusted it would hold access everyone may not have. Leave that change out, or grant it through a set held by fewer people',
  'adj.audienceFloor.guest':
    'this permission set is in Visitors, and adjusted it would hold access visitors may not have. Leave that change out, or grant it through a set held by fewer people',
  'adj.audienceFloor':
    'a public page requests this permission set for visitors, and adjusted it would hold access visitors may not have. Leave that change out, or grant it through a set held by fewer people',
  'adj.save.refusedAt': 'Refused here: {reason}',

  'adj.history.empty': 'No adjustments yet. Every save and restore is listed here.',
  'adj.history.loadFailed': 'Could not read the change log: {reason}',
  'adj.history.whoSep': ': ',
  'adj.history.end': '.',
  'adj.history.change': '“{what}” {from} → {to}',
  'adj.history.set': '“{what}” set to {to}',
  'adj.history.toApp': '“{what}” {from} → app default',
  'adj.history.restoredAll': '{who}: restored everything to the app default.',
  'adj.history.note': 'Note: {note}',
  'adj.history.someone': 'Someone',
  'adj.history.noCells': '{who}: saved the adjustment.',
  'adj.history.widened': 'Gives more',
};

type OwnKey = keyof typeof EN;

/** A key the namespace or this module's own table spells. */
export type PermissionSetsTableKey = SetupAccessKey<'permissionSets'> | OwnKey;

/** A key the formatter answers: one of those, or an access word's. */
export type PermissionSetsCopyKey = PermissionSetsTableKey | AccessWordKey;

const ZH: Record<OwnKey, string> = {
  'obj.object': '对象',
  'obj.allTitle': '不受共享规则限制',
  'obj.fields': '字段',
  'obj.all': '全部',
  'obj.fieldsAll': '全部可见',
  'obj.fieldsRestricted': '{n} 个字段受限',
  'obj.field': '字段',
  'obj.fieldDefault': '（未单独设置的字段按对象权限）',
  'obj.restrictField': '＋ 限制一个字段',
  'obj.restrictPick': '选择字段',
  'obj.fieldRemove': '取消限制',
  'obj.add': '＋ 添加对象',
  'obj.addPick': '选择对象',
  'obj.empty': '还没有对象权限。',
  'obj.hint': '「按对象默认」= 访问总览里这个对象的「默认谁能看到记录」。',
  'obj.wildcard': '全部对象',
  'scope.default': '按对象默认',

  'sys.hint':
    '系统功能都算高权限，不能放进会给全体成员或访客的权限集；应用声明的功能除外。清单来自平台和已安装应用声明的功能。',
  'sys.declaredBy': '{app} 声明',
  'sys.empty': '没有声明的系统功能。',
  'sys.unknown': '平台和已安装应用都没有声明这个功能',

  'rules.hint':
    '按条件放开记录：满足条件的记录，持有人可以看到。一个人有多个权限集时，各权限集放开的记录合在一起；所以这里只能放宽，不能收紧别的权限集已经给的。「写入时检查」在保存记录时校验条件，不满足就拒绝。',
  'rules.object': '对象',
  'rules.kind': '类型',
  'rules.condition': '条件',
  'rules.kindSelect': '可以看到',
  'rules.kindCheck': '写入时检查',
  'rules.kindOther': '其他',
  'rules.change': '修改',
  'rules.remove': '删除',
  'rules.empty': '没有记录范围规则。',
  'rules.add': '＋ 添加规则',
  'rules.notSimple': '手写的条件，请在代码中修改',
  'rules.addTitle': '添加记录范围规则',
  'rules.editTitle': '修改记录范围规则',
  'rules.equals': '等于',
  'rules.notEquals': '不等于',
  'rules.currentUser': '当前用户的…',
  'rules.currentAttr': '当前用户的{attr}',
  'rules.attr.id': 'ID',
  'rules.attr.email': '邮箱',
  'rules.attr.organization_id': '组织',
  'rules.current': '当前：{text}',
  'rules.pickObject': '选择对象',
  'rules.pickField': '选择字段',
  'rules.done': '确定',
  'rules.deleteTitle': '删除这条规则？',
  'rules.deleteSelect': '「{obj}：{cond}」。删除后，持有人不再通过这条规则看到这些记录。',
  'rules.deleteCheck': '「{obj}：{cond}」。删除后，保存记录时不再检查这个条件，可能放宽了修改。',

  'apps.hint': '决定应用是否出现在持有人的应用列表里，不授予数据权限。一个人有多个权限集时取最宽松的：隐藏 < 显示 < 显示并首次打开。',
  'apps.app': '应用',
  'apps.visibility': '可见',
  'apps.unset': '不设置',
  'apps.empty': '没有已安装的应用。',

  'save.dirty': '有未保存的修改，保存后 {n} 人立即生效。',
  'save.dirtyHere': '有未保存的修改，保存后本组织 {n} 人立即生效，其他组织里如果有人持有，也一样。',
  'save.dirtyNoCount': '有未保存的修改，保存后立即生效。',
  'save.becameHigh': '这次修改让它变成了高权限（含{what}）。',
  'save.blocked': '不能保存：{reason}。去掉它，或先把这个权限集从全体成员中移除。',
  'save.blockedGuest': '不能保存：{reason}。去掉它，或先把这个权限集从访客中移除。',
  'save.discard': '放弃修改',
  'save.save': '保存',
  'save.saving': '正在保存…',
  'save.saved': '已保存',
  'save.failed': '保存没有成功：{reason}',
  'save.scopeNotEnforced':
    '保存没有成功：这里有对象用了「{scopeOwnAndReports}」「{scopeUnit}」或「{scopeUnitAndBelow}」这几档记录范围，当前环境不支持。请在「对象权限」里把它们改为「{scopeOwn}」或「{scopeOrg}」，再保存。',
  'save.conflict': '这个权限集刚被别人改过，已重新读取。请再修改一次。',
  'save.pendingDraft': '这个权限集有一份还没发布的修改（比如来自 Studio 或 AI 助手）。请先在 Studio 的「更改」里发布或放弃它；这里没有保存任何内容。',
  'save.leave': '有未保存的修改。离开并放弃这些修改？',

  'guard.everyone': '这个权限集在「全体成员」中，不能含{what}',
  'guard.guest': '这个权限集在「访客」中，不能含{what}',
  'bit.system': '系统功能',
  'bit.viewModifyAll': '「{obj}」的查看全部或修改全部',
  'bit.viewAllFields': '「{obj}」的全部字段',
  'bit.deleteTransfer': '「{obj}」的删除、管理回收站或转移',
  'bit.export': '「{obj}」的导出',
  'bit.guestWildcard': '全部对象的权限',
  'bit.guestEdit': '「{obj}」的编辑',

  'adj.adjust': '调整',
  'adj.done': '结束调整',
  'adj.badge': '已调整 {n} 项',
  'adj.intro': '在 {app} 默认之上调整了 {n} 项',
  'adj.header': '已调整 {n} 处',
  'adj.compare': '对照应用默认',
  'adj.restoreAll': '全部恢复',
  'adj.banner': '正在调整。只记下你改动的格子（紫色框）；没改的格子继续随 {app} 升级更新。名称不变，用到它的岗位、审批、共享照常。',
  'adj.unreadable': '这份权限集的本组织调整读不出来（{reason}），修好之前它不授予任何权限。点「全部恢复」回到应用默认。',
  'adj.mark.adjusted': '应用默认：{value}',
  'adj.mark.added': '本组织添加',
  'adj.restore': '恢复',
  'adj.restoreCell': '把「{what}」恢复为应用默认（{value}）',
  'adj.removeCell': '去掉本组织添加的「{what}」',
  'adj.row.adjusted': '已调整',
  'adj.row.added': '本组织添加',
  'adj.row.remove': '移除',
  'adj.value.on': '允许',
  'adj.value.off': '不允许',
  'adj.value.unset': '不设置',
  'adj.value.default': '按对象默认',
  'adj.cell.object': '{obj} × {cell}',
  'adj.cell.field': '{obj} · {field} × {cell}',
  'adj.cell.wholeField': '{obj} · {field}',
  'adj.cell.tab': '{app} × 可见',
  'adj.rulesReadOnly': '记录范围规则随应用提供，调整时不能开关。需要改时用「新建相似」另做一份。',
  'adj.addHint': '想让他们用另一个应用的对象？把那个应用的权限集加到岗位上，比在这里逐个添加对象更好。',
  'adj.addSearch': '按名称搜索对象',
  'adj.addNone': '没有匹配的对象。',
  'adj.addCancel': '取消',

  'adj.compare.title': '对照应用默认：{label}',
  'adj.compare.intro': '左边是现在生效的（含你的调整），右边是 {app} 的默认。只列出不同的格子。只读。',
  'adj.compare.cell': '格子',
  'adj.compare.now': '现在生效',
  'adj.compare.app': '应用默认',
  'adj.compare.none': '和应用默认没有不同。',
  'adj.close': '关闭',

  'adj.restoreAll.title': '「{label}」全部恢复为应用默认？',
  'adj.restoreAll.body': '你调整的 {n} 项改回应用的默认：{cells}。',
  'adj.restoreAll.people': '使用它的 {people} 人立即按应用默认生效，以后随应用升级更新。',
  'adj.restoreAll.peopleHere': '本组织使用它的 {people} 人立即按应用默认生效，其他组织里如果有人持有，也一样；以后随应用升级更新。',
  'adj.restoreAll.peopleNoCount': '使用它的人立即按应用默认生效，以后随应用升级更新。',
  'adj.restoreAll.confirm': '全部恢复',
  'adj.restoreAll.done': '已恢复为应用默认',
  'adj.listSep': '；',
  'adj.nameSep': '、',

  'adj.save.title': '保存对「{label}」的调整？',
  'adj.save.checking': '正在检查这次改动…',
  'adj.save.changes': '这次保存改动：',
  'adj.save.alsoChanges': '这次保存还改动：',
  'adj.save.restrictIntro': '这次保存收紧：',
  'adj.save.change': '「{what}」{from} → {to}',
  'adj.save.widened': '放宽',
  'adj.save.used': '这份权限集被 {positions} 个岗位使用：{names}，共 {people} 人。改动对他们立即生效。',
  'adj.save.usedHere': '这份权限集被 {positions} 个岗位使用：{names}，本组织共 {people} 人。改动对他们立即生效，其他组织里如果有人持有，也一样。',
  'adj.save.usedNoCount': '这份权限集被 {positions} 个岗位使用：{names}。改动对岗位里的人立即生效。',
  'adj.save.unused': '还没有岗位使用这份权限集。',
  'adj.save.external': '这份权限集由外部成员持有（{positions}）。外部成员只能看到自己负责的或明确共享给他们的记录，默认可见范围对他们不放开。',
  'adj.save.externalPosition': '岗位「{position}」，{people} 人',
  'adj.save.externalPositionHere': '岗位「{position}」，本组织 {people} 人',
  'adj.save.delegated': '这份权限集在委派管理员可分配的清单里，他们能发出去的权限随之改变。',
  'adj.save.everyone': '全体成员都持有这份权限集。',
  'adj.save.split': '只想对部分岗位去掉？先对整份去掉，再给需要的岗位加回来。',
  'adj.save.note': '说明（选填）',
  'adj.save.notePlaceholder': '例如：合规要求',
  'adj.save.confirmWiden': '确认放宽并保存',
  'adj.save.confirmRestrict': '确认收紧并保存',
  'adj.save.recordsRead': '保存还会记下这份权限集允许读取「{fields}」。如果有人的另一份权限集隐藏了它，保存后这个人能读到。',
  'adj.save.lifts': '保存还会去掉对「{cells}」的限制。这份权限集在这里给的权限不变；如果有人的另一份权限集允许，保存后这个人就能做到。',
  'adj.save.widenIntro': '这次改动让持有人比现在多出：',
  'adj.save.saved': '已保存调整',
  'adj.save.unchanged': '和现在生效的没有不同，没有保存。',
  'adj.audienceFloor.everyone': '这个权限集在「全体成员」中，调整后会含有全体成员不能持有的权限。去掉这处改动，或通过范围更小的权限集授予',
  'adj.audienceFloor.guest': '这个权限集在「访客」中，调整后会含有访客不能持有的权限。去掉这处改动，或通过范围更小的权限集授予',
  'adj.audienceFloor': '有公开页面为访客请求这个权限集，调整后会含有访客不能持有的权限。去掉这处改动，或通过范围更小的权限集授予',
  'adj.save.refusedAt': '这里不能保存：{reason}',

  'adj.history.empty': '还没有调整。每次保存和恢复都会列在这里。',
  'adj.history.loadFailed': '读取调整记录没有成功：{reason}',
  'adj.history.whoSep': '：',
  'adj.history.end': '。',
  'adj.history.change': '「{what}」{from} → {to}',
  'adj.history.set': '「{what}」设为{to}',
  'adj.history.toApp': '「{what}」{from} → 应用默认',
  'adj.history.restoredAll': '{who}：全部恢复为应用默认。',
  'adj.history.note': '说明：{note}',
  'adj.history.someone': '有人',
  'adj.history.noCells': '{who}：保存了调整。',
  'adj.history.widened': '放宽',
};

const ownTable = (locale: string): Record<OwnKey, string> => (isZhLocale(locale) ? ZH : EN);

/** The words for a two-language surface: `zh` for a Chinese locale, `en` otherwise. */
export function permissionSetsCopy(locale: string): Record<PermissionSetsTableKey, string> {
  return { ...twoLanguageTable('permissionSets', locale), ...ownTable(locale) };
}

/** The publish gate's rule for a hierarchy record depth this deployment does not enforce. */
const HIERARCHY_SCOPE_RULE = 'hierarchy-scope-capability-required';

/**
 * Whether a permission set's publish was refused for its hierarchy record
 * depths and for nothing else. The server's sentence names one grant and the
 * change to make; each Setup dialog that can meet the refusal says its own,
 * which also says what happened to the save and where to make that change
 * (objectstack#42649, objectstack#42658). One that names another rule as well
 * keeps the server's.
 */
export function refusedForHierarchyScope(error: unknown): boolean {
  const issues = (error as { issues?: unknown } | null | undefined)?.issues;
  return (
    Array.isArray(issues) &&
    issues.length > 0 &&
    issues.every((issue) => (issue as { rule?: unknown } | null)?.rule === HIERARCHY_SCOPE_RULE)
  );
}

export type PermissionSetsC = (key: PermissionSetsCopyKey, values?: WordValues) => string;

/** The formatter over the namespace's words, this module's table and the access words, and the language of the first. */
export function usePermissionSetsCopy(): { locale: string; c: PermissionSetsC } {
  const { locale, say } = useSetupAccessWords('permissionSets');
  const own = ownTable(useMetadataLocale());
  const words = useAccessWords();
  // Effects and memos of these pages key on the formatter: one identity for as long as the words are the same.
  const c = React.useMemo<PermissionSetsC>(
    () => (key, values) => {
      if (isAccessWordKey(key)) return fillAccessWord(words[key], values);
      const all = { ...scopeWordValues(words), ...values };
      return key in own ? fill(own[key as OwnKey], all) : say(key as SetupAccessKey<'permissionSets'>, all);
    },
    [say, own, words],
  );
  return { locale, c };
}
