// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The words Setup's upgrade notices say (objectstack#41804), in the designer
 * locale: `zh` for a Chinese session, `en` for every other language, as
 * `positionsCopy.ts` answers.
 *
 * The `zh` sentences are the phase-2 design's, word for word, where it gives
 * one (`phase2-customization-design.md` on the evidence branch of
 * epic objectstack#41276: S8 (c), S9, S32, S34 (f), S35 case 1, S36 (c)); the
 * default-visibility value names in them are the design's too
 * (「仅负责人」「所有人可查看」). The subtitle also names the permission sets apps
 * suggest, which the page lists since objectstack#42698.
 *
 * A cell, its operation and a value are not in this table: they are the
 * served access vocabulary (`../accessVocabularyWords.ts`), the words the
 * permission-set page and the server's access notice say too. The formatter
 * answers those keys (`cell.*`, `value.*`, `obj.*`, `scope.*`, `apps.*`) from it.
 */

import * as React from 'react';
import { isZhLocale } from '../../metadata-admin/schema-field-label.js';
import { useMetadataLocale } from '../../metadata-admin/i18n.js';
import { fill } from '../positions/positionsCopy.js';
import { fillAccessWord, isAccessWordKey, useAccessWords, type AccessWordKey } from '../accessVocabularyWords.js';

const EN = {
  'title': 'Upgrade Notices',
  'subtitle': 'Decide here where your access adjustments differ from an upgraded app’s new values. Permission sets apps suggest for every member are listed too. An upgrade never changes an adjustment by itself.',
  'loading': 'Loading…',
  'failed': 'Could not read the upgrade notices: {reason}',
  'retry': 'Retry',
  'notAllowed': 'Only administrators who manage metadata can see and act on upgrade notices.',
  'emptyTitle': 'No upgrade notices',
  'empty': 'Every adjustment your organization made is in step with the apps installed now.',
  'group.attention': 'Needs your attention',
  'group.attentionHint': 'These adjustments either no longer take effect, or give more than the app’s default.',
  'group.app': '{app} {version}',
  'planOnly': 'The upgrade plan of {apps} lists the permission sets the app added to positions you adjusted; this page cannot (the app was not installed through the marketplace).',

  'subject.visibility': '“{object}” default visibility',
  'subject.setCell': '“{set}” · “{cell}”',
  'subject.set': 'Permission set “{set}”',
  'subject.position': 'Position “{position}”',
  'subject.positionSet': 'Position “{position}” · permission set “{set}”',

  'sentence.wider': '{subject}: app {version}’s default is “{app}”. Your setting is “{mine}”, still in force, wider than the app’s default.',
  'sentence.widerNoVersion': '{subject}: the app’s default is “{app}”. Your setting is “{mine}”, still in force, wider than the app’s default.',
  'sentence.narrower': '{subject}: the app’s default is “{app}”. Your setting is “{mine}”, still in force.',
  'sentence.positionAdded': '{subject}: you added this set and the app does not grant it. Still in force, wider than the app’s default.',
  'sentence.positionRemoved': '{subject}: you left out this set the app grants. Still in force.',
  'sentence.equal': '{subject}: same as the app default, can be cleaned up.',
  'sentence.harmless': '{subject}: this adjustment no longer has any effect.',
  'sentence.lost': '{subject}: this tightening no longer takes effect in the new version. Set it again.',
  'sentence.renamed': 'The app renamed the position to “{name}”.',
  'sentence.unreadable': '{subject}: this adjustment cannot be read ({reason}), so it does not apply. Delete it, then set it again.',
  'sentence.vendorAdded': 'The app added permission set “{set}” to “{position}”; it is in force.',

  'action.adopt': 'Adopt the app’s default',
  'action.cleanup': 'Clean up',
  'action.moveToNewName': 'Move to the new name',
  'action.deleteAdjustment': 'Delete this adjustment',
  'row.keep': 'Keep my settings',
  'suggestions.open': 'Review',

  'confirm.adoptTitle': 'Adopt the app’s default?',
  'confirm.adoptBody': '{subject}: the app’s value “{app}” gives more than your setting “{mine}”. The people it applies to gain access as soon as you confirm.',
  'confirm.cleanupTitle': 'Clean up this adjustment?',
  'confirm.cleanupBody': '{subject}: the app’s new version no longer has it, so this adjustment does nothing. Cleaning up only deletes the entry, and nobody’s access changes.',
  'confirm.cleanupLiftsBody': '{subject}: what this permission set gives does not change. Anyone whose other permission set allows the following will be able to do it once you confirm:',
  'confirm.deleteTitle': 'Delete this adjustment?',
  'confirm.widensBody': '{subject}: once you confirm, the holders can do more than now:',
  'confirm.moveTitle': 'Move the adjustment to “{name}”?',
  'confirm.moveBody': 'The adjustment of “{old}” is written under “{name}”, and the row under the old name is deleted. The position’s sets stay what they were before the upgrade.',
  'confirm.keepTitle': 'Keep your settings on {subject}?',
  'confirm.keepBody': '{n|The|All} {n} {n|adjustment|adjustments} of {subject} {n|stays as it is|stay as they are}, recorded as checked against app {version}. {n|It leaves|They leave} this page; the boot report and the next upgrade plan still list {n|it|them}.',
  'confirm.ok': 'Confirm',
  'confirm.cancel': 'Cancel',

  'done.adopt': 'Adopted the app’s default.',
  'done.cleanup': 'Cleaned up.',
  'done.moveToNewName': 'Moved to “{name}”.',
  'done.deleteAdjustment': 'Adjustment deleted.',
  'done.keep': 'Kept your settings on {subject}.',
  'refused': 'Not done: {reason}',
  'refusedFallback': 'the server refused the change (HTTP {status})',
  'readBeforeFailed': 'the current adjustment could not be read',

  'banner.set': 'The app’s upgrade touched this set’s adjustment: {n} {n|notice|notices}.',
  'banner.position': 'The app’s upgrade touched this position’s adjustment: {n} {n|notice|notices}.',
  'banner.renamed': 'The app’s upgrade renamed this position. The tightening you set under its old name is not in force here.',
  'banner.object': '{n} upgrade {n|notice|notices}',
  'banner.open': 'Open upgrade notices',
};

export type UpgradeNoticesCopyKey = keyof typeof EN;

const ZH: Record<UpgradeNoticesCopyKey, string> = {
  'title': '应用升级提示',
  'subtitle': '应用升级之后，本组织的调整和应用新值不一样时，在这里逐条决定；应用建议给全体成员的权限集也列在这里。升级不会自己改动任何一处调整。',
  'loading': '正在加载…',
  'failed': '读取升级提示没有成功：{reason}',
  'retry': '重试',
  'notAllowed': '只有能管理元数据的管理员可以查看和处理升级提示。',
  'emptyTitle': '没有升级提示',
  'empty': '本组织的每一处调整都和现在安装的应用对得上。',
  'group.attention': '需要处理',
  'group.attentionHint': '这些调整要么在新版本里不再生效，要么比应用默认更宽。',
  'group.app': '{app} {version}',
  'planOnly': '{apps} 给你调整过的岗位新增了哪些权限集，只有升级计划里列得出来；这一页列不出（这个应用不是从应用市场安装的）。',

  'subject.visibility': '「{object}」的默认可见范围',
  'subject.setCell': '「{set}」·「{cell}」',
  'subject.set': '权限集「{set}」',
  'subject.position': '岗位「{position}」',
  'subject.positionSet': '岗位「{position}」·权限集「{set}」',

  'sentence.wider': '{subject}：应用 {version} 的默认是「{app}」。你的设置是「{mine}」，仍在生效，比应用默认更宽。',
  'sentence.widerNoVersion': '{subject}：应用的默认是「{app}」。你的设置是「{mine}」，仍在生效，比应用默认更宽。',
  'sentence.narrower': '{subject}：应用的默认是「{app}」。你的设置是「{mine}」，仍在生效。',
  'sentence.positionAdded': '{subject}：这是你加上的，应用没有给，仍在生效，比应用默认更宽。',
  'sentence.positionRemoved': '{subject}：应用给了，你去掉了，仍在生效。',
  'sentence.equal': '{subject}：与应用默认相同，可以清理。',
  'sentence.harmless': '{subject}：这处调整不再起作用。',
  'sentence.lost': '{subject}：这处收紧在新版本里不再生效，请重新设置。',
  'sentence.renamed': '应用把这个岗位改名为「{name}」。',
  'sentence.unreadable': '{subject}：这份调整读不出来（{reason}），它不起作用。删除后重新设置。',
  'sentence.vendorAdded': '应用给「{position}」新增了权限集「{set}」，已生效。',

  'action.adopt': '采用应用默认',
  'action.cleanup': '清理',
  'action.moveToNewName': '迁到新名字',
  'action.deleteAdjustment': '删除这份调整',
  'row.keep': '保持我的设置',
  'suggestions.open': '去处理',

  'confirm.adoptTitle': '采用应用默认？',
  'confirm.adoptBody': '{subject}：应用的值「{app}」比你的设置「{mine}」更宽。确认之后，相关的人马上会多出这些权限。',
  'confirm.cleanupTitle': '清理这处调整？',
  'confirm.cleanupBody': '{subject}：应用的新版本里已经没有它，这处调整不起作用。清理只删掉这条记录，没有人的权限会变化。',
  'confirm.cleanupLiftsBody': '{subject}：这份权限集给的权限不变。如果有人的另一份权限集允许下面这些，确认之后这个人就能做到：',
  'confirm.deleteTitle': '删除这份调整？',
  'confirm.widensBody': '{subject}：确认之后，持有人会比现在多出：',
  'confirm.moveTitle': '把调整迁到「{name}」？',
  'confirm.moveBody': '「{old}」上的调整会写到「{name}」下，旧名字下的那一行会删除。这个岗位的权限集和升级前一样。',
  'confirm.keepTitle': '保持{subject}的设置？',
  'confirm.keepBody': '{subject}的 {n} 处调整都按现在的样子保留，记为已对照应用 {version} 确认过。它们从这一页收起；启动报告和下次升级计划照常列出。',
  'confirm.ok': '确认',
  'confirm.cancel': '取消',

  'done.adopt': '已采用应用默认。',
  'done.cleanup': '已清理。',
  'done.moveToNewName': '已迁到「{name}」。',
  'done.deleteAdjustment': '已删除这份调整。',
  'done.keep': '已保持{subject}的设置。',
  'refused': '没有完成：{reason}',
  'refusedFallback': '服务器拒绝了这次修改（HTTP {status}）',
  'readBeforeFailed': '读不到当前的调整',

  'banner.set': '应用升级碰到了这个权限集的调整：{n} 条提示。',
  'banner.position': '应用升级碰到了这个岗位的调整：{n} 条提示。',
  'banner.renamed': '应用升级时给这个岗位改了名，你在旧名字下做的收紧在这里没有生效。',
  'banner.object': '{n} 条升级提示',
  'banner.open': '查看升级提示',
};

/** The copy for one locale: `zh` for a Chinese locale, `en` otherwise. */
export function upgradeNoticesCopy(locale: string): Record<UpgradeNoticesCopyKey, string> {
  return isZhLocale(locale) ? ZH : EN;
}

export type UpgradeNoticesC = (
  key: UpgradeNoticesCopyKey | AccessWordKey,
  values?: Record<string, string | number>,
) => string;

/** The copy in the designer locale, the access words in the console's, and a formatter over both. */
export function useUpgradeNoticesCopy(): { locale: string; c: UpgradeNoticesC } {
  const locale = useMetadataLocale();
  const table = upgradeNoticesCopy(locale);
  const words = useAccessWords();
  const c = React.useCallback<UpgradeNoticesC>(
    (key, values) => {
      if (isAccessWordKey(key)) return fillAccessWord(words[key], values);
      return values ? fill(table[key], values) : table[key];
    },
    [table, words],
  );
  return { locale, c };
}
