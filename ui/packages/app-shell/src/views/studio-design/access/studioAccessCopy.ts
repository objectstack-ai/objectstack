// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The words Studio's Access group says (objectstack#41283, epic
 * objectstack#41276 phase 1, row U7), in the designer locale
 * (`useMetadataLocale`): `zh` for a Chinese session, `en` for every other.
 *
 * The `zh` values are the approved mockup's copy, word for word
 * (`mockups/studio-access-v1.html` at the evidence commit the epic names).
 * The states the mockup does not draw (loading, a failed read, a refused or
 * concurrent save, the read-only admin, a code-declared package, the draft
 * discard) are said the way the Setup pages say them.
 *
 * Studio says 软件包 / 公司 / 部署, never Setup's 应用 / 组织 (the card's
 * terminology rule). Placeholders are `{token}`, filled by `fill`.
 */

import * as React from 'react';
import { isZhLocale } from '../../metadata-admin/schema-field-label.js';
import { useMetadataLocale } from '../../metadata-admin/i18n.js';
import { fill } from '../../setup/positions/positionsCopy.js';

const EN = {
  'ro.installed': 'An installed package is read-only. Positions and permission sets are adjusted per company in Setup.',
  'ro.code': 'This package is declared in code and is read-only here. Change it in the code.',
  'ro.viewer': 'You can view this package’s access, but not change it.',
  'loading': 'Loading…',
  'loadFailed': 'Could not read this package’s permission sets: {reason}',
  'retry': 'Try again',
  'draft': 'Unpublished',

  'sets.title': 'Permission sets',
  'sets.subtitle': 'The permission sets this package provides. After install they reach people through positions.',
  'sets.new': 'New permission set',
  'sets.colSet': 'Permission set',
  'sets.colPositions': 'Used by this package’s positions',
  'sets.colSuggest': 'Suggested for everyone',
  'sets.unused': 'Not used',
  'sets.suggested': 'Suggested',
  'sets.none': '—',
  'sets.customized': 'This deployment customized it',
  'sets.empty': 'This package has no permission sets yet.',
  'sets.high': 'High privilege',

  'set.crumb': 'Permission sets',
  'set.systemName': 'System name',
  'set.edit': 'Edit',
  'set.notFound': 'This package has no permission set “{name}”.',
  'set.back': 'Back to permission sets',
  'set.customized': 'This deployment customized this permission set in Setup; what is shown here is the package’s original.',
  'tab.objects': 'Object permissions',
  'tab.system': 'System functions',
  'tab.rules': 'Record rules',
  'tab.apps': 'App visibility',
  'tab.admin': 'Delegated admin',
  'tab.usage': 'Usage ({n})',

  'suggest.title': 'Suggest for everyone',
  'suggest.body': 'At install, an administrator sees this suggestion in Setup and accepts it or not; it has no effect until accepted.',
  'suggest.blocked': 'It holds {what}, so it cannot be suggested for everyone.',
  'suggest.turnedOff': 'It now holds {what}, so “Suggest for everyone” was turned off.',
  'obj.addHint': 'Only objects of this package and the packages it depends on can be added.',

  'admin.line': 'Holders can manage position members in: {unit}.',
  'admin.unitSubtree': '“{unit}” and the departments below it',
  'admin.unitOnly': '“{unit}” only',
  'admin.assign': 'They may hand out: {sets}.',
  'admin.assignNone': 'They may hand out no permission set.',
  'admin.noAssignments': 'Holders may not add or remove position members (assignment management is off).',
  'admin.hint': 'Delegated admin is defined only while developing. A permission set with delegated admin cannot be customized in Setup.',
  'admin.none': 'No delegated admin. Holders cannot manage other people’s position members.',
  'admin.change': 'Change scope',
  'admin.set': 'Set up delegated admin',
  'admin.remove': 'Remove delegated admin',
  'admin.dialogTitle': 'Delegated admin',
  'admin.unit': 'Department (system name)',
  'admin.unitHint': 'The system name of the department at the top of the scope. It is matched by name in every deployment.',
  'admin.unitRequired': 'Enter the department’s system name.',
  'admin.subtree': 'Include the departments below it',
  'admin.manage': 'May add and remove position members',
  'admin.sets': 'Permission sets they may hand out',
  'admin.setsHint': 'Only this package’s permission sets are listed.',
  'admin.cancel': 'Cancel',
  'admin.done': 'Done',

  'usage.positions': 'This package’s positions ({n})',
  'usage.position': 'Position',
  'usage.none': 'No position of this package uses it.',
  'usage.hint': 'Who actually gets it after install (other positions and personal exceptions included) is seen in Setup.',

  'save.dirty': 'Unsaved changes. Saving stores a draft; it takes effect when the package is published.',
  'save.discard': 'Discard changes',
  'save.save': 'Save as draft',
  'save.saving': 'Saving…',
  'save.saved': 'Saved as a draft. Publish the package to make it take effect.',
  'save.failed': 'The save did not go through: {reason}',
  'save.conflict': 'This permission set was just changed by someone else and has been read again. Please make your change again.',
  'save.leave': 'There are unsaved changes. Leave and drop them?',
  'save.unreadable': 'Its pending draft could not be read, so nothing can be saved over it. Reload the page and try again.',

  'draft.line': 'This permission set has unpublished changes. They take effect when the package is published.',
  'draft.discard': 'Discard draft',
  'draft.discardConfirm': 'Discard the unpublished changes of “{label}”? The published version stays as it is.',
  'draft.discardConfirmNew': 'Discard “{label}”? It was never published, so nothing of it will remain.',
  'draft.discarded': 'Discarded the draft of “{label}”.',
  'draft.discardFailed': 'The draft was not discarded: {reason}',

  'new.title': 'New permission set',
  'new.name': 'Name',
  'new.namePlaceholder': 'e.g. Warehouse',
  'new.description': 'Description',
  'new.systemName': 'System name: {key} (generated)',
  'new.systemNameInvalid': 'Use lowercase letters, digits and underscores, starting with a letter.',
  'new.where': 'Saved in “{pkg}”, and shipped with the package once published.',
  'new.cancel': 'Cancel',
  'new.create': 'Create',
  'new.nameRequired': 'Enter a name.',
  'new.taken': 'The system name “{key}” is already used in this package.',
  'new.created': 'Created permission set “{label}” as a draft.',

  'edit.title': 'Edit permission set',
  'edit.save': 'Save as draft',

  'pos.title': 'Positions',
  'pos.subtitle': 'The positions this package provides, and the permission sets each uses by default. Who holds them after install is decided per company in Setup.',
  'pos.new': 'New position',
  'pos.colPosition': 'Position',
  'pos.colSets': 'Default permission sets',
  'pos.colDelegatable': 'Delegation allowed',
  'pos.yes': 'Yes',
  'pos.no': 'No',
  'pos.empty': 'This package has no positions yet.',
  'pos.loadFailed': 'Could not read this package’s positions: {reason}',
  'pos.crumb': 'Positions',
  'pos.notFound': 'This package has no position “{name}”.',
  'pos.back': 'Back to positions',
  'pos.customized': 'This deployment customized this position in Setup; what is shown here is the package’s original.',
  'pos.tabDefinition': 'Definition',
  'pos.tabWhat': 'What they can do',
  'pos.name': 'Name',
  'pos.description': 'Description',
  'pos.delegatable': 'Delegation allowed',
  'pos.delegatableHint': 'Holders can hand the position to someone else for a while, at most 30 days',
  'pos.sets': 'Default permission sets',
  'pos.setsNone': 'No default permission sets yet.',
  'pos.remove': 'Remove',
  'pos.addSet': 'Add permission set',
  'pos.addSetHint': 'Only permission sets of this package and the packages it depends on can be chosen.',
  'pos.afterInstall': 'After install, a company can add or remove permission sets on this position in Setup; on later upgrades, sets you add are still added to the position.',
  'pos.noMembers': 'No “members” here: who holds this position is each company’s own data, managed in Setup.',
  'pos.pickTitle': 'Add default permission sets to “{label}”',
  'pos.pickAll': 'All of this package’s permission sets are already added.',
  'pos.pickAdd': 'Add',
  'pos.labelRequired': 'Enter a name.',
  'pos.namePlaceholder': 'e.g. Storekeeper',
  'pos.created': 'Created position “{label}” as a draft.',
  'pos.conflict': 'This position was just changed by someone else and has been read again. Please make your change again.',
  'pos.draftLine': 'This position has unpublished changes. They take effect when the package is published.',
  'what.preview': 'Preview: computed from this package’s default permission sets plus the platform’s baseline; it leaves out what a company adjusts after install.',
  'what.previewPublished': 'The preview reads the published position: its unpublished changes show here once the package is published.',
  'what.empty': 'The position’s default permission sets grant nothing on any object yet.',
  'what.neverPublished': 'This position has not been published yet, so there is nothing to preview. Publish the package, then come back.',
  'what.previewCustomized': 'This deployment customized this position in Setup, and the preview reads it as customized here.',
};

export type StudioAccessCopyKey = keyof typeof EN;

const ZH: Record<StudioAccessCopyKey, string> = {
  'ro.installed': '已安装的软件包，只读。岗位和权限集在「设置」中按公司调整。',
  'ro.code': '这个软件包在代码中声明，这里只读。请在代码中修改。',
  'ro.viewer': '你可以查看这个软件包的访问定义，但不能修改。',
  'loading': '正在加载…',
  'loadFailed': '读取这个软件包的权限集没有成功：{reason}',
  'retry': '重试',
  'draft': '未发布',

  'sets.title': '权限集',
  'sets.subtitle': '本软件包提供的权限集。安装后通过岗位给到人。',
  'sets.new': '新建权限集',
  'sets.colSet': '权限集',
  'sets.colPositions': '用于本包岗位',
  'sets.colSuggest': '建议给全体成员',
  'sets.unused': '未使用',
  'sets.suggested': '建议',
  'sets.none': '—',
  'sets.customized': '这个部署在设置中定制过',
  'sets.empty': '本软件包还没有权限集。',
  'sets.high': '高权限',

  'set.crumb': '权限集',
  'set.systemName': '系统名称',
  'set.edit': '编辑',
  'set.notFound': '本软件包没有权限集「{name}」。',
  'set.back': '返回权限集',
  'set.customized': '这个部署在设置中定制过这个权限集；这里显示的是软件包的原版。',
  'tab.objects': '对象权限',
  'tab.system': '系统功能',
  'tab.rules': '记录范围规则',
  'tab.apps': '应用可见',
  'tab.admin': '委派管理',
  'tab.usage': '使用情况（{n}）',

  'suggest.title': '建议给全体成员',
  'suggest.body': '安装时，管理员会在设置里看到这条建议，决定接受或不接受；接受前不生效。',
  'suggest.blocked': '含{what}，不能建议给全体成员。',
  'suggest.turnedOff': '含{what}，已取消「建议给全体成员」。',
  'obj.addHint': '只能添加本包和它依赖的软件包中的对象。',

  'admin.line': '持有人可以管理：{unit}的岗位成员。',
  'admin.unitSubtree': '「{unit}」及下级部门',
  'admin.unitOnly': '「{unit}」（不含下级部门）',
  'admin.assign': '可以分配的权限集：{sets}。',
  'admin.assignNone': '不能分配任何权限集。',
  'admin.noAssignments': '持有人不能添加或移除岗位成员（没有打开成员管理）。',
  'admin.hint': '委派管理只在开发时定义。带委派管理的权限集，在设置中不能定制。',
  'admin.none': '没有委派管理。持有人不能管理别人的岗位成员。',
  'admin.change': '修改范围',
  'admin.set': '设置委派管理',
  'admin.remove': '取消委派管理',
  'admin.dialogTitle': '委派管理',
  'admin.unit': '部门（系统名称）',
  'admin.unitHint': '范围最上层部门的系统名称。每个部署按名称对应。',
  'admin.unitRequired': '请填写部门的系统名称。',
  'admin.subtree': '包括下级部门',
  'admin.manage': '可以添加和移除岗位成员',
  'admin.sets': '可以分配的权限集',
  'admin.setsHint': '只列本包的权限集。',
  'admin.cancel': '取消',
  'admin.done': '确定',

  'usage.positions': '本包的岗位（{n}）',
  'usage.position': '岗位',
  'usage.none': '本包没有岗位使用它。',
  'usage.hint': '安装后谁实际拿到它（包括其他岗位和个人例外），在设置中查看。',

  'save.dirty': '有未保存的修改。保存为草稿，发布后生效。',
  'save.discard': '放弃修改',
  'save.save': '保存为草稿',
  'save.saving': '正在保存…',
  'save.saved': '已保存为草稿。发布软件包后生效。',
  'save.failed': '保存没有成功：{reason}',
  'save.conflict': '这个权限集刚被别人改过，已重新读取。请再修改一次。',
  'save.leave': '有未保存的修改。离开并放弃这些修改？',
  'save.unreadable': '读不到它未发布的草稿，不能在上面保存。请刷新页面后再试。',

  'draft.line': '这个权限集有未发布的改动，发布软件包后生效。',
  'draft.discard': '放弃草稿',
  'draft.discardConfirm': '放弃「{label}」未发布的改动？已发布的版本保持不变。',
  'draft.discardConfirmNew': '放弃「{label}」？它还没有发布过，放弃后不会留下任何内容。',
  'draft.discarded': '已放弃「{label}」的草稿。',
  'draft.discardFailed': '没有放弃草稿：{reason}',

  'new.title': '新建权限集',
  'new.name': '名称',
  'new.namePlaceholder': '例如：仓库管理',
  'new.description': '说明',
  'new.systemName': '系统名称：{key}（自动生成）',
  'new.systemNameInvalid': '只能用小写字母、数字和下划线，以字母开头。',
  'new.where': '保存在「{pkg}」，发布后随软件包提供。',
  'new.cancel': '取消',
  'new.create': '创建',
  'new.nameRequired': '请填写名称。',
  'new.taken': '系统名称「{key}」在本软件包中已被使用。',
  'new.created': '已新建权限集「{label}」（草稿）',

  'edit.title': '编辑权限集',
  'edit.save': '保存为草稿',

  'pos.title': '岗位',
  'pos.subtitle': '本软件包提供的岗位，以及每个岗位默认用哪些权限集。安装后谁担任，由各公司在「设置」中决定。',
  'pos.new': '新建岗位',
  'pos.colPosition': '岗位',
  'pos.colSets': '默认权限集',
  'pos.colDelegatable': '允许代理',
  'pos.yes': '是',
  'pos.no': '否',
  'pos.empty': '本软件包还没有岗位。',
  'pos.loadFailed': '读取本软件包的岗位没有成功：{reason}',
  'pos.crumb': '岗位',
  'pos.notFound': '本软件包没有岗位「{name}」。',
  'pos.back': '返回岗位',
  'pos.customized': '这个部署在设置中定制过这个岗位；这里显示的是软件包的原版。',
  'pos.tabDefinition': '定义',
  'pos.tabWhat': '能做什么',
  'pos.name': '名称',
  'pos.description': '说明',
  'pos.delegatable': '允许代理',
  'pos.delegatableHint': '担任者可以把岗位临时交给别人，最长 30 天',
  'pos.sets': '默认权限集',
  'pos.setsNone': '还没有默认权限集。',
  'pos.remove': '移除',
  'pos.addSet': '添加权限集',
  'pos.addSetHint': '只能选本包和它依赖的软件包中的权限集。',
  'pos.afterInstall': '安装后，公司可以在设置中给这个岗位加减权限集；以后升级时，你新加的权限集仍会加到岗位上。',
  'pos.noMembers': '没有「成员」：谁担任这个岗位是每个公司自己的数据，在设置中管理。',
  'pos.pickTitle': '给「{label}」添加默认权限集',
  'pos.pickAll': '本包的权限集都已添加。',
  'pos.pickAdd': '添加',
  'pos.labelRequired': '请填写名称。',
  'pos.namePlaceholder': '例如：仓管员',
  'pos.created': '已新建岗位「{label}」（草稿）',
  'pos.conflict': '这个岗位刚被别人改过，已重新读取。请再修改一次。',
  'pos.draftLine': '这个岗位有未发布的改动，发布软件包后生效。',
  'what.preview': '预览：只按本包的默认权限集计算，加上平台的基础权限；不含安装后公司的调整。',
  'what.previewPublished': '预览按已发布的岗位计算：未发布的改动在发布软件包后才会显示在这里。',
  'what.empty': '这个岗位的默认权限集还没有给任何对象授权。',
  'what.neverPublished': '这个岗位还没有发布，暂时没有可预览的内容。发布软件包后再来看。',
  'what.previewCustomized': '这个部署在设置中定制过这个岗位，这里的预览按定制后的岗位计算。',
};

/** The copy for one locale: `zh` for a Chinese locale, `en` otherwise. */
export function studioAccessCopy(locale: string): Record<StudioAccessCopyKey, string> {
  return isZhLocale(locale) ? ZH : EN;
}

export type StudioAccessC = (key: StudioAccessCopyKey, values?: Record<string, string | number>) => string;

/** The copy in the designer locale, and a formatter over it. */
export function useStudioAccessCopy(): { locale: string; c: StudioAccessC } {
  const locale = useMetadataLocale();
  const table = studioAccessCopy(locale);
  const c = React.useCallback<StudioAccessC>((key, values) => (values ? fill(table[key], values) : table[key]), [table]);
  return { locale, c };
}
