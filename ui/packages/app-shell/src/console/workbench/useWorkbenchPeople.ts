// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The people directory's reads as hooks (`peopleDirectory.ts` says what is
 * asked and why). Three of them, by what the page draws:
 *
 *  - {@link useDirectory}: whom the directory may list, and the departments.
 *    Everything else waits for it, so no name shows before it is checked.
 *  - {@link usePeople}: one list of colleagues, a page at a time — the
 *    directory's own rows, and a manager's direct reports on the card.
 *  - {@link usePerson}: the one colleague the address names.
 *
 * A write to people, memberships or departments anywhere in the console
 * re-reads what is on show, in place. A re-read keeps the last answer on
 * screen until the new one lands.
 *
 * @module
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@object-ui/auth';
import { usePermissions } from '@object-ui/permissions';
import { useDataInvalidation } from '@object-ui/react';
import { useAdapter } from '../../providers/AdapterProvider.js';
import { MEMBERSHIP_OBJECT } from '../../views/metadata-admin/organization-members.js';
import {
  PERSON_FIELDS,
  PERSON_OBJECT,
  UNIT_OBJECT,
  readDirectoryScope,
  readPeople,
  readPerson,
  readUnitCounts,
  readUnits,
  type DirectoryPerson,
  type DirectoryUnit,
  type PeopleDirectory,
  type PeopleQuery,
  type PeopleSource,
} from './peopleDirectory.js';

export type ReadStatus = 'loading' | 'ready' | 'error';

export interface Directory extends PeopleDirectory {
  source: PeopleSource;
}

function usePeopleSource(): PeopleSource | null {
  const adapter = useAdapter() as unknown as Partial<PeopleSource> | null;
  return typeof adapter?.find === 'function' ? (adapter as PeopleSource) : null;
}

/**
 * Whom the directory may list, and the departments; `null` until both answered.
 * Departments a reader may not see, or may not see people's, are none: the list
 * still draws, without the department filter.
 */
export function useDirectory(): { directory: Directory | null; failed: boolean; retry: () => void } {
  const source = usePeopleSource();
  const { user, session } = useAuth();
  const organizationId = session?.activeOrganizationId ?? null;
  const perms = usePermissions();
  // As one word, so the same answer read again re-reads nothing.
  const withheldFields = perms.isLoaded
    ? PERSON_FIELDS.filter((field) => !perms.checkField(PERSON_OBJECT, field, 'read')).join(' ')
    : '';
  const signedIn = !!user;
  const changed = useDataInvalidation([MEMBERSHIP_OBJECT, UNIT_OBJECT]);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ directory: Directory | null; failed: boolean }>({
    directory: null,
    failed: false,
  });

  useEffect(() => {
    if (!source || !signedIn) return;
    let live = true;
    const withheld = new Set(withheldFields.split(' '));
    Promise.all([
      readDirectoryScope(source, organizationId),
      withheld.has('primary_business_unit_id')
        ? []
        : readUnits(source, organizationId).catch((): DirectoryUnit[] => []),
    ]).then(
      ([scope, units]) => live && setState({ directory: { source, scope, units, withheld }, failed: false }),
      () => live && setState({ directory: null, failed: true }),
    );
    return () => {
      live = false;
    };
  }, [source, signedIn, organizationId, withheldFields, changed, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, retry };
}

export interface PeopleReading {
  people: DirectoryPerson[];
  total: number;
  /** `loading` until a query's first answer; its rows are then the previous query's. */
  status: ReadStatus;
  /** Whether the server holds more than is on show. */
  hasMore: boolean;
  /** The next page is on its way. */
  loadingMore: boolean;
  /** The last page asked for could not be read; the rows before it stay. */
  moreFailed: boolean;
  loadMore: () => void;
  retry: () => void;
}

const NOTHING_READ = {
  /** The query the answer is about. */
  query: undefined as string | undefined,
  people: [] as DirectoryPerson[],
  total: 0,
  read: 0,
  status: 'loading' as ReadStatus,
  loadingMore: false,
  moreFailed: false,
};

/** The colleagues `query` matches, a page at a time; asks nothing without a directory. */
export function usePeople(directory: Directory | null, query: PeopleQuery): PeopleReading {
  const { term, unitId, managerId } = query;
  const changed = useDataInvalidation(PERSON_OBJECT);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState(NOTHING_READ);
  const asked = JSON.stringify([term, unitId, managerId, attempt]);
  // Counts the reads, so a page that answers after the query changed is dropped.
  const generation = useRef(0);

  useEffect(() => {
    if (!directory) return;
    const mine = ++generation.current;
    readPeople(directory.source, directory, { term, unitId, managerId }).then(
      (page) => mine === generation.current && setState({ ...NOTHING_READ, ...page, query: asked, status: 'ready' }),
      () => mine === generation.current && setState({ ...NOTHING_READ, query: asked, status: 'error' }),
    );
    return () => {
      generation.current += 1;
    };
  }, [directory, term, unitId, managerId, changed, asked]);

  const { read, total } = state;
  // An answer about another query is no answer about this one.
  const answered = state.query === asked;
  const status = answered ? state.status : 'loading';
  const loadingMore = answered && state.loadingMore;
  const hasMore = status === 'ready' && read < total;
  const loadMore = useCallback(() => {
    if (!directory || !hasMore || loadingMore) return;
    const mine = generation.current;
    setState((prev) => ({ ...prev, loadingMore: true, moreFailed: false }));
    readPeople(directory.source, directory, { term, unitId, managerId }, read).then(
      (page) =>
        mine === generation.current &&
        setState((prev) => ({
          ...prev,
          people: [...prev.people, ...page.people],
          // An empty page is the end, whatever the total said.
          total: page.read === 0 ? prev.read : page.total,
          read: prev.read + page.read,
          loadingMore: false,
        })),
      () => mine === generation.current && setState((prev) => ({ ...prev, loadingMore: false, moreFailed: true })),
    );
  }, [directory, hasMore, loadingMore, read, term, unitId, managerId]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return {
    people: state.people,
    total,
    status,
    hasMore,
    loadingMore,
    moreFailed: answered && state.moreFailed,
    loadMore,
    retry,
  };
}

/** The colleague `id` names: `null` when the directory lists nobody by it, `undefined` until it answered. */
export function usePerson(
  directory: Directory | null,
  id: string | undefined,
): { person: DirectoryPerson | null | undefined; failed: boolean } {
  const changed = useDataInvalidation(PERSON_OBJECT);
  const [state, setState] = useState<{ id?: string; person?: DirectoryPerson | null; failed: boolean }>({
    failed: false,
  });

  useEffect(() => {
    if (!directory || !id) return;
    let live = true;
    readPerson(directory.source, directory.scope, id).then(
      (person) => live && setState({ id, person, failed: false }),
      () => live && setState({ id, failed: true }),
    );
    return () => {
      live = false;
    };
  }, [directory, id, changed]);

  // An answer about the person before is no answer about this one.
  return state.id === id ? { person: state.person, failed: state.failed } : { person: undefined, failed: false };
}

/** How many colleagues each department holds; empty until known, or when the reader may not count. */
export function useUnitCounts(directory: Directory | null, wanted: boolean): ReadonlyMap<string, number> {
  const changed = useDataInvalidation(PERSON_OBJECT);
  const [counts, setCounts] = useState<ReadonlyMap<string, number>>(new Map());

  useEffect(() => {
    if (!directory || !wanted || directory.units.length === 0) return;
    let live = true;
    readUnitCounts(directory.source, directory).then(
      (next) => live && setCounts(next),
      () => live && setCounts(new Map()),
    );
    return () => {
      live = false;
    };
  }, [directory, wanted, changed]);

  return counts;
}
