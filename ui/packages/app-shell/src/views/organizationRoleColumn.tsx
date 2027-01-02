// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The "Organization role" column of Setup → Users (objectstack#48186): what
 * each user is in the ACTIVE organization (owner, admin, member …).
 *
 * The role is a membership's (`sys_member.role`), one per user and
 * organization, so `sys_user` has no field for it and none of its views can
 * name one. The console draws it:
 *
 * - the list's data source answers `sys_user` with one more read-only field,
 *   marked as one only a draft has (`createPreviewFormDataSource`). `ListView`
 *   then draws it and keeps it out of every request it sends: no select, sort,
 *   filter or group names it, and the export leaves it out;
 * - each page of users the list reads is followed by one read of their
 *   `sys_member` rows in the active organization, which fills the field. Every
 *   refresh of the list reads the memberships again.
 *
 * A user who is no member of the organization has an empty cell. So has every
 * user when the memberships cannot be read: the list never fails over them.
 *
 * ⛔ The column is laid over the columns the list draws, never into the view:
 * a shared view that stored it would name a field `sys_user` does not declare,
 * and the save would be refused. A reader's own view may hold it: "Save as my
 * view" keeps the list they see ({@link OrganizationRoleColumn.inOwnView}), and
 * a shared view made from that one leaves it out
 * ({@link OrganizationRoleColumn.inSharedView}).
 */

import { useCallback, useMemo, useRef } from 'react';
import type { DataSource, ListViewSchema } from '@object-ui/types';
import { useAuth } from '@object-ui/auth';
import { columnIdentity } from '@object-ui/core';
import { resolveBuiltInLanguage, useObjectTranslation } from '@object-ui/i18n';
import { loadSettingsPagesCatalogue } from '@object-ui/i18n/namespaces/settings-pages';
import { resolveOrgRoleLabel, type OrgTranslate } from '../console/organizations/orgRoleLabel.js';
import { createPreviewFormDataSource } from '../utils/previewFormDataSource.js';
import { MEMBERSHIP_OBJECT } from './metadata-admin/organization-members.js';
import type { ListViewPreference } from './listDraftStore.js';

const USERS_OBJECT = 'sys_user';
/** The list Setup → Users opens. The object's other lists name their own columns. */
const USERS_VIEW = 'all_users';
/** The column's name, one `sys_user` declares no field under. */
export const ORGANIZATION_ROLE_COLUMN = 'organization_role';
/** The column it follows. */
const AFTER_COLUMN = 'email';
/** How many users one membership read names. */
const USERS_PER_READ = 50;

type Columns = ListViewSchema['columns'];
type Row = Record<string, unknown>;

/** The column's heading in `language`, English where its words cannot be fetched. */
async function columnLabel(language: string): Promise<string> {
  try {
    const words = await loadSettingsPagesCatalogue(resolveBuiltInLanguage(language) ?? 'en');
    const label = (words.usersList as { organizationRole?: unknown } | undefined)?.organizationRole;
    if (typeof label === 'string') return label;
  } catch {
    // Said in English below.
  }
  return 'Organization role';
}

const rowsOf = (answer: unknown): Row[] => {
  const rows = Array.isArray(answer) ? answer : (answer as { data?: unknown } | null)?.data;
  return Array.isArray(rows) ? (rows as Row[]) : [];
};

/** Each of `userIds`' role in `organizationId`; empty when the memberships cannot be read. */
async function readRoles(ds: DataSource, organizationId: string, userIds: readonly string[]): Promise<Map<string, unknown>> {
  const pages: string[][] = [];
  for (let at = 0; at < userIds.length; at += USERS_PER_READ) pages.push(userIds.slice(at, at + USERS_PER_READ));
  const answers = await Promise.all(pages.map((ids) => ds
    .find(MEMBERSHIP_OBJECT, {
      $select: ['user_id', 'role'],
      $filter: { organization_id: organizationId, user_id: { $in: ids } },
      $top: ids.length,
    })
    .then(rowsOf, () => [])));
  return new Map(answers.flat().map((member) => [String(member.user_id), member.role]));
}

/**
 * `ds` as the Users list reads it: `sys_user` with the role column, and each
 * page of users with their roles in `organizationId`. With no organization the
 * field is there and empty, for a reader's own view that holds the column.
 */
export function organizationRoleDataSource(
  ds: DataSource,
  { organizationId, language, t, addable = false }: {
    organizationId: string | null;
    language: string;
    t: OrgTranslate;
    /** Offer the column among the fields a reader may add: on their own views only. */
    addable?: boolean;
  },
): DataSource {
  const find: DataSource['find'] = async (resource, params) => {
    if (resource !== USERS_OBJECT) return ds.find(resource, params);
    // The list learns its fields a render after its columns, so its first read may name this one.
    const answer = await ds.find(resource, Array.isArray(params?.$select)
      ? { ...params, $select: params.$select.filter((field) => field !== ORGANIZATION_ROLE_COLUMN) }
      : params);
    const ids = [...new Set(rowsOf(answer).map((row) => row.id).filter((id) => id != null && id !== '').map(String))];
    if (!organizationId || ids.length === 0) return answer;
    const roles = await readRoles(ds, organizationId, ids);
    if (roles.size === 0) return answer;
    const fill = (row: Row) => (roles.has(String(row.id))
      ? { ...row, [ORGANIZATION_ROLE_COLUMN]: resolveOrgRoleLabel(roles.get(String(row.id)), t) }
      : row);
    return (Array.isArray(answer)
      ? (answer as Row[]).map(fill)
      : { ...answer, data: rowsOf(answer).map(fill) }) as Awaited<ReturnType<DataSource['find']>>;
  };
  const reads = new Proxy(ds, {
    get(target, prop) {
      if (prop === 'find') return find;
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return createPreviewFormDataSource(reads, async (name) => (name === USERS_OBJECT
    ? {
      fields: {
        // `hidden` keeps it from the fields a reader may add.
        [ORGANIZATION_ROLE_COLUMN]: { type: 'text', label: await columnLabel(language), readonly: true, hidden: !addable },
      },
    }
    : null));
}

/**
 * `columns` with the role after the column it follows in `order` (the order the
 * reader dragged the columns into), else after the email, or last; `columns`
 * itself when they hold it already.
 */
export function withOrganizationRole(columns: Columns, order: readonly string[] = []): Columns {
  const own = Array.isArray(columns) ? (columns as unknown[]) : [];
  const names = own.map((column) => columnIdentity(column));
  if (own.length === 0 || names.includes(ORGANIZATION_ROLE_COLUMN)) return columns;
  const moved = order.indexOf(ORGANIZATION_ROLE_COLUMN);
  const before = order.slice(0, Math.max(moved, 0)).filter((name) => names.includes(name)).pop();
  const at = moved >= 0
    ? names.indexOf(before) + 1
    : names.includes(AFTER_COLUMN) ? names.indexOf(AFTER_COLUMN) + 1 : own.length;
  const column = own.some((c) => typeof c !== 'string') ? { field: ORGANIZATION_ROLE_COLUMN } : ORGANIZATION_ROLE_COLUMN;
  return [...own.slice(0, at), column, ...own.slice(at)] as Columns;
}

export interface OrganizationRoleColumn {
  /** The list's data source with the column's field and values; one wrapper per source. */
  reads: (ds: DataSource, ownView: boolean) => DataSource;
  /** The columns the open view draws. */
  columns: (viewId: unknown, columns: Columns) => Columns;
  /** The body of a reader's own view made from the open one: with the column where they left it, unless they hid it. */
  inOwnView: (viewId: unknown, config: Record<string, unknown>, list: ListViewPreference | undefined) => Record<string, unknown>;
  /** The body of a shared view: without the column. */
  inSharedView: (config: Record<string, unknown>) => Record<string, unknown>;
}

/** The column for the list of `objectName`; `null` on every list but the users'. */
export function useOrganizationRoleColumn(objectName: string | undefined): OrganizationRoleColumn | null {
  const { activeOrganization } = useAuth();
  const { t, language } = useObjectTranslation();
  const users = objectName === USERS_OBJECT;
  // ⛔ Not `membershipOrganization`: it reads the whole object registry, and this
  // runs on every object list. The plugin that serves an active organization
  // registers its memberships too, and a read without them leaves the cells empty.
  const organizationId = users ? activeOrganization?.id ?? null : null;
  const tRef = useRef(t);
  tRef.current = t;
  const held = useRef<{ ds: DataSource; key: string; wrapped: DataSource } | null>(null);
  const reads = useCallback((ds: DataSource, ownView: boolean): DataSource => {
    const key = `${organizationId ?? ''}|${language}|${ownView}`;
    if (held.current?.ds === ds && held.current.key === key) return held.current.wrapped;
    const wrapped = organizationRoleDataSource(ds, {
      organizationId, language, t: (k, options) => tRef.current(k, options), addable: ownView && !!organizationId,
    });
    held.current = { ds, key, wrapped };
    return wrapped;
  }, [organizationId, language]);
  return useMemo(() => {
    if (!users) return null;
    const draws = (viewId: unknown) => !!organizationId && (viewId === USERS_VIEW || viewId === `${USERS_OBJECT}.${USERS_VIEW}`);
    return {
      reads,
      columns: (viewId, columns) => (draws(viewId) ? withOrganizationRole(columns) : columns),
      inOwnView: (viewId, config, list) => (draws(viewId) && !list?.hiddenFields?.includes(ORGANIZATION_ROLE_COLUMN)
        ? { ...config, columns: withOrganizationRole(config.columns as Columns, list?.columnState?.order) }
        : config),
      inSharedView: (config) => (Array.isArray(config.columns)
        ? { ...config, columns: config.columns.filter((column) => columnIdentity(column) !== ORGANIZATION_ROLE_COLUMN) }
        : config),
    };
  }, [users, organizationId, reads]);
}
