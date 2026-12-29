/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * After a create form that sits in a page has saved (objectstack#43805): the
 * form is empty again, and one line in it names the new record and links to it.
 *
 * The save used to leave every value in place beside a live Create button, so
 * a second click wrote the same record again, and nothing led to the first.
 *
 * {@link sitsInPage} says which forms these are, {@link usePageCreate} runs
 * their save and holds the record it wrote, {@link CreatedRecordLine} draws it.
 * The flat, tabbed and wizard layouts share them (objectstack#43891).
 * Not re-exported from the package index.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import type { DataSource, ObjectFormSchema } from '@object-ui/types';
import { getRecordDisplayName } from '@object-ui/core';
import { usePermissions } from '@object-ui/permissions';
import { useRelatedRecordActions } from '@object-ui/react';
import { useFormChromeTranslation } from './formChrome';

/**
 * Is this a create form that sits in a page, with nothing said about what
 * follows a save?
 *
 * Read from what the host hands over. A dialog, a drawer, a record form page, a
 * public form and a flow screen all pass `onSuccess` (or own the write through
 * `submitHandler`), because they close or move on; a page block passes neither.
 * An author who declared `submitBehavior`, `resetOnSuccess` (`false` included)
 * or `navigateOnSuccess` has said what follows, and that stands.
 */
export function sitsInPage(
  schema: Pick<
    ObjectFormSchema,
    'mode' | 'onSuccess' | 'submitHandler' | 'submitBehavior' | 'resetOnSuccess' | 'navigateOnSuccess'
  >,
  dataSource: DataSource | undefined,
): boolean {
  return schema.mode === 'create'
    && !!dataSource
    && !schema.onSuccess
    && !schema.submitHandler
    && !schema.submitBehavior
    && schema.resetOnSuccess == null
    && !schema.navigateOnSuccess;
}

export interface PageCreate {
  /** The record the last save wrote, until the next entry is started. */
  created: unknown;
  /** The save landed: show its record. */
  recordCreated: (record: unknown) => void;
  /** The form's dirty verdict: the first change the user makes starts the next entry. */
  nextEntryStarted: (dirty: boolean) => void;
  /**
   * The user left the cleared first step of a wizard. The line stays, since a
   * second click on Create lands on Next, but the last step's Create saves
   * again, also when every step was left as it opened.
   */
  stepLeft: () => void;
  /**
   * For the element around the form: a user acted in it. The cleared form can
   * be written to by itself as well (a `suggestFrom` field follows its source's
   * default again), and that is not the next entry. React bubbles these from
   * the form's portalled pickers too.
   */
  userActs: React.HTMLAttributes<HTMLElement>;
  /**
   * Run one save for one entry. A press during a running save joins that save,
   * so a double click writes one record and a refusal still keeps the values
   * for both presses. A press on the cleared, untouched form writes nothing.
   */
  once: <T>(save: () => Promise<T>) => Promise<T | undefined>;
}

export function usePageCreate(): PageCreate {
  const [created, setCreated] = useState<unknown>(null);
  // Read before the next render has happened.
  const createdRef = useRef<unknown>(null);
  // Is the form as the save left it? Then a press writes nothing.
  const cleared = useRef(false);
  const running = useRef<Promise<unknown> | null>(null);
  // Has the user acted in the form since the save landed, or since the last
  // press of the cleared form's button?
  const acted = useRef(false);

  const show = useCallback((record: unknown) => {
    // A press or a click while the save ran belongs to the saved entry.
    acted.current = false;
    createdRef.current = record;
    cleared.current = record != null;
    setCreated(record);
  }, []);
  const nextEntryStarted = useCallback((dirty: boolean) => {
    if (dirty && acted.current && createdRef.current != null) show(null);
  }, [show]);
  const stepLeft = useCallback(() => {
    cleared.current = false;
  }, []);
  const userActs = useMemo<React.HTMLAttributes<HTMLElement>>(() => {
    const act = () => {
      acted.current = true;
    };
    return {
      onPointerDownCapture: act,
      onClickCapture: act,
      onKeyDownCapture: act,
      onInputCapture: act,
      onChangeCapture: act,
      onDropCapture: act,
    };
  }, []);
  const once = useCallback(<T,>(save: () => Promise<T>): Promise<T | undefined> => {
    if (running.current) return running.current as Promise<T>;
    if (cleared.current) {
      acted.current = false;
      return Promise.resolve(undefined);
    }
    const run = save().finally(() => {
      running.current = null;
    });
    running.current = run;
    return run;
  }, []);

  return { created, recordCreated: show, nextEntryStarted, stepLeft, userActs, once };
}

/** The record's own name; '' when it has none (`Record #<id>` is not a name). */
function recordName(objectSchema: unknown, record: { id?: unknown; _id?: unknown }): string {
  const name = getRecordDisplayName(objectSchema, record, { fallback: '' });
  return name === `Record #${record.id ?? record._id}` ? '' : name;
}

/**
 * `✓ Created “…”.   View`, above the form's fields.
 *
 * It takes the focus when it appears: the pressed button is at the form's end
 * and disabled while the save runs, so this is what brings the line on screen
 * on a phone and has a screen reader say it. The next Tab reaches the link.
 *
 * The link is drawn when the host can address the record and the reader may
 * read records of the object; without either the line stands alone.
 */
export const CreatedRecordLine: React.FC<{
  objectName: string;
  objectSchema: unknown;
  record: unknown;
}> = ({ objectName, objectSchema, record }) => {
  const { t } = useFormChromeTranslation();
  const perms = usePermissions();
  const host = useRelatedRecordActions();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, [record]);

  const saved = (typeof record === 'object' && record !== null ? record : {}) as { id?: unknown; _id?: unknown };
  const id = saved.id ?? saved._id;
  const operations = perms.getObjectApiOperations?.(objectName);
  const readable = perms.can(objectName, 'read') && (!Array.isArray(operations) || operations.includes('get'));
  const href = readable && (typeof id === 'string' || typeof id === 'number')
    ? host?.recordHref?.(objectName, id) ?? null
    : null;
  const name = recordName(objectSchema, saved);

  return (
    <div
      ref={ref}
      role="status"
      tabIndex={-1}
      data-testid="created-record-line"
      className="mb-4 flex items-center gap-2 rounded-md bg-success-subtle px-3 py-2 text-sm text-success-subtle-foreground outline-none"
    >
      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 break-words">
        {name ? t('home.build.blankApp.created', { name }) : t('form.created')}
      </span>
      {href && (
        <a
          href={href}
          className="inline-flex min-h-11 shrink-0 items-center font-medium underline underline-offset-4 sm:min-h-0"
          onClick={(e) => {
            // A modifier or middle click is the browser's.
            if (!host?.openRecord || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            host.openRecord(objectName, id as string | number);
          }}
        >
          {t('notifications.arrivalOpen')}
        </a>
      )}
    </div>
  );
};
