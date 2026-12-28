// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench's people directory: find a colleague by name, department or
 * address, and act on them. The component the workbench's 通讯录 / People menu
 * entry mounts (`workbench:people`).
 *
 * A search field and a department filter over one table — picture and name,
 * department, manager, address — and a card beside it for the person picked
 * (`WorkbenchPersonCard`). On a phone the table is a list of people and the
 * card fills the screen. Who is listed, and which fields are asked for, is
 * `peopleDirectory.ts`'s to say.
 *
 * The search, the department and the person on show live in the address
 * (`?q=`, `?unit=`, `?person=`), so a reload or a shared link opens the same
 * view and Back closes the card.
 *
 * Assigning a task opens the platform's own task form over the page, by the
 * record-form address (`urlParams.ts`) with the person filled in. Saving or
 * cancelling returns here.
 *
 * An external user, a customer or a supplier, is not offered the directory:
 * the menu entry is hidden from them and the page says so if they open its
 * address. The server serves them no colleague either way.
 *
 * @module
 */

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertCircle, Contact, Search, UserSearch } from 'lucide-react';
import { useAuth } from '@object-ui/auth';
import {
  Alert,
  AlertDescription,
  Button,
  Empty,
  EmptyDescription,
  EmptyTitle,
  Input,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@object-ui/components';
import { resolveAffordance, type SchemaLike } from '@object-ui/core';
import { useObjectTranslation } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { findByName } from '../../hooks/useNavTargetLabel.js';
import { readObjectsByName } from '../../hooks/useObjectPresence.js';
import { usePhoneViewport } from '../../hooks/usePhoneViewport.js';
import { PageHeader } from '../../layout/PageHeader.js';
import { useMetadata } from '../../providers/MetadataProvider.js';
import { RECORD_FORM_LINK_PARAM, RECORD_FORM_OBJECT_PARAM, RECORD_FORM_PARAM } from '../../urlParams.js';
import type { DirectoryPerson } from './peopleDirectory.js';
import { useDirectory, usePeople, type Directory } from './useWorkbenchPeople.js';
import { PersonFace, WorkbenchPersonCard } from './WorkbenchPersonCard.js';
import { WORKBENCH_TASK_OBJECT } from './WorkbenchTaskColumn.js';
import { WorkbenchUnitFilter } from './WorkbenchUnitFilter.js';

/** This page's own address keys (`urlParams.ts` names the console-wide ones). */
export const PEOPLE_SEARCH_PARAM = 'q';
export const PEOPLE_UNIT_PARAM = 'unit';
export const PEOPLE_PERSON_PARAM = 'person';

/** The identity every external user of an organization holds. */
const EXTERNAL_IDENTITY = 'org_external';

/** How long a pause in typing starts a search. */
const SEARCH_PAUSE_MS = 250;

/** The search field: it asks after a pause, and never half-way through an input method's composition. */
function PeopleSearch({ value, onSearch }: { value: string; onSearch: (term: string) => void }) {
  const { t } = useObjectTranslation();
  const [draft, setDraft] = useState(value);
  const [composing, setComposing] = useState(false);
  const asked = useRef(value);
  const search = useRef(onSearch);
  useEffect(() => {
    search.current = onSearch;
  });
  // The address changed under the field (Back, or 「Clear search」): show what it says.
  useEffect(() => {
    if (value === asked.current) return;
    asked.current = value;
    setDraft(value);
  }, [value]);
  useEffect(() => {
    // The address holds the words alone, so a space typed before the next word is not a new search.
    const term = draft.trim();
    if (composing || term === asked.current) return;
    const id = setTimeout(() => {
      asked.current = term;
      search.current(term);
    }, SEARCH_PAUSE_MS);
    return () => clearTimeout(id);
  }, [draft, composing]);
  const label = t('workbench.people.search', { defaultValue: 'Search name, department or email' });
  return (
    <div className="relative w-72 max-sm:w-full">
      <Search
        className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Input
        type="search"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        placeholder={label}
        aria-label={label}
        className="h-8 ps-8 text-sm max-sm:h-11"
        data-testid="workbench-people-search"
      />
    </div>
  );
}

interface RowsProps {
  people: DirectoryPerson[];
  unitName: (id?: string) => string | undefined;
  openId?: string;
  onOpen: (id: string) => void;
}

const NONE = <span className="text-muted-foreground">—</span>;

function PeopleTable({ people, unitName, openId, onOpen }: RowsProps) {
  const { t } = useObjectTranslation();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="h-9 text-xs">{t('workbench.people.name', { defaultValue: 'Name' })}</TableHead>
          <TableHead className="h-9 text-xs">{t('workbench.people.unit', { defaultValue: 'Department' })}</TableHead>
          <TableHead className="h-9 text-xs">{t('workbench.people.manager', { defaultValue: 'Manager' })}</TableHead>
          <TableHead className="h-9 text-xs">{t('workbench.people.email', { defaultValue: 'Email' })}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {people.map((person) => (
          <TableRow
            key={person.id}
            onClick={() => onOpen(person.id)}
            data-state={openId === person.id ? 'selected' : undefined}
            data-testid="workbench-people-row"
            className="group cursor-pointer"
          >
            <TableCell className="py-2">
              {/* The row takes the pointer; this button is the same act for the keyboard. */}
              <button
                type="button"
                data-person={person.id}
                className="flex items-center gap-2.5 rounded-md text-start font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <PersonFace person={person} />
                {person.name}
              </button>
            </TableCell>
            <TableCell className="py-2">{unitName(person.unitId) ?? NONE}</TableCell>
            <TableCell className="py-2">{person.manager?.name ?? NONE}</TableCell>
            <TableCell className="py-2 text-muted-foreground">{person.email ?? NONE}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function PeopleLines({ people, unitName, onOpen }: RowsProps) {
  return (
    <ul>
      {people.map((person) => (
        <li key={person.id} className="border-b" data-testid="workbench-people-row">
          <button
            type="button"
            data-person={person.id}
            onClick={() => onOpen(person.id)}
            className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-start focus-visible:bg-muted/60 focus-visible:outline-none"
          >
            <PersonFace person={person} />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{person.name}</span>
              {unitName(person.unitId) && (
                <span className="block truncate text-xs text-muted-foreground">{unitName(person.unitId)}</span>
              )}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function LoadingRows() {
  const { t } = useObjectTranslation();
  return (
    <div
      className="space-y-3 p-4"
      role="status"
      aria-label={t('common.loading', { defaultValue: 'Loading…' })}
      data-testid="workbench-people-loading"
    >
      {[0, 1, 2, 3, 4, 5].map((row) => (
        <div key={row} className="flex items-center gap-3">
          <Skeleton className="size-8 rounded-full" />
          <Skeleton className="h-4 w-48" />
        </div>
      ))}
    </div>
  );
}

function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useObjectTranslation();
  return (
    <div className="p-4">
      <Alert variant="destructive" data-testid="workbench-people-failed">
        <AlertCircle className="size-4" />
        <AlertDescription className="flex flex-wrap items-center gap-2">
          <span>{t('workbench.people.loadFailed', { defaultValue: 'The directory could not be loaded.' })}</span>
          <Button size="sm" variant="outline" onClick={onRetry}>
            {t('common.retry', { defaultValue: 'Retry' })}
          </Button>
        </AlertDescription>
      </Alert>
    </div>
  );
}

function Nobody({ term, onClear }: { term: string; onClear: () => void }) {
  const { t } = useObjectTranslation();
  return (
    <div className="flex h-full items-center justify-center p-8">
      <Empty className="gap-2" data-testid="workbench-people-empty">
        <UserSearch className="mx-auto mb-3 size-10 text-muted-foreground/60" aria-hidden />
        <EmptyTitle className="text-base">
          {term
            ? t('workbench.people.noMatch', { term, defaultValue: 'Nobody matches “{{term}}”' })
            : t('workbench.people.empty', { defaultValue: 'Nobody here yet' })}
        </EmptyTitle>
        {term && (
          <>
            <EmptyDescription>
              {t('workbench.people.noMatchHint', {
                defaultValue: 'Try another name, department or email address.',
              })}
            </EmptyDescription>
            <Button variant="outline" size="sm" className="mt-3 max-sm:h-11" onClick={onClear}>
              {t('detail.clearSearch', { defaultValue: 'Clear search' })}
            </Button>
          </>
        )}
      </Empty>
    </div>
  );
}

/** Whether this reader may open the task form, by the rule the form's own door asks. */
function useMayAssignTask(): boolean {
  const metadata = useMetadata();
  const perms = usePermissions();
  // The task object alone, by name: the page needs no other object's definition.
  const objectSchema = findByName(readObjectsByName(metadata, [WORKBENCH_TASK_OBJECT]), WORKBENCH_TASK_OBJECT) as
    | SchemaLike
    | undefined;
  return (
    perms.isLoaded &&
    !!objectSchema &&
    resolveAffordance('createFormFields', { objectSchema, objectName: WORKBENCH_TASK_OBJECT, perms }).allowed
  );
}

function PeopleDirectory({ directory }: { directory: Directory }) {
  const { t } = useObjectTranslation();
  const phone = usePhoneViewport();
  const [params, setParams] = useSearchParams();
  const mayAssignTask = useMayAssignTask();
  const list = useRef<HTMLDivElement>(null);
  const lastOpened = useRef<string | undefined>(undefined);
  const term = params.get(PEOPLE_SEARCH_PARAM) ?? '';
  // A department the filter does not know narrows nothing, as the filter says.
  const unitId = directory.units.find((unit) => unit.id === params.get(PEOPLE_UNIT_PARAM))?.id;
  const personId = params.get(PEOPLE_PERSON_PARAM) ?? undefined;
  const reading = usePeople(directory, { term, unitId });
  const { people, status } = reading;

  const write = (key: string, value: string | undefined, replace: boolean) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace },
    );
  const search = (value: string) => write(PEOPLE_SEARCH_PARAM, value, true);
  const open = (id: string) => {
    lastOpened.current = id;
    // The first card is a step Back closes; the next ones swap it in place.
    if (id !== personId) write(PEOPLE_PERSON_PARAM, id, !!personId);
  };
  const assignTask = (id: string) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set(RECORD_FORM_PARAM, 'new');
      next.set(RECORD_FORM_OBJECT_PARAM, WORKBENCH_TASK_OBJECT);
      next.set(RECORD_FORM_LINK_PARAM, `assignee_id:${id}`);
      return next;
    });
  const refocusList = () => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>('[data-person]') ?? [])];
    rows.find((row) => row.dataset.person === lastOpened.current)?.focus();
  };

  const names = new Map(directory.units.map((unit) => [unit.id, unit.name]));
  const unitName = (id?: string) => (id ? names.get(id) : undefined);
  const Rows = phone ? PeopleLines : PeopleTable;

  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2 max-sm:flex-wrap">
        <PeopleSearch value={term} onSearch={search} />
        {directory.units.some((unit) => unit.active) && (
          <WorkbenchUnitFilter
            directory={directory}
            unitId={unitId}
            onPick={(id) => write(PEOPLE_UNIT_PARAM, id, true)}
          />
        )}
        {status === 'ready' && (
          <span className="ms-auto text-xs text-muted-foreground" role="status" data-testid="workbench-people-total">
            {t('workbench.people.total', { count: reading.total, defaultValue: '{{count}} people' })}
          </span>
        )}
      </div>
      <div ref={list} className="min-h-0 flex-1 overflow-auto" aria-busy={status === 'loading'}>
        {status === 'error' ? (
          <LoadFailed onRetry={reading.retry} />
        ) : people.length > 0 ? (
          <>
            <Rows people={people} unitName={unitName} openId={personId} onOpen={open} />
            {reading.hasMore && (
              <div className="flex flex-col items-center gap-2 p-4">
                {reading.moreFailed && (
                  <p className="text-sm text-destructive" role="alert">
                    {t('workbench.people.moreFailed', { defaultValue: 'The next people could not be loaded.' })}
                  </p>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="max-sm:h-11"
                  disabled={reading.loadingMore}
                  onClick={reading.loadMore}
                  data-testid="workbench-people-more"
                >
                  {t('detail.loadMore', { defaultValue: 'Load more' })}
                </Button>
              </div>
            )}
          </>
        ) : status === 'loading' ? (
          <LoadingRows />
        ) : (
          <Nobody term={term} onClear={() => search('')} />
        )}
      </div>
      <WorkbenchPersonCard
        directory={directory}
        personId={personId}
        listed={people.find((person) => person.id === personId)}
        onOpen={open}
        onClose={() => write(PEOPLE_PERSON_PARAM, undefined, true)}
        onClosed={refocusList}
        onAssignTask={mayAssignTask ? assignTask : undefined}
      />
    </>
  );
}

function ColleaguesOnly() {
  const { directory, failed, retry } = useDirectory();
  if (failed) return <LoadFailed onRetry={retry} />;
  return directory ? <PeopleDirectory directory={directory} /> : <LoadingRows />;
}

export function WorkbenchPeoplePage() {
  const { t } = useObjectTranslation();
  const { user } = useAuth();
  const external = (user?.positions ?? []).includes(EXTERNAL_IDENTITY);
  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-testid="workbench-people">
      <PageHeader
        posture="list"
        title={t('workbench.people.title', { defaultValue: 'People' })}
        icon={<Contact className="h-4 w-4" />}
      />
      {external ? (
        <div className="flex flex-1 items-center justify-center p-8">
          <Empty className="gap-2" data-testid="workbench-people-not-offered">
            <EmptyTitle className="text-base">
              {t('workbench.people.notOffered', { defaultValue: 'The directory is for colleagues only' })}
            </EmptyTitle>
          </Empty>
        </div>
      ) : (
        <ColleaguesOnly />
      )}
    </div>
  );
}
