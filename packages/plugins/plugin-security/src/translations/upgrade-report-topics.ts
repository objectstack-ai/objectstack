// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The texts of the two upgrade reports' notification topics, as the messaging
 * service's topic registry renders them to an administrator picking a topic
 * (`../upgrade-report-notification-topics.ts`): each topic's name and when it
 * fires, and what each payload member a template may use holds.
 *
 * They are the `messages` group of this package's translation bundle (ADR-0029
 * D8), so a descriptor names each text by its catalog key
 * (`messages.<id>`) and the registry asks the `i18n` service for it in the
 * reader's language. Ids are single-segment on purpose: `t()` resolves a key by
 * walking its dot path into nested objects, so a flat id holding a dot would
 * never resolve. Every id starts with `security` because the `messages` group
 * is shared by every bundle loaded into one `i18n` service.
 *
 * The same group carries the upgrade impact report's notice itself
 * (`securityUpgradeImpactNotice*`, `securityUpgradeImpactKind*`,
 * `securityUpgradeImpactItem*`): its title and body, rendered per recipient
 * at delivery, and one sentence per kind of affected item, each naming the
 * item, what changed and the step it suggests (`../upgrade-impact-notice.ts`).
 * The access upgrade report's notice is built the same way
 * (`securityAccessUpgradeNotice*`, `securityAccessUpgradeKind*`,
 * `securityAccessUpgradeItem*`, `../access-upgrade-report.ts`; with
 * `securityAccessAdjustmentNotice*` as its title and opening when its only
 * findings are adjustments made on the installed app version, and
 * [#42617] `securityAccessUpgradeAdjustmentNotice*` as its opening when its
 * only findings are adjustments after a real upgrade), and its body
 * names the Setup page holding the full findings: Setup, Notifications,
 * Notification Events, spelled in each locale with the labels the Setup app's
 * own pack serves (`@objectstack/platform-objects`, `apps/translations/*.ts`).
 * [S43, ruling A] It also carries the two sentences the install door of a
 * paired customization package adds to a refusal of an adjustment naming
 * content the app installed here lacks (`securityPairInstallVersionGap*`):
 * the door answers the English record, which `@objectstack/cloud-connection`
 * holds as `PAIR_VERSION_GAP_MESSAGES` (each package pins the same English;
 * nothing reads one against the other), and names the catalog key and holes
 * beside it for every other locale.
 *
 * HAND-AUTHORED. The English record is the one source: each descriptor's
 * fallback IS its entry here, so the catalog and the fallback cannot drift.
 * When an English text changes, re-translate its entry in every locale in the
 * same change: nothing marks a translation stale.
 * `upgrade-report-notification-topics.test.ts` pins that every locale carries
 * exactly the English ids, and the rendering in each language.
 */

import type { TranslationData } from '@objectstack/spec/system';

type Messages = NonNullable<TranslationData['messages']>;

export const enUpgradeReportTopicMessages = {
  securityAccessUpgradeTopicLabel: 'Access choices that differ from the installed apps',
  securityAccessUpgradeTopicDescription:
    'At startup, after an upgrade or not, a permission set, position or sharing rule the organization switched off, cloned, wrote or adjusted no longer matches what the installed packages ship; the administrators are told.',
  securityUpgradeImpactTopicLabel: 'Customizations an upgrade affected',
  securityUpgradeImpactTopicDescription:
    'At startup after an upgrade, a flow, action or webhook switch, a stored override, an object extension, a ' +
    'navigation entry or a stored setting no longer matches what the installed packages ship; the administrators are told.',
  securityUpgradeReportTitleVariable: 'The notification title, naming what the upgrade changed.',
  securityUpgradeReportBodyVariable:
    'One paragraph on what the upgrade changed, then each affected item with the step it suggests, and where in Setup the full findings are.',
  securityAccessUpgradeReEnablementsVariable:
    'How many access items you switched off are no longer shipped under that name and may be active again under a new one.',
  securityAccessUpgradeOrphansVariable:
    'How many access switch-offs name a permission set, position or sharing rule the installed packages no longer ship.',
  securityAccessUpgradeCollisionsVariable:
    'How many stored sharing rules hold the name of a sharing rule a package ships.',
  securityAccessUpgradeBrokenReferencesVariable:
    'How many permission sets or sharing rules written here name an object, field or capability the installed packages no longer have.',
  securityAccessUpgradeUncoveredDeniesVariable:
    'How many permission sets written here grant an object whose field a package-shipped set denies, with no entry for that field.',
  securityUpgradeImpactReEnablementsVariable:
    'How many flows, actions or webhooks you switched off are no longer shipped under that name and may be active again under a new one.',
  securityUpgradeImpactOrphansVariable:
    'How many flow, action or webhook switch-offs name an item the installed packages no longer ship.',
  securityUpgradeImpactSharedActionSwitchesVariable:
    'How many switched-off action names are used on more than one object, or on an object and by an action that belongs to no object, so one switch-off covers them all.',
  securityUpgradeImpactShadowedFlowsVariable:
    'How many stored flows hold the name of a flow a package ships, so the stored flow never runs.',
  securityUpgradeImpactWithheldWebhooksVariable:
    'How many stored webhooks hold the name of a webhook a package declares, so the declared webhook is withheld.',
  securityUpgradeImpactOverlayOrphansVariable:
    'How many customized views, dashboards, reports, translations or email templates are bound to a package that no longer ships the item.',
  securityUpgradeImpactFieldCollisionsVariable:
    'How many object fields are declared twice, so one declaration replaces the other.',
  securityUpgradeImpactRefusedObjectRowsVariable:
    'How many stored objects are bound to a package that does not own the object, so they are not served.',
  securityUpgradeImpactRelocatedNavContributionsVariable:
    'How many navigation entries name a group their app no longer has, so their items moved to the top level.',
  securityUpgradeImpactSettingOrphansVariable:
    'How many stored settings are no longer declared, so their value is never read.',
  securityUpgradeImpactBodyVariable:
    'One paragraph on what the upgrade changed, then each affected item with the step it suggests.',
  securityUpgradeImpactNoticeTitle: 'An upgrade changed what your customizations cover',
  securityUpgradeImpactNoticeBody:
    'A package upgrade renamed, removed or collided with items your customizations name. Nothing was changed. Review each item below and take the step it suggests:\n• {{findings}}',
  securityUpgradeImpactNoticeBodyNoAction:
    'A package upgrade removed items your customizations name. Nothing was changed, and nothing here needs your action:\n• {{findings}}',
  securityUpgradeImpactNoticeItemSeparator: '\n• ',
  securityUpgradeImpactKindFlow: 'Flow',
  securityUpgradeImpactKindAction: 'Action',
  securityUpgradeImpactKindWebhook: 'Webhook',
  securityUpgradeImpactKindView: 'View',
  securityUpgradeImpactKindDashboard: 'Dashboard',
  securityUpgradeImpactKindReport: 'Report',
  securityUpgradeImpactKindTranslation: 'Translation',
  securityUpgradeImpactKindEmailTemplate: 'Email template',
  securityUpgradeImpactItemReEnablement:
    "{{kind}} '{{name}}': you switched it off, and package {{package}} no longer ships that name but now ships {{candidates}}, which no switch covers; one of them may be the same item, active again under a new name. Review them and switch the renamed one off.",
  securityUpgradeImpactItemOrphanSwitchedOff:
    "{{kind}} '{{name}}': you switched it off, and no installed package ships it any more, so the switch covers nothing. If it was renamed, switch the new name off too; otherwise no action is needed.",
  securityUpgradeImpactItemOrphanNoEffect:
    "{{kind}} '{{name}}': its switch names an item no installed package ships any more and has no effect. No action is needed.",
  securityUpgradeImpactItemSharedActionSwitch:
    "Action '{{name}}': you switched it off, and it is now declared on several objects ({{objects}}), so the one switch turns it off on all of them. If only one was meant, switch it back on and ask the package publishers for distinct action names. Until the names differ, one of them cannot be switched off alone.",
  securityUpgradeImpactItemSharedActionSwitchNoObject:
    "Action '{{name}}': you switched it off, and the name is now used on {{objects}} and also by an action that belongs to no object, so the one switch turns all of them off. If only one was meant, switch it back on and ask the package publishers for distinct action names. Until the names differ, one of them cannot be switched off alone.",
  securityUpgradeImpactItemShadowedFlow:
    "Flow '{{name}}': a flow stored here has the name of a flow package {{package}} ships, so the packaged flow runs and the stored one never does. Save the stored flow under a new name, and switch the packaged one off if it must not run.",
  securityUpgradeImpactItemWithheldWebhook:
    "Webhook '{{name}}': a webhook stored here has the name of a webhook package {{package}} declares, so the stored one answers and the declared one never fires. Rename or delete the stored webhook to let the declared one answer.",
  securityUpgradeImpactItemWithheldWebhookDisabled:
    "Webhook '{{name}}': a webhook stored here has the name of a webhook package {{package}} declares. That package is disabled, so its webhook does not fire now; before you enable it, rename or delete the stored webhook if the declared one should answer.",
  securityUpgradeImpactItemOverlayOrphan:
    "{{kind}} '{{name}}': your customization is bound to package {{package}}, which no longer ships the item, so it is served as an item of its own. If the item was renamed, customize the new name and delete this one; if it was removed, delete it or keep it.",
  securityUpgradeImpactItemFieldCollision:
    "Field '{{field}}' of {{object}}: more than one package declares it ({{packages}}), and the last declaration replaces the others. If the extension's field was not meant to replace the other, rename it.",
  securityUpgradeImpactItemRefusedObjectRow:
    'Object {{object}}: your customization is bound to package {{package}}, but package {{owner}} owns the object, so your customization is not served. Move it into an object of its own name, or bind it to {{owner}}.',
  securityUpgradeImpactItemRelocatedNav:
    "App '{{app}}': its navigation group '{{group}}' no longer exists, so its items ({{items}}) moved to the app's top level. Point them at a group the app has.",
  securityUpgradeImpactItemSettingOrphan:
    "Setting '{{setting}}': it is no longer declared, so its stored value is never read and the default applies. If it was renamed, set the new setting to the value you meant; otherwise no action is needed.",
  securityUpgradeImpactItemMore:
    "{{count}} more item(s) are not listed here; the full list is in this notification's event under Setup › Notifications › Notification Events.",
  securityAccessUpgradeNoticeTitle: 'An upgrade changed what your access settings cover',
  securityAccessUpgradeNoticeBody:
    "A package upgrade renamed, removed or collided with a sharing rule, permission set, position or capability your access settings name. Nothing was changed. Review each item below and take the step it suggests:\n• {{findings}}\nThe full findings are in this notification's event under Setup › Notifications › Notification Events.",
  securityAccessUpgradeNoticeBodyNoAction:
    "A package upgrade removed access items your settings name. Nothing was changed, and nothing here needs your action:\n• {{findings}}\nThe full findings are in this notification's event under Setup › Notifications › Notification Events.",
  securityAccessAdjustmentNoticeTitle: 'Your access adjustments differ from the app',
  securityAccessAdjustmentNoticeBody:
    'Your access adjustments differ from what the app ships, and the app has not been upgraded since you made them. Nothing was changed. Review each item below and take the step it suggests:\n• {{findings}}\nThe full findings are in this notification\'s event under Setup › Notifications › Notification Events.',
  securityAccessAdjustmentNoticeBodyNoAction:
    'Your access adjustments differ from what the app ships, and the app has not been upgraded since you made them. Nothing was changed, and nothing here needs your action:\n• {{findings}}\nThe full findings are in this notification\'s event under Setup › Notifications › Notification Events.',
  securityAccessUpgradeAdjustmentNoticeBody:
    "The app was upgraded, and your access adjustments differ from what it ships now, or no longer apply. Nothing was changed. Review each item below and take the step it suggests:\n• {{findings}}\nThe full findings are in this notification's event under Setup › Notifications › Notification Events.",
  securityAccessUpgradeAdjustmentNoticeBodyNoAction:
    "The app was upgraded, and your access adjustments differ from what it ships now, or no longer apply. Nothing was changed, and nothing here needs your action:\n• {{findings}}\nThe full findings are in this notification's event under Setup › Notifications › Notification Events.",
  securityAccessUpgradeKindPermissionSet: 'Permission set',
  securityAccessUpgradeKindPosition: 'Position',
  securityAccessUpgradeKindSharingRule: 'Sharing rule',
  securityAccessUpgradeItemReEnablement:
    "{{kind}} '{{name}}': you switched it off, and package {{package}} no longer ships that name but now ships {{candidates}}, which no switch covers; one of them may be the same item, active again under a new name. Review them and switch the renamed one off.",
  securityAccessUpgradeItemOrphanSwitchedOff:
    "{{kind}} '{{name}}': you switched it off, and no installed package ships it any more, so the switch covers nothing. If it was renamed, switch the new name off too; otherwise no action is needed.",
  securityAccessUpgradeItemOrphanNoEffect:
    "{{kind}} '{{name}}': its switch names an item no installed package ships any more and has no effect. No action is needed.",
  securityAccessUpgradeItemCollision:
    "Sharing rule '{{name}}': a sharing rule stored here has the name of a sharing rule a package declares, so the stored rule answers and the declared one is not applied. Rename the stored rule, and switch the declared one off if it must not grant.",
  securityAccessUpgradeItemBrokenObjects:
    "{{kind}} '{{name}}': it names objects the installed packages no longer have ({{missing}}), so that part grants nothing. Edit it to name what the upgraded package ships, or remove those names.",
  securityAccessUpgradeItemBrokenFields:
    "{{kind}} '{{name}}': it names fields the installed packages no longer have ({{missing}}), so that part grants nothing. Edit it to name what the upgraded package ships, or remove those names.",
  securityAccessUpgradeItemBrokenCapabilities:
    "{{kind}} '{{name}}': it names capabilities the installed packages no longer have ({{missing}}), so that part grants nothing. Edit it to name what the upgraded package ships, or remove those names.",
  securityAccessUpgradeItemUncoveredReadDeny:
    "Permission set '{{name}}': it grants {{object}}, while set '{{managedSet}}' of package {{package}} hides its fields {{fields}}; this set has no entry for them, so they stay visible through it. If this set was copied from '{{managedSet}}', add entries that hide those fields.",
  securityAccessUpgradeItemUncoveredEditDeny:
    "Permission set '{{name}}': it grants editing {{object}}, while set '{{managedSet}}' of package {{package}} makes its fields {{fields}} read-only; this set has no entry for them, so they stay editable through it. If this set was copied from '{{managedSet}}', add entries that make those fields read-only.",
  securityAccessUpgradeItemMore: '{{count}} more item(s) are not listed here.',
  securityAccessUpgradeAgentCeilingClampsVariable:
    'How many permission sets a package ships carry permissions an AI service account never receives, while AI service accounts hold them.',
  securityAccessUpgradeItemAgentCeilingClamp:
    "Permission set '{{name}}' of package {{package}}: AI service accounts hold it ({{accounts}}), and it now carries {{items}}, which an AI service account never receives, so they get less than the set says. The upgrade was not refused. To let them read every record of an object, set that object's read scope to Entire organization for this set in Setup, and leave View All off.",
  securityAccessUpgradeKindObject: 'Object',
  securityAccessUpgradeItemAdjustmentTighteningLost:
    "{{kind}} '{{name}}': your adjustment of {{missing}} withheld access, and the new version of the app no longer ships {{missing}} under that name. If it was renamed, this tightening no longer takes effect in the new version: set it again in Setup.",
  securityAccessUpgradeItemAdjustmentTighteningLostRenamed:
    "{{kind}} '{{name}}': the app renamed {{missing}} to {{renamedTo}}, and your adjustment stays on the old name, so this tightening no longer takes effect in the new version. Set it again on {{renamedTo}} in Setup.",
  securityAccessUpgradeItemAdjustmentNotApplied:
    "Object {{name}}: the new version of the app no longer lets a default visibility setting apply to it, so your setting '{{value}}' no longer takes effect. Review the object's access in Setup.",
  securityAccessUpgradeItemAdjustmentWider:
    "{{kind}} '{{name}}', {{cell}}: the app's value is '{{appValue}}'; your setting '{{value}}' is still in force and is wider than the app's. Review it in Setup: adopt the app's value, or keep yours.",
  securityAccessUpgradeItemAdjustmentUnreadable:
    "{{kind}} '{{name}}': your adjustment cannot be applied ({{reason}}), so it grants nothing at all until you repair or delete the adjustment in Setup.",
  securityAccessUpgradeItemAdjustmentUnreadableObject:
    'Object {{name}}: your default visibility setting {{value}} is not a value it takes, so the object is served owner-only until you set it again in Setup.',
  securityAccessUpgradeItemAdjustmentNarrower:
    "{{kind}} '{{name}}', {{cell}}: the app's value is '{{appValue}}'; your setting '{{value}}' is still in force and is narrower than the app's. No action is needed; to take the app's value, adopt it in Setup.",
  securityAccessUpgradeItemAdjustmentEqual:
    "{{kind}} '{{name}}', {{cell}}: your setting '{{value}}' is now the same as the app's. It can be cleaned up in Setup; nothing changes if it stays.",
  securityAccessUpgradeItemAdjustmentOrphan:
    "{{kind}} '{{name}}': your adjustment of {{missing}} no longer has any effect, because the app no longer ships it. It can be cleaned up in Setup.",
  securityAccessUpgradeItemAdjustmentVendorAddedSet:
    "{{kind}} '{{name}}': the new version of the app adds the permission set {{set}} to it, and it is in force beside your adjustment. No action is needed.",
  securityAccessUpgradeAdjustmentAcknowledgeRequired:
    "This upgrade changes it compared with the installed version, so the upgrade needs your acknowledgement of it.",
  securityAccessUpgradeAdjustmentAcknowledgeUnchanged:
    "It is unchanged from the installed version, so it needs no acknowledgement.",
  securityPairInstallVersionGapNewer:
    "This customization was made on version {{madeOn}} of the app; version {{installed}} is installed here and does not have {{missing}}. Upgrade the app first, to {{madeOn}} or later.",
  securityPairInstallVersionGapMissing:
    "The app version installed here ({{installed}}) does not have {{missing}}, which this customization points at. Upgrade the app first, to a version that has it.",
} as const satisfies Messages;

/** One text id of the catalog. */
export type UpgradeReportTopicMessageId = keyof typeof enUpgradeReportTopicMessages;

/** A translated locale's record: every English id, and no other. */
type LocaleMessages = Record<UpgradeReportTopicMessageId, string>;

export const zhCNUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: '与已安装应用不一致的访问设置',
  securityAccessUpgradeTopicDescription: '启动时（无论是否刚升级），组织停用、克隆、自行编写或调整过的权限集、岗位或共享规则与已安装软件包提供的内容不再一致；系统会通知管理员。',
  securityUpgradeImpactTopicLabel: '受升级影响的自定义内容',
  securityUpgradeImpactTopicDescription:
    '升级后启动时，流程、操作或 Webhook 的开关、已存储的覆盖、对象扩展、导航条目或已存储的设置与已安装软件包提供的内容不再一致；系统会通知管理员。',
  securityUpgradeReportTitleVariable: '通知标题，说明升级改变了什么。',
  securityUpgradeReportBodyVariable: '一段说明升级改变了什么的文字，随后逐项列出受影响的内容及建议的处理步骤，并指出完整的发现在系统设置中的位置。',
  securityAccessUpgradeReEnablementsVariable: '你停用的访问项中，有多少已不再以原名称提供，可能以新名称重新生效。',
  securityAccessUpgradeOrphansVariable: '有多少访问停用记录指向已安装软件包不再提供的权限集、岗位或共享规则。',
  securityAccessUpgradeCollisionsVariable: '有多少已存储的共享规则与软件包提供的共享规则同名。',
  securityAccessUpgradeBrokenReferencesVariable: '在此编写的权限集或共享规则中，有多少引用了已安装软件包中已不存在的对象、字段或能力。',
  securityAccessUpgradeUncoveredDeniesVariable: '在此编写的权限集中，有多少授予了某个对象，而软件包提供的权限集拒绝了该对象的某个字段，且这些权限集没有该字段的条目。',
  securityUpgradeImpactReEnablementsVariable: '你停用的流程、操作或 Webhook 中，有多少已不再以原名称提供，可能以新名称重新生效。',
  securityUpgradeImpactOrphansVariable: '有多少流程、操作或 Webhook 的停用记录指向已安装软件包不再提供的项。',
  securityUpgradeImpactSharedActionSwitchesVariable: '有多少已停用的操作名称用于多个对象，或既用于对象又用于一个不属于任何对象的操作，因此一次停用会作用于所有这些操作。',
  securityUpgradeImpactShadowedFlowsVariable: '有多少已存储的流程与软件包提供的流程同名，因此已存储的流程永远不会运行。',
  securityUpgradeImpactWithheldWebhooksVariable: '有多少已存储的 Webhook 与软件包声明的 Webhook 同名，因此声明的 Webhook 被搁置。',
  securityUpgradeImpactOverlayOrphansVariable: '有多少自定义的视图、仪表板、报表、翻译或邮件模板绑定到不再提供该项的软件包。',
  securityUpgradeImpactFieldCollisionsVariable: '有多少对象字段被声明了两次，因此一个声明替换了另一个。',
  securityUpgradeImpactRefusedObjectRowsVariable: '有多少已存储的对象绑定到并不拥有该对象的软件包，因此不会被提供。',
  securityUpgradeImpactRelocatedNavContributionsVariable: '有多少导航条目指向其应用已不再包含的分组，因此其中的项被移到了顶层。',
  securityUpgradeImpactSettingOrphansVariable: '有多少已存储的设置不再被声明，因此其值永远不会被读取。',
  securityUpgradeImpactBodyVariable: '一段说明升级改变了什么的文字，随后逐项列出受影响的内容及建议的处理方法。',
  securityUpgradeImpactNoticeTitle: '升级改变了你的自定义内容所覆盖的范围',
  securityUpgradeImpactNoticeBody: '软件包升级重命名、移除了你的自定义内容所指向的项，或与其同名冲突。系统未做任何更改。请逐项查看下列内容，并按建议处理：\n• {{findings}}',
  securityUpgradeImpactNoticeBodyNoAction: '软件包升级移除了你的自定义内容所指向的项。系统未做任何更改，以下内容都无需你处理：\n• {{findings}}',
  securityUpgradeImpactNoticeItemSeparator: '\n• ',
  securityUpgradeImpactKindFlow: '流程',
  securityUpgradeImpactKindAction: '操作',
  securityUpgradeImpactKindWebhook: 'Webhook',
  securityUpgradeImpactKindView: '视图',
  securityUpgradeImpactKindDashboard: '仪表板',
  securityUpgradeImpactKindReport: '报表',
  securityUpgradeImpactKindTranslation: '翻译',
  securityUpgradeImpactKindEmailTemplate: '邮件模板',
  securityUpgradeImpactItemReEnablement:
    '{{kind}}「{{name}}」：你已停用它，而软件包 {{package}} 不再提供这个名称，改为提供 {{candidates}}，这些都没有停用记录；其中之一可能就是同一项，以新名称重新生效了。请逐一查看，并停用改名后的那一项。',
  securityUpgradeImpactItemOrphanSwitchedOff:
    '{{kind}}「{{name}}」：你已停用它，但已安装的软件包都不再提供它，因此这条停用记录不起作用。如果它被改名了，请把新名称也停用；否则无需处理。',
  securityUpgradeImpactItemOrphanNoEffect: '{{kind}}「{{name}}」：它的开关记录指向已安装软件包不再提供的项，已不起作用。无需处理。',
  securityUpgradeImpactItemSharedActionSwitch:
    '操作「{{name}}」：你已停用它，而它现在声明在多个对象上（{{objects}}），因此这一条停用记录会在所有这些对象上停用它。如果只想停用其中一个，请重新启用它，并请软件包发布方使用不同的操作名称。在名称区分开之前，无法单独停用其中一个。',
  securityUpgradeImpactItemSharedActionSwitchNoObject:
    '操作「{{name}}」：你已停用它，而这个名称现在用于对象（{{objects}}），同时也用于一个不属于任何对象的操作，因此这一条停用记录会把它们全部停用。如果只想停用其中一个，请重新启用它，并请软件包发布方使用不同的操作名称。在名称区分开之前，无法单独停用其中一个。',
  securityUpgradeImpactItemShadowedFlow:
    '流程「{{name}}」：此处存储的流程与软件包 {{package}} 提供的流程同名，因此运行的是软件包中的流程，存储的流程永远不会运行。请把存储的流程另存为新名称；如果软件包中的流程不应运行，请将其停用。',
  securityUpgradeImpactItemWithheldWebhook:
    'Webhook「{{name}}」：此处存储的 Webhook 与软件包 {{package}} 声明的 Webhook 同名，因此由存储的 Webhook 响应，声明的 Webhook 永远不会触发。请重命名或删除存储的 Webhook，让声明的 Webhook 生效。',
  securityUpgradeImpactItemWithheldWebhookDisabled:
    'Webhook「{{name}}」：此处存储的 Webhook 与软件包 {{package}} 声明的 Webhook 同名。该软件包已被禁用，因此其 Webhook 目前不会触发；启用该软件包之前，如果希望声明的 Webhook 生效，请先重命名或删除存储的 Webhook。',
  securityUpgradeImpactItemOverlayOrphan:
    '{{kind}}「{{name}}」：你的自定义绑定在软件包 {{package}} 上，而该软件包已不再提供此项，因此它作为一个独立的项提供。如果此项被改名了，请对新名称进行自定义并删除这一条；如果此项已被移除，可以删除或保留这一条。',
  securityUpgradeImpactItemFieldCollision:
    '{{object}}的字段「{{field}}」：有多个软件包声明了它（{{packages}}），最后一个声明会替换其他声明。如果扩展中的字段并非有意替换另一个，请将其重命名。',
  securityUpgradeImpactItemRefusedObjectRow:
    '对象{{object}}：你的自定义绑定在软件包 {{package}} 上，但该对象属于软件包 {{owner}}，因此你的自定义不会生效。请将其移到一个自有名称的对象中，或将其绑定到 {{owner}}。',
  securityUpgradeImpactItemRelocatedNav: '应用「{{app}}」：其导航分组「{{group}}」已不存在，因此其中的项（{{items}}）被移到了应用的顶层。请将它们指向该应用现有的分组。',
  securityUpgradeImpactItemSettingOrphan: '设置「{{setting}}」：它已不再被声明，因此存储的值永远不会被读取，系统使用默认值。如果它被改名了，请把新设置设为你想要的值；否则无需处理。',
  securityUpgradeImpactItemMore: '另有 {{count}} 项未在此列出；完整列表见“系统设置 › 消息通知 › 通知事件”中的这条通知事件。',
  securityAccessUpgradeNoticeTitle: '升级改变了你的访问设置所覆盖的范围',
  securityAccessUpgradeNoticeBody:
    '软件包升级重命名、移除了你的访问设置所指向的共享规则、权限集、岗位或能力，或与其同名冲突。系统未做任何更改。请逐项查看下列内容，并按建议处理：\n• {{findings}}\n完整的发现见“系统设置 › 消息通知 › 通知事件”中的这条通知事件。',
  securityAccessUpgradeNoticeBodyNoAction:
    '软件包升级移除了你的访问设置所指向的项。系统未做任何更改，以下内容都无需你处理：\n• {{findings}}\n完整的发现见“系统设置 › 消息通知 › 通知事件”中的这条通知事件。',
  securityAccessAdjustmentNoticeTitle: '你的访问调整与应用自带的设置不同',
  securityAccessAdjustmentNoticeBody:
    '你在系统设置中所做的访问调整与应用自带的设置不同，做出这些调整之后应用没有升级过。系统未做任何更改。请逐项查看下列内容，并按建议处理：\n• {{findings}}\n完整的发现见“系统设置 › 消息通知 › 通知事件”中的这条通知事件。',
  securityAccessAdjustmentNoticeBodyNoAction:
    '你在系统设置中所做的访问调整与应用自带的设置不同，做出这些调整之后应用没有升级过。系统未做任何更改，以下内容都无需你处理：\n• {{findings}}\n完整的发现见“系统设置 › 消息通知 › 通知事件”中的这条通知事件。',
  securityAccessUpgradeAdjustmentNoticeBody:
    '应用升级之后，你在系统设置中所做的访问调整与应用现在自带的设置不同，或已不再起作用。系统未做任何更改。请逐项查看下列内容，并按建议处理：\n• {{findings}}\n完整的发现见“系统设置 › 消息通知 › 通知事件”中的这条通知事件。',
  securityAccessUpgradeAdjustmentNoticeBodyNoAction:
    '应用升级之后，你在系统设置中所做的访问调整与应用现在自带的设置不同，或已不再起作用。系统未做任何更改，以下内容都无需你处理：\n• {{findings}}\n完整的发现见“系统设置 › 消息通知 › 通知事件”中的这条通知事件。',
  securityAccessUpgradeKindPermissionSet: '权限集',
  securityAccessUpgradeKindPosition: '岗位',
  securityAccessUpgradeKindSharingRule: '共享规则',
  securityAccessUpgradeItemReEnablement:
    '{{kind}}「{{name}}」：你已停用它，而软件包 {{package}} 不再提供这个名称，改为提供 {{candidates}}，这些都没有停用记录；其中之一可能就是同一项，以新名称重新生效了。请逐一查看，并停用改名后的那一项。',
  securityAccessUpgradeItemOrphanSwitchedOff:
    '{{kind}}「{{name}}」：你已停用它，但已安装的软件包都不再提供它，因此这条停用记录不起作用。如果它被改名了，请把新名称也停用；否则无需处理。',
  securityAccessUpgradeItemOrphanNoEffect: '{{kind}}「{{name}}」：它的开关记录指向已安装软件包不再提供的项，已不起作用。无需处理。',
  securityAccessUpgradeItemCollision:
    '共享规则「{{name}}」：此处存储的共享规则与某个软件包声明的共享规则同名，因此生效的是存储的规则，声明的规则不会应用。请重命名存储的规则；如果声明的规则不应授予访问权限，请将其停用。',
  securityAccessUpgradeItemBrokenObjects:
    '{{kind}}「{{name}}」：它引用了已安装软件包中已不存在的对象（{{missing}}），因此这部分不授予任何权限。请改为引用升级后软件包提供的内容，或删除这些名称。',
  securityAccessUpgradeItemBrokenFields:
    '{{kind}}「{{name}}」：它引用了已安装软件包中已不存在的字段（{{missing}}），因此这部分不授予任何权限。请改为引用升级后软件包提供的内容，或删除这些名称。',
  securityAccessUpgradeItemBrokenCapabilities:
    '{{kind}}「{{name}}」：它引用了已安装软件包中已不存在的能力（{{missing}}），因此这部分不授予任何权限。请改为引用升级后软件包提供的内容，或删除这些名称。',
  securityAccessUpgradeItemUncoveredReadDeny:
    '权限集「{{name}}」：它授予了{{object}}的访问权限，而软件包 {{package}} 的权限集「{{managedSet}}」隐藏了该对象的字段 {{fields}}；此权限集没有这些字段的条目，因此通过它仍能看到这些字段。如果此权限集是从「{{managedSet}}」复制而来，请添加隐藏这些字段的条目。',
  securityAccessUpgradeItemUncoveredEditDeny:
    '权限集「{{name}}」：它授予了{{object}}的编辑权限，而软件包 {{package}} 的权限集「{{managedSet}}」将该对象的字段 {{fields}} 设为只读；此权限集没有这些字段的条目，因此通过它仍能编辑这些字段。如果此权限集是从「{{managedSet}}」复制而来，请添加将这些字段设为只读的条目。',
  securityAccessUpgradeItemMore: '另有 {{count}} 项未在此列出。',
  securityAccessUpgradeAgentCeilingClampsVariable:
    '软件包提供的权限集中，有多少带有 AI 服务账号永远不会获得的权限，同时又被 AI 服务账号持有。',
  securityAccessUpgradeItemAgentCeilingClamp:
    '软件包 {{package}} 的权限集「{{name}}」：AI 服务账号持有它（{{accounts}}），而它现在带有 {{items}}，AI 服务账号永远不会获得这些权限，因此它们实际得到的比权限集写的少。升级没有被拒绝。若要让它们读取某个对象的全部记录，请在设置中把此权限集上该对象的读取范围设为「全组织」，并保持「查看全部」关闭。',
  securityAccessUpgradeKindObject: '对象',
  securityAccessUpgradeItemAdjustmentTighteningLost:
    '{{kind}}「{{name}}」：你对 {{missing}} 的调整是一处收紧，而应用的新版本已不再以这个名称提供 {{missing}}。如果它被改了名，这处收紧在新版本里不再生效，请在系统设置中重新设置。',
  securityAccessUpgradeItemAdjustmentTighteningLostRenamed:
    '{{kind}}「{{name}}」：应用把 {{missing}} 改名为 {{renamedTo}}，你的调整还留在旧名称上，这处收紧在新版本里不再生效。请在系统设置中对 {{renamedTo}} 重新设置。',
  securityAccessUpgradeItemAdjustmentNotApplied:
    '对象 {{name}}：应用的新版本不再允许为它调整默认可见范围，你的设置「{{value}}」已不再生效。请在系统设置中检查这个对象的访问设置。',
  securityAccessUpgradeItemAdjustmentWider:
    '{{kind}}「{{name}}」，{{cell}}：应用的值是「{{appValue}}」；你的设置「{{value}}」仍在生效，比应用的值更宽。请在系统设置中查看：采用应用的值，或保持你的设置。',
  securityAccessUpgradeItemAdjustmentUnreadable:
    '{{kind}}「{{name}}」：你的调整无法应用（{{reason}}），在你于系统设置中修复或删除这处调整之前，它不授予任何权限。',
  securityAccessUpgradeItemAdjustmentUnreadableObject:
    '对象 {{name}}：你的默认可见范围设置 {{value}} 不是它能取的值，在你于系统设置中重新设置之前，这个对象按「仅负责人」提供。',
  securityAccessUpgradeItemAdjustmentNarrower:
    '{{kind}}「{{name}}」，{{cell}}：应用的值是「{{appValue}}」；你的设置「{{value}}」仍在生效，比应用的值更窄。无需处理；如要采用应用的值，请在系统设置中采用。',
  securityAccessUpgradeItemAdjustmentEqual:
    '{{kind}}「{{name}}」，{{cell}}：你的设置「{{value}}」现在与应用的值相同。可以在系统设置中清理；保留也不会有任何变化。',
  securityAccessUpgradeItemAdjustmentOrphan:
    '{{kind}}「{{name}}」：你对 {{missing}} 的调整不再起作用，因为应用已不再提供它。可以在系统设置中清理。',
  securityAccessUpgradeItemAdjustmentVendorAddedSet:
    '{{kind}}「{{name}}」：新版本的应用为它添加了权限集 {{set}}，它与你的调整一同生效。无需处理。',
  securityAccessUpgradeAdjustmentAcknowledgeRequired:
    '与已安装的版本相比，本次升级改变了它，因此升级需要你的确认。',
  securityAccessUpgradeAdjustmentAcknowledgeUnchanged:
    '它与已安装的版本相比没有变化，因此无需确认。',
  securityPairInstallVersionGapNewer:
    '这份定制是在应用 {{madeOn}} 版本上做的；这里安装的是 {{installed}} 版本，没有 {{missing}}。请先把应用升级到 {{madeOn}} 或更高版本。',
  securityPairInstallVersionGapMissing:
    '这里安装的应用版本（{{installed}}）没有这份定制指向的 {{missing}}。请先把应用升级到包含它的版本。',
};

export const zhHantUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: '與已安裝應用程式不一致的存取設定',
  securityAccessUpgradeTopicDescription: '啟動時（無論是否剛升級），組織停用、複製、自行編寫或調整過的權限集、職位或共用規則與已安裝套件提供的內容不再一致；系統會通知管理員。',
  securityUpgradeImpactTopicLabel: '受升級影響的自訂內容',
  securityUpgradeImpactTopicDescription:
    '升級後啟動時，流程、動作或 Webhook 的開關、已儲存的覆寫、物件擴充、導覽項目或已儲存的設定與已安裝套件提供的內容不再一致；系統會通知管理員。',
  securityUpgradeReportTitleVariable: '通知標題，說明升級改變了什麼。',
  securityUpgradeReportBodyVariable: '一段說明升級改變了什麼的文字，接著逐項列出受影響的項目及建議的處理步驟，並指出完整的發現在系統設定中的位置。',
  securityAccessUpgradeReEnablementsVariable: '你停用的存取項目中，有多少已不再以原名稱提供，可能以新名稱重新生效。',
  securityAccessUpgradeOrphansVariable: '有多少存取停用記錄指向已安裝套件不再提供的權限集、職位或共用規則。',
  securityAccessUpgradeCollisionsVariable: '有多少已儲存的共用規則與套件提供的共用規則同名。',
  securityAccessUpgradeBrokenReferencesVariable: '在此編寫的權限集或共用規則中，有多少引用了已安裝套件中已不存在的物件、欄位或功能。',
  securityAccessUpgradeUncoveredDeniesVariable: '在此編寫的權限集中，有多少授予了某個物件，而套件提供的權限集拒絕了該物件的某個欄位，且這些權限集沒有該欄位的項目。',
  securityUpgradeImpactReEnablementsVariable: '你停用的流程、動作或 Webhook 中，有多少已不再以原名稱提供，可能以新名稱重新生效。',
  securityUpgradeImpactOrphansVariable: '有多少流程、動作或 Webhook 的停用記錄指向已安裝套件不再提供的項目。',
  securityUpgradeImpactSharedActionSwitchesVariable: '有多少已停用的動作名稱用於多個物件，或既用於物件又用於一個不屬於任何物件的動作，因此一次停用會作用於所有這些動作。',
  securityUpgradeImpactShadowedFlowsVariable: '有多少已儲存的流程與套件提供的流程同名，因此已儲存的流程永遠不會執行。',
  securityUpgradeImpactWithheldWebhooksVariable: '有多少已儲存的 Webhook 與套件宣告的 Webhook 同名，因此宣告的 Webhook 被擱置。',
  securityUpgradeImpactOverlayOrphansVariable: '有多少自訂的檢視、儀表板、報表、翻譯或郵件範本繫結到不再提供該項目的套件。',
  securityUpgradeImpactFieldCollisionsVariable: '有多少物件欄位被宣告了兩次，因此一個宣告取代了另一個。',
  securityUpgradeImpactRefusedObjectRowsVariable: '有多少已儲存的物件繫結到並不擁有該物件的套件，因此不會被提供。',
  securityUpgradeImpactRelocatedNavContributionsVariable: '有多少導覽項目指向其應用程式已不再包含的群組，因此其中的項目被移到了最上層。',
  securityUpgradeImpactSettingOrphansVariable: '有多少已儲存的設定不再被宣告，因此其值永遠不會被讀取。',
  securityUpgradeImpactBodyVariable: '一段說明升級改變了什麼的文字，隨後逐項列出受影響的內容及建議的處理方式。',
  securityUpgradeImpactNoticeTitle: '升級改變了你的自訂內容所涵蓋的範圍',
  securityUpgradeImpactNoticeBody: '套件升級重新命名、移除了你的自訂內容所指向的項目，或與其同名衝突。系統未做任何變更。請逐項檢視下列內容，並依建議處理：\n• {{findings}}',
  securityUpgradeImpactNoticeBodyNoAction: '套件升級移除了你的自訂內容所指向的項目。系統未做任何變更，以下內容都不需要你處理：\n• {{findings}}',
  securityUpgradeImpactNoticeItemSeparator: '\n• ',
  securityUpgradeImpactKindFlow: '流程',
  securityUpgradeImpactKindAction: '動作',
  securityUpgradeImpactKindWebhook: 'Webhook',
  securityUpgradeImpactKindView: '檢視',
  securityUpgradeImpactKindDashboard: '儀表板',
  securityUpgradeImpactKindReport: '報表',
  securityUpgradeImpactKindTranslation: '翻譯',
  securityUpgradeImpactKindEmailTemplate: '郵件範本',
  securityUpgradeImpactItemReEnablement:
    '{{kind}}「{{name}}」：你已停用它，而套件 {{package}} 不再提供這個名稱，改為提供 {{candidates}}，這些都沒有停用記錄；其中之一可能就是同一項目，以新名稱重新生效了。請逐一檢視，並停用改名後的那一項。',
  securityUpgradeImpactItemOrphanSwitchedOff:
    '{{kind}}「{{name}}」：你已停用它，但已安裝的套件都不再提供它，因此這筆停用記錄不起作用。如果它被改名了，請把新名稱也停用；否則不需處理。',
  securityUpgradeImpactItemOrphanNoEffect: '{{kind}}「{{name}}」：它的開關記錄指向已安裝套件不再提供的項目，已不起作用。不需處理。',
  securityUpgradeImpactItemSharedActionSwitch:
    '動作「{{name}}」：你已停用它，而它現在宣告在多個物件上（{{objects}}），因此這一筆停用記錄會在所有這些物件上停用它。如果只想停用其中一個，請重新啟用它，並請套件發布者使用不同的動作名稱。在名稱區分開之前，無法單獨停用其中一個。',
  securityUpgradeImpactItemSharedActionSwitchNoObject:
    '動作「{{name}}」：你已停用它，而這個名稱現在用於物件（{{objects}}），同時也用於一個不屬於任何物件的動作，因此這一筆停用記錄會把它們全部停用。如果只想停用其中一個，請重新啟用它，並請套件發布者使用不同的動作名稱。在名稱區分開之前，無法單獨停用其中一個。',
  securityUpgradeImpactItemShadowedFlow:
    '流程「{{name}}」：此處儲存的流程與套件 {{package}} 提供的流程同名，因此執行的是套件中的流程，儲存的流程永遠不會執行。請把儲存的流程另存為新名稱；如果套件中的流程不應執行，請將其停用。',
  securityUpgradeImpactItemWithheldWebhook:
    'Webhook「{{name}}」：此處儲存的 Webhook 與套件 {{package}} 宣告的 Webhook 同名，因此由儲存的 Webhook 回應，宣告的 Webhook 永遠不會觸發。請重新命名或刪除儲存的 Webhook，讓宣告的 Webhook 生效。',
  securityUpgradeImpactItemWithheldWebhookDisabled:
    'Webhook「{{name}}」：此處儲存的 Webhook 與套件 {{package}} 宣告的 Webhook 同名。該套件已停用，因此其 Webhook 目前不會觸發；啟用該套件之前，如果希望宣告的 Webhook 生效，請先重新命名或刪除儲存的 Webhook。',
  securityUpgradeImpactItemOverlayOrphan:
    '{{kind}}「{{name}}」：你的自訂綁定在套件 {{package}} 上，而該套件已不再提供此項目，因此它作為一個獨立的項目提供。如果此項目被改名了，請對新名稱進行自訂並刪除這一筆；如果此項目已被移除，可以刪除或保留這一筆。',
  securityUpgradeImpactItemFieldCollision:
    '{{object}}的欄位「{{field}}」：有多個套件宣告了它（{{packages}}），最後一個宣告會取代其他宣告。如果擴充中的欄位並非有意取代另一個，請將其重新命名。',
  securityUpgradeImpactItemRefusedObjectRow:
    '物件{{object}}：你的自訂綁定在套件 {{package}} 上，但該物件屬於套件 {{owner}}，因此你的自訂不會生效。請將其移到一個自有名稱的物件中，或將其綁定到 {{owner}}。',
  securityUpgradeImpactItemRelocatedNav:
    '應用程式「{{app}}」：其導覽群組「{{group}}」已不存在，因此其中的項目（{{items}}）被移到了應用程式的頂層。請將它們指向該應用程式現有的群組。',
  securityUpgradeImpactItemSettingOrphan: '設定「{{setting}}」：它已不再被宣告，因此儲存的值永遠不會被讀取，系統使用預設值。如果它被改名了，請把新設定設為你想要的值；否則不需處理。',
  securityUpgradeImpactItemMore: '另有 {{count}} 項未在此列出；完整清單見「系統設定 › 訊息通知 › 通知事件」中的這則通知事件。',
  securityAccessUpgradeNoticeTitle: '升級改變了你的存取設定所涵蓋的範圍',
  securityAccessUpgradeNoticeBody:
    '套件升級重新命名、移除了你的存取設定所指向的共用規則、權限集、職位或功能，或與其同名衝突。系統未做任何變更。請逐項檢視下列內容，並依建議處理：\n• {{findings}}\n完整的發現見「系統設定 › 訊息通知 › 通知事件」中的這則通知事件。',
  securityAccessUpgradeNoticeBodyNoAction:
    '套件升級移除了你的存取設定所指向的項目。系統未做任何變更，以下內容都不需要你處理：\n• {{findings}}\n完整的發現見「系統設定 › 訊息通知 › 通知事件」中的這則通知事件。',
  securityAccessAdjustmentNoticeTitle: '你的存取調整與應用程式內建的設定不同',
  securityAccessAdjustmentNoticeBody:
    '你在系統設定中所做的存取調整與應用程式內建的設定不同，做出這些調整之後應用程式沒有升級過。系統未做任何變更。請逐項檢視下列內容，並依建議處理：\n• {{findings}}\n完整的發現見「系統設定 › 訊息通知 › 通知事件」中的這則通知事件。',
  securityAccessAdjustmentNoticeBodyNoAction:
    '你在系統設定中所做的存取調整與應用程式內建的設定不同，做出這些調整之後應用程式沒有升級過。系統未做任何變更，以下內容都不需要你處理：\n• {{findings}}\n完整的發現見「系統設定 › 訊息通知 › 通知事件」中的這則通知事件。',
  securityAccessUpgradeAdjustmentNoticeBody:
    '應用程式升級之後，你在系統設定中所做的存取調整與應用程式現在內建的設定不同，或已不再起作用。系統未做任何變更。請逐項檢視下列內容，並依建議處理：\n• {{findings}}\n完整的發現見「系統設定 › 訊息通知 › 通知事件」中的這則通知事件。',
  securityAccessUpgradeAdjustmentNoticeBodyNoAction:
    '應用程式升級之後，你在系統設定中所做的存取調整與應用程式現在內建的設定不同，或已不再起作用。系統未做任何變更，以下內容都不需要你處理：\n• {{findings}}\n完整的發現見「系統設定 › 訊息通知 › 通知事件」中的這則通知事件。',
  securityAccessUpgradeKindPermissionSet: '權限集',
  securityAccessUpgradeKindPosition: '職位',
  securityAccessUpgradeKindSharingRule: '共用規則',
  securityAccessUpgradeItemReEnablement:
    '{{kind}}「{{name}}」：你已停用它，而套件 {{package}} 不再提供這個名稱，改為提供 {{candidates}}，這些都沒有停用記錄；其中之一可能就是同一項目，以新名稱重新生效了。請逐一檢視，並停用改名後的那一項。',
  securityAccessUpgradeItemOrphanSwitchedOff:
    '{{kind}}「{{name}}」：你已停用它，但已安裝的套件都不再提供它，因此這筆停用記錄不起作用。如果它被改名了，請把新名稱也停用；否則不需處理。',
  securityAccessUpgradeItemOrphanNoEffect: '{{kind}}「{{name}}」：它的開關記錄指向已安裝套件不再提供的項目，已不起作用。不需處理。',
  securityAccessUpgradeItemCollision:
    '共用規則「{{name}}」：此處儲存的共用規則與某個套件宣告的共用規則同名，因此生效的是儲存的規則，宣告的規則不會套用。請重新命名儲存的規則；如果宣告的規則不應授予存取權，請將其停用。',
  securityAccessUpgradeItemBrokenObjects:
    '{{kind}}「{{name}}」：它引用了已安裝套件中已不存在的物件（{{missing}}），因此這部分不授予任何權限。請改為引用升級後套件提供的內容，或刪除這些名稱。',
  securityAccessUpgradeItemBrokenFields:
    '{{kind}}「{{name}}」：它引用了已安裝套件中已不存在的欄位（{{missing}}），因此這部分不授予任何權限。請改為引用升級後套件提供的內容，或刪除這些名稱。',
  securityAccessUpgradeItemBrokenCapabilities:
    '{{kind}}「{{name}}」：它引用了已安裝套件中已不存在的功能（{{missing}}），因此這部分不授予任何權限。請改為引用升級後套件提供的內容，或刪除這些名稱。',
  securityAccessUpgradeItemUncoveredReadDeny:
    '權限集「{{name}}」：它授予了{{object}}的存取權，而套件 {{package}} 的權限集「{{managedSet}}」隱藏了該物件的欄位 {{fields}}；此權限集沒有這些欄位的項目，因此透過它仍能看到這些欄位。如果此權限集是從「{{managedSet}}」複製而來，請新增隱藏這些欄位的項目。',
  securityAccessUpgradeItemUncoveredEditDeny:
    '權限集「{{name}}」：它授予了{{object}}的編輯權，而套件 {{package}} 的權限集「{{managedSet}}」將該物件的欄位 {{fields}} 設為唯讀；此權限集沒有這些欄位的項目，因此透過它仍能編輯這些欄位。如果此權限集是從「{{managedSet}}」複製而來，請新增將這些欄位設為唯讀的項目。',
  securityAccessUpgradeItemMore: '另有 {{count}} 項未在此列出。',
  securityAccessUpgradeAgentCeilingClampsVariable:
    '套件提供的權限集中，有多少帶有 AI 服務帳號永遠不會獲得的權限，同時又被 AI 服務帳號持有。',
  securityAccessUpgradeItemAgentCeilingClamp:
    '套件 {{package}} 的權限集「{{name}}」：AI 服務帳號持有它（{{accounts}}），而它現在帶有 {{items}}，AI 服務帳號永遠不會獲得這些權限，因此它們實際得到的比權限集寫的少。升級沒有被拒絕。若要讓它們讀取某個物件的全部記錄，請在設定中把此權限集上該物件的讀取範圍設為「全組織」，並保持「檢視全部」關閉。',
  securityAccessUpgradeKindObject: '物件',
  securityAccessUpgradeItemAdjustmentTighteningLost:
    '{{kind}}「{{name}}」：你對 {{missing}} 的調整是一處收緊，而應用程式的新版本已不再以這個名稱提供 {{missing}}。如果它被改了名，這處收緊在新版本中不再生效，請在系統設定中重新設定。',
  securityAccessUpgradeItemAdjustmentTighteningLostRenamed:
    '{{kind}}「{{name}}」：應用程式把 {{missing}} 改名為 {{renamedTo}}，你的調整還留在舊名稱上，這處收緊在新版本中不再生效。請在系統設定中對 {{renamedTo}} 重新設定。',
  securityAccessUpgradeItemAdjustmentNotApplied:
    '物件 {{name}}：應用程式的新版本不再允許為它調整預設可見範圍，你的設定「{{value}}」已不再生效。請在系統設定中檢查這個物件的存取設定。',
  securityAccessUpgradeItemAdjustmentWider:
    '{{kind}}「{{name}}」，{{cell}}：應用程式的值是「{{appValue}}」；你的設定「{{value}}」仍在生效，比應用程式的值更寬。請在系統設定中檢視：採用應用程式的值，或保留你的設定。',
  securityAccessUpgradeItemAdjustmentUnreadable:
    '{{kind}}「{{name}}」：你的調整無法套用（{{reason}}），在你於系統設定中修復或刪除這處調整之前，它不授予任何權限。',
  securityAccessUpgradeItemAdjustmentUnreadableObject:
    '物件 {{name}}：你的預設可見範圍設定 {{value}} 不是它能取的值，在你於系統設定中重新設定之前，這個物件按「僅負責人」提供。',
  securityAccessUpgradeItemAdjustmentNarrower:
    '{{kind}}「{{name}}」，{{cell}}：應用程式的值是「{{appValue}}」；你的設定「{{value}}」仍在生效，比應用程式的值更窄。不需處理；如要採用應用程式的值，請在系統設定中採用。',
  securityAccessUpgradeItemAdjustmentEqual:
    '{{kind}}「{{name}}」，{{cell}}：你的設定「{{value}}」現在與應用程式的值相同。可以在系統設定中清理；保留也不會有任何變化。',
  securityAccessUpgradeItemAdjustmentOrphan:
    '{{kind}}「{{name}}」：你對 {{missing}} 的調整不再起作用，因為應用程式已不再提供它。可以在系統設定中清理。',
  securityAccessUpgradeItemAdjustmentVendorAddedSet:
    '{{kind}}「{{name}}」：新版本的應用程式為它新增了權限集 {{set}}，它與你的調整一同生效。不需處理。',
  securityAccessUpgradeAdjustmentAcknowledgeRequired:
    '與已安裝的版本相比，本次升級改變了它，因此升級需要你的確認。',
  securityAccessUpgradeAdjustmentAcknowledgeUnchanged:
    '它與已安裝的版本相比沒有變化，因此不需確認。',
  securityPairInstallVersionGapNewer:
    '這份自訂是在應用程式 {{madeOn}} 版本上做的；這裡安裝的是 {{installed}} 版本，沒有 {{missing}}。請先將應用程式升級到 {{madeOn}} 或更新的版本。',
  securityPairInstallVersionGapMissing:
    '這裡安裝的應用程式版本（{{installed}}）沒有這份自訂指向的 {{missing}}。請先將應用程式升級到包含它的版本。',
};

export const jaJPUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: 'インストール済みアプリと異なるアクセス設定',
  securityAccessUpgradeTopicDescription:
    '起動時に（アップグレードの有無にかかわらず）、組織が無効化、複製、作成、または調整した権限セット、ポジション、共有ルールが、インストール済みパッケージの提供内容と一致しなくなったとき、管理者に通知されます。',
  securityUpgradeImpactTopicLabel: 'アップグレードの影響を受けたカスタマイズ',
  securityUpgradeImpactTopicDescription:
    'アップグレード後の起動時に、フロー・アクション・Webhook のスイッチ、保存済みの上書き、オブジェクト拡張、ナビゲーション項目、保存済みの設定が、インストール済みパッケージの提供内容と一致しなくなったとき、管理者に通知されます。',
  securityUpgradeReportTitleVariable: 'アップグレードで何が変わったかを示す通知のタイトル。',
  securityUpgradeReportBodyVariable: 'アップグレードで何が変わったかを説明する段落。続いて影響を受けた各項目と推奨される対応を挙げ、すべての検出事項を確認できるセットアップ内の場所を示します。',
  securityAccessUpgradeReEnablementsVariable: '無効化したアクセス項目のうち、元の名前では提供されなくなり、新しい名前で再び有効になっている可能性があるものの数。',
  securityAccessUpgradeOrphansVariable: 'インストール済みパッケージが提供しなくなった権限セット、ポジション、共有ルールを指すアクセスの無効化の数。',
  securityAccessUpgradeCollisionsVariable: 'パッケージが提供する共有ルールと同じ名前を持つ保存済み共有ルールの数。',
  securityAccessUpgradeBrokenReferencesVariable: 'ここで作成した権限セットや共有ルールのうち、インストール済みパッケージにもう存在しないオブジェクト、項目、機能を指すものの数。',
  securityAccessUpgradeUncoveredDeniesVariable: 'ここで作成した権限セットのうち、パッケージ提供の権限セットが項目を拒否しているオブジェクトを付与し、その項目のエントリを持たないものの数。',
  securityUpgradeImpactReEnablementsVariable: '無効化したフロー、アクション、Webhook のうち、元の名前では提供されなくなり、新しい名前で再び有効になっている可能性があるものの数。',
  securityUpgradeImpactOrphansVariable: 'インストール済みパッケージが提供しなくなった項目を指す、フロー・アクション・Webhook の無効化の数。',
  securityUpgradeImpactSharedActionSwitchesVariable: '複数のオブジェクトで、またはオブジェクトとどのオブジェクトにも属さないアクションの両方で使われているため、1 つの無効化がそのすべてに及ぶ無効化済みアクション名の数。',
  securityUpgradeImpactShadowedFlowsVariable: 'パッケージが提供するフローと同じ名前を持つため実行されることのない保存済みフローの数。',
  securityUpgradeImpactWithheldWebhooksVariable: 'パッケージが宣言する Webhook と同じ名前を持つため、宣言された Webhook が保留される保存済み Webhook の数。',
  securityUpgradeImpactOverlayOrphansVariable: 'その項目を提供しなくなったパッケージに紐づく、カスタマイズ済みのビュー、ダッシュボード、レポート、翻訳、メールテンプレートの数。',
  securityUpgradeImpactFieldCollisionsVariable: '2 回宣言されているため、一方の宣言がもう一方を置き換えるオブジェクト項目の数。',
  securityUpgradeImpactRefusedObjectRowsVariable: 'そのオブジェクトを所有しないパッケージに紐づくため提供されない保存済みオブジェクトの数。',
  securityUpgradeImpactRelocatedNavContributionsVariable: 'アプリにもう存在しないグループを指すため、その項目が最上位に移動したナビゲーション項目の数。',
  securityUpgradeImpactSettingOrphansVariable: '宣言されなくなったため、値が読み取られることのない保存済み設定の数。',
  securityUpgradeImpactBodyVariable: 'アップグレードで何が変わったかを述べる段落と、それに続く影響を受けた項目ごとの推奨対応。',
  securityUpgradeImpactNoticeTitle: 'アップグレードによりカスタマイズの対象範囲が変わりました',
  securityUpgradeImpactNoticeBody:
    'パッケージのアップグレードで、カスタマイズが参照している項目の名前が変わった、削除された、または同名の項目と衝突しました。システムは何も変更していません。以下の各項目を確認し、推奨される対応を行ってください：\n• {{findings}}',
  securityUpgradeImpactNoticeBodyNoAction:
    'パッケージのアップグレードで、カスタマイズが参照している項目が削除されました。システムは何も変更しておらず、以下のいずれも対応は不要です：\n• {{findings}}',
  securityUpgradeImpactNoticeItemSeparator: '\n• ',
  securityUpgradeImpactKindFlow: 'フロー',
  securityUpgradeImpactKindAction: 'アクション',
  securityUpgradeImpactKindWebhook: 'Webhook',
  securityUpgradeImpactKindView: 'ビュー',
  securityUpgradeImpactKindDashboard: 'ダッシュボード',
  securityUpgradeImpactKindReport: 'レポート',
  securityUpgradeImpactKindTranslation: '翻訳',
  securityUpgradeImpactKindEmailTemplate: 'メールテンプレート',
  securityUpgradeImpactItemReEnablement:
    '{{kind}}「{{name}}」：あなたが無効にしたものですが、パッケージ {{package}} はその名前を提供しなくなり、代わりに無効化の記録がない {{candidates}} を提供しています。そのいずれかが同じ項目で、新しい名前で再び有効になっている可能性があります。確認して、名前が変わった項目を無効にしてください。',
  securityUpgradeImpactItemOrphanSwitchedOff:
    '{{kind}}「{{name}}」：あなたが無効にしたものですが、インストール済みのどのパッケージも提供しなくなったため、この無効化は何にも適用されません。名前が変わった場合は新しい名前も無効にしてください。そうでなければ対応は不要です。',
  securityUpgradeImpactItemOrphanNoEffect:
    '{{kind}}「{{name}}」：このスイッチは、インストール済みのどのパッケージも提供しなくなった項目を指しており、効果がありません。対応は不要です。',
  securityUpgradeImpactItemSharedActionSwitch:
    'アクション「{{name}}」：あなたが無効にしたものですが、現在は複数のオブジェクト（{{objects}}）で宣言されているため、この一つの無効化がそのすべてで無効にします。一つだけを無効にするつもりだった場合は、有効に戻し、パッケージの発行元に別々のアクション名を依頼してください。名前が別々になるまで、そのうちの一つだけを無効にすることはできません。',
  securityUpgradeImpactItemSharedActionSwitchNoObject:
    'アクション「{{name}}」：あなたが無効にしたものですが、現在この名前はオブジェクト（{{objects}}）に加えて、どのオブジェクトにも属さないアクションでも使われているため、この一つの無効化がそのすべてを無効にします。一つだけを無効にするつもりだった場合は、有効に戻し、パッケージの発行元に別々のアクション名を依頼してください。名前が別々になるまで、そのうちの一つだけを無効にすることはできません。',
  securityUpgradeImpactItemShadowedFlow:
    'フロー「{{name}}」：ここに保存されたフローがパッケージ {{package}} の提供するフローと同じ名前のため、パッケージのフローが実行され、保存されたフローは実行されません。保存されたフローを新しい名前で保存し、パッケージのフローを実行させたくない場合は無効にしてください。',
  securityUpgradeImpactItemWithheldWebhook:
    'Webhook「{{name}}」：ここに保存された Webhook がパッケージ {{package}} の宣言する Webhook と同じ名前のため、保存された方が応答し、宣言された方は発火しません。宣言された Webhook を使うには、保存された Webhook の名前を変更するか削除してください。',
  securityUpgradeImpactItemWithheldWebhookDisabled:
    'Webhook「{{name}}」：ここに保存された Webhook がパッケージ {{package}} の宣言する Webhook と同じ名前です。そのパッケージは無効になっているため、その Webhook は現在発火しません。パッケージを有効にする前に、宣言された方を使う場合は保存された Webhook の名前を変更するか削除してください。',
  securityUpgradeImpactItemOverlayOrphan:
    '{{kind}}「{{name}}」：あなたのカスタマイズはパッケージ {{package}} に紐付いていますが、そのパッケージはもうこの項目を提供していないため、独立した項目として提供されています。項目の名前が変わった場合は新しい名前をカスタマイズしてこちらを削除し、削除された場合はこちらを削除するかそのまま残してください。',
  securityUpgradeImpactItemFieldCollision:
    '{{object}} のフィールド「{{field}}」：複数のパッケージ（{{packages}}）が宣言しており、最後の宣言がほかを置き換えます。拡張のフィールドがもう一方を置き換える意図でなければ、名前を変更してください。',
  securityUpgradeImpactItemRefusedObjectRow:
    'オブジェクト {{object}}：あなたのカスタマイズはパッケージ {{package}} に紐付いていますが、このオブジェクトはパッケージ {{owner}} が所有しているため、カスタマイズは提供されません。独自の名前のオブジェクトに移すか、{{owner}} に紐付けてください。',
  securityUpgradeImpactItemRelocatedNav:
    'アプリ「{{app}}」：ナビゲーショングループ「{{group}}」がなくなったため、その項目（{{items}}）はアプリの最上位に移動しました。アプリにあるグループを指すようにしてください。',
  securityUpgradeImpactItemSettingOrphan:
    '設定「{{setting}}」：宣言されなくなったため、保存された値は読み取られず、既定値が使われます。名前が変わった場合は新しい設定に意図した値を設定してください。そうでなければ対応は不要です。',
  securityUpgradeImpactItemMore: 'ほかに {{count}} 件はここに表示していません。完全な一覧は「セットアップ › 通知 › 通知イベント」のこの通知のイベントにあります。',
  securityAccessUpgradeNoticeTitle: 'アップグレードによりアクセス設定の適用範囲が変わりました',
  securityAccessUpgradeNoticeBody:
    'パッケージのアップグレードで、アクセス設定が参照している共有ルール、権限セット、ポジション、または機能の名前が変わった、削除された、または同名の項目と衝突しました。システムは何も変更していません。以下の各項目を確認し、推奨される対応を行ってください：\n• {{findings}}\nすべての検出事項は「セットアップ › 通知 › 通知イベント」のこの通知のイベントにあります。',
  securityAccessUpgradeNoticeBodyNoAction:
    'パッケージのアップグレードで、設定が参照しているアクセス項目が削除されました。システムは何も変更しておらず、以下のいずれも対応は不要です：\n• {{findings}}\nすべての検出事項は「セットアップ › 通知 › 通知イベント」のこの通知のイベントにあります。',
  securityAccessAdjustmentNoticeTitle: 'アクセスの調整がアプリの設定と異なります',
  securityAccessAdjustmentNoticeBody:
    'セットアップで行ったアクセスの調整がアプリの設定と異なります。調整を行って以降、アプリはアップグレードされていません。システムは何も変更していません。以下の各項目を確認し、推奨される対応を行ってください：\n• {{findings}}\nすべての検出事項は「セットアップ › 通知 › 通知イベント」のこの通知のイベントにあります。',
  securityAccessAdjustmentNoticeBodyNoAction:
    'セットアップで行ったアクセスの調整がアプリの設定と異なります。調整を行って以降、アプリはアップグレードされていません。システムは何も変更しておらず、以下のいずれも対応は不要です：\n• {{findings}}\nすべての検出事項は「セットアップ › 通知 › 通知イベント」のこの通知のイベントにあります。',
  securityAccessUpgradeAdjustmentNoticeBody:
    'アプリがアップグレードされ、セットアップで行ったアクセスの調整が現在のアプリの設定と異なるか、適用されなくなりました。システムは何も変更していません。以下の各項目を確認し、推奨される対応を行ってください：\n• {{findings}}\nすべての検出事項は「セットアップ › 通知 › 通知イベント」のこの通知のイベントにあります。',
  securityAccessUpgradeAdjustmentNoticeBodyNoAction:
    'アプリがアップグレードされ、セットアップで行ったアクセスの調整が現在のアプリの設定と異なるか、適用されなくなりました。システムは何も変更しておらず、以下のいずれも対応は不要です：\n• {{findings}}\nすべての検出事項は「セットアップ › 通知 › 通知イベント」のこの通知のイベントにあります。',
  securityAccessUpgradeKindPermissionSet: '権限セット',
  securityAccessUpgradeKindPosition: 'ポジション',
  securityAccessUpgradeKindSharingRule: '共有ルール',
  securityAccessUpgradeItemReEnablement:
    '{{kind}}「{{name}}」：あなたが無効にしたものですが、パッケージ {{package}} はその名前を提供しなくなり、代わりに無効化の記録がない {{candidates}} を提供しています。そのいずれかが同じ項目で、新しい名前で再び有効になっている可能性があります。確認して、名前が変わった項目を無効にしてください。',
  securityAccessUpgradeItemOrphanSwitchedOff:
    '{{kind}}「{{name}}」：あなたが無効にしたものですが、インストール済みのどのパッケージも提供しなくなったため、この無効化は何にも適用されません。名前が変わった場合は新しい名前も無効にしてください。そうでなければ対応は不要です。',
  securityAccessUpgradeItemOrphanNoEffect:
    '{{kind}}「{{name}}」：このスイッチは、インストール済みのどのパッケージも提供しなくなった項目を指しており、効果がありません。対応は不要です。',
  securityAccessUpgradeItemCollision:
    '共有ルール「{{name}}」：ここに保存された共有ルールが、パッケージが宣言する共有ルールと同じ名前を持つため、保存されたルールが使われ、宣言されたルールは適用されません。保存されたルールの名前を変更し、宣言されたルールでアクセスを付与すべきでない場合は無効にしてください。',
  securityAccessUpgradeItemBrokenObjects:
    '{{kind}}「{{name}}」：インストール済みパッケージにもう存在しないオブジェクト（{{missing}}）を参照しているため、その部分は何も付与しません。アップグレード後のパッケージが提供するものを参照するよう編集するか、それらの名前を削除してください。',
  securityAccessUpgradeItemBrokenFields:
    '{{kind}}「{{name}}」：インストール済みパッケージにもう存在しない項目（{{missing}}）を参照しているため、その部分は何も付与しません。アップグレード後のパッケージが提供するものを参照するよう編集するか、それらの名前を削除してください。',
  securityAccessUpgradeItemBrokenCapabilities:
    '{{kind}}「{{name}}」：インストール済みパッケージにもう存在しない機能（{{missing}}）を参照しているため、その部分は何も付与しません。アップグレード後のパッケージが提供するものを参照するよう編集するか、それらの名前を削除してください。',
  securityAccessUpgradeItemUncoveredReadDeny:
    '権限セット「{{name}}」：{{object}} へのアクセスを付与していますが、パッケージ {{package}} の権限セット「{{managedSet}}」はその項目 {{fields}} を非表示にしています。この権限セットにはそれらの項目のエントリがないため、この権限セットを通じて表示されたままです。この権限セットを「{{managedSet}}」からコピーした場合は、それらの項目を非表示にするエントリを追加してください。',
  securityAccessUpgradeItemUncoveredEditDeny:
    '権限セット「{{name}}」：{{object}} の編集を付与していますが、パッケージ {{package}} の権限セット「{{managedSet}}」はその項目 {{fields}} を読み取り専用にしています。この権限セットにはそれらの項目のエントリがないため、この権限セットを通じて編集できるままです。この権限セットを「{{managedSet}}」からコピーした場合は、それらの項目を読み取り専用にするエントリを追加してください。',
  securityAccessUpgradeItemMore: 'ほかに {{count}} 件はここに表示していません。',
  securityAccessUpgradeAgentCeilingClampsVariable:
    'パッケージ提供の権限セットのうち、AI サービスアカウントが受け取らない権限を含み、かつ AI サービスアカウントが保持しているものの数。',
  securityAccessUpgradeItemAgentCeilingClamp:
    'パッケージ {{package}} の権限セット「{{name}}」：AI サービスアカウントが保持しています（{{accounts}}）。このセットには現在 {{items}} が含まれますが、AI サービスアカウントはこれらを受け取らないため、セットの記載より少ない権限しか与えられません。アップグレードは拒否されていません。オブジェクトのすべてのレコードを読ませるには、設定でこのセットの当該オブジェクトの読み取り範囲を「組織全体」にし、「すべて表示」はオフのままにしてください。',
  securityAccessUpgradeKindObject: 'オブジェクト',
  securityAccessUpgradeItemAdjustmentTighteningLost:
    '{{kind}}「{{name}}」：{{missing}} に対する調整はアクセスを制限するものでしたが、アプリの新しいバージョンはその名前で {{missing}} を提供しなくなりました。名前が変更された場合、この制限は新しいバージョンでは有効になりません。セットアップで設定し直してください。',
  securityAccessUpgradeItemAdjustmentTighteningLostRenamed:
    '{{kind}}「{{name}}」：アプリが {{missing}} の名前を {{renamedTo}} に変更し、調整は古い名前に残っているため、この制限は新しいバージョンでは有効になりません。セットアップで {{renamedTo}} に設定し直してください。',
  securityAccessUpgradeItemAdjustmentNotApplied:
    'オブジェクト {{name}}：アプリの新しいバージョンでは既定の公開範囲の調整が適用されなくなったため、設定「{{value}}」は有効になりません。セットアップでこのオブジェクトのアクセスを確認してください。',
  securityAccessUpgradeItemAdjustmentWider:
    '{{kind}}「{{name}}」、{{cell}}：アプリの値は「{{appValue}}」です。設定「{{value}}」は引き続き有効で、アプリの値より広くなっています。セットアップで確認し、アプリの値を採用するか、設定を維持してください。',
  securityAccessUpgradeItemAdjustmentUnreadable:
    '{{kind}}「{{name}}」：調整を適用できません（{{reason}}）。セットアップで調整を修復または削除するまで、何も付与されません。',
  securityAccessUpgradeItemAdjustmentUnreadableObject:
    'オブジェクト {{name}}：既定の公開範囲の設定 {{value}} は取り得る値ではないため、セットアップで設定し直すまで、このオブジェクトは所有者のみに提供されます。',
  securityAccessUpgradeItemAdjustmentNarrower:
    '{{kind}}「{{name}}」、{{cell}}：アプリの値は「{{appValue}}」です。設定「{{value}}」は引き続き有効で、アプリの値より狭くなっています。対応は不要です。アプリの値を使う場合は、セットアップで採用してください。',
  securityAccessUpgradeItemAdjustmentEqual:
    '{{kind}}「{{name}}」、{{cell}}：設定「{{value}}」はアプリの値と同じになりました。セットアップで整理できます。そのままでも何も変わりません。',
  securityAccessUpgradeItemAdjustmentOrphan:
    '{{kind}}「{{name}}」：アプリが {{missing}} を提供しなくなったため、{{missing}} に対する調整はもう効果がありません。セットアップで整理できます。',
  securityAccessUpgradeItemAdjustmentVendorAddedSet:
    '{{kind}}「{{name}}」：新しいバージョンのアプリがこれに権限セット {{set}} を追加しました。この権限セットはあなたの調整と並んで有効です。対応は不要です。',
  securityAccessUpgradeAdjustmentAcknowledgeRequired:
    'インストール済みのバージョンと比べてこのアップグレードで変わるため、アップグレードにはあなたの確認が必要です。',
  securityAccessUpgradeAdjustmentAcknowledgeUnchanged:
    'インストール済みのバージョンから変わっていないため、確認は不要です。',
  securityPairInstallVersionGapNewer:
    'このカスタマイズはアプリのバージョン {{madeOn}} で作成されました。ここにインストールされているのはバージョン {{installed}} で、{{missing}} がありません。先にアプリを {{madeOn}} 以降にアップグレードしてください。',
  securityPairInstallVersionGapMissing:
    'ここにインストールされているアプリのバージョン（{{installed}}）には、このカスタマイズが指す {{missing}} がありません。先にアプリをそれを含むバージョンにアップグレードしてください。',
};

export const esESUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: 'Opciones de acceso que difieren de las aplicaciones instaladas',
  securityAccessUpgradeTopicDescription:
    'Al iniciar, tras una actualización o no, un conjunto de permisos, puesto o regla de uso compartido que la organización desactivó, clonó, escribió o ajustó ya no coincide con lo que incluyen los paquetes instalados; se avisa a los administradores.',
  securityUpgradeImpactTopicLabel: 'Personalizaciones afectadas por una actualización',
  securityUpgradeImpactTopicDescription:
    'Al iniciar tras una actualización, un interruptor de flujo, acción o webhook, una anulación guardada, una extensión de objeto, una entrada de navegación o un ajuste guardado ya no coincide con lo que incluyen los paquetes instalados; se avisa a los administradores.',
  securityUpgradeReportTitleVariable: 'El título de la notificación, que indica qué cambió la actualización.',
  securityUpgradeReportBodyVariable:
    'Un párrafo sobre qué cambió la actualización, seguido de cada elemento afectado con el paso que se sugiere y de dónde están todos los hallazgos en Configuración.',
  securityAccessUpgradeReEnablementsVariable: 'Cuántos elementos de acceso que desactivó ya no se incluyen con ese nombre y pueden estar activos de nuevo con otro.',
  securityAccessUpgradeOrphansVariable: 'Cuántas desactivaciones de acceso nombran un conjunto de permisos, puesto o regla de uso compartido que los paquetes instalados ya no incluyen.',
  securityAccessUpgradeCollisionsVariable: 'Cuántas reglas de uso compartido guardadas tienen el nombre de una regla que incluye un paquete.',
  securityAccessUpgradeBrokenReferencesVariable: 'Cuántos conjuntos de permisos o reglas de uso compartido escritos aquí nombran un objeto, campo o capacidad que los paquetes instalados ya no tienen.',
  securityAccessUpgradeUncoveredDeniesVariable: 'Cuántos conjuntos de permisos escritos aquí conceden un objeto cuyo campo deniega un conjunto incluido en un paquete, sin una entrada para ese campo.',
  securityUpgradeImpactReEnablementsVariable: 'Cuántos flujos, acciones o webhooks que desactivó ya no se incluyen con ese nombre y pueden estar activos de nuevo con otro.',
  securityUpgradeImpactOrphansVariable: 'Cuántas desactivaciones de flujos, acciones o webhooks nombran un elemento que los paquetes instalados ya no incluyen.',
  securityUpgradeImpactSharedActionSwitchesVariable: 'Cuántos nombres de acciones desactivadas se usan en más de un objeto, o en un objeto y en una acción que no pertenece a ningún objeto, de modo que una sola desactivación las cubre todas.',
  securityUpgradeImpactShadowedFlowsVariable: 'Cuántos flujos guardados tienen el nombre de un flujo que incluye un paquete, de modo que el flujo guardado nunca se ejecuta.',
  securityUpgradeImpactWithheldWebhooksVariable: 'Cuántos webhooks guardados tienen el nombre de un webhook que declara un paquete, de modo que el webhook declarado queda retenido.',
  securityUpgradeImpactOverlayOrphansVariable: 'Cuántas vistas, paneles, informes, traducciones o plantillas de correo personalizados están vinculados a un paquete que ya no incluye el elemento.',
  securityUpgradeImpactFieldCollisionsVariable: 'Cuántos campos de objeto se declaran dos veces, de modo que una declaración reemplaza a la otra.',
  securityUpgradeImpactRefusedObjectRowsVariable: 'Cuántos objetos guardados están vinculados a un paquete que no es dueño del objeto, de modo que no se sirven.',
  securityUpgradeImpactRelocatedNavContributionsVariable: 'Cuántas entradas de navegación nombran un grupo que su aplicación ya no tiene, de modo que sus elementos pasaron al nivel superior.',
  securityUpgradeImpactSettingOrphansVariable: 'Cuántos ajustes guardados ya no están declarados, de modo que su valor nunca se lee.',
  securityUpgradeImpactBodyVariable:
    'Un párrafo sobre lo que cambió la actualización y, a continuación, cada elemento afectado con el paso que se sugiere.',
  securityUpgradeImpactNoticeTitle: 'Una actualización cambió lo que cubren sus personalizaciones',
  securityUpgradeImpactNoticeBody:
    'Una actualización de paquete renombró o eliminó elementos que nombran sus personalizaciones, o coincidió con sus nombres. No se cambió nada. Revise cada elemento a continuación y siga el paso que se sugiere:\n• {{findings}}',
  securityUpgradeImpactNoticeBodyNoAction:
    'Una actualización de paquete eliminó elementos que nombran sus personalizaciones. No se cambió nada y nada de esto requiere su intervención:\n• {{findings}}',
  securityUpgradeImpactNoticeItemSeparator: '\n• ',
  securityUpgradeImpactKindFlow: 'Flujo',
  securityUpgradeImpactKindAction: 'Acción',
  securityUpgradeImpactKindWebhook: 'Webhook',
  securityUpgradeImpactKindView: 'Vista',
  securityUpgradeImpactKindDashboard: 'Panel',
  securityUpgradeImpactKindReport: 'Informe',
  securityUpgradeImpactKindTranslation: 'Traducción',
  securityUpgradeImpactKindEmailTemplate: 'Plantilla de correo',
  securityUpgradeImpactItemReEnablement:
    "{{kind}} '{{name}}': usted lo desactivó, y el paquete {{package}} ya no incluye ese nombre pero ahora incluye {{candidates}}, que ninguna desactivación cubre; uno de ellos puede ser el mismo elemento, activo de nuevo con otro nombre. Revíselos y desactive el renombrado.",
  securityUpgradeImpactItemOrphanSwitchedOff:
    "{{kind}} '{{name}}': usted lo desactivó, y ningún paquete instalado lo incluye ya, así que la desactivación no cubre nada. Si se renombró, desactive también el nombre nuevo; si no, no hace falta hacer nada.",
  securityUpgradeImpactItemOrphanNoEffect:
    "{{kind}} '{{name}}': su interruptor nombra un elemento que ya no incluye ningún paquete instalado y no tiene efecto. No hace falta hacer nada.",
  securityUpgradeImpactItemSharedActionSwitch:
    "Acción '{{name}}': usted la desactivó, y ahora está declarada en varios objetos ({{objects}}), así que esa única desactivación la apaga en todos ellos. Si solo se refería a uno, vuelva a activarla y pida a los editores de los paquetes nombres de acción distintos. Mientras los nombres no sean distintos, no se puede desactivar solo una de ellas.",
  securityUpgradeImpactItemSharedActionSwitchNoObject:
    "Acción '{{name}}': usted la desactivó, y ahora ese nombre se usa en {{objects}} y también en una acción que no pertenece a ningún objeto, así que esa única desactivación las apaga todas. Si solo se refería a una, vuelva a activarla y pida a los editores de los paquetes nombres de acción distintos. Mientras los nombres no sean distintos, no se puede desactivar solo una de ellas.",
  securityUpgradeImpactItemShadowedFlow:
    "Flujo '{{name}}': un flujo guardado aquí tiene el nombre de un flujo que incluye el paquete {{package}}, así que se ejecuta el del paquete y el guardado nunca. Guarde el flujo con otro nombre y desactive el del paquete si no debe ejecutarse.",
  securityUpgradeImpactItemWithheldWebhook:
    "Webhook '{{name}}': un webhook guardado aquí tiene el nombre de un webhook que declara el paquete {{package}}, así que responde el guardado y el declarado nunca se dispara. Renombre o elimine el webhook guardado para que responda el declarado.",
  securityUpgradeImpactItemWithheldWebhookDisabled:
    "Webhook '{{name}}': un webhook guardado aquí tiene el nombre de un webhook que declara el paquete {{package}}. Ese paquete está deshabilitado, así que su webhook no se dispara ahora; antes de habilitarlo, renombre o elimine el webhook guardado si debe responder el declarado.",
  securityUpgradeImpactItemOverlayOrphan:
    "{{kind}} '{{name}}': su personalización está vinculada al paquete {{package}}, que ya no incluye el elemento, así que se sirve como un elemento propio. Si el elemento se renombró, personalice el nombre nuevo y elimine este; si se eliminó, elimínelo o consérvelo.",
  securityUpgradeImpactItemFieldCollision:
    "Campo '{{field}}' de {{object}}: lo declara más de un paquete ({{packages}}) y la última declaración reemplaza a las demás. Si el campo de la extensión no debía reemplazar al otro, renómbrelo.",
  securityUpgradeImpactItemRefusedObjectRow:
    'Objeto {{object}}: su personalización está vinculada al paquete {{package}}, pero el objeto pertenece al paquete {{owner}}, así que su personalización no se sirve. Muévala a un objeto con nombre propio o vincúlela a {{owner}}.',
  securityUpgradeImpactItemRelocatedNav:
    "Aplicación '{{app}}': su grupo de navegación '{{group}}' ya no existe, así que sus elementos ({{items}}) pasaron al nivel superior de la aplicación. Asígnelos a un grupo que la aplicación tenga.",
  securityUpgradeImpactItemSettingOrphan:
    "Configuración '{{setting}}': ya no está declarada, así que su valor guardado nunca se lee y se aplica el predeterminado. Si se renombró, dé a la nueva configuración el valor que quería; si no, no hace falta hacer nada.",
  securityUpgradeImpactItemMore:
    'Hay {{count}} elementos más que no se muestran aquí; la lista completa está en el evento de esta notificación, en Configuración › Notificaciones › Eventos de notificación.',
  securityAccessUpgradeNoticeTitle: 'Una actualización cambió lo que cubre su configuración de acceso',
  securityAccessUpgradeNoticeBody:
    'Una actualización de paquete renombró o eliminó una regla de uso compartido, un conjunto de permisos, un puesto o una capacidad que nombra su configuración de acceso, o coincidió con su nombre. No se cambió nada. Revise cada elemento a continuación y siga el paso que se sugiere:\n• {{findings}}\nTodos los hallazgos están en el evento de esta notificación, en Configuración › Notificaciones › Eventos de notificación.',
  securityAccessUpgradeNoticeBodyNoAction:
    'Una actualización de paquete eliminó elementos de acceso que nombra su configuración. No se cambió nada y nada de esto requiere su intervención:\n• {{findings}}\nTodos los hallazgos están en el evento de esta notificación, en Configuración › Notificaciones › Eventos de notificación.',
  securityAccessAdjustmentNoticeTitle: 'Sus ajustes de acceso difieren de la aplicación',
  securityAccessAdjustmentNoticeBody:
    'Sus ajustes de acceso difieren de lo que incluye la aplicación, y la aplicación no se ha actualizado desde que los hizo. No se cambió nada. Revise cada elemento a continuación y siga el paso que se sugiere:\n• {{findings}}\nTodos los hallazgos están en el evento de esta notificación, en Configuración › Notificaciones › Eventos de notificación.',
  securityAccessAdjustmentNoticeBodyNoAction:
    'Sus ajustes de acceso difieren de lo que incluye la aplicación, y la aplicación no se ha actualizado desde que los hizo. No se cambió nada y nada de esto requiere su intervención:\n• {{findings}}\nTodos los hallazgos están en el evento de esta notificación, en Configuración › Notificaciones › Eventos de notificación.',
  securityAccessUpgradeAdjustmentNoticeBody:
    'La aplicación se actualizó, y sus ajustes de acceso difieren de lo que incluye ahora o ya no se aplican. No se cambió nada. Revise cada elemento a continuación y siga el paso que se sugiere:\n• {{findings}}\nTodos los hallazgos están en el evento de esta notificación, en Configuración › Notificaciones › Eventos de notificación.',
  securityAccessUpgradeAdjustmentNoticeBodyNoAction:
    'La aplicación se actualizó, y sus ajustes de acceso difieren de lo que incluye ahora o ya no se aplican. No se cambió nada y nada de esto requiere su intervención:\n• {{findings}}\nTodos los hallazgos están en el evento de esta notificación, en Configuración › Notificaciones › Eventos de notificación.',
  securityAccessUpgradeKindPermissionSet: 'Conjunto de permisos',
  securityAccessUpgradeKindPosition: 'Puesto',
  securityAccessUpgradeKindSharingRule: 'Regla de uso compartido',
  securityAccessUpgradeItemReEnablement:
    "{{kind}} '{{name}}': usted desactivó este elemento, y el paquete {{package}} ya no incluye ese nombre pero ahora incluye {{candidates}}, que ninguna desactivación cubre; uno de ellos puede ser el mismo elemento, activo de nuevo con otro nombre. Revíselos y desactive el renombrado.",
  securityAccessUpgradeItemOrphanSwitchedOff:
    "{{kind}} '{{name}}': usted desactivó este elemento, y ningún paquete instalado lo incluye ya, así que la desactivación no cubre nada. Si se renombró, desactive también el nombre nuevo; si no, no hace falta hacer nada.",
  securityAccessUpgradeItemOrphanNoEffect:
    "{{kind}} '{{name}}': su interruptor nombra un elemento que ya no incluye ningún paquete instalado y no tiene efecto. No hace falta hacer nada.",
  securityAccessUpgradeItemCollision:
    "Regla de uso compartido '{{name}}': una regla guardada aquí tiene el nombre de una regla que declara un paquete, así que responde la regla guardada y la declarada no se aplica. Cambie el nombre de la regla guardada y desactive la declarada si no debe conceder acceso.",
  securityAccessUpgradeItemBrokenObjects:
    "{{kind}} '{{name}}': nombra objetos que los paquetes instalados ya no tienen ({{missing}}), así que esa parte no concede nada. Edítelo para que nombre lo que incluye el paquete actualizado, o quite esos nombres.",
  securityAccessUpgradeItemBrokenFields:
    "{{kind}} '{{name}}': nombra campos que los paquetes instalados ya no tienen ({{missing}}), así que esa parte no concede nada. Edítelo para que nombre lo que incluye el paquete actualizado, o quite esos nombres.",
  securityAccessUpgradeItemBrokenCapabilities:
    "{{kind}} '{{name}}': nombra capacidades que los paquetes instalados ya no tienen ({{missing}}), así que esa parte no concede nada. Edítelo para que nombre lo que incluye el paquete actualizado, o quite esos nombres.",
  securityAccessUpgradeItemUncoveredReadDeny:
    "Conjunto de permisos '{{name}}': concede {{object}}, mientras que el conjunto '{{managedSet}}' del paquete {{package}} oculta sus campos {{fields}}; este conjunto no tiene entradas para ellos, así que siguen visibles a través de él. Si este conjunto se copió de '{{managedSet}}', añada entradas que oculten esos campos.",
  securityAccessUpgradeItemUncoveredEditDeny:
    "Conjunto de permisos '{{name}}': concede la edición de {{object}}, mientras que el conjunto '{{managedSet}}' del paquete {{package}} deja sus campos {{fields}} como de solo lectura; este conjunto no tiene entradas para ellos, así que siguen editables a través de él. Si este conjunto se copió de '{{managedSet}}', añada entradas que dejen esos campos como de solo lectura.",
  securityAccessUpgradeItemMore: 'Hay {{count}} elementos más que no se muestran aquí.',
  securityAccessUpgradeAgentCeilingClampsVariable:
    'Cuántos conjuntos de permisos incluidos en un paquete llevan permisos que una cuenta de servicio de IA nunca recibe, mientras cuentas de servicio de IA los tienen.',
  securityAccessUpgradeItemAgentCeilingClamp:
    "Conjunto de permisos '{{name}}' del paquete {{package}}: lo tienen cuentas de servicio de IA ({{accounts}}) y ahora incluye {{items}}, que una cuenta de servicio de IA nunca recibe, así que obtienen menos de lo que dice el conjunto. La actualización no se rechazó. Para que lean todos los registros de un objeto, establezca en Configuración el alcance de lectura de ese objeto en Toda la organización para este conjunto y deje Ver todo desactivado.",
  securityAccessUpgradeKindObject: 'Objeto',
  securityAccessUpgradeItemAdjustmentTighteningLost:
    '{{kind}} «{{name}}»: su ajuste de {{missing}} restringía el acceso, y la nueva versión de la aplicación ya no incluye {{missing}} con ese nombre. Si se le cambió el nombre, esta restricción deja de aplicarse en la nueva versión: vuelva a configurarla en Configuración.',
  securityAccessUpgradeItemAdjustmentTighteningLostRenamed:
    '{{kind}} «{{name}}»: la aplicación cambió el nombre de {{missing}} a {{renamedTo}}, y su ajuste se queda en el nombre anterior, por lo que esta restricción deja de aplicarse en la nueva versión. Vuelva a configurarla en {{renamedTo}} en Configuración.',
  securityAccessUpgradeItemAdjustmentNotApplied:
    'Objeto {{name}}: la nueva versión de la aplicación ya no permite ajustar su visibilidad predeterminada, por lo que su configuración «{{value}}» deja de aplicarse. Revise el acceso del objeto en Configuración.',
  securityAccessUpgradeItemAdjustmentWider:
    '{{kind}} «{{name}}», {{cell}}: el valor de la aplicación es «{{appValue}}»; su configuración «{{value}}» sigue vigente y es más amplia que la de la aplicación. Revísela en Configuración: adopte el valor de la aplicación o mantenga el suyo.',
  securityAccessUpgradeItemAdjustmentUnreadable:
    '{{kind}} «{{name}}»: su ajuste no se puede aplicar ({{reason}}), por lo que no concede nada hasta que repare o elimine el ajuste en Configuración.',
  securityAccessUpgradeItemAdjustmentUnreadableObject:
    'Objeto {{name}}: su configuración de visibilidad predeterminada {{value}} no es un valor que admita, por lo que el objeto se sirve solo para el propietario hasta que la vuelva a configurar en Configuración.',
  securityAccessUpgradeItemAdjustmentNarrower:
    '{{kind}} «{{name}}», {{cell}}: el valor de la aplicación es «{{appValue}}»; su configuración «{{value}}» sigue vigente y es más restrictiva que la de la aplicación. No se requiere ninguna acción; para usar el valor de la aplicación, adóptelo en Configuración.',
  securityAccessUpgradeItemAdjustmentEqual:
    '{{kind}} «{{name}}», {{cell}}: su configuración «{{value}}» ahora es igual a la de la aplicación. Puede limpiarla en Configuración; si se queda, nada cambia.',
  securityAccessUpgradeItemAdjustmentOrphan:
    '{{kind}} «{{name}}»: su ajuste de {{missing}} ya no tiene ningún efecto, porque la aplicación ya no lo incluye. Puede limpiarlo en Configuración.',
  securityAccessUpgradeItemAdjustmentVendorAddedSet:
    '{{kind}} «{{name}}»: la nueva versión de la aplicación le añade el conjunto de permisos {{set}}, que está vigente junto con su ajuste. No se requiere ninguna acción.',
  securityAccessUpgradeAdjustmentAcknowledgeRequired:
    'Esta actualización lo cambia respecto de la versión instalada, por lo que la actualización necesita su confirmación.',
  securityAccessUpgradeAdjustmentAcknowledgeUnchanged:
    'No cambia respecto de la versión instalada, por lo que no necesita confirmación.',
  securityPairInstallVersionGapNewer:
    'Esta personalización se hizo en la versión {{madeOn}} de la aplicación; aquí está instalada la versión {{installed}}, que no tiene {{missing}}. Actualice primero la aplicación a {{madeOn}} o posterior.',
  securityPairInstallVersionGapMissing:
    'La versión de la aplicación instalada aquí ({{installed}}) no tiene {{missing}}, a lo que apunta esta personalización. Actualice primero la aplicación a una versión que lo tenga.',
};

export const frUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: 'Choix d’accès qui diffèrent des applications installées',
  securityAccessUpgradeTopicDescription:
    'Au démarrage, après une mise à niveau ou non, un ensemble d’autorisations, un poste ou une règle de partage que l’organisation a désactivé, cloné, rédigé ou ajusté ne correspond plus à ce que fournissent les packages installés ; les administrateurs sont prévenus.',
  securityUpgradeImpactTopicLabel: 'Personnalisations touchées par une mise à niveau',
  securityUpgradeImpactTopicDescription:
    'Au démarrage après une mise à niveau, un interrupteur de flux, d’action ou de webhook, une substitution enregistrée, une extension d’objet, une entrée de navigation ou un paramètre enregistré ne correspond plus à ce que fournissent les packages installés ; les administrateurs sont prévenus.',
  securityUpgradeReportTitleVariable: 'Le titre de la notification, qui indique ce que la mise à niveau a changé.',
  securityUpgradeReportBodyVariable:
    'Un paragraphe sur ce que la mise à niveau a changé, suivi de chaque élément touché avec l’étape suggérée, et de l’endroit de Configuration où figurent tous les constats.',
  securityAccessUpgradeReEnablementsVariable: 'Combien d’éléments d’accès que vous avez désactivés ne sont plus fournis sous ce nom et peuvent être de nouveau actifs sous un autre.',
  securityAccessUpgradeOrphansVariable: 'Combien de désactivations d’accès nomment un ensemble d’autorisations, un poste ou une règle de partage que les packages installés ne fournissent plus.',
  securityAccessUpgradeCollisionsVariable: 'Combien de règles de partage enregistrées portent le nom d’une règle de partage fournie par un package.',
  securityAccessUpgradeBrokenReferencesVariable: 'Combien d’ensembles d’autorisations ou de règles de partage rédigés ici nomment un objet, un champ ou une capacité que les packages installés n’ont plus.',
  securityAccessUpgradeUncoveredDeniesVariable: 'Combien d’ensembles d’autorisations rédigés ici accordent un objet dont un champ est refusé par un ensemble fourni par un package, sans entrée pour ce champ.',
  securityUpgradeImpactReEnablementsVariable: 'Combien de flux, d’actions ou de webhooks que vous avez désactivés ne sont plus fournis sous ce nom et peuvent être de nouveau actifs sous un autre.',
  securityUpgradeImpactOrphansVariable: 'Combien de désactivations de flux, d’actions ou de webhooks nomment un élément que les packages installés ne fournissent plus.',
  securityUpgradeImpactSharedActionSwitchesVariable: 'Combien de noms d’actions désactivées sont utilisés sur plusieurs objets, ou sur un objet et par une action qui n’appartient à aucun objet, de sorte qu’une seule désactivation les couvre toutes.',
  securityUpgradeImpactShadowedFlowsVariable: 'Combien de flux enregistrés portent le nom d’un flux fourni par un package, de sorte que le flux enregistré ne s’exécute jamais.',
  securityUpgradeImpactWithheldWebhooksVariable: 'Combien de webhooks enregistrés portent le nom d’un webhook déclaré par un package, de sorte que le webhook déclaré est retenu.',
  securityUpgradeImpactOverlayOrphansVariable: 'Combien de vues, tableaux de bord, rapports, traductions ou modèles d’e-mail personnalisés sont liés à un package qui ne fournit plus l’élément.',
  securityUpgradeImpactFieldCollisionsVariable: 'Combien de champs d’objet sont déclarés deux fois, de sorte qu’une déclaration remplace l’autre.',
  securityUpgradeImpactRefusedObjectRowsVariable: 'Combien d’objets enregistrés sont liés à un package qui ne possède pas l’objet, de sorte qu’ils ne sont pas servis.',
  securityUpgradeImpactRelocatedNavContributionsVariable: 'Combien d’entrées de navigation nomment un groupe que leur application n’a plus, de sorte que leurs éléments sont passés au premier niveau.',
  securityUpgradeImpactSettingOrphansVariable: 'Combien de paramètres enregistrés ne sont plus déclarés, de sorte que leur valeur n’est jamais lue.',
  securityUpgradeImpactBodyVariable:
    'Un paragraphe sur ce que la mise à niveau a changé, puis chaque élément concerné avec l’étape suggérée.',
  securityUpgradeImpactNoticeTitle: 'Une mise à niveau a changé ce que couvrent vos personnalisations',
  securityUpgradeImpactNoticeBody:
    'Une mise à niveau de package a renommé ou supprimé des éléments que vos personnalisations nomment, ou est entrée en collision avec eux. Rien n’a été modifié. Examinez chaque élément ci-dessous et suivez l’étape suggérée :\n• {{findings}}',
  securityUpgradeImpactNoticeBodyNoAction:
    'Une mise à niveau de package a supprimé des éléments que vos personnalisations nomment. Rien n’a été modifié, et rien ici ne demande d’action de votre part :\n• {{findings}}',
  securityUpgradeImpactNoticeItemSeparator: '\n• ',
  securityUpgradeImpactKindFlow: 'Flux',
  securityUpgradeImpactKindAction: 'Action',
  securityUpgradeImpactKindWebhook: 'Webhook',
  securityUpgradeImpactKindView: 'Vue',
  securityUpgradeImpactKindDashboard: 'Tableau de bord',
  securityUpgradeImpactKindReport: 'Rapport',
  securityUpgradeImpactKindTranslation: 'Traduction',
  securityUpgradeImpactKindEmailTemplate: 'Modèle d’e-mail',
  securityUpgradeImpactItemReEnablement:
    '{{kind}} « {{name}} » : vous l’avez désactivé, et le package {{package}} ne fournit plus ce nom mais fournit désormais {{candidates}}, qu’aucune désactivation ne couvre ; l’un d’eux peut être le même élément, de nouveau actif sous un autre nom. Examinez-les et désactivez celui qui a été renommé.',
  securityUpgradeImpactItemOrphanSwitchedOff:
    '{{kind}} « {{name}} » : vous l’avez désactivé, et aucun package installé ne le fournit plus, donc la désactivation ne couvre rien. S’il a été renommé, désactivez aussi le nouveau nom ; sinon, aucune action n’est nécessaire.',
  securityUpgradeImpactItemOrphanNoEffect:
    '{{kind}} « {{name}} » : son interrupteur nomme un élément qu’aucun package installé ne fournit plus et n’a aucun effet. Aucune action n’est nécessaire.',
  securityUpgradeImpactItemSharedActionSwitch:
    'Action « {{name}} » : vous l’avez désactivée, et elle est désormais déclarée sur plusieurs objets ({{objects}}), donc cette seule désactivation la coupe sur chacun d’eux. Si un seul était visé, réactivez-la et demandez aux éditeurs des packages des noms d’action distincts. Tant que les noms ne sont pas distincts, il est impossible d’en désactiver une seule.',
  securityUpgradeImpactItemSharedActionSwitchNoObject:
    'Action « {{name}} » : vous l’avez désactivée, et ce nom est désormais utilisé sur {{objects}} ainsi que par une action qui n’appartient à aucun objet, donc cette seule désactivation les coupe toutes. Si une seule était visée, réactivez-la et demandez aux éditeurs des packages des noms d’action distincts. Tant que les noms ne sont pas distincts, il est impossible d’en désactiver une seule.',
  securityUpgradeImpactItemShadowedFlow:
    'Flux « {{name}} » : un flux enregistré ici porte le nom d’un flux que fournit le package {{package}}, donc le flux du package s’exécute et celui enregistré jamais. Enregistrez votre flux sous un nouveau nom, et désactivez celui du package s’il ne doit pas s’exécuter.',
  securityUpgradeImpactItemWithheldWebhook:
    'Webhook « {{name}} » : un webhook enregistré ici porte le nom d’un webhook que déclare le package {{package}}, donc celui enregistré répond et celui déclaré ne se déclenche jamais. Renommez ou supprimez le webhook enregistré pour laisser répondre celui déclaré.',
  securityUpgradeImpactItemWithheldWebhookDisabled:
    'Webhook « {{name}} » : un webhook enregistré ici porte le nom d’un webhook que déclare le package {{package}}. Ce package est désactivé, donc son webhook ne se déclenche pas pour l’instant ; avant de l’activer, renommez ou supprimez le webhook enregistré si celui déclaré doit répondre.',
  securityUpgradeImpactItemOverlayOrphan:
    '{{kind}} « {{name}} » : votre personnalisation est liée au package {{package}}, qui ne fournit plus l’élément, donc elle est servie comme un élément à part entière. Si l’élément a été renommé, personnalisez le nouveau nom et supprimez celle-ci ; s’il a été supprimé, supprimez-la ou gardez-la.',
  securityUpgradeImpactItemFieldCollision:
    'Champ « {{field}} » de {{object}} : plusieurs packages le déclarent ({{packages}}), et la dernière déclaration remplace les autres. Si le champ de l’extension ne devait pas remplacer l’autre, renommez-le.',
  securityUpgradeImpactItemRefusedObjectRow:
    'Objet {{object}} : votre personnalisation est liée au package {{package}}, mais l’objet appartient au package {{owner}}, donc votre personnalisation n’est pas servie. Déplacez-la dans un objet portant son propre nom, ou liez-la à {{owner}}.',
  securityUpgradeImpactItemRelocatedNav:
    'Application « {{app}} » : son groupe de navigation « {{group}} » n’existe plus, donc ses éléments ({{items}}) ont été déplacés au premier niveau de l’application. Rattachez-les à un groupe que l’application possède.',
  securityUpgradeImpactItemSettingOrphan:
    'Paramètre « {{setting}} » : il n’est plus déclaré, donc sa valeur enregistrée n’est jamais lue et la valeur par défaut s’applique. S’il a été renommé, donnez au nouveau paramètre la valeur voulue ; sinon, aucune action n’est nécessaire.',
  securityUpgradeImpactItemMore:
    '{{count}} autre(s) élément(s) ne sont pas listés ici ; la liste complète figure dans l’événement de cette notification, sous Configuration › Notifications › Événements de notification.',
  securityAccessUpgradeNoticeTitle: 'Une mise à niveau a changé ce que couvrent vos paramètres d’accès',
  securityAccessUpgradeNoticeBody:
    'Une mise à niveau de package a renommé ou supprimé une règle de partage, un ensemble d’autorisations, un poste ou une capacité que vos paramètres d’accès nomment, ou est entrée en collision avec eux. Rien n’a été modifié. Examinez chaque élément ci-dessous et suivez l’étape suggérée :\n• {{findings}}\nTous les constats figurent dans l’événement de cette notification, sous Configuration › Notifications › Événements de notification.',
  securityAccessUpgradeNoticeBodyNoAction:
    'Une mise à niveau de package a supprimé des éléments d’accès que vos paramètres nomment. Rien n’a été modifié, et rien ici ne demande d’action de votre part :\n• {{findings}}\nTous les constats figurent dans l’événement de cette notification, sous Configuration › Notifications › Événements de notification.',
  securityAccessAdjustmentNoticeTitle: 'Vos ajustements d’accès diffèrent de l’application',
  securityAccessAdjustmentNoticeBody:
    'Vos ajustements d’accès diffèrent de ce que fournit l’application, et l’application n’a pas été mise à niveau depuis que vous les avez faits. Rien n’a été modifié. Examinez chaque élément ci-dessous et suivez l’étape suggérée :\n• {{findings}}\nTous les constats figurent dans l’événement de cette notification, sous Configuration › Notifications › Événements de notification.',
  securityAccessAdjustmentNoticeBodyNoAction:
    'Vos ajustements d’accès diffèrent de ce que fournit l’application, et l’application n’a pas été mise à niveau depuis que vous les avez faits. Rien n’a été modifié, et rien ici ne demande d’action de votre part :\n• {{findings}}\nTous les constats figurent dans l’événement de cette notification, sous Configuration › Notifications › Événements de notification.',
  securityAccessUpgradeAdjustmentNoticeBody:
    'L’application a été mise à niveau, et vos ajustements d’accès diffèrent de ce qu’elle fournit désormais, ou ne s’appliquent plus. Rien n’a été modifié. Examinez chaque élément ci-dessous et suivez l’étape suggérée :\n• {{findings}}\nTous les constats figurent dans l’événement de cette notification, sous Configuration › Notifications › Événements de notification.',
  securityAccessUpgradeAdjustmentNoticeBodyNoAction:
    'L’application a été mise à niveau, et vos ajustements d’accès diffèrent de ce qu’elle fournit désormais, ou ne s’appliquent plus. Rien n’a été modifié, et rien ici ne demande d’action de votre part :\n• {{findings}}\nTous les constats figurent dans l’événement de cette notification, sous Configuration › Notifications › Événements de notification.',
  securityAccessUpgradeKindPermissionSet: 'Ensemble d’autorisations',
  securityAccessUpgradeKindPosition: 'Poste',
  securityAccessUpgradeKindSharingRule: 'Règle de partage',
  securityAccessUpgradeItemReEnablement:
    '{{kind}} « {{name}} » : vous avez désactivé cet élément, et le package {{package}} ne fournit plus ce nom mais fournit désormais {{candidates}}, qu’aucune désactivation ne couvre ; l’un d’eux peut être le même élément, de nouveau actif sous un autre nom. Examinez-les et désactivez celui qui a été renommé.',
  securityAccessUpgradeItemOrphanSwitchedOff:
    '{{kind}} « {{name}} » : vous avez désactivé cet élément, et aucun package installé ne le fournit plus, donc la désactivation ne couvre rien. S’il a été renommé, désactivez aussi le nouveau nom ; sinon, aucune action n’est nécessaire.',
  securityAccessUpgradeItemOrphanNoEffect:
    '{{kind}} « {{name}} » : son interrupteur nomme un élément qu’aucun package installé ne fournit plus et n’a aucun effet. Aucune action n’est nécessaire.',
  securityAccessUpgradeItemCollision:
    'Règle de partage « {{name}} » : une règle enregistrée ici porte le nom d’une règle qu’un package déclare, donc la règle enregistrée répond et la règle déclarée n’est pas appliquée. Renommez la règle enregistrée, et désactivez la règle déclarée si elle ne doit pas accorder d’accès.',
  securityAccessUpgradeItemBrokenObjects:
    '{{kind}} « {{name}} » : cet élément nomme des objets que les packages installés n’ont plus ({{missing}}), donc cette partie n’accorde rien. Modifiez-le pour nommer ce que fournit le package mis à niveau, ou supprimez ces noms.',
  securityAccessUpgradeItemBrokenFields:
    '{{kind}} « {{name}} » : cet élément nomme des champs que les packages installés n’ont plus ({{missing}}), donc cette partie n’accorde rien. Modifiez-le pour nommer ce que fournit le package mis à niveau, ou supprimez ces noms.',
  securityAccessUpgradeItemBrokenCapabilities:
    '{{kind}} « {{name}} » : cet élément nomme des capacités que les packages installés n’ont plus ({{missing}}), donc cette partie n’accorde rien. Modifiez-le pour nommer ce que fournit le package mis à niveau, ou supprimez ces noms.',
  securityAccessUpgradeItemUncoveredReadDeny:
    'Ensemble d’autorisations « {{name}} » : il accorde {{object}}, alors que l’ensemble « {{managedSet}} » du package {{package}} masque ses champs {{fields}} ; cet ensemble n’a pas d’entrée pour eux, donc ils restent visibles à travers lui. Si cet ensemble a été copié de « {{managedSet}} », ajoutez des entrées qui masquent ces champs.',
  securityAccessUpgradeItemUncoveredEditDeny:
    'Ensemble d’autorisations « {{name}} » : il accorde la modification de {{object}}, alors que l’ensemble « {{managedSet}} » du package {{package}} met ses champs {{fields}} en lecture seule ; cet ensemble n’a pas d’entrée pour eux, donc ils restent modifiables à travers lui. Si cet ensemble a été copié de « {{managedSet}} », ajoutez des entrées qui mettent ces champs en lecture seule.',
  securityAccessUpgradeItemMore: '{{count}} autre(s) élément(s) ne sont pas listés ici.',
  securityAccessUpgradeAgentCeilingClampsVariable:
    'Combien d’ensembles d’autorisations fournis par un package portent des autorisations qu’un compte de service IA ne reçoit jamais, alors que des comptes de service IA les détiennent.',
  securityAccessUpgradeItemAgentCeilingClamp:
    "Ensemble d’autorisations '{{name}}' du package {{package}} : des comptes de service IA le détiennent ({{accounts}}), et il porte désormais {{items}}, qu’un compte de service IA ne reçoit jamais ; ils obtiennent donc moins que ce que dit l’ensemble. La mise à niveau n’a pas été refusée. Pour qu’ils lisent tous les enregistrements d’un objet, définissez dans Configuration la portée de lecture de cet objet sur Toute l’organisation pour cet ensemble, et laissez Tout afficher désactivé.",
  securityAccessUpgradeKindObject: 'Objet',
  securityAccessUpgradeItemAdjustmentTighteningLost:
    '{{kind}} « {{name}} » : votre ajustement de {{missing}} restreignait l’accès, et la nouvelle version de l’application ne fournit plus {{missing}} sous ce nom. S’il a été renommé, cette restriction ne s’applique plus dans la nouvelle version : définissez-la à nouveau dans Configuration.',
  securityAccessUpgradeItemAdjustmentTighteningLostRenamed:
    '{{kind}} « {{name}} » : l’application a renommé {{missing}} en {{renamedTo}}, et votre ajustement reste sur l’ancien nom, si bien que cette restriction ne s’applique plus dans la nouvelle version. Définissez-la à nouveau sur {{renamedTo}} dans Configuration.',
  securityAccessUpgradeItemAdjustmentNotApplied:
    'Objet {{name}} : la nouvelle version de l’application ne permet plus d’ajuster sa visibilité par défaut, si bien que votre paramètre « {{value}} » ne s’applique plus. Vérifiez l’accès à l’objet dans Configuration.',
  securityAccessUpgradeItemAdjustmentWider:
    '{{kind}} « {{name}} », {{cell}} : la valeur de l’application est « {{appValue}} » ; votre paramètre « {{value}} » reste en vigueur et est plus large que celui de l’application. Vérifiez-le dans Configuration : adoptez la valeur de l’application ou conservez la vôtre.',
  securityAccessUpgradeItemAdjustmentUnreadable:
    '{{kind}} « {{name}} » : votre ajustement ne peut pas être appliqué ({{reason}}), si bien qu’il n’accorde plus rien tant que vous ne l’avez pas réparé ou supprimé dans Configuration.',
  securityAccessUpgradeItemAdjustmentUnreadableObject:
    'Objet {{name}} : votre paramètre de visibilité par défaut {{value}} n’est pas une valeur qu’il accepte, si bien que l’objet est servi au seul propriétaire jusqu’à ce que vous le redéfinissiez dans Configuration.',
  securityAccessUpgradeItemAdjustmentNarrower:
    '{{kind}} « {{name}} », {{cell}} : la valeur de l’application est « {{appValue}} » ; votre paramètre « {{value}} » reste en vigueur et est plus restrictif que celui de l’application. Aucune action n’est requise ; pour prendre la valeur de l’application, adoptez-la dans Configuration.',
  securityAccessUpgradeItemAdjustmentEqual:
    '{{kind}} « {{name}} », {{cell}} : votre paramètre « {{value}} » est désormais identique à celui de l’application. Vous pouvez le nettoyer dans Configuration ; rien ne change s’il reste.',
  securityAccessUpgradeItemAdjustmentOrphan:
    '{{kind}} « {{name}} » : votre ajustement de {{missing}} n’a plus aucun effet, car l’application ne le fournit plus. Vous pouvez le nettoyer dans Configuration.',
  securityAccessUpgradeItemAdjustmentVendorAddedSet:
    '{{kind}} « {{name}} » : la nouvelle version de l’application y ajoute l’ensemble d’autorisations {{set}}, qui est en vigueur à côté de votre ajustement. Aucune action n’est requise.',
  securityAccessUpgradeAdjustmentAcknowledgeRequired:
    'Cette mise à niveau le modifie par rapport à la version installée ; elle nécessite donc votre confirmation.',
  securityAccessUpgradeAdjustmentAcknowledgeUnchanged:
    'Il est inchangé par rapport à la version installée ; il ne nécessite donc aucune confirmation.',
  securityPairInstallVersionGapNewer:
    'Cette personnalisation a été faite sur la version {{madeOn}} de l’application ; la version {{installed}} est installée ici et ne contient pas {{missing}}. Mettez d’abord l’application à niveau vers {{madeOn}} ou une version ultérieure.',
  securityPairInstallVersionGapMissing:
    'La version de l’application installée ici ({{installed}}) ne contient pas {{missing}}, que vise cette personnalisation. Mettez d’abord l’application à niveau vers une version qui le contient.',
};

export const ptBRUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: 'Escolhas de acesso que diferem dos aplicativos instalados',
  securityAccessUpgradeTopicDescription:
    'Na inicialização, após uma atualização ou não, um conjunto de permissões, cargo ou regra de compartilhamento que a organização desativou, clonou, escreveu ou ajustou não corresponde mais ao que os pacotes instalados fornecem; os administradores são avisados.',
  securityUpgradeImpactTopicLabel: 'Personalizações afetadas por uma atualização',
  securityUpgradeImpactTopicDescription:
    'Na inicialização após uma atualização, uma chave de fluxo, ação ou webhook, uma substituição salva, uma extensão de objeto, uma entrada de navegação ou uma configuração salva não corresponde mais ao que os pacotes instalados fornecem; os administradores são avisados.',
  securityUpgradeReportTitleVariable: 'O título da notificação, que diz o que a atualização mudou.',
  securityUpgradeReportBodyVariable:
    'Um parágrafo sobre o que a atualização mudou, seguido de cada item afetado com a etapa sugerida e de onde ficam todas as constatações em Configuração.',
  securityAccessUpgradeReEnablementsVariable: 'Quantos itens de acesso que você desativou não são mais fornecidos com esse nome e podem estar ativos de novo com outro.',
  securityAccessUpgradeOrphansVariable: 'Quantas desativações de acesso nomeiam um conjunto de permissões, cargo ou regra de compartilhamento que os pacotes instalados não fornecem mais.',
  securityAccessUpgradeCollisionsVariable: 'Quantas regras de compartilhamento salvas têm o nome de uma regra de compartilhamento fornecida por um pacote.',
  securityAccessUpgradeBrokenReferencesVariable: 'Quantos conjuntos de permissões ou regras de compartilhamento escritos aqui nomeiam um objeto, campo ou capacidade que os pacotes instalados não têm mais.',
  securityAccessUpgradeUncoveredDeniesVariable: 'Quantos conjuntos de permissões escritos aqui concedem um objeto cujo campo um conjunto fornecido por um pacote nega, sem uma entrada para esse campo.',
  securityUpgradeImpactReEnablementsVariable: 'Quantos fluxos, ações ou webhooks que você desativou não são mais fornecidos com esse nome e podem estar ativos de novo com outro.',
  securityUpgradeImpactOrphansVariable: 'Quantas desativações de fluxos, ações ou webhooks nomeiam um item que os pacotes instalados não fornecem mais.',
  securityUpgradeImpactSharedActionSwitchesVariable: 'Quantos nomes de ações desativadas são usados em mais de um objeto, ou em um objeto e por uma ação que não pertence a nenhum objeto, de modo que uma única desativação cobre todas elas.',
  securityUpgradeImpactShadowedFlowsVariable: 'Quantos fluxos salvos têm o nome de um fluxo fornecido por um pacote, de modo que o fluxo salvo nunca é executado.',
  securityUpgradeImpactWithheldWebhooksVariable: 'Quantos webhooks salvos têm o nome de um webhook declarado por um pacote, de modo que o webhook declarado fica retido.',
  securityUpgradeImpactOverlayOrphansVariable: 'Quantas visualizações, painéis, relatórios, traduções ou modelos de e-mail personalizados estão vinculados a um pacote que não fornece mais o item.',
  securityUpgradeImpactFieldCollisionsVariable: 'Quantos campos de objeto são declarados duas vezes, de modo que uma declaração substitui a outra.',
  securityUpgradeImpactRefusedObjectRowsVariable: 'Quantos objetos salvos estão vinculados a um pacote que não é dono do objeto, de modo que não são servidos.',
  securityUpgradeImpactRelocatedNavContributionsVariable: 'Quantas entradas de navegação nomeiam um grupo que seu aplicativo não tem mais, de modo que seus itens foram para o nível superior.',
  securityUpgradeImpactSettingOrphansVariable: 'Quantas configurações salvas não são mais declaradas, de modo que seu valor nunca é lido.',
  securityUpgradeImpactBodyVariable:
    'Um parágrafo sobre o que a atualização mudou e, em seguida, cada item afetado com a etapa sugerida.',
  securityUpgradeImpactNoticeTitle: 'Uma atualização mudou o que suas personalizações cobrem',
  securityUpgradeImpactNoticeBody:
    'Uma atualização de pacote renomeou ou removeu itens que suas personalizações nomeiam, ou colidiu com eles. Nada foi alterado. Revise cada item abaixo e siga a etapa sugerida:\n• {{findings}}',
  securityUpgradeImpactNoticeBodyNoAction:
    'Uma atualização de pacote removeu itens que suas personalizações nomeiam. Nada foi alterado, e nada aqui exige ação sua:\n• {{findings}}',
  securityUpgradeImpactNoticeItemSeparator: '\n• ',
  securityUpgradeImpactKindFlow: 'Fluxo',
  securityUpgradeImpactKindAction: 'Ação',
  securityUpgradeImpactKindWebhook: 'Webhook',
  securityUpgradeImpactKindView: 'Visualização',
  securityUpgradeImpactKindDashboard: 'Painel',
  securityUpgradeImpactKindReport: 'Relatório',
  securityUpgradeImpactKindTranslation: 'Tradução',
  securityUpgradeImpactKindEmailTemplate: 'Modelo de e-mail',
  securityUpgradeImpactItemReEnablement:
    '{{kind}} "{{name}}": você o desativou, e o pacote {{package}} não fornece mais esse nome, mas agora fornece {{candidates}}, que nenhuma desativação cobre; um deles pode ser o mesmo item, ativo de novo com outro nome. Revise-os e desative o renomeado.',
  securityUpgradeImpactItemOrphanSwitchedOff:
    '{{kind}} "{{name}}": você o desativou, e nenhum pacote instalado o fornece mais, então a desativação não cobre nada. Se ele foi renomeado, desative também o novo nome; caso contrário, nenhuma ação é necessária.',
  securityUpgradeImpactItemOrphanNoEffect:
    '{{kind}} "{{name}}": seu interruptor nomeia um item que nenhum pacote instalado fornece mais e não tem efeito. Nenhuma ação é necessária.',
  securityUpgradeImpactItemSharedActionSwitch:
    'Ação "{{name}}": você a desativou, e agora ela está declarada em vários objetos ({{objects}}), então essa única desativação a desliga em todos eles. Se só um era o alvo, reative-a e peça aos publicadores dos pacotes nomes de ação distintos. Enquanto os nomes não forem distintos, não é possível desativar apenas uma delas.',
  securityUpgradeImpactItemSharedActionSwitchNoObject:
    'Ação "{{name}}": você a desativou, e agora esse nome é usado em {{objects}} e também por uma ação que não pertence a nenhum objeto, então essa única desativação desliga todas elas. Se só uma era o alvo, reative-a e peça aos publicadores dos pacotes nomes de ação distintos. Enquanto os nomes não forem distintos, não é possível desativar apenas uma delas.',
  securityUpgradeImpactItemShadowedFlow:
    'Fluxo "{{name}}": um fluxo salvo aqui tem o nome de um fluxo que o pacote {{package}} fornece, então o fluxo do pacote é executado e o salvo nunca. Salve o fluxo com um novo nome e desative o do pacote se ele não deve ser executado.',
  securityUpgradeImpactItemWithheldWebhook:
    'Webhook "{{name}}": um webhook salvo aqui tem o nome de um webhook que o pacote {{package}} declara, então o salvo responde e o declarado nunca dispara. Renomeie ou exclua o webhook salvo para que o declarado responda.',
  securityUpgradeImpactItemWithheldWebhookDisabled:
    'Webhook "{{name}}": um webhook salvo aqui tem o nome de um webhook que o pacote {{package}} declara. Esse pacote está desabilitado, então o webhook dele não dispara agora; antes de habilitá-lo, renomeie ou exclua o webhook salvo se o declarado deve responder.',
  securityUpgradeImpactItemOverlayOrphan:
    '{{kind}} "{{name}}": sua personalização está vinculada ao pacote {{package}}, que não fornece mais o item, então ela é servida como um item próprio. Se o item foi renomeado, personalize o novo nome e exclua esta; se foi removido, exclua-a ou mantenha-a.',
  securityUpgradeImpactItemFieldCollision:
    'Campo "{{field}}" de {{object}}: mais de um pacote o declara ({{packages}}), e a última declaração substitui as outras. Se o campo da extensão não devia substituir o outro, renomeie-o.',
  securityUpgradeImpactItemRefusedObjectRow:
    'Objeto {{object}}: sua personalização está vinculada ao pacote {{package}}, mas o objeto pertence ao pacote {{owner}}, então sua personalização não é servida. Mova-a para um objeto com nome próprio ou vincule-a a {{owner}}.',
  securityUpgradeImpactItemRelocatedNav:
    'Aplicativo "{{app}}": o grupo de navegação "{{group}}" não existe mais, então os itens dele ({{items}}) foram movidos para o nível superior do aplicativo. Aponte-os para um grupo que o aplicativo tenha.',
  securityUpgradeImpactItemSettingOrphan:
    'Configuração "{{setting}}": ela não é mais declarada, então o valor salvo nunca é lido e o padrão se aplica. Se ela foi renomeada, defina na nova configuração o valor desejado; caso contrário, nenhuma ação é necessária.',
  securityUpgradeImpactItemMore:
    'Mais {{count}} item(ns) não estão listados aqui; a lista completa está no evento desta notificação, em Configuração › Notificações › Eventos de notificação.',
  securityAccessUpgradeNoticeTitle: 'Uma atualização mudou o que suas configurações de acesso cobrem',
  securityAccessUpgradeNoticeBody:
    'Uma atualização de pacote renomeou ou removeu uma regra de compartilhamento, um conjunto de permissões, um cargo ou uma capacidade que suas configurações de acesso nomeiam, ou colidiu com eles. Nada foi alterado. Revise cada item abaixo e siga a etapa sugerida:\n• {{findings}}\nTodas as constatações estão no evento desta notificação, em Configuração › Notificações › Eventos de notificação.',
  securityAccessUpgradeNoticeBodyNoAction:
    'Uma atualização de pacote removeu itens de acesso que suas configurações nomeiam. Nada foi alterado, e nada aqui exige ação sua:\n• {{findings}}\nTodas as constatações estão no evento desta notificação, em Configuração › Notificações › Eventos de notificação.',
  securityAccessAdjustmentNoticeTitle: 'Seus ajustes de acesso diferem do aplicativo',
  securityAccessAdjustmentNoticeBody:
    'Seus ajustes de acesso diferem do que o aplicativo fornece, e o aplicativo não foi atualizado desde que você os fez. Nada foi alterado. Revise cada item abaixo e siga a etapa sugerida:\n• {{findings}}\nTodas as constatações estão no evento desta notificação, em Configuração › Notificações › Eventos de notificação.',
  securityAccessAdjustmentNoticeBodyNoAction:
    'Seus ajustes de acesso diferem do que o aplicativo fornece, e o aplicativo não foi atualizado desde que você os fez. Nada foi alterado, e nada aqui exige ação sua:\n• {{findings}}\nTodas as constatações estão no evento desta notificação, em Configuração › Notificações › Eventos de notificação.',
  securityAccessUpgradeAdjustmentNoticeBody:
    'O aplicativo foi atualizado, e seus ajustes de acesso diferem do que ele fornece agora ou não se aplicam mais. Nada foi alterado. Revise cada item abaixo e siga a etapa sugerida:\n• {{findings}}\nTodas as constatações estão no evento desta notificação, em Configuração › Notificações › Eventos de notificação.',
  securityAccessUpgradeAdjustmentNoticeBodyNoAction:
    'O aplicativo foi atualizado, e seus ajustes de acesso diferem do que ele fornece agora ou não se aplicam mais. Nada foi alterado, e nada aqui exige ação sua:\n• {{findings}}\nTodas as constatações estão no evento desta notificação, em Configuração › Notificações › Eventos de notificação.',
  securityAccessUpgradeKindPermissionSet: 'Conjunto de permissões',
  securityAccessUpgradeKindPosition: 'Cargo',
  securityAccessUpgradeKindSharingRule: 'Regra de compartilhamento',
  securityAccessUpgradeItemReEnablement:
    '{{kind}} "{{name}}": você desativou este item, e o pacote {{package}} não fornece mais esse nome, mas agora fornece {{candidates}}, que nenhuma desativação cobre; um deles pode ser o mesmo item, ativo de novo com outro nome. Revise-os e desative o renomeado.',
  securityAccessUpgradeItemOrphanSwitchedOff:
    '{{kind}} "{{name}}": você desativou este item, e nenhum pacote instalado o fornece mais, então a desativação não cobre nada. Se ele foi renomeado, desative também o novo nome; caso contrário, nenhuma ação é necessária.',
  securityAccessUpgradeItemOrphanNoEffect:
    '{{kind}} "{{name}}": seu interruptor nomeia um item que nenhum pacote instalado fornece mais e não tem efeito. Nenhuma ação é necessária.',
  securityAccessUpgradeItemCollision:
    'Regra de compartilhamento "{{name}}": uma regra salva aqui tem o nome de uma regra que um pacote declara, então a regra salva responde e a declarada não é aplicada. Renomeie a regra salva e desative a declarada se ela não deve conceder acesso.',
  securityAccessUpgradeItemBrokenObjects:
    '{{kind}} "{{name}}": este item nomeia objetos que os pacotes instalados não têm mais ({{missing}}), então essa parte não concede nada. Edite-o para nomear o que o pacote atualizado fornece, ou remova esses nomes.',
  securityAccessUpgradeItemBrokenFields:
    '{{kind}} "{{name}}": este item nomeia campos que os pacotes instalados não têm mais ({{missing}}), então essa parte não concede nada. Edite-o para nomear o que o pacote atualizado fornece, ou remova esses nomes.',
  securityAccessUpgradeItemBrokenCapabilities:
    '{{kind}} "{{name}}": este item nomeia capacidades que os pacotes instalados não têm mais ({{missing}}), então essa parte não concede nada. Edite-o para nomear o que o pacote atualizado fornece, ou remova esses nomes.',
  securityAccessUpgradeItemUncoveredReadDeny:
    'Conjunto de permissões "{{name}}": ele concede {{object}}, enquanto o conjunto "{{managedSet}}" do pacote {{package}} oculta seus campos {{fields}}; este conjunto não tem entradas para eles, então eles continuam visíveis por meio dele. Se este conjunto foi copiado de "{{managedSet}}", adicione entradas que ocultem esses campos.',
  securityAccessUpgradeItemUncoveredEditDeny:
    'Conjunto de permissões "{{name}}": ele concede a edição de {{object}}, enquanto o conjunto "{{managedSet}}" do pacote {{package}} torna seus campos {{fields}} somente leitura; este conjunto não tem entradas para eles, então eles continuam editáveis por meio dele. Se este conjunto foi copiado de "{{managedSet}}", adicione entradas que tornem esses campos somente leitura.',
  securityAccessUpgradeItemMore: 'Mais {{count}} item(ns) não estão listados aqui.',
  securityAccessUpgradeAgentCeilingClampsVariable:
    'Quantos conjuntos de permissões fornecidos por um pacote trazem permissões que uma conta de serviço de IA nunca recebe, enquanto contas de serviço de IA os detêm.',
  securityAccessUpgradeItemAgentCeilingClamp:
    "Conjunto de permissões '{{name}}' do pacote {{package}}: contas de serviço de IA o detêm ({{accounts}}), e ele agora traz {{items}}, que uma conta de serviço de IA nunca recebe, então elas recebem menos do que o conjunto diz. A atualização não foi recusada. Para que leiam todos os registros de um objeto, defina em Configuração o escopo de leitura desse objeto como Toda a organização para este conjunto e deixe Ver tudo desativado.",
  securityAccessUpgradeKindObject: 'Objeto',
  securityAccessUpgradeItemAdjustmentTighteningLost:
    "{{kind}} '{{name}}': seu ajuste de {{missing}} restringia o acesso, e a nova versão do aplicativo não fornece mais {{missing}} com esse nome. Se ele foi renomeado, essa restrição deixa de valer na nova versão: defina-a novamente em Configuração.",
  securityAccessUpgradeItemAdjustmentTighteningLostRenamed:
    "{{kind}} '{{name}}': o aplicativo renomeou {{missing}} para {{renamedTo}}, e seu ajuste ficou no nome antigo, então essa restrição deixa de valer na nova versão. Defina-a novamente em {{renamedTo}} em Configuração.",
  securityAccessUpgradeItemAdjustmentNotApplied:
    "Objeto {{name}}: a nova versão do aplicativo não permite mais ajustar sua visibilidade padrão, então sua configuração '{{value}}' deixa de valer. Revise o acesso ao objeto em Configuração.",
  securityAccessUpgradeItemAdjustmentWider:
    "{{kind}} '{{name}}', {{cell}}: o valor do aplicativo é '{{appValue}}'; sua configuração '{{value}}' continua em vigor e é mais ampla que a do aplicativo. Revise-a em Configuração: adote o valor do aplicativo ou mantenha o seu.",
  securityAccessUpgradeItemAdjustmentUnreadable:
    "{{kind}} '{{name}}': seu ajuste não pode ser aplicado ({{reason}}), então não concede nada até que você repare ou exclua o ajuste em Configuração.",
  securityAccessUpgradeItemAdjustmentUnreadableObject:
    'Objeto {{name}}: sua configuração de visibilidade padrão {{value}} não é um valor que ele aceita, então o objeto é servido apenas ao proprietário até que você a defina novamente em Configuração.',
  securityAccessUpgradeItemAdjustmentNarrower:
    "{{kind}} '{{name}}', {{cell}}: o valor do aplicativo é '{{appValue}}'; sua configuração '{{value}}' continua em vigor e é mais restrita que a do aplicativo. Nenhuma ação é necessária; para usar o valor do aplicativo, adote-o em Configuração.",
  securityAccessUpgradeItemAdjustmentEqual:
    "{{kind}} '{{name}}', {{cell}}: sua configuração '{{value}}' agora é igual à do aplicativo. Ela pode ser limpa em Configuração; nada muda se ela ficar.",
  securityAccessUpgradeItemAdjustmentOrphan:
    "{{kind}} '{{name}}': seu ajuste de {{missing}} não tem mais nenhum efeito, porque o aplicativo não o fornece mais. Ele pode ser limpo em Configuração.",
  securityAccessUpgradeItemAdjustmentVendorAddedSet:
    "{{kind}} '{{name}}': a nova versão do aplicativo adiciona a ele o conjunto de permissões {{set}}, que está em vigor ao lado do seu ajuste. Nenhuma ação é necessária.",
  securityAccessUpgradeAdjustmentAcknowledgeRequired:
    "Esta atualização o altera em relação à versão instalada, por isso a atualização precisa da sua confirmação.",
  securityAccessUpgradeAdjustmentAcknowledgeUnchanged:
    "Ele não mudou em relação à versão instalada, por isso não precisa de confirmação.",
  securityPairInstallVersionGapNewer:
    'Esta personalização foi feita na versão {{madeOn}} do aplicativo; a versão {{installed}} está instalada aqui e não tem {{missing}}. Atualize primeiro o aplicativo para {{madeOn}} ou posterior.',
  securityPairInstallVersionGapMissing:
    'A versão do aplicativo instalada aqui ({{installed}}) não tem {{missing}}, para o qual esta personalização aponta. Atualize primeiro o aplicativo para uma versão que o tenha.',
};

export const deUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: 'Zugriffseinstellungen, die von den installierten Apps abweichen',
  securityAccessUpgradeTopicDescription:
    'Beim Start, ob nach einem Upgrade oder nicht, stimmt ein Berechtigungssatz, eine Position oder eine Freigaberegel, die die Organisation deaktiviert, geklont, selbst geschrieben oder angepasst hat, nicht mehr mit dem überein, was die installierten Pakete liefern; die Administratoren werden benachrichtigt.',
  securityUpgradeImpactTopicLabel: 'Von einem Upgrade betroffene Anpassungen',
  securityUpgradeImpactTopicDescription:
    'Beim Start nach einem Upgrade stimmt ein Schalter für einen Flow, eine Aktion oder einen Webhook, eine gespeicherte Überschreibung, eine Objekterweiterung, ein Navigationseintrag oder eine gespeicherte Einstellung nicht mehr mit dem überein, was die installierten Pakete liefern; die Administratoren werden benachrichtigt.',
  securityUpgradeReportTitleVariable: 'Der Titel der Benachrichtigung, der nennt, was das Upgrade geändert hat.',
  securityUpgradeReportBodyVariable:
    'Ein Absatz darüber, was das Upgrade geändert hat, gefolgt von jedem betroffenen Element mit dem vorgeschlagenen Schritt und davon, wo im Setup alle Befunde stehen.',
  securityAccessUpgradeReEnablementsVariable: 'Wie viele Zugriffselemente, die Sie deaktiviert haben, nicht mehr unter diesem Namen geliefert werden und unter einem neuen wieder aktiv sein können.',
  securityAccessUpgradeOrphansVariable: 'Wie viele Zugriffsdeaktivierungen einen Berechtigungssatz, eine Position oder eine Freigaberegel nennen, die die installierten Pakete nicht mehr liefern.',
  securityAccessUpgradeCollisionsVariable: 'Wie viele gespeicherte Freigaberegeln den Namen einer Freigaberegel tragen, die ein Paket liefert.',
  securityAccessUpgradeBrokenReferencesVariable: 'Wie viele hier geschriebene Berechtigungssätze oder Freigaberegeln ein Objekt, ein Feld oder eine Fähigkeit nennen, die die installierten Pakete nicht mehr haben.',
  securityAccessUpgradeUncoveredDeniesVariable: 'Wie viele hier geschriebene Berechtigungssätze ein Objekt gewähren, dessen Feld ein vom Paket gelieferter Satz verweigert, ohne Eintrag für dieses Feld.',
  securityUpgradeImpactReEnablementsVariable: 'Wie viele Flows, Aktionen oder Webhooks, die Sie deaktiviert haben, nicht mehr unter diesem Namen geliefert werden und unter einem neuen wieder aktiv sein können.',
  securityUpgradeImpactOrphansVariable: 'Wie viele Deaktivierungen von Flows, Aktionen oder Webhooks ein Element nennen, das die installierten Pakete nicht mehr liefern.',
  securityUpgradeImpactSharedActionSwitchesVariable: 'Wie viele deaktivierte Aktionsnamen auf mehr als einem Objekt oder auf einem Objekt und von einer Aktion, die zu keinem Objekt gehört, verwendet werden, sodass eine Deaktivierung sie alle betrifft.',
  securityUpgradeImpactShadowedFlowsVariable: 'Wie viele gespeicherte Flows den Namen eines Flows tragen, den ein Paket liefert, sodass der gespeicherte Flow nie ausgeführt wird.',
  securityUpgradeImpactWithheldWebhooksVariable: 'Wie viele gespeicherte Webhooks den Namen eines Webhooks tragen, den ein Paket deklariert, sodass der deklarierte Webhook zurückgehalten wird.',
  securityUpgradeImpactOverlayOrphansVariable: 'Wie viele angepasste Ansichten, Dashboards, Berichte, Übersetzungen oder E-Mail-Vorlagen an ein Paket gebunden sind, das das Element nicht mehr liefert.',
  securityUpgradeImpactFieldCollisionsVariable: 'Wie viele Objektfelder doppelt deklariert sind, sodass eine Deklaration die andere ersetzt.',
  securityUpgradeImpactRefusedObjectRowsVariable: 'Wie viele gespeicherte Objekte an ein Paket gebunden sind, dem das Objekt nicht gehört, sodass sie nicht ausgeliefert werden.',
  securityUpgradeImpactRelocatedNavContributionsVariable: 'Wie viele Navigationseinträge eine Gruppe nennen, die ihre App nicht mehr hat, sodass ihre Elemente auf die oberste Ebene verschoben wurden.',
  securityUpgradeImpactSettingOrphansVariable: 'Wie viele gespeicherte Einstellungen nicht mehr deklariert sind, sodass ihr Wert nie gelesen wird.',
  securityUpgradeImpactBodyVariable:
    'Ein Absatz darüber, was das Upgrade geändert hat, danach jedes betroffene Element mit dem vorgeschlagenen Schritt.',
  securityUpgradeImpactNoticeTitle: 'Ein Upgrade hat geändert, was Ihre Anpassungen abdecken',
  securityUpgradeImpactNoticeBody:
    'Ein Paket-Upgrade hat Elemente, die Ihre Anpassungen nennen, umbenannt, entfernt oder mit ihnen kollidiert. Es wurde nichts geändert. Prüfen Sie jedes Element unten und führen Sie den vorgeschlagenen Schritt aus:\n• {{findings}}',
  securityUpgradeImpactNoticeBodyNoAction:
    'Ein Paket-Upgrade hat Elemente entfernt, die Ihre Anpassungen nennen. Es wurde nichts geändert, und nichts davon erfordert eine Aktion von Ihnen:\n• {{findings}}',
  securityUpgradeImpactNoticeItemSeparator: '\n• ',
  securityUpgradeImpactKindFlow: 'Flow',
  securityUpgradeImpactKindAction: 'Aktion',
  securityUpgradeImpactKindWebhook: 'Webhook',
  securityUpgradeImpactKindView: 'Ansicht',
  securityUpgradeImpactKindDashboard: 'Dashboard',
  securityUpgradeImpactKindReport: 'Bericht',
  securityUpgradeImpactKindTranslation: 'Übersetzung',
  securityUpgradeImpactKindEmailTemplate: 'E-Mail-Vorlage',
  securityUpgradeImpactItemReEnablement:
    '{{kind}} „{{name}}“: Sie haben es ausgeschaltet, und das Paket {{package}} liefert diesen Namen nicht mehr, aber jetzt {{candidates}}, die kein Schalter abdeckt; eines davon kann dasselbe Element sein, unter neuem Namen wieder aktiv. Prüfen Sie sie und schalten Sie das umbenannte aus.',
  securityUpgradeImpactItemOrphanSwitchedOff:
    '{{kind}} „{{name}}“: Sie haben es ausgeschaltet, und kein installiertes Paket liefert es mehr, daher deckt der Schalter nichts ab. Wenn es umbenannt wurde, schalten Sie auch den neuen Namen aus; andernfalls ist keine Aktion nötig.',
  securityUpgradeImpactItemOrphanNoEffect:
    '{{kind}} „{{name}}“: Sein Schalter nennt ein Element, das kein installiertes Paket mehr liefert, und hat keine Wirkung. Keine Aktion nötig.',
  securityUpgradeImpactItemSharedActionSwitch:
    'Aktion „{{name}}“: Sie haben sie ausgeschaltet, und sie ist jetzt auf mehreren Objekten deklariert ({{objects}}), daher schaltet der eine Schalter sie auf allen aus. Wenn nur eines gemeint war, schalten Sie sie wieder ein und bitten Sie die Paketanbieter um eindeutige Aktionsnamen. Solange die Namen gleich sind, lässt sich keine davon einzeln ausschalten.',
  securityUpgradeImpactItemSharedActionSwitchNoObject:
    'Aktion „{{name}}“: Sie haben sie ausgeschaltet, und der Name wird jetzt auf {{objects}} und außerdem von einer Aktion verwendet, die zu keinem Objekt gehört, daher schaltet der eine Schalter sie alle aus. Wenn nur eine gemeint war, schalten Sie sie wieder ein und bitten Sie die Paketanbieter um eindeutige Aktionsnamen. Solange die Namen gleich sind, lässt sich keine davon einzeln ausschalten.',
  securityUpgradeImpactItemShadowedFlow:
    'Flow „{{name}}“: Ein hier gespeicherter Flow trägt den Namen eines Flows, den das Paket {{package}} liefert, daher läuft der Flow des Pakets und der gespeicherte nie. Speichern Sie den gespeicherten Flow unter neuem Namen und schalten Sie den des Pakets aus, wenn er nicht laufen soll.',
  securityUpgradeImpactItemWithheldWebhook:
    'Webhook „{{name}}“: Ein hier gespeicherter Webhook trägt den Namen eines Webhooks, den das Paket {{package}} deklariert, daher antwortet der gespeicherte und der deklarierte löst nie aus. Benennen Sie den gespeicherten Webhook um oder löschen Sie ihn, damit der deklarierte antwortet.',
  securityUpgradeImpactItemWithheldWebhookDisabled:
    'Webhook „{{name}}“: Ein hier gespeicherter Webhook trägt den Namen eines Webhooks, den das Paket {{package}} deklariert. Dieses Paket ist deaktiviert, daher löst sein Webhook derzeit nicht aus; bevor Sie es aktivieren, benennen Sie den gespeicherten Webhook um oder löschen Sie ihn, wenn der deklarierte antworten soll.',
  securityUpgradeImpactItemOverlayOrphan:
    '{{kind}} „{{name}}“: Ihre Anpassung ist an das Paket {{package}} gebunden, das das Element nicht mehr liefert, daher wird sie als eigenes Element bereitgestellt. Wenn das Element umbenannt wurde, passen Sie den neuen Namen an und löschen Sie diese; wenn es entfernt wurde, löschen oder behalten Sie sie.',
  securityUpgradeImpactItemFieldCollision:
    'Feld „{{field}}“ von {{object}}: Mehr als ein Paket deklariert es ({{packages}}), und die letzte Deklaration ersetzt die anderen. Wenn das Feld der Erweiterung das andere nicht ersetzen sollte, benennen Sie es um.',
  securityUpgradeImpactItemRefusedObjectRow:
    'Objekt {{object}}: Ihre Anpassung ist an das Paket {{package}} gebunden, aber das Objekt gehört dem Paket {{owner}}, daher wird Ihre Anpassung nicht bereitgestellt. Verschieben Sie sie in ein Objekt mit eigenem Namen oder binden Sie sie an {{owner}}.',
  securityUpgradeImpactItemRelocatedNav:
    'App „{{app}}“: Ihre Navigationsgruppe „{{group}}“ gibt es nicht mehr, daher wurden ihre Elemente ({{items}}) auf die oberste Ebene der App verschoben. Ordnen Sie sie einer Gruppe zu, die die App hat.',
  securityUpgradeImpactItemSettingOrphan:
    'Einstellung „{{setting}}“: Sie ist nicht mehr deklariert, daher wird ihr gespeicherter Wert nie gelesen und der Standardwert gilt. Wenn sie umbenannt wurde, setzen Sie die neue Einstellung auf den gewünschten Wert; andernfalls ist keine Aktion nötig.',
  securityUpgradeImpactItemMore:
    '{{count}} weitere Element(e) sind hier nicht aufgeführt; die vollständige Liste steht im Ereignis dieser Benachrichtigung unter Setup › Benachrichtigungen › Benachrichtigungsereignisse.',
  securityAccessUpgradeNoticeTitle: 'Ein Upgrade hat geändert, was Ihre Zugriffseinstellungen abdecken',
  securityAccessUpgradeNoticeBody:
    'Ein Paket-Upgrade hat eine Freigaberegel, einen Berechtigungssatz, eine Position oder eine Fähigkeit, die Ihre Zugriffseinstellungen nennen, umbenannt, entfernt oder ist mit ihr kollidiert. Es wurde nichts geändert. Prüfen Sie jedes Element unten und führen Sie den vorgeschlagenen Schritt aus:\n• {{findings}}\nAlle Befunde stehen im Ereignis dieser Benachrichtigung unter Setup › Benachrichtigungen › Benachrichtigungsereignisse.',
  securityAccessUpgradeNoticeBodyNoAction:
    'Ein Paket-Upgrade hat Zugriffselemente entfernt, die Ihre Einstellungen nennen. Es wurde nichts geändert, und nichts davon erfordert eine Aktion von Ihnen:\n• {{findings}}\nAlle Befunde stehen im Ereignis dieser Benachrichtigung unter Setup › Benachrichtigungen › Benachrichtigungsereignisse.',
  securityAccessAdjustmentNoticeTitle: 'Ihre Zugriffsanpassungen weichen von der App ab',
  securityAccessAdjustmentNoticeBody:
    'Ihre Zugriffsanpassungen weichen von dem ab, was die App mitliefert, und die App wurde seit Ihren Anpassungen nicht aktualisiert. Es wurde nichts geändert. Prüfen Sie jedes Element unten und führen Sie den vorgeschlagenen Schritt aus:\n• {{findings}}\nAlle Befunde stehen im Ereignis dieser Benachrichtigung unter Setup › Benachrichtigungen › Benachrichtigungsereignisse.',
  securityAccessAdjustmentNoticeBodyNoAction:
    'Ihre Zugriffsanpassungen weichen von dem ab, was die App mitliefert, und die App wurde seit Ihren Anpassungen nicht aktualisiert. Es wurde nichts geändert, und nichts davon erfordert eine Aktion von Ihnen:\n• {{findings}}\nAlle Befunde stehen im Ereignis dieser Benachrichtigung unter Setup › Benachrichtigungen › Benachrichtigungsereignisse.',
  securityAccessUpgradeAdjustmentNoticeBody:
    'Die App wurde aktualisiert, und Ihre Zugriffsanpassungen weichen von dem ab, was sie jetzt mitliefert, oder gelten nicht mehr. Es wurde nichts geändert. Prüfen Sie jedes Element unten und führen Sie den vorgeschlagenen Schritt aus:\n• {{findings}}\nAlle Befunde stehen im Ereignis dieser Benachrichtigung unter Setup › Benachrichtigungen › Benachrichtigungsereignisse.',
  securityAccessUpgradeAdjustmentNoticeBodyNoAction:
    'Die App wurde aktualisiert, und Ihre Zugriffsanpassungen weichen von dem ab, was sie jetzt mitliefert, oder gelten nicht mehr. Es wurde nichts geändert, und nichts davon erfordert eine Aktion von Ihnen:\n• {{findings}}\nAlle Befunde stehen im Ereignis dieser Benachrichtigung unter Setup › Benachrichtigungen › Benachrichtigungsereignisse.',
  securityAccessUpgradeKindPermissionSet: 'Berechtigungssatz',
  securityAccessUpgradeKindPosition: 'Position',
  securityAccessUpgradeKindSharingRule: 'Freigaberegel',
  securityAccessUpgradeItemReEnablement:
    '{{kind}} „{{name}}“: Sie haben dieses Element ausgeschaltet, und das Paket {{package}} liefert diesen Namen nicht mehr, aber jetzt {{candidates}}, die kein Schalter abdeckt; eines davon kann dasselbe Element sein, unter neuem Namen wieder aktiv. Prüfen Sie sie und schalten Sie das umbenannte aus.',
  securityAccessUpgradeItemOrphanSwitchedOff:
    '{{kind}} „{{name}}“: Sie haben dieses Element ausgeschaltet, und kein installiertes Paket liefert es mehr, daher deckt der Schalter nichts ab. Wenn es umbenannt wurde, schalten Sie auch den neuen Namen aus; andernfalls ist keine Aktion nötig.',
  securityAccessUpgradeItemOrphanNoEffect:
    '{{kind}} „{{name}}“: Der Schalter dieses Elements nennt ein Element, das kein installiertes Paket mehr liefert, und hat keine Wirkung. Keine Aktion nötig.',
  securityAccessUpgradeItemCollision:
    'Freigaberegel „{{name}}“: Eine hier gespeicherte Freigaberegel trägt den Namen einer Freigaberegel, die ein Paket deklariert, daher antwortet die gespeicherte Regel und die deklarierte wird nicht angewendet. Benennen Sie die gespeicherte Regel um, und schalten Sie die deklarierte aus, wenn sie keinen Zugriff gewähren soll.',
  securityAccessUpgradeItemBrokenObjects:
    '{{kind}} „{{name}}“: Dieses Element nennt Objekte, die die installierten Pakete nicht mehr haben ({{missing}}), daher gewährt dieser Teil nichts. Bearbeiten Sie es so, dass es nennt, was das aktualisierte Paket liefert, oder entfernen Sie diese Namen.',
  securityAccessUpgradeItemBrokenFields:
    '{{kind}} „{{name}}“: Dieses Element nennt Felder, die die installierten Pakete nicht mehr haben ({{missing}}), daher gewährt dieser Teil nichts. Bearbeiten Sie es so, dass es nennt, was das aktualisierte Paket liefert, oder entfernen Sie diese Namen.',
  securityAccessUpgradeItemBrokenCapabilities:
    '{{kind}} „{{name}}“: Dieses Element nennt Fähigkeiten, die die installierten Pakete nicht mehr haben ({{missing}}), daher gewährt dieser Teil nichts. Bearbeiten Sie es so, dass es nennt, was das aktualisierte Paket liefert, oder entfernen Sie diese Namen.',
  securityAccessUpgradeItemUncoveredReadDeny:
    'Berechtigungssatz „{{name}}“: Er gewährt {{object}}, während der Satz „{{managedSet}}“ des Pakets {{package}} dessen Felder {{fields}} ausblendet; dieser Satz hat keine Einträge für sie, daher bleiben sie über ihn sichtbar. Wenn dieser Satz aus „{{managedSet}}“ kopiert wurde, fügen Sie Einträge hinzu, die diese Felder ausblenden.',
  securityAccessUpgradeItemUncoveredEditDeny:
    'Berechtigungssatz „{{name}}“: Er gewährt das Bearbeiten von {{object}}, während der Satz „{{managedSet}}“ des Pakets {{package}} dessen Felder {{fields}} schreibgeschützt macht; dieser Satz hat keine Einträge für sie, daher bleiben sie über ihn bearbeitbar. Wenn dieser Satz aus „{{managedSet}}“ kopiert wurde, fügen Sie Einträge hinzu, die diese Felder schreibgeschützt machen.',
  securityAccessUpgradeItemMore: '{{count}} weitere Element(e) sind hier nicht aufgeführt.',
  securityAccessUpgradeAgentCeilingClampsVariable:
    'Wie viele von einem Paket gelieferte Berechtigungssätze Berechtigungen tragen, die ein KI-Dienstkonto nie erhält, während KI-Dienstkonten sie halten.',
  securityAccessUpgradeItemAgentCeilingClamp:
    "Berechtigungssatz '{{name}}' des Pakets {{package}}: KI-Dienstkonten halten ihn ({{accounts}}), und er trägt jetzt {{items}}, was ein KI-Dienstkonto nie erhält; sie bekommen also weniger, als der Satz sagt. Das Upgrade wurde nicht abgelehnt. Damit sie alle Datensätze eines Objekts lesen, setzen Sie in der Einrichtung den Lesebereich dieses Objekts für diesen Satz auf Gesamte Organisation und lassen Alle anzeigen aus.",
  securityAccessUpgradeKindObject: 'Objekt',
  securityAccessUpgradeItemAdjustmentTighteningLost:
    '{{kind}} „{{name}}“: Ihre Anpassung von {{missing}} hat den Zugriff eingeschränkt, und die neue Version der App liefert {{missing}} nicht mehr unter diesem Namen. Wurde es umbenannt, gilt diese Einschränkung in der neuen Version nicht mehr: Legen Sie sie im Setup erneut fest.',
  securityAccessUpgradeItemAdjustmentTighteningLostRenamed:
    '{{kind}} „{{name}}“: Die App hat {{missing}} in {{renamedTo}} umbenannt, und Ihre Anpassung bleibt beim alten Namen, sodass diese Einschränkung in der neuen Version nicht mehr gilt. Legen Sie sie im Setup für {{renamedTo}} erneut fest.',
  securityAccessUpgradeItemAdjustmentNotApplied:
    'Objekt {{name}}: Die neue Version der App lässt keine Anpassung seiner Standardsichtbarkeit mehr zu, daher gilt Ihre Einstellung „{{value}}“ nicht mehr. Prüfen Sie den Zugriff auf das Objekt im Setup.',
  securityAccessUpgradeItemAdjustmentWider:
    '{{kind}} „{{name}}“, {{cell}}: Der Wert der App ist „{{appValue}}“; Ihre Einstellung „{{value}}“ gilt weiterhin und ist weiter gefasst als die der App. Prüfen Sie sie im Setup: Übernehmen Sie den Wert der App oder behalten Sie Ihren.',
  securityAccessUpgradeItemAdjustmentUnreadable:
    '{{kind}} „{{name}}“: Ihre Anpassung kann nicht angewendet werden ({{reason}}), daher gewährt sie nichts mehr, bis Sie die Anpassung im Setup reparieren oder löschen.',
  securityAccessUpgradeItemAdjustmentUnreadableObject:
    'Objekt {{name}}: Ihre Einstellung der Standardsichtbarkeit {{value}} ist kein Wert, den es annimmt, daher wird das Objekt nur dem Eigentümer bereitgestellt, bis Sie sie im Setup erneut festlegen.',
  securityAccessUpgradeItemAdjustmentNarrower:
    '{{kind}} „{{name}}“, {{cell}}: Der Wert der App ist „{{appValue}}“; Ihre Einstellung „{{value}}“ gilt weiterhin und ist enger gefasst als die der App. Keine Aktion erforderlich; um den Wert der App zu verwenden, übernehmen Sie ihn im Setup.',
  securityAccessUpgradeItemAdjustmentEqual:
    '{{kind}} „{{name}}“, {{cell}}: Ihre Einstellung „{{value}}“ entspricht jetzt der der App. Sie können sie im Setup bereinigen; bleibt sie bestehen, ändert sich nichts.',
  securityAccessUpgradeItemAdjustmentOrphan:
    '{{kind}} „{{name}}“: Ihre Anpassung von {{missing}} hat keine Wirkung mehr, weil die App es nicht mehr liefert. Sie können sie im Setup bereinigen.',
  securityAccessUpgradeItemAdjustmentVendorAddedSet:
    '{{kind}} „{{name}}“: Die neue Version der App fügt ihr den Berechtigungssatz {{set}} hinzu; er gilt neben Ihrer Anpassung. Keine Aktion erforderlich.',
  securityAccessUpgradeAdjustmentAcknowledgeRequired:
    'Dieses Upgrade ändert sie gegenüber der installierten Version, daher benötigt das Upgrade Ihre Bestätigung.',
  securityAccessUpgradeAdjustmentAcknowledgeUnchanged:
    'Sie ist gegenüber der installierten Version unverändert und benötigt daher keine Bestätigung.',
  securityPairInstallVersionGapNewer:
    'Diese Anpassung wurde mit Version {{madeOn}} der App erstellt; hier ist Version {{installed}} installiert, der {{missing}} fehlt. Aktualisieren Sie zuerst die App auf {{madeOn}} oder neuer.',
  securityPairInstallVersionGapMissing:
    'Der hier installierten App-Version ({{installed}}) fehlt {{missing}}, worauf diese Anpassung verweist. Aktualisieren Sie zuerst die App auf eine Version, die es enthält.',
};

export const ruUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: 'Настройки доступа, расходящиеся с установленными приложениями',
  securityAccessUpgradeTopicDescription:
    'При запуске, после обновления или без него, набор разрешений, должность или правило общего доступа, которые организация отключила, клонировала, написала сама или настроила, больше не совпадает с тем, что поставляют установленные пакеты; администраторы получают уведомление.',
  securityUpgradeImpactTopicLabel: 'Настройки и доработки, затронутые обновлением',
  securityUpgradeImpactTopicDescription:
    'При запуске после обновления переключатель потока, действия или веб-хука, сохранённое переопределение, расширение объекта, пункт навигации или сохранённый параметр больше не совпадает с тем, что поставляют установленные пакеты; администраторы получают уведомление.',
  securityUpgradeReportTitleVariable: 'Заголовок уведомления, называющий, что изменило обновление.',
  securityUpgradeReportBodyVariable:
    'Абзац о том, что изменило обновление, затем каждый затронутый элемент с предлагаемым шагом и указание, где в настройке находятся все находки.',
  securityAccessUpgradeReEnablementsVariable: 'Сколько отключённых вами элементов доступа больше не поставляются под этим именем и могут снова действовать под новым.',
  securityAccessUpgradeOrphansVariable: 'Сколько отключений доступа указывают на набор разрешений, должность или правило общего доступа, которые установленные пакеты больше не поставляют.',
  securityAccessUpgradeCollisionsVariable: 'Сколько сохранённых правил общего доступа носят имя правила, которое поставляет пакет.',
  securityAccessUpgradeBrokenReferencesVariable: 'Сколько написанных здесь наборов разрешений или правил общего доступа указывают на объект, поле или возможность, которых в установленных пакетах больше нет.',
  securityAccessUpgradeUncoveredDeniesVariable: 'Сколько написанных здесь наборов разрешений дают доступ к объекту, поле которого запрещает поставляемый пакетом набор, без записи для этого поля.',
  securityUpgradeImpactReEnablementsVariable: 'Сколько отключённых вами потоков, действий или веб-хуков больше не поставляются под этим именем и могут снова действовать под новым.',
  securityUpgradeImpactOrphansVariable: 'Сколько отключений потоков, действий или веб-хуков указывают на элемент, который установленные пакеты больше не поставляют.',
  securityUpgradeImpactSharedActionSwitchesVariable: 'Сколько имён отключённых действий используются более чем на одном объекте либо на объекте и действием, которое не относится ни к одному объекту, так что одно отключение действует на все.',
  securityUpgradeImpactShadowedFlowsVariable: 'Сколько сохранённых потоков носят имя потока, который поставляет пакет, так что сохранённый поток никогда не запускается.',
  securityUpgradeImpactWithheldWebhooksVariable: 'Сколько сохранённых веб-хуков носят имя веб-хука, который объявляет пакет, так что объявленный веб-хук не действует.',
  securityUpgradeImpactOverlayOrphansVariable: 'Сколько настроенных представлений, панелей, отчётов, переводов или шаблонов писем привязаны к пакету, который больше не поставляет этот элемент.',
  securityUpgradeImpactFieldCollisionsVariable: 'Сколько полей объектов объявлены дважды, так что одно объявление заменяет другое.',
  securityUpgradeImpactRefusedObjectRowsVariable: 'Сколько сохранённых объектов привязаны к пакету, которому объект не принадлежит, так что они не используются.',
  securityUpgradeImpactRelocatedNavContributionsVariable: 'Сколько пунктов навигации указывают на группу, которой в их приложении больше нет, так что их элементы перенесены на верхний уровень.',
  securityUpgradeImpactSettingOrphansVariable: 'Сколько сохранённых параметров больше не объявлены, так что их значение никогда не читается.',
  securityUpgradeImpactBodyVariable:
    'Абзац о том, что изменило обновление, а затем каждый затронутый элемент с предлагаемым шагом.',
  securityUpgradeImpactNoticeTitle: 'Обновление изменило то, что охватывают ваши настройки',
  securityUpgradeImpactNoticeBody:
    'Обновление пакета переименовало или удалило элементы, на которые ссылаются ваши настройки, либо совпало с ними по имени. Ничего не изменено. Проверьте каждый элемент ниже и выполните предложенный шаг:\n• {{findings}}',
  securityUpgradeImpactNoticeBodyNoAction:
    'Обновление пакета удалило элементы, на которые ссылаются ваши настройки. Ничего не изменено, и ничто здесь не требует ваших действий:\n• {{findings}}',
  securityUpgradeImpactNoticeItemSeparator: '\n• ',
  securityUpgradeImpactKindFlow: 'Поток',
  securityUpgradeImpactKindAction: 'Действие',
  securityUpgradeImpactKindWebhook: 'Webhook',
  securityUpgradeImpactKindView: 'Представление',
  securityUpgradeImpactKindDashboard: 'Панель',
  securityUpgradeImpactKindReport: 'Отчёт',
  securityUpgradeImpactKindTranslation: 'Перевод',
  securityUpgradeImpactKindEmailTemplate: 'Шаблон письма',
  securityUpgradeImpactItemReEnablement:
    '{{kind}} «{{name}}»: вы его отключили, а пакет {{package}} больше не поставляет это имя, но теперь поставляет {{candidates}}, которые не охвачены отключением; один из них может быть тем же элементом, снова активным под новым именем. Проверьте их и отключите переименованный.',
  securityUpgradeImpactItemOrphanSwitchedOff:
    '{{kind}} «{{name}}»: вы его отключили, но ни один установленный пакет его больше не поставляет, поэтому отключение ни на что не действует. Если его переименовали, отключите и новое имя; иначе действий не требуется.',
  securityUpgradeImpactItemOrphanNoEffect:
    '{{kind}} «{{name}}»: его переключатель указывает на элемент, который больше не поставляет ни один установленный пакет, и ни на что не действует. Действий не требуется.',
  securityUpgradeImpactItemSharedActionSwitch:
    'Действие «{{name}}»: вы его отключили, а теперь оно объявлено на нескольких объектах ({{objects}}), поэтому одно отключение выключает его на всех них. Если имелся в виду только один, включите его снова и попросите издателей пакетов использовать разные имена действий. Пока имена совпадают, отключить только одно из них нельзя.',
  securityUpgradeImpactItemSharedActionSwitchNoObject:
    'Действие «{{name}}»: вы его отключили, а теперь это имя используется на {{objects}}, а также действием, которое не относится ни к одному объекту, поэтому одно отключение выключает их все. Если имелось в виду только одно, включите его снова и попросите издателей пакетов использовать разные имена действий. Пока имена совпадают, отключить только одно из них нельзя.',
  securityUpgradeImpactItemShadowedFlow:
    'Поток «{{name}}»: сохранённый здесь поток носит имя потока, который поставляет пакет {{package}}, поэтому выполняется поток пакета, а сохранённый — никогда. Сохраните свой поток под новым именем и отключите поток пакета, если он не должен выполняться.',
  securityUpgradeImpactItemWithheldWebhook:
    'Webhook «{{name}}»: сохранённый здесь webhook носит имя webhook, объявленного пакетом {{package}}, поэтому отвечает сохранённый, а объявленный никогда не срабатывает. Переименуйте или удалите сохранённый webhook, чтобы отвечал объявленный.',
  securityUpgradeImpactItemWithheldWebhookDisabled:
    'Webhook «{{name}}»: сохранённый здесь webhook носит имя webhook, объявленного пакетом {{package}}. Этот пакет отключён, поэтому его webhook сейчас не срабатывает; прежде чем включить пакет, переименуйте или удалите сохранённый webhook, если должен отвечать объявленный.',
  securityUpgradeImpactItemOverlayOrphan:
    '{{kind}} «{{name}}»: ваша настройка привязана к пакету {{package}}, который больше не поставляет этот элемент, поэтому она отдаётся как отдельный элемент. Если элемент переименовали, настройте новое имя и удалите эту настройку; если его удалили, удалите её или оставьте.',
  securityUpgradeImpactItemFieldCollision:
    'Поле «{{field}}» объекта {{object}}: его объявляет больше одного пакета ({{packages}}), и последнее объявление заменяет остальные. Если поле расширения не должно было заменять другое, переименуйте его.',
  securityUpgradeImpactItemRefusedObjectRow:
    'Объект {{object}}: ваша настройка привязана к пакету {{package}}, но объект принадлежит пакету {{owner}}, поэтому ваша настройка не отдаётся. Перенесите её в объект с собственным именем или привяжите к {{owner}}.',
  securityUpgradeImpactItemRelocatedNav:
    'Приложение «{{app}}»: его группы навигации «{{group}}» больше нет, поэтому её элементы ({{items}}) перенесены на верхний уровень приложения. Укажите для них группу, которая есть в приложении.',
  securityUpgradeImpactItemSettingOrphan:
    'Параметр «{{setting}}»: он больше не объявлен, поэтому его сохранённое значение никогда не читается и действует значение по умолчанию. Если его переименовали, задайте новому параметру нужное значение; иначе действий не требуется.',
  securityUpgradeImpactItemMore:
    'Ещё {{count}} элемент(ов) здесь не показаны; полный список — в событии этого уведомления в разделе «Настройка › Уведомления › События уведомлений».',
  securityAccessUpgradeNoticeTitle: 'Обновление изменило то, что охватывают ваши настройки доступа',
  securityAccessUpgradeNoticeBody:
    'Обновление пакета переименовало или удалило правило общего доступа, набор разрешений, должность или возможность, на которые ссылаются ваши настройки доступа, либо совпало с ними по имени. Ничего не изменено. Проверьте каждый элемент ниже и выполните предложенный шаг:\n• {{findings}}\nВсе находки — в событии этого уведомления в разделе «Настройка › Уведомления › События уведомлений».',
  securityAccessUpgradeNoticeBodyNoAction:
    'Обновление пакета удалило элементы доступа, на которые ссылаются ваши настройки. Ничего не изменено, и ничто здесь не требует ваших действий:\n• {{findings}}\nВсе находки — в событии этого уведомления в разделе «Настройка › Уведомления › События уведомлений».',
  securityAccessAdjustmentNoticeTitle: 'Ваши настройки доступа отличаются от приложения',
  securityAccessAdjustmentNoticeBody:
    'Ваши настройки доступа отличаются от того, что поставляет приложение, и приложение не обновлялось с тех пор, как вы их внесли. Ничего не изменено. Проверьте каждый элемент ниже и выполните предложенный шаг:\n• {{findings}}\nВсе находки — в событии этого уведомления в разделе «Настройка › Уведомления › События уведомлений».',
  securityAccessAdjustmentNoticeBodyNoAction:
    'Ваши настройки доступа отличаются от того, что поставляет приложение, и приложение не обновлялось с тех пор, как вы их внесли. Ничего не изменено, и ничто здесь не требует ваших действий:\n• {{findings}}\nВсе находки — в событии этого уведомления в разделе «Настройка › Уведомления › События уведомлений».',
  securityAccessUpgradeAdjustmentNoticeBody:
    'Приложение обновлено, и ваши настройки доступа отличаются от того, что оно поставляет теперь, или больше не действуют. Ничего не изменено. Проверьте каждый элемент ниже и выполните предложенный шаг:\n• {{findings}}\nВсе находки — в событии этого уведомления в разделе «Настройка › Уведомления › События уведомлений».',
  securityAccessUpgradeAdjustmentNoticeBodyNoAction:
    'Приложение обновлено, и ваши настройки доступа отличаются от того, что оно поставляет теперь, или больше не действуют. Ничего не изменено, и ничто здесь не требует ваших действий:\n• {{findings}}\nВсе находки — в событии этого уведомления в разделе «Настройка › Уведомления › События уведомлений».',
  securityAccessUpgradeKindPermissionSet: 'Набор разрешений',
  securityAccessUpgradeKindPosition: 'Должность',
  securityAccessUpgradeKindSharingRule: 'Правило общего доступа',
  securityAccessUpgradeItemReEnablement:
    '{{kind}} «{{name}}»: вы отключили этот элемент, а пакет {{package}} больше не поставляет это имя, но теперь поставляет {{candidates}}, которые не охвачены отключением; один из них может быть тем же элементом, снова активным под новым именем. Проверьте их и отключите переименованный.',
  securityAccessUpgradeItemOrphanSwitchedOff:
    '{{kind}} «{{name}}»: вы отключили этот элемент, но ни один установленный пакет его больше не поставляет, поэтому отключение ни на что не действует. Если его переименовали, отключите и новое имя; иначе действий не требуется.',
  securityAccessUpgradeItemOrphanNoEffect:
    '{{kind}} «{{name}}»: переключатель этого элемента указывает на элемент, который больше не поставляет ни один установленный пакет, и ни на что не действует. Действий не требуется.',
  securityAccessUpgradeItemCollision:
    'Правило общего доступа «{{name}}»: сохранённое здесь правило носит имя правила, которое объявляет пакет, поэтому действует сохранённое правило, а объявленное не применяется. Переименуйте сохранённое правило и отключите объявленное, если оно не должно предоставлять доступ.',
  securityAccessUpgradeItemBrokenObjects:
    '{{kind}} «{{name}}»: этот элемент указывает на объекты, которых в установленных пакетах больше нет ({{missing}}), поэтому эта часть ничего не предоставляет. Измените его так, чтобы он указывал на то, что поставляет обновлённый пакет, или удалите эти имена.',
  securityAccessUpgradeItemBrokenFields:
    '{{kind}} «{{name}}»: этот элемент указывает на поля, которых в установленных пакетах больше нет ({{missing}}), поэтому эта часть ничего не предоставляет. Измените его так, чтобы он указывал на то, что поставляет обновлённый пакет, или удалите эти имена.',
  securityAccessUpgradeItemBrokenCapabilities:
    '{{kind}} «{{name}}»: этот элемент указывает на возможности, которых в установленных пакетах больше нет ({{missing}}), поэтому эта часть ничего не предоставляет. Измените его так, чтобы он указывал на то, что поставляет обновлённый пакет, или удалите эти имена.',
  securityAccessUpgradeItemUncoveredReadDeny:
    'Набор разрешений «{{name}}»: он даёт доступ к {{object}}, а набор «{{managedSet}}» пакета {{package}} скрывает его поля {{fields}}; в этом наборе нет записей для них, поэтому через него они остаются видимыми. Если этот набор скопирован из «{{managedSet}}», добавьте записи, скрывающие эти поля.',
  securityAccessUpgradeItemUncoveredEditDeny:
    'Набор разрешений «{{name}}»: он даёт право изменять {{object}}, а набор «{{managedSet}}» пакета {{package}} делает его поля {{fields}} доступными только для чтения; в этом наборе нет записей для них, поэтому через него они остаются изменяемыми. Если этот набор скопирован из «{{managedSet}}», добавьте записи, делающие эти поля доступными только для чтения.',
  securityAccessUpgradeItemMore: 'Ещё {{count}} элемент(ов) здесь не показаны.',
  securityAccessUpgradeAgentCeilingClampsVariable:
    'Сколько поставляемых пакетом наборов разрешений содержат разрешения, которые служебная учётная запись ИИ никогда не получает, при этом их держат служебные учётные записи ИИ.',
  securityAccessUpgradeItemAgentCeilingClamp:
    "Набор разрешений '{{name}}' пакета {{package}}: его держат служебные учётные записи ИИ ({{accounts}}), и теперь он содержит {{items}}, которые служебная учётная запись ИИ никогда не получает, поэтому они получают меньше, чем написано в наборе. Обновление не было отклонено. Чтобы они читали все записи объекта, задайте в настройке для этого набора область чтения этого объекта «Вся организация» и оставьте «Просмотр всех» выключенным.",
  securityAccessUpgradeKindObject: 'Объект',
  securityAccessUpgradeItemAdjustmentTighteningLost:
    '{{kind}} «{{name}}»: ваша настройка для {{missing}} ограничивала доступ, а новая версия приложения больше не поставляет {{missing}} под этим именем. Если его переименовали, это ограничение в новой версии больше не действует: задайте его заново в разделе «Настройка».',
  securityAccessUpgradeItemAdjustmentTighteningLostRenamed:
    '{{kind}} «{{name}}»: приложение переименовало {{missing}} в {{renamedTo}}, а ваша настройка осталась на старом имени, поэтому это ограничение в новой версии больше не действует. Задайте его заново для {{renamedTo}} в разделе «Настройка».',
  securityAccessUpgradeItemAdjustmentNotApplied:
    'Объект {{name}}: новая версия приложения больше не позволяет настраивать для него видимость по умолчанию, поэтому ваша настройка «{{value}}» больше не действует. Проверьте доступ к объекту в разделе «Настройка».',
  securityAccessUpgradeItemAdjustmentWider:
    '{{kind}} «{{name}}», {{cell}}: значение приложения — «{{appValue}}»; ваша настройка «{{value}}» по-прежнему действует и шире, чем у приложения. Проверьте её в разделе «Настройка»: примите значение приложения или сохраните своё.',
  securityAccessUpgradeItemAdjustmentUnreadable:
    '{{kind}} «{{name}}»: вашу настройку нельзя применить ({{reason}}), поэтому она ничего не предоставляет, пока вы не исправите или не удалите её в разделе «Настройка».',
  securityAccessUpgradeItemAdjustmentUnreadableObject:
    'Объект {{name}}: ваша настройка видимости по умолчанию {{value}} не является допустимым значением, поэтому объект доступен только владельцу, пока вы не зададите её заново в разделе «Настройка».',
  securityAccessUpgradeItemAdjustmentNarrower:
    '{{kind}} «{{name}}», {{cell}}: значение приложения — «{{appValue}}»; ваша настройка «{{value}}» по-прежнему действует и уже, чем у приложения. Действий не требуется; чтобы использовать значение приложения, примите его в разделе «Настройка».',
  securityAccessUpgradeItemAdjustmentEqual:
    '{{kind}} «{{name}}», {{cell}}: ваша настройка «{{value}}» теперь совпадает со значением приложения. Её можно очистить в разделе «Настройка»; если она останется, ничего не изменится.',
  securityAccessUpgradeItemAdjustmentOrphan:
    '{{kind}} «{{name}}»: ваша настройка для {{missing}} больше не действует, потому что приложение его больше не поставляет. Её можно очистить в разделе «Настройка».',
  securityAccessUpgradeItemAdjustmentVendorAddedSet:
    '{{kind}} «{{name}}»: новая версия приложения добавляет к ней набор разрешений {{set}}, и он действует наряду с вашей настройкой. Действий не требуется.',
  securityAccessUpgradeAdjustmentAcknowledgeRequired:
    'Это обновление изменяет её по сравнению с установленной версией, поэтому обновлению требуется ваше подтверждение.',
  securityAccessUpgradeAdjustmentAcknowledgeUnchanged:
    'Она не изменилась по сравнению с установленной версией, поэтому подтверждение не требуется.',
  securityPairInstallVersionGapNewer:
    'Эта настройка сделана в версии приложения {{madeOn}}; здесь установлена версия {{installed}}, в которой нет {{missing}}. Сначала обновите приложение до версии {{madeOn}} или новее.',
  securityPairInstallVersionGapMissing:
    'В установленной здесь версии приложения ({{installed}}) нет {{missing}}, на что указывает эта настройка. Сначала обновите приложение до версии, в которой это есть.',
};

export const koUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: '설치된 앱과 다른 액세스 설정',
  securityAccessUpgradeTopicDescription:
    '시작할 때(업그레이드 여부와 관계없이), 조직이 끄거나 복제하거나 직접 작성하거나 조정한 권한 집합, 직위 또는 공유 규칙이 설치된 패키지가 제공하는 내용과 더 이상 일치하지 않으면 관리자에게 알립니다.',
  securityUpgradeImpactTopicLabel: '업그레이드의 영향을 받은 사용자 지정',
  securityUpgradeImpactTopicDescription:
    '업그레이드 후 시작할 때, 플로우·작업·웹훅 스위치, 저장된 재정의, 개체 확장, 탐색 항목 또는 저장된 설정이 설치된 패키지가 제공하는 내용과 더 이상 일치하지 않으면 관리자에게 알립니다.',
  securityUpgradeReportTitleVariable: '업그레이드로 무엇이 바뀌었는지 알려 주는 알림 제목.',
  securityUpgradeReportBodyVariable:
    '업그레이드로 무엇이 바뀌었는지 설명하는 문단으로, 이어서 영향을 받은 각 항목과 권장 조치를 나열하고 전체 발견 사항을 설정의 어디에서 볼 수 있는지 알려 줍니다.',
  securityAccessUpgradeReEnablementsVariable: '끈 액세스 항목 중 더 이상 그 이름으로 제공되지 않아 새 이름으로 다시 활성화되었을 수 있는 항목 수.',
  securityAccessUpgradeOrphansVariable: '설치된 패키지가 더 이상 제공하지 않는 권한 집합, 직위 또는 공유 규칙을 가리키는 액세스 끄기 기록 수.',
  securityAccessUpgradeCollisionsVariable: '패키지가 제공하는 공유 규칙과 이름이 같은 저장된 공유 규칙 수.',
  securityAccessUpgradeBrokenReferencesVariable: '여기서 작성한 권한 집합 또는 공유 규칙 중 설치된 패키지에 더 이상 없는 개체, 필드 또는 기능을 가리키는 항목 수.',
  securityAccessUpgradeUncoveredDeniesVariable: '여기서 작성한 권한 집합 중 패키지 제공 집합이 필드를 거부하는 개체를 부여하면서 그 필드에 대한 항목이 없는 집합 수.',
  securityUpgradeImpactReEnablementsVariable: '끈 플로우, 작업 또는 웹훅 중 더 이상 그 이름으로 제공되지 않아 새 이름으로 다시 활성화되었을 수 있는 항목 수.',
  securityUpgradeImpactOrphansVariable: '설치된 패키지가 더 이상 제공하지 않는 항목을 가리키는 플로우·작업·웹훅 끄기 기록 수.',
  securityUpgradeImpactSharedActionSwitchesVariable: '둘 이상의 개체에서, 또는 개체와 어느 개체에도 속하지 않는 작업에서 함께 쓰여 한 번의 끄기가 모두에 적용되는, 꺼진 작업 이름 수.',
  securityUpgradeImpactShadowedFlowsVariable: '패키지가 제공하는 플로우와 이름이 같아 실행되지 않는 저장된 플로우 수.',
  securityUpgradeImpactWithheldWebhooksVariable: '패키지가 선언한 웹훅과 이름이 같아 선언된 웹훅이 보류되는 저장된 웹훅 수.',
  securityUpgradeImpactOverlayOrphansVariable: '더 이상 해당 항목을 제공하지 않는 패키지에 연결된, 사용자 지정한 보기·대시보드·보고서·번역·이메일 템플릿 수.',
  securityUpgradeImpactFieldCollisionsVariable: '두 번 선언되어 한 선언이 다른 선언을 대체하는 개체 필드 수.',
  securityUpgradeImpactRefusedObjectRowsVariable: '개체를 소유하지 않는 패키지에 연결되어 제공되지 않는 저장된 개체 수.',
  securityUpgradeImpactRelocatedNavContributionsVariable: '앱에 더 이상 없는 그룹을 가리켜 그 항목이 최상위로 옮겨진 탐색 항목 수.',
  securityUpgradeImpactSettingOrphansVariable: '더 이상 선언되지 않아 값을 읽지 않는 저장된 설정 수.',
  securityUpgradeImpactBodyVariable: '업그레이드로 무엇이 바뀌었는지에 관한 한 단락과, 이어서 영향받은 각 항목과 권장 조치.',
  securityUpgradeImpactNoticeTitle: '업그레이드로 사용자 지정 항목이 적용되는 범위가 바뀌었습니다',
  securityUpgradeImpactNoticeBody:
    '패키지 업그레이드로 사용자 지정 항목이 가리키는 항목의 이름이 바뀌었거나, 제거되었거나, 같은 이름과 충돌했습니다. 변경된 것은 없습니다. 아래 각 항목을 검토하고 권장 조치를 따르세요:\n• {{findings}}',
  securityUpgradeImpactNoticeBodyNoAction:
    '패키지 업그레이드로 사용자 지정 항목이 가리키는 항목이 제거되었습니다. 변경된 것은 없으며, 아래 내용은 모두 조치가 필요하지 않습니다:\n• {{findings}}',
  securityUpgradeImpactNoticeItemSeparator: '\n• ',
  securityUpgradeImpactKindFlow: '플로',
  securityUpgradeImpactKindAction: '작업',
  securityUpgradeImpactKindWebhook: 'Webhook',
  securityUpgradeImpactKindView: '보기',
  securityUpgradeImpactKindDashboard: '대시보드',
  securityUpgradeImpactKindReport: '보고서',
  securityUpgradeImpactKindTranslation: '번역',
  securityUpgradeImpactKindEmailTemplate: '이메일 템플릿',
  securityUpgradeImpactItemReEnablement:
    "{{kind}} '{{name}}': 회원님이 끈 항목인데, 패키지 {{package}}가 더 이상 이 이름을 제공하지 않고 대신 꺼짐 기록이 없는 {{candidates}}을(를) 제공합니다. 그중 하나가 새 이름으로 다시 활성화된 같은 항목일 수 있습니다. 검토한 뒤 이름이 바뀐 항목을 끄세요.",
  securityUpgradeImpactItemOrphanSwitchedOff:
    "{{kind}} '{{name}}': 회원님이 끈 항목인데, 설치된 어떤 패키지도 더 이상 제공하지 않아 이 꺼짐 설정은 아무것에도 적용되지 않습니다. 이름이 바뀌었다면 새 이름도 끄세요. 그렇지 않으면 조치가 필요하지 않습니다.",
  securityUpgradeImpactItemOrphanNoEffect:
    "{{kind}} '{{name}}': 이 스위치는 설치된 어떤 패키지도 더 이상 제공하지 않는 항목을 가리키며 효과가 없습니다. 조치가 필요하지 않습니다.",
  securityUpgradeImpactItemSharedActionSwitch:
    "작업 '{{name}}': 회원님이 끈 작업인데, 이제 여러 개체({{objects}})에 선언되어 있어 이 하나의 꺼짐 설정이 모든 개체에서 이 작업을 끕니다. 하나만 끌 생각이었다면 다시 켜고 패키지 게시자에게 서로 다른 작업 이름을 요청하세요. 이름이 서로 달라지기 전에는 그중 하나만 끌 수 없습니다.",
  securityUpgradeImpactItemSharedActionSwitchNoObject:
    "작업 '{{name}}': 회원님이 끈 작업인데, 이제 이 이름이 개체({{objects}})뿐 아니라 어느 개체에도 속하지 않는 작업에서도 쓰이고 있어 이 하나의 꺼짐 설정이 모두를 끕니다. 하나만 끌 생각이었다면 다시 켜고 패키지 게시자에게 서로 다른 작업 이름을 요청하세요. 이름이 서로 달라지기 전에는 그중 하나만 끌 수 없습니다.",
  securityUpgradeImpactItemShadowedFlow:
    "플로 '{{name}}': 여기에 저장된 플로가 패키지 {{package}}가 제공하는 플로와 이름이 같아, 패키지의 플로가 실행되고 저장된 플로는 실행되지 않습니다. 저장된 플로를 새 이름으로 저장하고, 패키지의 플로가 실행되면 안 된다면 끄세요.",
  securityUpgradeImpactItemWithheldWebhook:
    "Webhook '{{name}}': 여기에 저장된 Webhook이 패키지 {{package}}가 선언한 Webhook과 이름이 같아, 저장된 Webhook이 응답하고 선언된 Webhook은 실행되지 않습니다. 선언된 Webhook이 응답하게 하려면 저장된 Webhook의 이름을 바꾸거나 삭제하세요.",
  securityUpgradeImpactItemWithheldWebhookDisabled:
    "Webhook '{{name}}': 여기에 저장된 Webhook이 패키지 {{package}}가 선언한 Webhook과 이름이 같습니다. 이 패키지는 비활성화되어 있어 지금은 해당 Webhook이 실행되지 않습니다. 패키지를 활성화하기 전에, 선언된 Webhook이 응답해야 한다면 저장된 Webhook의 이름을 바꾸거나 삭제하세요.",
  securityUpgradeImpactItemOverlayOrphan:
    "{{kind}} '{{name}}': 회원님의 사용자 지정은 패키지 {{package}}에 연결되어 있지만 이 패키지는 더 이상 해당 항목을 제공하지 않아, 별도의 항목으로 제공됩니다. 항목 이름이 바뀌었다면 새 이름을 사용자 지정하고 이것을 삭제하세요. 항목이 제거되었다면 삭제하거나 그대로 두세요.",
  securityUpgradeImpactItemFieldCollision:
    "{{object}}의 필드 '{{field}}': 여러 패키지({{packages}})가 선언하며, 마지막 선언이 나머지를 대체합니다. 확장의 필드가 다른 필드를 대체할 의도가 아니었다면 이름을 바꾸세요.",
  securityUpgradeImpactItemRefusedObjectRow:
    '개체 {{object}}: 회원님의 사용자 지정은 패키지 {{package}}에 연결되어 있지만 이 개체는 패키지 {{owner}}의 소유라서 사용자 지정이 제공되지 않습니다. 고유한 이름의 개체로 옮기거나 {{owner}}에 연결하세요.',
  securityUpgradeImpactItemRelocatedNav:
    "앱 '{{app}}': 탐색 그룹 '{{group}}'이(가) 더 이상 없어 그 항목({{items}})이 앱의 최상위로 이동했습니다. 앱에 있는 그룹을 가리키도록 하세요.",
  securityUpgradeImpactItemSettingOrphan:
    "설정 '{{setting}}': 더 이상 선언되지 않아 저장된 값은 읽히지 않고 기본값이 적용됩니다. 이름이 바뀌었다면 새 설정에 원하는 값을 지정하세요. 그렇지 않으면 조치가 필요하지 않습니다.",
  securityUpgradeImpactItemMore: '{{count}}개 항목은 여기에 표시되지 않았습니다. 전체 목록은 설정 › 알림 › 알림 이벤트에 있는 이 알림의 이벤트에서 볼 수 있습니다.',
  securityAccessUpgradeNoticeTitle: '업그레이드로 액세스 설정이 적용되는 범위가 바뀌었습니다',
  securityAccessUpgradeNoticeBody:
    '패키지 업그레이드로 액세스 설정이 가리키는 공유 규칙, 권한 집합, 직위 또는 기능의 이름이 바뀌었거나, 제거되었거나, 같은 이름과 충돌했습니다. 변경된 것은 없습니다. 아래 각 항목을 검토하고 권장 조치를 따르세요:\n• {{findings}}\n전체 발견 사항은 설정 › 알림 › 알림 이벤트에 있는 이 알림의 이벤트에서 볼 수 있습니다.',
  securityAccessUpgradeNoticeBodyNoAction:
    '패키지 업그레이드로 설정이 가리키는 액세스 항목이 제거되었습니다. 변경된 것은 없으며, 아래 내용은 모두 조치가 필요하지 않습니다:\n• {{findings}}\n전체 발견 사항은 설정 › 알림 › 알림 이벤트에 있는 이 알림의 이벤트에서 볼 수 있습니다.',
  securityAccessAdjustmentNoticeTitle: '액세스 조정이 앱과 다릅니다',
  securityAccessAdjustmentNoticeBody:
    '설정에서 한 액세스 조정이 앱이 제공하는 값과 다르며, 조정한 이후 앱은 업그레이드되지 않았습니다. 변경된 것은 없습니다. 아래 각 항목을 검토하고 권장 조치를 따르세요:\n• {{findings}}\n전체 발견 사항은 설정 › 알림 › 알림 이벤트에 있는 이 알림의 이벤트에서 볼 수 있습니다.',
  securityAccessAdjustmentNoticeBodyNoAction:
    '설정에서 한 액세스 조정이 앱이 제공하는 값과 다르며, 조정한 이후 앱은 업그레이드되지 않았습니다. 변경된 것은 없으며, 아래 내용은 모두 조치가 필요하지 않습니다:\n• {{findings}}\n전체 발견 사항은 설정 › 알림 › 알림 이벤트에 있는 이 알림의 이벤트에서 볼 수 있습니다.',
  securityAccessUpgradeAdjustmentNoticeBody:
    '앱이 업그레이드되었으며, 설정에서 한 액세스 조정이 앱이 현재 제공하는 값과 다르거나 더 이상 적용되지 않습니다. 변경된 것은 없습니다. 아래 각 항목을 검토하고 권장 조치를 따르세요:\n• {{findings}}\n전체 발견 사항은 설정 › 알림 › 알림 이벤트에 있는 이 알림의 이벤트에서 볼 수 있습니다.',
  securityAccessUpgradeAdjustmentNoticeBodyNoAction:
    '앱이 업그레이드되었으며, 설정에서 한 액세스 조정이 앱이 현재 제공하는 값과 다르거나 더 이상 적용되지 않습니다. 변경된 것은 없으며, 아래 내용은 모두 조치가 필요하지 않습니다:\n• {{findings}}\n전체 발견 사항은 설정 › 알림 › 알림 이벤트에 있는 이 알림의 이벤트에서 볼 수 있습니다.',
  securityAccessUpgradeKindPermissionSet: '권한 집합',
  securityAccessUpgradeKindPosition: '직위',
  securityAccessUpgradeKindSharingRule: '공유 규칙',
  securityAccessUpgradeItemReEnablement:
    "{{kind}} '{{name}}': 회원님이 끈 항목인데, 패키지 {{package}}가 더 이상 이 이름을 제공하지 않고 대신 꺼짐 기록이 없는 {{candidates}}을(를) 제공합니다. 그중 하나가 새 이름으로 다시 활성화된 같은 항목일 수 있습니다. 검토한 뒤 이름이 바뀐 항목을 끄세요.",
  securityAccessUpgradeItemOrphanSwitchedOff:
    "{{kind}} '{{name}}': 회원님이 끈 항목인데, 설치된 어떤 패키지도 더 이상 제공하지 않아 이 꺼짐 설정은 아무것에도 적용되지 않습니다. 이름이 바뀌었다면 새 이름도 끄세요. 그렇지 않으면 조치가 필요하지 않습니다.",
  securityAccessUpgradeItemOrphanNoEffect:
    "{{kind}} '{{name}}': 이 스위치는 설치된 어떤 패키지도 더 이상 제공하지 않는 항목을 가리키며 효과가 없습니다. 조치가 필요하지 않습니다.",
  securityAccessUpgradeItemCollision:
    "공유 규칙 '{{name}}': 여기에 저장된 공유 규칙이 패키지가 선언한 공유 규칙과 이름이 같아, 저장된 규칙이 적용되고 선언된 규칙은 적용되지 않습니다. 저장된 규칙의 이름을 바꾸고, 선언된 규칙이 액세스를 부여하면 안 된다면 끄세요.",
  securityAccessUpgradeItemBrokenObjects:
    "{{kind}} '{{name}}': 설치된 패키지에 더 이상 없는 개체({{missing}})을(를) 가리키므로 그 부분은 아무것도 부여하지 않습니다. 업그레이드된 패키지가 제공하는 것을 가리키도록 편집하거나 해당 이름을 제거하세요.",
  securityAccessUpgradeItemBrokenFields:
    "{{kind}} '{{name}}': 설치된 패키지에 더 이상 없는 필드({{missing}})을(를) 가리키므로 그 부분은 아무것도 부여하지 않습니다. 업그레이드된 패키지가 제공하는 것을 가리키도록 편집하거나 해당 이름을 제거하세요.",
  securityAccessUpgradeItemBrokenCapabilities:
    "{{kind}} '{{name}}': 설치된 패키지에 더 이상 없는 기능({{missing}})을(를) 가리키므로 그 부분은 아무것도 부여하지 않습니다. 업그레이드된 패키지가 제공하는 것을 가리키도록 편집하거나 해당 이름을 제거하세요.",
  securityAccessUpgradeItemUncoveredReadDeny:
    "권한 집합 '{{name}}': {{object}}을(를) 부여하지만, 패키지 {{package}}의 집합 '{{managedSet}}'은(는) 그 필드 {{fields}}을(를) 숨깁니다. 이 집합에는 해당 필드 항목이 없어 이 집합을 통해서는 계속 표시됩니다. 이 집합을 '{{managedSet}}'에서 복사했다면 해당 필드를 숨기는 항목을 추가하세요.",
  securityAccessUpgradeItemUncoveredEditDeny:
    "권한 집합 '{{name}}': {{object}} 편집을 부여하지만, 패키지 {{package}}의 집합 '{{managedSet}}'은(는) 그 필드 {{fields}}을(를) 읽기 전용으로 만듭니다. 이 집합에는 해당 필드 항목이 없어 이 집합을 통해서는 계속 편집할 수 있습니다. 이 집합을 '{{managedSet}}'에서 복사했다면 해당 필드를 읽기 전용으로 만드는 항목을 추가하세요.",
  securityAccessUpgradeItemMore: '{{count}}개 항목은 여기에 표시되지 않았습니다.',
  securityAccessUpgradeAgentCeilingClampsVariable:
    '패키지가 제공하는 권한 집합 중 AI 서비스 계정이 절대 받지 않는 권한을 포함하면서 AI 서비스 계정이 보유한 집합 수.',
  securityAccessUpgradeItemAgentCeilingClamp:
    "패키지 {{package}}의 권한 집합 '{{name}}': AI 서비스 계정이 보유하고 있으며({{accounts}}), 이 집합에는 이제 {{items}}이(가) 포함되어 있습니다. AI 서비스 계정은 이 권한을 절대 받지 않으므로 집합에 적힌 것보다 적게 받습니다. 업그레이드는 거부되지 않았습니다. 개체의 모든 레코드를 읽게 하려면 설정에서 이 집합의 해당 개체 읽기 범위를 '전체 조직'으로 설정하고 '모두 보기'는 끈 상태로 두세요.",
  securityAccessUpgradeKindObject: '개체',
  securityAccessUpgradeItemAdjustmentTighteningLost:
    "{{kind}} '{{name}}': {{missing}}에 대한 조정은 액세스를 제한했는데, 앱의 새 버전은 더 이상 그 이름으로 {{missing}}을(를) 제공하지 않습니다. 이름이 바뀐 경우 이 제한은 새 버전에서 더 이상 적용되지 않습니다. 설정에서 다시 지정하세요.",
  securityAccessUpgradeItemAdjustmentTighteningLostRenamed:
    "{{kind}} '{{name}}': 앱이 {{missing}}의 이름을 {{renamedTo}}(으)로 바꿨고 조정은 이전 이름에 남아 있어, 이 제한은 새 버전에서 더 이상 적용되지 않습니다. 설정에서 {{renamedTo}}에 다시 지정하세요.",
  securityAccessUpgradeItemAdjustmentNotApplied:
    "개체 {{name}}: 앱의 새 버전에서는 이 개체의 기본 공개 범위를 조정할 수 없으므로 설정 '{{value}}'은(는) 더 이상 적용되지 않습니다. 설정에서 이 개체의 액세스를 확인하세요.",
  securityAccessUpgradeItemAdjustmentWider:
    "{{kind}} '{{name}}', {{cell}}: 앱의 값은 '{{appValue}}'입니다. 설정 '{{value}}'은(는) 여전히 적용 중이며 앱의 값보다 넓습니다. 설정에서 확인하고 앱의 값을 채택하거나 현재 설정을 유지하세요.",
  securityAccessUpgradeItemAdjustmentUnreadable:
    "{{kind}} '{{name}}': 조정을 적용할 수 없으므로({{reason}}), 설정에서 조정을 복구하거나 삭제할 때까지 아무것도 부여하지 않습니다.",
  securityAccessUpgradeItemAdjustmentUnreadableObject:
    '개체 {{name}}: 기본 공개 범위 설정 {{value}}은(는) 이 개체가 받는 값이 아니므로, 설정에서 다시 지정할 때까지 이 개체는 소유자에게만 제공됩니다.',
  securityAccessUpgradeItemAdjustmentNarrower:
    "{{kind}} '{{name}}', {{cell}}: 앱의 값은 '{{appValue}}'입니다. 설정 '{{value}}'은(는) 여전히 적용 중이며 앱의 값보다 좁습니다. 조치는 필요하지 않습니다. 앱의 값을 사용하려면 설정에서 채택하세요.",
  securityAccessUpgradeItemAdjustmentEqual:
    "{{kind}} '{{name}}', {{cell}}: 설정 '{{value}}'이(가) 이제 앱의 값과 같습니다. 설정에서 정리할 수 있으며, 그대로 두어도 바뀌는 것은 없습니다.",
  securityAccessUpgradeItemAdjustmentOrphan:
    "{{kind}} '{{name}}': 앱이 더 이상 {{missing}}을(를) 제공하지 않으므로 이에 대한 조정은 더 이상 효과가 없습니다. 설정에서 정리할 수 있습니다.",
  securityAccessUpgradeItemAdjustmentVendorAddedSet:
    "{{kind}} '{{name}}': 새 버전의 앱이 여기에 권한 집합 {{set}}을(를) 추가했으며, 이 권한 집합은 조정과 함께 적용됩니다. 조치는 필요하지 않습니다.",
  securityAccessUpgradeAdjustmentAcknowledgeRequired:
    "이 업그레이드는 설치된 버전과 비교해 이 항목을 변경하므로 업그레이드에 확인이 필요합니다.",
  securityAccessUpgradeAdjustmentAcknowledgeUnchanged:
    "설치된 버전과 비교해 변경되지 않았으므로 확인이 필요하지 않습니다.",
  securityPairInstallVersionGapNewer:
    '이 사용자 지정은 앱 버전 {{madeOn}}에서 만들어졌습니다. 여기에는 버전 {{installed}}이(가) 설치되어 있으며 {{missing}}이(가) 없습니다. 먼저 앱을 {{madeOn}} 이상으로 업그레이드하세요.',
  securityPairInstallVersionGapMissing:
    '여기에 설치된 앱 버전({{installed}})에는 이 사용자 지정이 가리키는 {{missing}}이(가) 없습니다. 먼저 앱을 이를 포함하는 버전으로 업그레이드하세요.',
};

export const arUpgradeReportTopicMessages: LocaleMessages = {
  securityAccessUpgradeTopicLabel: 'خيارات الوصول التي تختلف عن التطبيقات المثبتة',
  securityAccessUpgradeTopicDescription:
    'عند بدء التشغيل، بعد ترقية أو من دونها، لم تعد مجموعة أذونات أو منصب أو قاعدة مشاركة عطّلتها المؤسسة أو استنسختها أو كتبتها أو عدّلتها تطابق ما توفره الحزم المثبتة؛ ويتم إبلاغ المسؤولين.',
  securityUpgradeImpactTopicLabel: 'التخصيصات التي تأثرت بالترقية',
  securityUpgradeImpactTopicDescription:
    'عند بدء التشغيل بعد ترقية، لم يعد مفتاح تدفق أو إجراء أو خطاف ويب، أو تجاوز محفوظ، أو امتداد كائن، أو عنصر تنقل، أو إعداد محفوظ يطابق ما توفره الحزم المثبتة؛ ويتم إبلاغ المسؤولين.',
  securityUpgradeReportTitleVariable: 'عنوان الإشعار، ويذكر ما غيّرته الترقية.',
  securityUpgradeReportBodyVariable:
    'فقرة عمّا غيّرته الترقية، يليها كل عنصر متأثر مع الخطوة المقترحة، ثم مكان جميع النتائج في الإعداد.',
  securityAccessUpgradeReEnablementsVariable: 'عدد عناصر الوصول التي عطّلتها ولم تعد تُوفَّر بهذا الاسم وقد تكون نشطة مجددًا باسم جديد.',
  securityAccessUpgradeOrphansVariable: 'عدد عمليات تعطيل الوصول التي تسمّي مجموعة أذونات أو منصبًا أو قاعدة مشاركة لم تعد الحزم المثبتة توفرها.',
  securityAccessUpgradeCollisionsVariable: 'عدد قواعد المشاركة المحفوظة التي تحمل اسم قاعدة مشاركة توفرها حزمة.',
  securityAccessUpgradeBrokenReferencesVariable: 'عدد مجموعات الأذونات أو قواعد المشاركة المكتوبة هنا التي تسمّي كائنًا أو حقلًا أو قدرة لم تعد موجودة في الحزم المثبتة.',
  securityAccessUpgradeUncoveredDeniesVariable: 'عدد مجموعات الأذونات المكتوبة هنا التي تمنح كائنًا ترفض مجموعةٌ توفرها حزمة أحد حقوله، دون إدخال لذلك الحقل.',
  securityUpgradeImpactReEnablementsVariable: 'عدد التدفقات أو الإجراءات أو خطافات الويب التي عطّلتها ولم تعد تُوفَّر بهذا الاسم وقد تكون نشطة مجددًا باسم جديد.',
  securityUpgradeImpactOrphansVariable: 'عدد عمليات تعطيل التدفقات أو الإجراءات أو خطافات الويب التي تسمّي عنصرًا لم تعد الحزم المثبتة توفره.',
  securityUpgradeImpactSharedActionSwitchesVariable: 'عدد أسماء الإجراءات المعطّلة المستخدمة على أكثر من كائن، أو على كائن ومن إجراء لا ينتمي إلى أي كائن، بحيث يشملها جميعًا تعطيل واحد.',
  securityUpgradeImpactShadowedFlowsVariable: 'عدد التدفقات المحفوظة التي تحمل اسم تدفق توفره حزمة، بحيث لا يعمل التدفق المحفوظ أبدًا.',
  securityUpgradeImpactWithheldWebhooksVariable: 'عدد خطافات الويب المحفوظة التي تحمل اسم خطاف ويب تعلنه حزمة، بحيث يُحجب الخطاف المعلن.',
  securityUpgradeImpactOverlayOrphansVariable: 'عدد طرق العرض أو لوحات المعلومات أو التقارير أو الترجمات أو قوالب البريد المخصصة المرتبطة بحزمة لم تعد توفر العنصر.',
  securityUpgradeImpactFieldCollisionsVariable: 'عدد حقول الكائنات المعلنة مرتين، بحيث يحل إعلان محل الآخر.',
  securityUpgradeImpactRefusedObjectRowsVariable: 'عدد الكائنات المحفوظة المرتبطة بحزمة لا تملك الكائن، بحيث لا تُقدَّم.',
  securityUpgradeImpactRelocatedNavContributionsVariable: 'عدد عناصر التنقل التي تسمّي مجموعة لم تعد موجودة في تطبيقها، بحيث نُقلت عناصرها إلى المستوى الأعلى.',
  securityUpgradeImpactSettingOrphansVariable: 'عدد الإعدادات المحفوظة التي لم تعد معلنة، بحيث لا تُقرأ قيمتها أبدًا.',
  securityUpgradeImpactBodyVariable: 'فقرة عمّا غيّرته الترقية، تليها العناصر المتأثرة، كلٌّ مع الخطوة المقترحة له.',
  securityUpgradeImpactNoticeTitle: 'غيّرت ترقيةٌ ما تغطيه تخصيصاتك',
  securityUpgradeImpactNoticeBody:
    'أعادت ترقية حزمة تسمية عناصر تسمّيها تخصيصاتك أو أزالتها أو تعارضت معها في الاسم. لم يُغيَّر شيء. راجع كل عنصر أدناه واتّبع الخطوة المقترحة:\n• {{findings}}',
  securityUpgradeImpactNoticeBodyNoAction:
    'أزالت ترقية حزمة عناصر تسمّيها تخصيصاتك. لم يُغيَّر شيء، ولا شيء هنا يحتاج إلى إجراء منك:\n• {{findings}}',
  securityUpgradeImpactNoticeItemSeparator: '\n• ',
  securityUpgradeImpactKindFlow: 'التدفق',
  securityUpgradeImpactKindAction: 'الإجراء',
  securityUpgradeImpactKindWebhook: 'Webhook',
  securityUpgradeImpactKindView: 'طريقة العرض',
  securityUpgradeImpactKindDashboard: 'لوحة المعلومات',
  securityUpgradeImpactKindReport: 'التقرير',
  securityUpgradeImpactKindTranslation: 'الترجمة',
  securityUpgradeImpactKindEmailTemplate: 'قالب البريد الإلكتروني',
  securityUpgradeImpactItemReEnablement:
    '{{kind}} «{{name}}»: لقد أوقفته، والحزمة {{package}} لم تعد توفّر هذا الاسم لكنها توفّر الآن {{candidates}} التي لا يشملها أي إيقاف؛ قد يكون أحدها العنصر نفسه وقد عاد نشطًا باسم جديد. راجعها وأوقف العنصر الذي أُعيدت تسميته.',
  securityUpgradeImpactItemOrphanSwitchedOff:
    '{{kind}} «{{name}}»: لقد أوقفته، ولم تعد أي حزمة مثبّتة توفّره، لذا لا يشمل الإيقاف شيئًا. إن أُعيدت تسميته فأوقف الاسم الجديد أيضًا؛ وإلا فلا حاجة إلى أي إجراء.',
  securityUpgradeImpactItemOrphanNoEffect:
    '{{kind}} «{{name}}»: يشير مفتاحه إلى عنصر لم تعد أي حزمة مثبّتة توفّره، ولا أثر له. لا حاجة إلى أي إجراء.',
  securityUpgradeImpactItemSharedActionSwitch:
    'الإجراء «{{name}}»: لقد أوقفته، وأصبح الآن معرّفًا على عدة كائنات ({{objects}})، لذا يوقفه هذا الإيقاف الواحد عليها جميعًا. إن كان المقصود واحدًا فقط فأعد تشغيله واطلب من ناشري الحزم أسماء إجراءات مختلفة. وما دامت الأسماء متطابقة، لا يمكن إيقاف واحد منها وحده.',
  securityUpgradeImpactItemSharedActionSwitchNoObject:
    'الإجراء «{{name}}»: لقد أوقفته، وأصبح هذا الاسم مستخدمًا الآن على {{objects}} وكذلك من إجراء لا ينتمي إلى أي كائن، لذا يوقفها هذا الإيقاف الواحد جميعًا. إن كان المقصود واحدًا فقط فأعد تشغيله واطلب من ناشري الحزم أسماء إجراءات مختلفة. وما دامت الأسماء متطابقة، لا يمكن إيقاف واحد منها وحده.',
  securityUpgradeImpactItemShadowedFlow:
    'التدفق «{{name}}»: تدفق محفوظ هنا يحمل اسم تدفق توفّره الحزمة {{package}}، لذا يعمل تدفق الحزمة ولا يعمل المحفوظ أبدًا. احفظ التدفق المحفوظ باسم جديد، وأوقف تدفق الحزمة إن كان يجب ألا يعمل.',
  securityUpgradeImpactItemWithheldWebhook:
    'Webhook «{{name}}»: Webhook محفوظ هنا يحمل اسم Webhook تعرّفه الحزمة {{package}}، لذا يستجيب المحفوظ ولا يُطلَق المعرَّف أبدًا. أعد تسمية الـ Webhook المحفوظ أو احذفه ليستجيب المعرَّف.',
  securityUpgradeImpactItemWithheldWebhookDisabled:
    'Webhook «{{name}}»: Webhook محفوظ هنا يحمل اسم Webhook تعرّفه الحزمة {{package}}. هذه الحزمة معطّلة، لذا لا يُطلَق الـ Webhook الخاص بها الآن؛ قبل تفعيلها، أعد تسمية الـ Webhook المحفوظ أو احذفه إن كان يجب أن يستجيب المعرَّف.',
  securityUpgradeImpactItemOverlayOrphan:
    '{{kind}} «{{name}}»: تخصيصك مرتبط بالحزمة {{package}} التي لم تعد توفّر هذا العنصر، لذا يُقدَّم عنصرًا مستقلًا. إن أُعيدت تسمية العنصر فخصّص الاسم الجديد واحذف هذا؛ وإن أُزيل فاحذفه أو أبقِه.',
  securityUpgradeImpactItemFieldCollision:
    'الحقل «{{field}}» في {{object}}: تعرّفه أكثر من حزمة ({{packages}})، والتعريف الأخير يحلّ محل البقية. إن لم يكن حقل الامتداد مقصودًا ليحلّ محل الآخر فأعد تسميته.',
  securityUpgradeImpactItemRefusedObjectRow:
    'الكائن {{object}}: تخصيصك مرتبط بالحزمة {{package}}، لكن الكائن مملوك للحزمة {{owner}}، لذا لا يُقدَّم تخصيصك. انقله إلى كائن باسم خاص به، أو اربطه بالحزمة {{owner}}.',
  securityUpgradeImpactItemRelocatedNav:
    'التطبيق «{{app}}»: لم تعد مجموعة التنقل «{{group}}» موجودة، لذا نُقلت عناصرها ({{items}}) إلى المستوى الأعلى من التطبيق. وجّهها إلى مجموعة موجودة في التطبيق.',
  securityUpgradeImpactItemSettingOrphan:
    'الإعداد «{{setting}}»: لم يعد معرّفًا، لذا لا تُقرأ قيمته المحفوظة أبدًا وتُطبَّق القيمة الافتراضية. إن أُعيدت تسميته فاضبط الإعداد الجديد على القيمة التي تريدها؛ وإلا فلا حاجة إلى أي إجراء.',
  securityUpgradeImpactItemMore:
    'هناك {{count}} عنصرًا آخر غير مدرج هنا؛ القائمة الكاملة في حدث هذا الإشعار ضمن الإعداد › الإشعارات › أحداث الإشعارات.',
  securityAccessUpgradeNoticeTitle: 'غيّرت ترقيةٌ ما تشمله إعدادات الوصول لديك',
  securityAccessUpgradeNoticeBody:
    'أعادت ترقية حزمة تسمية قاعدة مشاركة أو مجموعة أذونات أو منصب أو قدرة تسمّيها إعدادات الوصول لديك، أو أزالتها، أو تعارضت معها في الاسم. لم يُغيَّر شيء. راجع كل عنصر أدناه واتّبع الخطوة المقترحة:\n• {{findings}}\nجميع النتائج في حدث هذا الإشعار ضمن الإعداد › الإشعارات › أحداث الإشعارات.',
  securityAccessUpgradeNoticeBodyNoAction:
    'أزالت ترقية حزمة عناصر وصول تسمّيها إعداداتك. لم يُغيَّر شيء، ولا شيء هنا يحتاج إلى إجراء منك:\n• {{findings}}\nجميع النتائج في حدث هذا الإشعار ضمن الإعداد › الإشعارات › أحداث الإشعارات.',
  securityAccessAdjustmentNoticeTitle: 'تختلف تعديلات الوصول لديك عن التطبيق',
  securityAccessAdjustmentNoticeBody:
    'تختلف تعديلات الوصول التي أجريتها عمّا يوفّره التطبيق، ولم تتم ترقية التطبيق منذ أن أجريتها. لم يُغيَّر شيء. راجع كل عنصر أدناه واتّبع الخطوة المقترحة:\n• {{findings}}\nجميع النتائج في حدث هذا الإشعار ضمن الإعداد › الإشعارات › أحداث الإشعارات.',
  securityAccessAdjustmentNoticeBodyNoAction:
    'تختلف تعديلات الوصول التي أجريتها عمّا يوفّره التطبيق، ولم تتم ترقية التطبيق منذ أن أجريتها. لم يُغيَّر شيء، ولا شيء هنا يحتاج إلى إجراء منك:\n• {{findings}}\nجميع النتائج في حدث هذا الإشعار ضمن الإعداد › الإشعارات › أحداث الإشعارات.',
  securityAccessUpgradeAdjustmentNoticeBody:
    'تمت ترقية التطبيق، وتختلف تعديلات الوصول التي أجريتها عمّا يوفّره الآن أو لم تعد سارية. لم يُغيَّر شيء. راجع كل عنصر أدناه واتّبع الخطوة المقترحة:\n• {{findings}}\nجميع النتائج في حدث هذا الإشعار ضمن الإعداد › الإشعارات › أحداث الإشعارات.',
  securityAccessUpgradeAdjustmentNoticeBodyNoAction:
    'تمت ترقية التطبيق، وتختلف تعديلات الوصول التي أجريتها عمّا يوفّره الآن أو لم تعد سارية. لم يُغيَّر شيء، ولا شيء هنا يحتاج إلى إجراء منك:\n• {{findings}}\nجميع النتائج في حدث هذا الإشعار ضمن الإعداد › الإشعارات › أحداث الإشعارات.',
  securityAccessUpgradeKindPermissionSet: 'مجموعة الأذونات',
  securityAccessUpgradeKindPosition: 'المنصب',
  securityAccessUpgradeKindSharingRule: 'قاعدة المشاركة',
  securityAccessUpgradeItemReEnablement:
    '{{kind}} «{{name}}»: لقد أوقفت هذا العنصر، والحزمة {{package}} لم تعد توفّر هذا الاسم لكنها توفّر الآن {{candidates}} التي لا يشملها أي إيقاف؛ قد يكون أحدها العنصر نفسه وقد عاد نشطًا باسم جديد. راجعها وأوقف العنصر الذي أُعيدت تسميته.',
  securityAccessUpgradeItemOrphanSwitchedOff:
    '{{kind}} «{{name}}»: لقد أوقفت هذا العنصر، ولم تعد أي حزمة مثبّتة توفّره، لذا لا يشمل الإيقاف شيئًا. إن أُعيدت تسميته فأوقف الاسم الجديد أيضًا؛ وإلا فلا حاجة إلى أي إجراء.',
  securityAccessUpgradeItemOrphanNoEffect:
    '{{kind}} «{{name}}»: يشير مفتاح هذا العنصر إلى عنصر لم تعد أي حزمة مثبّتة توفّره، ولا أثر له. لا حاجة إلى أي إجراء.',
  securityAccessUpgradeItemCollision:
    'قاعدة المشاركة «{{name}}»: قاعدة مشاركة محفوظة هنا تحمل اسم قاعدة مشاركة تعلنها حزمة، لذا تُطبَّق القاعدة المحفوظة ولا تُطبَّق القاعدة المعلنة. أعد تسمية القاعدة المحفوظة، وأوقف القاعدة المعلنة إن كان يجب ألا تمنح وصولًا.',
  securityAccessUpgradeItemBrokenObjects:
    '{{kind}} «{{name}}»: يسمّي هذا العنصر كائنات لم تعد موجودة في الحزم المثبتة ({{missing}})، لذا لا يمنح هذا الجزء شيئًا. عدّله ليسمّي ما توفّره الحزمة بعد الترقية، أو أزل هذه الأسماء.',
  securityAccessUpgradeItemBrokenFields:
    '{{kind}} «{{name}}»: يسمّي هذا العنصر حقولًا لم تعد موجودة في الحزم المثبتة ({{missing}})، لذا لا يمنح هذا الجزء شيئًا. عدّله ليسمّي ما توفّره الحزمة بعد الترقية، أو أزل هذه الأسماء.',
  securityAccessUpgradeItemBrokenCapabilities:
    '{{kind}} «{{name}}»: يسمّي هذا العنصر قدرات لم تعد موجودة في الحزم المثبتة ({{missing}})، لذا لا يمنح هذا الجزء شيئًا. عدّله ليسمّي ما توفّره الحزمة بعد الترقية، أو أزل هذه الأسماء.',
  securityAccessUpgradeItemUncoveredReadDeny:
    'مجموعة الأذونات «{{name}}»: تمنح {{object}}، بينما تُخفي المجموعة «{{managedSet}}» من الحزمة {{package}} حقوله {{fields}}؛ وليس لهذه المجموعة إدخالات لها، لذا تبقى مرئية من خلالها. إن نُسخت هذه المجموعة من «{{managedSet}}» فأضف إدخالات تُخفي هذه الحقول.',
  securityAccessUpgradeItemUncoveredEditDeny:
    'مجموعة الأذونات «{{name}}»: تمنح تعديل {{object}}، بينما تجعل المجموعة «{{managedSet}}» من الحزمة {{package}} حقوله {{fields}} للقراءة فقط؛ وليس لهذه المجموعة إدخالات لها، لذا تبقى قابلة للتعديل من خلالها. إن نُسخت هذه المجموعة من «{{managedSet}}» فأضف إدخالات تجعل هذه الحقول للقراءة فقط.',
  securityAccessUpgradeItemMore: 'هناك {{count}} عنصرًا آخر غير مدرج هنا.',
  securityAccessUpgradeAgentCeilingClampsVariable:
    'عدد مجموعات الأذونات التي توفرها حزمة وتحمل أذونات لا يتلقاها حساب خدمة الذكاء الاصطناعي أبدًا، بينما تحملها حسابات خدمة الذكاء الاصطناعي.',
  securityAccessUpgradeItemAgentCeilingClamp:
    "مجموعة الأذونات '{{name}}' من الحزمة {{package}}: تحملها حسابات خدمة الذكاء الاصطناعي ({{accounts}})، وهي تحمل الآن {{items}}، التي لا يتلقاها حساب خدمة الذكاء الاصطناعي أبدًا، لذا تحصل هذه الحسابات على أقل مما تنص عليه المجموعة. لم تُرفض الترقية. لكي تقرأ كل سجلات كائن ما، اضبط في الإعداد نطاق القراءة لذلك الكائن على المؤسسة بأكملها لهذه المجموعة، واترك عرض الكل معطلًا.",
  securityAccessUpgradeKindObject: 'الكائن',
  securityAccessUpgradeItemAdjustmentTighteningLost:
    '{{kind}} «{{name}}»: كان تعديلك على {{missing}} يقيّد الوصول، ولم يعد الإصدار الجديد من التطبيق يوفّر {{missing}} بهذا الاسم. إن أُعيدت تسميته فلم يعد هذا التقييد ساريًا في الإصدار الجديد: اضبطه من جديد في الإعداد.',
  securityAccessUpgradeItemAdjustmentTighteningLostRenamed:
    '{{kind}} «{{name}}»: أعاد التطبيق تسمية {{missing}} إلى {{renamedTo}}، وبقي تعديلك على الاسم القديم، لذا لم يعد هذا التقييد ساريًا في الإصدار الجديد. اضبطه من جديد على {{renamedTo}} في الإعداد.',
  securityAccessUpgradeItemAdjustmentNotApplied:
    'الكائن {{name}}: لم يعد الإصدار الجديد من التطبيق يسمح بتعديل مستوى الظهور الافتراضي له، لذا لم يعد إعدادك «{{value}}» ساريًا. راجع الوصول إلى الكائن في الإعداد.',
  securityAccessUpgradeItemAdjustmentWider:
    '{{kind}} «{{name}}»، {{cell}}: قيمة التطبيق هي «{{appValue}}»؛ وإعدادك «{{value}}» لا يزال ساريًا وهو أوسع من قيمة التطبيق. راجعه في الإعداد: اعتمد قيمة التطبيق أو أبقِ على قيمتك.',
  securityAccessUpgradeItemAdjustmentUnreadable:
    '{{kind}} «{{name}}»: لا يمكن تطبيق تعديلك ({{reason}})، لذا لا يمنح أي شيء إلى أن تصلح التعديل أو تحذفه في الإعداد.',
  securityAccessUpgradeItemAdjustmentUnreadableObject:
    'الكائن {{name}}: إعداد مستوى الظهور الافتراضي {{value}} ليس قيمة يقبلها، لذا يُقدَّم الكائن لمالكه فقط إلى أن تضبطه من جديد في الإعداد.',
  securityAccessUpgradeItemAdjustmentNarrower:
    '{{kind}} «{{name}}»، {{cell}}: قيمة التطبيق هي «{{appValue}}»؛ وإعدادك «{{value}}» لا يزال ساريًا وهو أضيق من قيمة التطبيق. لا حاجة إلى أي إجراء؛ لاستخدام قيمة التطبيق اعتمدها في الإعداد.',
  securityAccessUpgradeItemAdjustmentEqual:
    '{{kind}} «{{name}}»، {{cell}}: أصبح إعدادك «{{value}}» مطابقًا لقيمة التطبيق. يمكن تنظيفه في الإعداد؛ ولا يتغيّر شيء إن بقي.',
  securityAccessUpgradeItemAdjustmentOrphan:
    '{{kind}} «{{name}}»: لم يعد لتعديلك على {{missing}} أي أثر، لأن التطبيق لم يعد يوفّره. يمكن تنظيفه في الإعداد.',
  securityAccessUpgradeItemAdjustmentVendorAddedSet:
    '{{kind}} «{{name}}»: يضيف الإصدار الجديد من التطبيق إليه مجموعة الأذونات {{set}}، وهي سارية إلى جانب تعديلك. لا حاجة إلى أي إجراء.',
  securityAccessUpgradeAdjustmentAcknowledgeRequired:
    'تغيّر هذه الترقية هذا العنصر مقارنةً بالإصدار المثبّت، لذا تحتاج الترقية إلى تأكيدك.',
  securityAccessUpgradeAdjustmentAcknowledgeUnchanged:
    'لم يتغيّر هذا العنصر مقارنةً بالإصدار المثبّت، لذا لا يحتاج إلى تأكيد.',
  securityPairInstallVersionGapNewer:
    'أُجري هذا التخصيص على الإصدار {{madeOn}} من التطبيق؛ والإصدار المثبّت هنا هو {{installed}} ولا يحتوي على {{missing}}. رقِّ التطبيق أولًا إلى {{madeOn}} أو أحدث.',
  securityPairInstallVersionGapMissing:
    'لا يحتوي إصدار التطبيق المثبّت هنا ({{installed}}) على {{missing}} الذي يشير إليه هذا التخصيص. رقِّ التطبيق أولًا إلى إصدار يحتوي عليه.',
};
