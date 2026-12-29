/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { useInlineEdit, useRecordContext } from '@object-ui/react';
import { RECORD_TAB_OVERVIEW } from './RecordTabRow';
import type { RecordPageFieldTab } from './synth/recordPageColumns';

/**
 * The marks a body-table editor draws on a line or a table a refused save is
 * about: `@object-ui/plugin-form`'s `RecordBodyTableEditor` lists each reason
 * under its table with one of these. The host places the reasons
 * (`RecordEditStateController`); this package only reads where they landed.
 *
 * The two attribute names are plugin-form's exported `BODY_TABLE_ROW_ERROR_ATTR`
 * and `BODY_TABLE_ERROR_ATTR`, spelled out here because this package does not
 * depend on `@object-ui/plugin-form`. `@object-ui/app-shell`'s
 * `bodyTableErrorMarks.pin.test.tsx`, which sees both packages, ties this
 * selector to those constants, so a rename on one side alone fails there.
 */
export const BODY_TABLE_ERROR_SELECTOR = '[data-body-table-row-error], [data-body-table-error]';

export interface RefusedSaveTabsInput {
  /** The record page's frame: the details and the kept field tabs are found under it. */
  frame: HTMLElement | null;
  /** The details are a pinned left column, always on screen (they are no tab then). */
  pinned: boolean;
  /** Every field tab the partition holds; a field whose group none names is a field of the details. */
  declaredFieldTabs: readonly RecordPageFieldTab[];
  /** The field tabs the page draws, in the tab row's order. */
  drawnFieldTabs: readonly RecordPageFieldTab[];
  /** The tab on screen: {@link RECORD_TAB_OVERVIEW} for the details as a tab, else the tab's id. */
  shownTab: string;
  /** Open a tab; {@link RECORD_TAB_OVERVIEW} opens the details. */
  open: (id: string) => void;
}

/** The kept face of a field tab, or the details column, under `frame`. */
function faceOf(frame: HTMLElement, id: string): Element | null {
  if (id === RECORD_TAB_OVERVIEW) return frame.querySelector('[data-record-column="details"]');
  return Array.from(frame.querySelectorAll('[data-record-field-tab-kept]')).find(
    (el) => el.getAttribute('data-record-field-tab-kept') === id,
  ) ?? null;
}

/**
 * The tab a refused save should open (objectstack#41498), or `null` to stay:
 * the reader stays where they are when what is on screen already shows one of
 * the save's errors; otherwise the first tab of the row that holds one opens —
 * the details first while they are a tab, then the field tabs in order. A tab
 * holds an error when a field the refusal names sits in one of its groups
 * (`fieldErrors`, read from the object's fields), or when a body-table editor
 * it keeps mounted shows a line or table reason. A field the tabs do not take
 * is a field of the details. A related, 附件, 审批 or 动态 tab holds none.
 */
export function tabOfRefusedSave(
  input: Omit<RefusedSaveTabsInput, 'open'>,
  fieldErrors: Readonly<Record<string, string>> | null | undefined,
  groupOf: (field: string) => string | undefined,
): string | null {
  const { frame, pinned, declaredFieldTabs, drawnFieldTabs, shownTab } = input;
  const errored = Object.keys(fieldErrors ?? {}).map(groupOf);
  const tabbed = new Set(declaredFieldTabs.flatMap((tab) => tab.groups));
  const holds = (id: string): boolean => {
    if (id === RECORD_TAB_OVERVIEW) {
      if (errored.some((group) => group === undefined || !tabbed.has(group))) return true;
    } else {
      const tab = drawnFieldTabs.find((t) => t.id === id);
      if (!tab) return false;
      if (errored.some((group) => group !== undefined && tab.groups.includes(group))) return true;
    }
    return !!frame && !!faceOf(frame, id)?.querySelector(BODY_TABLE_ERROR_SELECTOR);
  };
  if (holds(shownTab) || (pinned && holds(RECORD_TAB_OVERVIEW))) return null;
  const row = [...(pinned ? [] : [RECORD_TAB_OVERVIEW]), ...drawnFieldTabs.map((tab) => tab.id)];
  return row.find(holds) ?? null;
}

/**
 * On a refused save of the record's edit session — its `saving` settles with
 * an `error` — open the tab holding the first error the reader cannot see
 * ({@link tabOfRefusedSave}). The reasons are placed in the same render that
 * ends the save, so the page reads them once that render is on screen.
 */
export function useOpenTabOfRefusedSave(input: RefusedSaveTabsInput): void {
  const inline = useInlineEdit();
  const ctx = useRecordContext();
  const saving = !!inline?.saving;
  const error = inline?.error ?? null;
  const latest = React.useRef({ input, fieldErrors: inline?.fieldErrors ?? null, fields: (ctx as { objectSchema?: any } | null)?.objectSchema?.fields });
  latest.current = { input, fieldErrors: inline?.fieldErrors ?? null, fields: (ctx as { objectSchema?: any } | null)?.objectSchema?.fields };
  const wasSaving = React.useRef(false);
  React.useEffect(() => {
    const was = wasSaving.current;
    wasSaving.current = saving;
    if (!was || saving || !error) return;
    const { input: now, fieldErrors, fields } = latest.current;
    const groupOf = (field: string): string | undefined => {
      const group = fields?.[field]?.group;
      return typeof group === 'string' ? group : undefined;
    };
    const target = tabOfRefusedSave(now, fieldErrors, groupOf);
    if (target !== null) now.open(target);
  }, [saving, error]);
}
