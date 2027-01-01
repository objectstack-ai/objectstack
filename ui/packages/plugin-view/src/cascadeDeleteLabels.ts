/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { describeDeleteClears, readCascadeDeleteObjects, readClearedReferences, servedObjectLabel, type DeleteClears } from '@object-ui/core';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';

type SchemaSource = {
  getObjectSchema?: (objectName: string) => Promise<unknown>;
  find?: (objectName: string, params: any) => Promise<unknown>;
} | null | undefined;

/** What the delete question says beside the question itself. */
export interface DeleteEffects {
  /** The labels of the objects the delete cascades into. */
  cascadeLabels: readonly string[];
  /** The references it clears on records that stay (objectstack#47369). */
  clears?: DeleteClears;
}

async function readLabel(dataSource: SchemaSource, objectName: string): Promise<unknown> {
  try {
    return ((await dataSource?.getObjectSchema?.(objectName)) as { label?: unknown } | null | undefined)?.label;
  } catch {
    return undefined;
  }
}

/**
 * Hands what a delete here also does to `open`, the opening of the delete
 * question: the labels of the objects it cascades into (objectstack#28472,
 * objectstack#45418) and the references it clears on records that stay
 * (objectstack#47369). Both are read off the lists served with the object's
 * definition; where neither names anything, `open` runs at once.
 * `recordId` is the one record being deleted; a batch passes none.
 *
 * While they are read another question can be asked: only the last one
 * opens, and none opens once the view shows another object or is gone.
 */
export function useCascadeDeleteLabels(
  objectName: string | undefined,
  objectSchema: unknown,
  dataSource: SchemaSource,
): (recordId: unknown, open: (effects: DeleteEffects) => void) => void {
  const { language } = useObjectTranslation();
  const { objectLabel, fieldLabel } = useObjectLabel();
  const latestRef = React.useRef({ language, objectLabel, fieldLabel });
  React.useLayoutEffect(() => {
    latestRef.current = { language, objectLabel, fieldLabel };
  });
  const turnRef = React.useRef(0);
  React.useEffect(
    () => () => {
      turnRef.current += 1;
    },
    [objectName],
  );

  return React.useCallback(
    (recordId, open) => {
      const turn = (turnRef.current += 1);
      const names = readCascadeDeleteObjects(objectSchema) ?? [];
      const labelOf = (name: string, label: unknown): string =>
        servedObjectLabel({ name, label }, latestRef.current.language, latestRef.current.objectLabel, name);
      if (names.length === 0 && !readClearedReferences(objectSchema)?.length) {
        open({ cascadeLabels: [] });
        return;
      }
      void Promise.all([
        Promise.all(names.map((name) => readLabel(dataSource, name))),
        describeDeleteClears({
          dataSource,
          objectSchema,
          recordId,
          objectLabelOf: (name, schema) => labelOf(name, (schema as { label?: unknown } | null | undefined)?.label),
          fieldLabelOf: (...field) => latestRef.current.fieldLabel(...field),
        }),
      ]).then(([labels, clears]) => {
        if (turnRef.current !== turn) return;
        open({ cascadeLabels: names.map((name, i) => labelOf(name, labels[i])), clears });
      });
    },
    [objectSchema, dataSource],
  );
}
