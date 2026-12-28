// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the workbench's people directory (`WorkbenchPeoplePage`) asks the
 * server, and how it reads the answers. React-free, so the page's rules are
 * testable without drawing it.
 *
 * The server does the search, the sort and the paging: the page holds the rows
 * it has shown, never the whole directory, so an organization of thousands
 * opens as fast as one of twenty.
 *
 * ## Who is listed
 *
 * The colleagues of the active organization. Left out:
 *  - an account an administrator disabled (`banned`);
 *  - an AI service account (`principal_kind: 'agent'`);
 *  - an external user, a customer or a supplier (membership role `external`).
 *
 * `sys_user` carries no membership, and a filter cannot reach from a person to
 * the memberships that name them, so the last rule needs a read of its own
 * ({@link readDirectoryScope}):
 *  - most readers are served their organization's people alone, so the page
 *    asks for the external members and leaves them out;
 *  - a platform administrator, or anyone granted every person's record, is
 *    served accounts from outside the organization too, so the page asks for the
 *    organization's own members and keeps only them.
 *
 * The two counts tell them apart: whoever is served more people than the
 * organization has members is served outsiders.
 *
 * ## What is asked for
 *
 * {@link PERSON_FIELDS} and nothing else. The phone number is a sign-in
 * identifier, so it is never requested. A field the server withholds from this
 * reader is absent from the row, and the page draws a dash for it. The server
 * refuses a whole read that searches or filters by such a field, so the page
 * does neither ({@link PeopleDirectory.withheld}).
 *
 * @module
 */

import { MEMBERSHIP_ROLE_EXTERNAL } from '@objectstack/spec/browser-safe';
import { MEMBERSHIP_OBJECT, MEMBERSHIP_PAGE } from '../../views/metadata-admin/organization-members.js';

export const PERSON_OBJECT = 'sys_user';
export const UNIT_OBJECT = 'sys_business_unit';

/** The people one page of the list asks for. */
export const PEOPLE_PAGE = 50;

/** Departments one read asks for; the tree reads on until a short page. */
const UNIT_PAGE = 500;

/** Every `sys_user` field the directory asks for (module note). */
export const PERSON_FIELDS = ['id', 'name', 'email', 'image', 'manager_id', 'primary_business_unit_id'] as const;

/** The columns a search reads. */
const SEARCH_FIELDS = ['name', 'email'];

/**
 * The domain of the address the platform mints for an account that has none
 * (a person who signs in with a phone number). It reaches nobody, so the
 * directory shows no address rather than this one.
 */
const PLACEHOLDER_EMAIL_SUFFIX = '@placeholder.invalid';

/** The slice of a `DataSource` the directory uses. */
export interface PeopleSource {
  find(
    object: string,
    params: Record<string, unknown>,
  ): Promise<{ data?: unknown[]; total?: number } | null | undefined>;
  aggregate?(object: string, params: Record<string, unknown>): Promise<unknown>;
}

/** A person as one line names them. */
export interface PersonRef {
  id: string;
  name: string;
  image?: string;
}

/** One colleague. */
export interface DirectoryPerson extends PersonRef {
  email?: string;
  /** Their own department, by id. */
  unitId?: string;
  /** Absent when they have none, or when this reader may not see that person. */
  manager?: PersonRef;
}

/** One department. */
export interface DirectoryUnit {
  id: string;
  name: string;
  parentId?: string;
  /** A closed department still names the people in it, but is not offered as a filter. */
  active: boolean;
}

/** A filter in the array form both `find` and `aggregate` take. */
type FilterNode = readonly unknown[];

/** The accounts the list is cut to: these ids alone, or everyone but these. */
export interface DirectoryScope {
  operator: 'in' | 'nin';
  ids: readonly string[];
}

/** What every read of people goes by. */
export interface PeopleDirectory {
  scope: DirectoryScope;
  units: readonly DirectoryUnit[];
  /** The `sys_user` fields this reader may not read, so may not search or filter by. */
  withheld: ReadonlySet<string>;
}

/** What narrows the list: a search term, a department, or whom they report to. */
export interface PeopleQuery {
  term?: string;
  unitId?: string;
  managerId?: string;
}

export interface PeoplePage {
  people: DirectoryPerson[];
  total: number;
  /** Rows the server answered: where the next page starts. */
  read: number;
}

function rowsOf(answer: unknown): Record<string, unknown>[] {
  const data = Array.isArray(answer) ? answer : (answer as { data?: unknown } | null | undefined)?.data;
  return Array.isArray(data) ? data.filter((r): r is Record<string, unknown> => !!r && typeof r === 'object') : [];
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function idOf(value: unknown): string | undefined {
  if (value && typeof value === 'object') return idOf((value as { id?: unknown }).id);
  return typeof value === 'number' ? String(value) : text(value);
}

function emailOf(value: unknown): string | undefined {
  const email = text(value);
  return email && !email.toLowerCase().endsWith(PLACEHOLDER_EMAIL_SUFFIX) ? email : undefined;
}

/**
 * The person a row's expanded lookup names. A lookup served as a bare id is a
 * person this reader may not see, so it names nobody.
 */
function refOf(value: unknown): PersonRef | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const row = value as Record<string, unknown>;
  const id = idOf(row.id);
  const name = text(row.name) ?? emailOf(row.email);
  const image = text(row.image);
  return id && name ? { id, name, ...(image ? { image } : {}) } : undefined;
}

function personOf(row: Record<string, unknown>): DirectoryPerson | undefined {
  const id = idOf(row.id);
  if (!id) return undefined;
  const email = emailOf(row.email);
  const image = text(row.image);
  const unitId = idOf(row.primary_business_unit_id);
  const manager = refOf(row.manager_id);
  return {
    id,
    name: text(row.name) ?? email ?? id,
    ...(email ? { email } : {}),
    ...(image ? { image } : {}),
    ...(unitId ? { unitId } : {}),
    ...(manager ? { manager } : {}),
  };
}

/** Every row of a read, page by page: the first says how many there are, the rest are asked together. */
async function readAll(
  source: PeopleSource,
  object: string,
  params: Record<string, unknown>,
  page: number,
): Promise<Record<string, unknown>[]> {
  const at = (skip: number) => source.find(object, { ...params, $top: page, $skip: skip });
  const first = await at(0);
  const rows = rowsOf(first);
  const total = first?.total ?? rows.length;
  if (rows.length < page || total <= page) return rows;
  const skips = Array.from({ length: Math.ceil(total / page) - 1 }, (_, i) => (i + 1) * page);
  const rest = await Promise.all(skips.map(at));
  return [...rows, ...rest.flatMap(rowsOf)];
}

/** A membership's role column holds one role, or several joined by commas. */
function isExternalMember(row: Record<string, unknown>): boolean {
  return String(row.role ?? '')
    .split(',')
    .some((role) => role.trim() === MEMBERSHIP_ROLE_EXTERNAL);
}

/**
 * Whom the directory of `organizationId` may list (module note). A refused
 * read rejects: the page then says it could not load, and never lists people
 * it has not checked.
 */
export async function readDirectoryScope(source: PeopleSource, organizationId: string | null): Promise<DirectoryScope> {
  const ofOrganization: FilterNode[] = organizationId ? [['organization_id', '=', organizationId]] : [];
  const count = async (object: string, filter: FilterNode[]) => {
    const answer = await source.find(object, {
      ...(filter.length > 0 ? { $filter: ['and', ...filter] } : {}),
      $select: ['id'],
      $top: 1,
    });
    return answer?.total ?? rowsOf(answer).length;
  };
  const memberships = (filter: FilterNode[]) =>
    readAll(
      source,
      MEMBERSHIP_OBJECT,
      {
        ...(filter.length > 0 ? { $filter: ['and', ...filter] } : {}),
        $select: ['id', 'user_id', 'role'],
        $orderby: { id: 'asc' },
      },
      MEMBERSHIP_PAGE,
    );
  const idsOf = (rows: Record<string, unknown>[]) =>
    [...new Set(rows.map((row) => idOf(row.user_id)).filter((id): id is string => !!id))].sort();

  const [served, members, externals] = await Promise.all([
    count(PERSON_OBJECT, []),
    count(MEMBERSHIP_OBJECT, ofOrganization),
    memberships([...ofOrganization, ['role', 'contains', MEMBERSHIP_ROLE_EXTERNAL]]),
  ]);
  // A deployment without organizations has no memberships to go by: everyone served is a colleague.
  const servedOutsiders = served > members && (!!organizationId || members > 0);
  if (!servedOutsiders) return { operator: 'nin', ids: idsOf(externals.filter(isExternalMember)) };
  const all = await memberships(ofOrganization);
  return { operator: 'in', ids: idsOf(all.filter((row) => !isExternalMember(row))) };
}

/**
 * The departments of `organizationId`, by name. A platform administrator is
 * served those of every organization, so the page names the one it is about. A
 * deployment of one organization may leave the column empty: those stay.
 */
export async function readUnits(source: PeopleSource, organizationId: string | null): Promise<DirectoryUnit[]> {
  const rows = await readAll(
    source,
    UNIT_OBJECT,
    {
      ...(organizationId
        ? { $filter: ['or', ['organization_id', '=', organizationId], ['organization_id', 'is_null', true]] }
        : {}),
      $select: ['id', 'name', 'parent_business_unit_id', 'active'],
      $orderby: { name: 'asc', id: 'asc' },
    },
    UNIT_PAGE,
  );
  return rows.flatMap((row) => {
    const id = idOf(row.id);
    const name = text(row.name);
    if (!id || !name) return [];
    const parentId = idOf(row.parent_business_unit_id);
    return [{ id, name, active: row.active !== false, ...(parentId ? { parentId } : {}) }];
  });
}

/** One department of the tree the filter offers. */
export interface UnitNode {
  unit: DirectoryUnit;
  children: UnitNode[];
}

/**
 * The open departments as a tree. One whose parent is closed, or not served to
 * this reader, is a root, so no open department is lost.
 */
export function unitTree(units: readonly DirectoryUnit[]): UnitNode[] {
  const open = units.filter((unit) => unit.active);
  const ids = new Set(open.map((unit) => unit.id));
  const placed = new Set<string>();
  const nodeOf = (unit: DirectoryUnit): UnitNode => {
    placed.add(unit.id);
    return {
      unit,
      children: open.filter((child) => child.parentId === unit.id && !placed.has(child.id)).map(nodeOf),
    };
  };
  const roots = open.filter((unit) => !unit.parentId || !ids.has(unit.parentId)).map(nodeOf);
  // Departments that name each other as parent hang under no root.
  for (const unit of open) if (!placed.has(unit.id)) roots.push(nodeOf(unit));
  return roots;
}

/** `ids` and every department under them. */
export function unitsUnder(units: readonly DirectoryUnit[], ids: readonly string[]): string[] {
  const children = new Map<string, string[]>();
  for (const { id, parentId } of units) {
    if (parentId) children.set(parentId, [...(children.get(parentId) ?? []), id]);
  }
  const found = new Set(ids);
  // A Set visits what is added while it is walked, so this reaches every level.
  for (const id of found) for (const child of children.get(id) ?? []) found.add(child);
  return [...found];
}

/** A department's name after its parents' names, top first. */
export function unitPath(units: readonly DirectoryUnit[], id: string): string[] {
  const byId = new Map(units.map((unit) => [unit.id, unit]));
  const seen = new Set<string>();
  const names: string[] = [];
  for (let at = byId.get(id); at && !seen.has(at.id); at = at.parentId ? byId.get(at.parentId) : undefined) {
    seen.add(at.id);
    names.unshift(at.name);
  }
  return names;
}

function scopeFilter(scope: DirectoryScope): FilterNode[] {
  return [
    ['banned', '!=', true],
    ['principal_kind', '!=', 'agent'],
    // Nobody to leave out is no condition; nobody to keep is still one.
    ...(scope.operator === 'in' || scope.ids.length > 0 ? [['id', scope.operator, scope.ids]] : []),
  ];
}

/**
 * The search half of a read. A term matches a name or an address through the
 * platform's own search, which also reads a Chinese name by its pinyin. A term
 * that is part of a department's name lists that department's people too;
 * search takes no such condition, so those three are then one plain filter.
 */
function searchOf(
  term: string,
  { units, withheld }: PeopleDirectory,
): { filter: FilterNode[]; params: Record<string, unknown> } {
  const fields = SEARCH_FIELDS.filter((field) => !withheld.has(field));
  const wanted = term.toLowerCase();
  const matched = units.filter((unit) => unit.name.toLowerCase().includes(wanted)).map((unit) => unit.id);
  if (matched.length === 0) return { filter: [], params: { $search: term, $searchFields: fields } };
  return {
    filter: [
      [
        'or',
        ...fields.map((field) => [field, 'icontains', term]),
        ['primary_business_unit_id', 'in', unitsUnder(units, matched)],
      ],
    ],
    params: {},
  };
}

/** One page of the colleagues `query` matches, by name. */
export async function readPeople(
  source: PeopleSource,
  directory: PeopleDirectory,
  query: PeopleQuery,
  skip = 0,
): Promise<PeoplePage> {
  const term = query.term?.trim() ?? '';
  const search = term ? searchOf(term, directory) : { filter: [], params: {} };
  const answer = await source.find(PERSON_OBJECT, {
    $filter: [
      'and',
      ...scopeFilter(directory.scope),
      ...(query.unitId ? [['primary_business_unit_id', 'in', unitsUnder(directory.units, [query.unitId])]] : []),
      ...(query.managerId ? [['manager_id', '=', query.managerId]] : []),
      ...search.filter,
    ],
    ...search.params,
    $select: PERSON_FIELDS,
    $expand: ['manager_id'],
    // The id settles two people of one name, so no page repeats or skips one.
    $orderby: { name: 'asc', id: 'asc' },
    $top: PEOPLE_PAGE,
    $skip: skip,
  });
  const rows = rowsOf(answer);
  const people = rows.map(personOf).filter((person): person is DirectoryPerson => !!person);
  return { people, total: answer?.total ?? skip + rows.length, read: rows.length };
}

/** The colleague `id` names, or `null` when the directory lists nobody by it. */
export async function readPerson(
  source: PeopleSource,
  scope: DirectoryScope,
  id: string,
): Promise<DirectoryPerson | null> {
  const answer = await source.find(PERSON_OBJECT, {
    $filter: ['and', ...scopeFilter(scope), ['id', '=', id]],
    $select: PERSON_FIELDS,
    $expand: ['manager_id'],
    $top: 1,
  });
  const [row] = rowsOf(answer);
  return (row && personOf(row)) ?? null;
}

/** How many colleagues each department holds, those of the departments under it included. */
export async function readUnitCounts(
  source: PeopleSource,
  directory: Pick<PeopleDirectory, 'scope' | 'units'>,
): Promise<ReadonlyMap<string, number>> {
  const { scope, units } = directory;
  const answer = await source.aggregate?.(PERSON_OBJECT, {
    groupBy: ['primary_business_unit_id'],
    aggregations: [{ function: 'count', alias: 'people' }],
    where: ['and', ...scopeFilter(scope), ['primary_business_unit_id', 'in', units.map((unit) => unit.id)]],
  });
  const own = new Map(
    rowsOf(answer).map((row) => [idOf(row.primary_business_unit_id) ?? '', Number(row.people) || 0]),
  );
  return new Map(
    units.map((unit) => [unit.id, unitsUnder(units, [unit.id]).reduce((sum, id) => sum + (own.get(id) ?? 0), 0)]),
  );
}
