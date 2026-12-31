/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import {
  describeDeleteClears,
  readCascadeDeleteObjects,
  readClearedReferences,
  recordDelete,
  servedObjectLabel,
  type DeleteClears,
  type RecordDeleteConfirmCopy,
  type RecordDeleteConfirmTarget,
} from '@object-ui/core';
import { createSafeTranslation, useObjectLabel } from '@object-ui/i18n';

/**
 * The English of the shared question's keys, for a host with no translation
 * provider: `recordDelete.confirmCopy` hands `t` a key alone. No key of its
 * own; each row is the `en` pack's.
 */
const RELATED_DELETE_DEFAULT_TRANSLATIONS: Record<string, string> = {
  'objectActions.deleteConfirmTitle': 'Delete {{label}} "{{name}}"?',
  'objectActions.bulkDeleteConfirmTitle': 'Delete {{count}} {{label}} records?',
  'objectActions.bulkDeleteConfirmTitle_one': 'Delete {{count}} {{label}} record?',
  'objectActions.bulkDeleteConfirmTitle_other': 'Delete {{count}} {{label}} records?',
  'objectActions.deleteConfirmButton': 'Delete',
  'objectActions.deleteConfirm': 'Are you sure you want to delete this record? This cannot be undone.',
  'objectActions.deleteConfirmQuestion': 'Are you sure you want to delete this record?',
  'console.objectView.bulkDeleteConfirm': 'Delete {{count}} selected records? This cannot be undone.',
  'console.objectView.bulkDeleteConfirm_one': 'Delete {{count}} selected record? This cannot be undone.',
  'console.objectView.bulkDeleteConfirm_other': 'Delete {{count}} selected records? This cannot be undone.',
  'console.objectView.bulkDeleteQuestion': 'Delete {{count}} selected records?',
  'console.objectView.bulkDeleteQuestion_one': 'Delete {{count}} selected record?',
  'console.objectView.bulkDeleteQuestion_other': 'Delete {{count}} selected records?',
  'objectActions.deleteCascade': 'This also deletes their related records in: {{objects}}.',
  'objectActions.deleteClears': 'This also clears the link to it in: {{references}}.',
  'objectActions.deleteClearsEntry': '{{object}} ({{field}})',
  'objectActions.deleteClearsEntryCounted': '{{object}} ({{field}}): {{total}}',
  'objectActions.deleteClearsCountNote': 'Counts include only the records you can see.',
  'objectActions.deleteClearsMany': 'Links to what you delete are also cleared on other records.',
  'objectActions.bulkDeleteClears': 'This also clears the links to them in: {{objects}}.',
};

const useDeleteCopyTranslation = createSafeTranslation(
  RELATED_DELETE_DEFAULT_TRANSLATIONS,
  'objectActions.deleteConfirmButton',
);

/** The reads this needs of the list's data source. */
type SchemaSource = {
  getObjectSchema?: (objectName: string) => Promise<unknown>;
  find?: (objectName: string, params: any) => Promise<unknown>;
} | null | undefined;

async function readSchema(dataSource: SchemaSource, objectName: string): Promise<unknown> {
  if (typeof dataSource?.getObjectSchema !== 'function') return undefined;
  try {
    return await dataSource.getObjectSchema(objectName);
  } catch {
    return undefined;
  }
}

export interface RelatedDeleteCopyInput {
  objectName: string | undefined;
  objectSchema: { label?: unknown } | null | undefined;
  /** Whether the read of `objectSchema` has settled, with a definition or without. */
  schemaReady: boolean;
  dataSource: SchemaSource;
  /** What the list shows: its child object, relationship and parent record. */
  listKey: string;
}

/**
 * The question a related list asks before it deletes one row or the selected
 * ones: the object list's own (`recordDelete.confirmCopy`), the objects the
 * delete cascades into included (objectstack#28472, objectstack#42846), and
 * the references it clears on records that stay (objectstack#47369).
 *
 * `ask` writes the question for its target, then runs `open`. It waits for the
 * labels of the objects it names, so the question is whole when it is first
 * read; with nothing to name it opens at once. The list served with the child's
 * definition is the one answer: where none is served the question says nothing
 * of children, as in the object list. A question asked on a list that has
 * changed since (`listKey`) never opens, nor does one a later question replaced
 * while it waited: only the last question opens. `copy` is the last question
 * asked; it stays through the dialog's closing animation.
 */
export function useRelatedDeleteCopy(input: RelatedDeleteCopyInput): {
  /** Stable across renders: the row handlers built on it are memo dependencies. */
  ask: (target: RecordDeleteConfirmTarget, open: () => void) => void;
  copy: RecordDeleteConfirmCopy | null;
} {
  const { t, language } = useDeleteCopyTranslation();
  const { objectLabel, fieldLabel } = useObjectLabel();
  const [copy, setCopy] = React.useState<RecordDeleteConfirmCopy | null>(null);
  const latest = { ...input, t, language, objectLabel, fieldLabel };
  const latestRef = React.useRef(latest);
  React.useLayoutEffect(() => {
    latestRef.current = latest;
  });
  const askCountRef = React.useRef(0);

  const ask = React.useCallback((target: RecordDeleteConfirmTarget, open: () => void): void => {
    const { objectName, schemaReady, dataSource, listKey } = latestRef.current;
    const turn = (askCountRef.current += 1);
    const labelOf = (name: string, schema: unknown): string =>
      servedObjectLabel(
        { name, label: (schema as { label?: unknown } | null | undefined)?.label },
        latestRef.current.language,
        latestRef.current.objectLabel,
        name,
      );
    const openWith = (objectDef: unknown, cascadeLabels: readonly string[], clears?: DeleteClears) => {
      const label = objectName ? labelOf(objectName, objectDef) : '';
      setCopy(recordDelete.confirmCopy({ objectName: objectName ?? '', t: latestRef.current.t, label, objectDef, cascadeLabels, clears }, target));
      open();
    };
    if (
      schemaReady
      && !readCascadeDeleteObjects(latestRef.current.objectSchema)?.length
      && !readClearedReferences(latestRef.current.objectSchema)?.length
    ) {
      openWith(latestRef.current.objectSchema, []);
      return;
    }
    void (async () => {
      const objectDef = schemaReady || !objectName ? latestRef.current.objectSchema : await readSchema(dataSource, objectName);
      const names = readCascadeDeleteObjects(objectDef) ?? [];
      const [labels, clears] = await Promise.all([
        Promise.all(names.map(async (name) => labelOf(name, await readSchema(dataSource, name)))),
        describeDeleteClears({
          dataSource,
          objectSchema: objectDef,
          recordId: 'record' in target ? target.record?.id : undefined,
          objectLabelOf: labelOf,
          fieldLabelOf: (...field) => latestRef.current.fieldLabel(...field),
        }),
      ]);
      if (askCountRef.current === turn && latestRef.current.listKey === listKey) openWith(objectDef, labels, clears);
    })();
  }, []);

  return { ask, copy };
}
