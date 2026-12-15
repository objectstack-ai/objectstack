// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The words Setup's access overview says (objectstack#41282, phase 1), in the
 * designer locale: `zh` for a Chinese session, `en` for every other language,
 * as `positionsCopy.ts` answers.
 *
 * The `zh` values are the approved mockup's copy, word for word
 * (`mockups/positions-v6.html`, screen `ao`); the states the mockup does not
 * draw (loading, a failed read, an unserved read, a read-only admin) are said
 * the way the positions pages say them.
 */

import { isZhLocale } from '../../metadata-admin/schema-field-label.js';
import { useMetadataLocale } from '../../metadata-admin/i18n.js';
import { fill } from '../positions/positionsCopy.js';

const EN = {
  'title': 'Access Overview',
  'subtitle': 'Who can use each object, and who sees its records by default. Administrators can always access everything and are not listed.',
  'explain': 'Check if someone can access',
  'search': 'Search objects or apps',
  'filter.all': 'All {n}',
  'filter.adminOnly': 'Admins only {n}',
  'byPosition': 'View by position…',
  'byPosition.option': '{position} · {n} people',
  'col.object': 'Object',
  'col.who': 'Who can use it',
  'col.default': 'Who sees records by default',
  'adminOnly.badge': 'Admins only',
  'adminOnly.hint': 'Not given to any position yet. Add this object in a permission set.',
  'exceptions': '{n} more (personal exceptions)',
  'exceptions.unknown': 'Personal exceptions are not counted here: you cannot read grant records, or there are too many to count.',
  'noPosition.unknown': 'No position (personal exceptions not counted)',
  'owd.private': 'Only the owner',
  'owd.public_read': 'Everyone can see',
  'owd.public_read_write': 'Everyone can see and edit',
  'owd.controlled_by_parent': 'Follows its parent record',
  'owd.platform': 'Platform object, cannot be changed',
  'system.more': '{n} more system objects',
  'system.hint': 'Users, position members, notifications, audit logs… (maintained by the platform; who sees records by default cannot be changed)',
  'noMatch': 'No object matches.',
  'readOnly': 'You can view this page but not change it.',
  'loading': 'Loading…',
  'failed': 'Could not read the access overview: {reason}',
  'unserved': 'This deployment does not serve the access overview.',
  'retry': 'Try again',
  'more': 'Show {n} more',
  'app.platform': 'Platform',
  'crumb': 'Access Overview',
  'notAllowed': 'Opening the access overview needs the {capability} capability.',
};

export type AccessOverviewCopyKey = keyof typeof EN;

const ZH: Record<AccessOverviewCopyKey, string> = {
  'title': '访问总览',
  'subtitle': '每个对象谁能用、默认谁能看到记录。管理员始终可以访问，不在此列出。',
  'explain': '查某个人能否访问',
  'search': '搜索对象或应用',
  'filter.all': '全部 {n}',
  'filter.adminOnly': '仅管理员 {n}',
  'byPosition': '按岗位查看…',
  'byPosition.option': '{position} · {n} 人',
  'col.object': '对象',
  'col.who': '谁能用',
  'col.default': '默认谁能看到记录',
  'adminOnly.badge': '仅管理员',
  'adminOnly.hint': '还没有给任何岗位。在权限集里添加这个对象。',
  'exceptions': '另有 {n} 人（个人例外）',
  'exceptions.unknown': '这里没有统计个人例外：你无权查看授权记录，或人数太多无法统计。',
  'noPosition.unknown': '没有岗位可用（个人例外未统计）',
  'owd.private': '只有负责人能看',
  'owd.public_read': '所有人能看',
  'owd.public_read_write': '所有人都能看和改',
  'owd.controlled_by_parent': '跟随所属的主记录',
  'owd.platform': '平台对象，不能修改',
  'system.more': '另有 {n} 个系统对象',
  'system.hint': '用户、岗位成员、通知、审计日志……（平台维护，默认谁能看到记录不能修改）',
  'noMatch': '没有符合条件的对象。',
  'readOnly': '你可以查看这一页，但不能修改。',
  'loading': '加载中…',
  'failed': '读取访问总览没有成功：{reason}',
  'unserved': '当前部署没有提供访问总览。',
  'retry': '重试',
  'more': '再显示 {n} 个',
  'app.platform': '平台',
  'crumb': '访问总览',
  'notAllowed': '打开访问总览需要 {capability} 权限。',
};

/** The copy for one locale: `zh` for a Chinese locale, `en` otherwise. */
export function accessOverviewCopy(locale: string): Record<AccessOverviewCopyKey, string> {
  return isZhLocale(locale) ? ZH : EN;
}

/** The copy in the designer locale, and a formatter over it. */
export function useAccessOverviewCopy(): {
  locale: string;
  c: (key: AccessOverviewCopyKey, values?: Record<string, string | number>) => string;
} {
  const locale = useMetadataLocale();
  const table = accessOverviewCopy(locale);
  return { locale, c: (key, values) => (values ? fill(table[key], values) : table[key]) };
}
