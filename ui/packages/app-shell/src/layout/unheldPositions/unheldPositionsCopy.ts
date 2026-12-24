// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The words of the notice that lists an app's positions nobody holds
 * (objectstack#44221), in the designer locale (`useMetadataLocale`): `zh` for
 * a Chinese session, `en` for every other language, as Setup's positions
 * pages answer — the dialog opens the Members tab's own add dialog, whose
 * words come the same way.
 *
 * Placeholders are `{token}`, filled by `fill`; an English noun that follows a
 * count is `{token|singular|plural}`.
 */

import { isZhLocale } from '../../views/metadata-admin/schema-field-label.js';
import { useMetadataLocale } from '../../views/metadata-admin/i18n.js';
import { fill } from '../../views/setup/positions/positionsCopy.js';

const EN = {
  'line': '{app} has {n} {n|position|positions} nobody holds yet. Some of its features may stay closed until you assign people.',
  'assign': 'Assign',
  'putAway': 'Don’t show again',

  'title': 'Assign the positions of {app}',
  'subtitle': 'Nobody holds these positions yet. What a position allows applies to the people you assign to it.',
  'loading': 'Loading…',
  'readFailed': 'The positions could not be read: {reason}',
  'readFailedNoReason': 'The positions could not be read.',
  'retry': 'Try again',
  'assignSelf': 'Assign to me',
  'assignSelfOf': 'Assign to me: {position}',
  'choose': 'Choose people',
  'chooseOf': 'Choose people: {position}',
  'heldBySelf': 'Assigned to you',
  'held': 'Assigned',
  'working': 'Saving…',
  'reloadOnClose': 'The page reloads when you close this window, so that it shows what your new position allows.',
  'reloadByHand': 'This page has unsaved changes. Save them first, then reload the page to see what your new position allows.',
  'reload': 'Reload',
  'done': 'Done',
};

export type UnheldPositionsCopyKey = keyof typeof EN;

const ZH: Record<UnheldPositionsCopyKey, string> = {
  'line': '「{app}」有 {n} 个岗位还没有人担任。指派之前，应用的部分功能可能用不了。',
  'assign': '去指派',
  'putAway': '不再提示',

  'title': '指派「{app}」的岗位',
  'subtitle': '下面的岗位还没有人担任。岗位的权限只对你指派的人生效。',
  'loading': '正在加载…',
  'readFailed': '没有读到岗位：{reason}',
  'readFailedNoReason': '没有读到岗位。',
  'retry': '重试',
  'assignSelf': '指派给我',
  'assignSelfOf': '指派给我：{position}',
  'choose': '选择人员',
  'chooseOf': '选择人员：{position}',
  'heldBySelf': '已指派给你',
  'held': '已指派',
  'working': '正在保存…',
  'reloadOnClose': '关闭这个窗口后页面会刷新，新岗位的权限随即显示出来。',
  'reloadByHand': '页面上有还没保存的修改。请先保存，再刷新页面，新岗位的权限才会显示出来。',
  'reload': '刷新页面',
  'done': '完成',
};

/** The copy for one locale: `zh` for a Chinese locale, `en` otherwise. */
export function unheldPositionsCopy(locale: string): Record<UnheldPositionsCopyKey, string> {
  return isZhLocale(locale) ? ZH : EN;
}

export type UnheldPositionsC = (key: UnheldPositionsCopyKey, values?: Record<string, string | number>) => string;

/** A formatter over the copy in the designer locale. */
export function useUnheldPositionsCopy(): UnheldPositionsC {
  const table = unheldPositionsCopy(useMetadataLocale());
  return (key, values) => (values ? fill(table[key], values) : table[key]);
}
