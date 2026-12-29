/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `row-table`'s `object_action` row actions (objectstack#41401): an entry that
 * runs an action an object declares, on the object's record the row names.
 *
 * A row of a `row-table` is an API answer, not a record, so an author who
 * wanted the object's own action on it wrote an `api` entry for the same
 * endpoint and lost what the declaration holds: its confirmation and inputs,
 * its result dialog, its permissions. The entry names the declaration instead,
 * and the run is the one the object's own list makes.
 *
 * ## What a row offers
 *
 * The object's metadata is read once per table. An entry is offered when the
 * page's `visible` admits the row, the row holds an id at `recordId`, and the
 * declared action passes the two gates the object list applies before a row is
 * looked at: the caller holds its `requiredPermissions`, and an administrator
 * has not switched it off.
 *
 * An entry whose object, or whose action, the caller is not served is not
 * offered, and nothing else about the table changes. That is not an authoring
 * mistake the block can report: the server withholds an object the caller may
 * not read, and an action that reads a field they may not. A wrong name is
 * reported where the whole stack is in hand (`os validate`,
 * `action-name-undefined`).
 *
 * ## What the click does
 *
 * The row is not the record, so the action's own `visible` and `disabled`
 * cannot be judged from it, and a request per row to judge them early would
 * make every table pay for every row. The click reads the one record, judges
 * both on it as the list's row menu does, and says so when either says no.
 * Then it dispatches as a related list does (`RelatedRecordActionsBridge`):
 * the record as the execution context and as `_rowRecord`, the declared
 * `params` as the inputs to collect, the object and the id on the definition.
 *
 * @module
 */
import * as React from 'react';
import { toast } from 'sonner';
import { isCustomRowActionVisible } from '@object-ui/components';
import {
  SchemaRendererContext,
  notifyDataChanged,
  selectElementApiPath,
  useAction,
  useActionTextLocalizer,
  useCapabilityGate,
  useElementApiReread,
  useMetadata,
  usePredicateScope,
} from '@object-ui/react';
import { evalRowPredicate, hasDeclaredPredicate, isActionSwitchedOff, statedActionRecord, type ActionDef } from '@object-ui/core';
import { pickLocalized, useObjectTranslation } from '@object-ui/i18n';
import type { RowTableAction, RowTableObjectAction } from './rowTableActions.js';

/** One declared action an entry runs: its copy in the viewer's language, and its object's fields. */
export interface RowTableObjectActionDef {
  action: Record<string, unknown>;
  fields: unknown;
}

/** The declared actions a table's `object_action` entries run, by entry `name`. */
export interface RowTableObjectActionDefs {
  defs: ReadonlyMap<string, RowTableObjectActionDef>;
  /** An object's metadata has not answered yet. */
  pending: boolean;
}

type ObjectDefinition = { fields?: unknown; actions?: unknown };

/** Joins the object names into one dependency; no object name holds it. */
const NAMES_SEPARATOR = '\u0000';

/**
 * The definitions of `names`, each `null` once the server answered without
 * one (no such object, or one this caller is not served) or did not answer.
 */
function useObjectDefinitions(names: readonly string[]): ReadonlyMap<string, ObjectDefinition | null> {
  const { getItem } = useMetadata();
  const [answers, setAnswers] = React.useState<ReadonlyMap<string, ObjectDefinition | null>>(() => new Map());
  // Keyed on the names' content, never on the list's identity (AGENTS.md #10).
  const key = names.join(NAMES_SEPARATOR);
  React.useEffect(() => {
    if (key === '') return;
    let cancelled = false;
    for (const name of key.split(NAMES_SEPARATOR)) {
      const land = (item: ObjectDefinition | null) => {
        if (!cancelled) setAnswers((held) => new Map(held).set(name, item));
      };
      getItem('object', name).then((item) => land(item ?? null), () => land(null));
    }
    return () => {
      cancelled = true;
    };
  }, [key, getItem]);
  return answers;
}

/** The declared action each `object_action` entry of a table runs, for this caller. */
export function useRowTableObjectActions(actions: readonly RowTableAction[] | undefined): RowTableObjectActionDefs {
  const entries = (actions ?? []).filter((action): action is RowTableObjectAction => action.type === 'object_action');
  const definitions = useObjectDefinitions([...new Set(entries.map((entry) => entry.object))]);
  const mayInvoke = useCapabilityGate();
  const localizeActionTexts = useActionTextLocalizer();
  const defs = new Map<string, RowTableObjectActionDef>();
  let pending = false;
  for (const entry of entries) {
    const definition = definitions.get(entry.object);
    if (definition === undefined) {
      pending = true;
      continue;
    }
    const declared = Array.isArray(definition?.actions)
      ? definition.actions.find((action: { name?: unknown } | null) => action?.name === entry.action)
      : undefined;
    if (!declared || !mayInvoke(declared.requiredPermissions) || isActionSwitchedOff(declared)) continue;
    defs.set(entry.name, { action: localizeActionTexts(entry.object, declared), fields: definition?.fields });
  }
  return { defs, pending };
}

/** The id of the record an entry runs on, read from the row; `undefined` when the row holds none. */
export function rowObjectActionRecordId(entry: RowTableObjectAction, row: unknown): string | undefined {
  const selected = selectElementApiPath(row, entry.recordId);
  const id = selected.found ? selected.value : undefined;
  if (typeof id === 'number') return String(id);
  return typeof id === 'string' && id !== '' ? id : undefined;
}

/**
 * Run an entry's declared action on the record its row names. Answers `false`
 * when the page's runner cannot ask for the action's inputs, so nothing ran
 * and the cell must say so; every other refusal is said in a toast.
 */
export function useRunRowTableObjectAction(): (
  entry: RowTableObjectAction,
  declared: RowTableObjectActionDef,
  row: unknown,
) => Promise<boolean> {
  const { runner } = useAction();
  const { t, language } = useObjectTranslation();
  const scope = usePredicateScope();
  const dataSource = React.useContext(SchemaRendererContext)?.dataSource;
  const reread = useElementApiReread();
  // One run at a time per row: a second choice while the record is being read,
  // or its dialog is open, would run the action twice.
  const running = React.useRef(false);

  return async (entry, { action, fields }, row) => {
    const recordId = rowObjectActionRecordId(entry, row);
    if (running.current || recordId === undefined) return true;
    const { params: inputs, ...definition } = action as Record<string, unknown> & { params?: unknown };
    const asks = Array.isArray(inputs) && inputs.length > 0;
    // Fail closed, as an `api` entry with inputs does: without the handler the
    // runner would send the action with none of them.
    if (asks && runner.hasParamCollectionHandler() !== true) return false;
    running.current = true;
    try {
      const refuse = (reason?: string) => {
        toast.error(reason || t('actions.notAvailableForRecord', { defaultValue: 'Not available for this record' }));
        return true;
      };
      let record: Record<string, unknown> | undefined;
      try {
        // The list door: the read the object's own list makes, cut to one row.
        const answer = await dataSource?.find(entry.object, { $filter: { id: recordId }, $top: 1 });
        record = answer?.data?.[0] as Record<string, unknown> | undefined;
      } catch (error) {
        return refuse((error as Error)?.message || t('actions.failed', { defaultValue: 'Action failed' }));
      }
      if (!record || !isCustomRowActionVisible(action, record, scope, fields)) return refuse();
      const gate = action.disabled;
      const disabled = hasDeclaredPredicate(gate) && (typeof gate === 'boolean'
        ? gate
        : evalRowPredicate(gate as never, record, {
            fallback: true,
            scope,
            warnOnError: true,
            label: `${entry.action}:disabled`,
            fields: fields as never,
          }));
      if (disabled) return refuse(pickLocalized(action.disabledReason, language));

      const generation = reread?.generation();
      const result = await runner.execute(
        {
          ...definition,
          objectName: entry.object,
          recordId,
          params: { _rowRecord: record },
          ...(asks ? { actionParams: inputs } : {}),
        } as unknown as ActionDef,
        { record, objectName: entry.object, ...statedActionRecord(action as ActionDef, entry.object, record) },
      );
      if (result?.success !== true) return true;
      notifyDataChanged({ objectName: entry.object });
      // The rows came from an endpoint, which the change above does not name.
      // A page whose own runtime already asked them to read again is left alone.
      if (reread && action.refreshAfter !== false && reread.generation() === generation) reread.reread();
      return true;
    } finally {
      running.current = false;
    }
  };
}
