/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { readCascadeDeleteObjects, servedObjectLabel } from '@object-ui/core';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';

type SchemaSource = { getObjectSchema?: (objectName: string) => Promise<unknown> } | null | undefined;

async function readLabel(dataSource: SchemaSource, objectName: string): Promise<unknown> {
  try {
    return ((await dataSource?.getObjectSchema?.(objectName)) as { label?: unknown } | null | undefined)?.label;
  } catch {
    return undefined;
  }
}

/**
 * Hands the labels of the objects a delete here cascades into to `open`, the
 * opening of the delete question (objectstack#28472, objectstack#45418). They
 * are read off the list served with the object's definition; where none is
 * served, or nothing cascades, `open` runs at once with no label.
 *
 * While the labels are read another question can be asked: only the last one
 * opens, and none opens once the view shows another object or is gone.
 */
export function useCascadeDeleteLabels(
  objectName: string | undefined,
  objectSchema: unknown,
  dataSource: SchemaSource,
): (open: (cascadeLabels: readonly string[]) => void) => void {
  const { language } = useObjectTranslation();
  const { objectLabel } = useObjectLabel();
  const latestRef = React.useRef({ language, objectLabel });
  React.useLayoutEffect(() => {
    latestRef.current = { language, objectLabel };
  });
  const turnRef = React.useRef(0);
  React.useEffect(
    () => () => {
      turnRef.current += 1;
    },
    [objectName],
  );

  return React.useCallback(
    (open) => {
      const turn = (turnRef.current += 1);
      const names = readCascadeDeleteObjects(objectSchema) ?? [];
      if (names.length === 0) {
        open([]);
        return;
      }
      void Promise.all(names.map((name) => readLabel(dataSource, name))).then((labels) => {
        if (turnRef.current !== turn) return;
        const now = latestRef.current;
        open(names.map((name, i) => servedObjectLabel({ name, label: labels[i] }, now.language, now.objectLabel, name)));
      });
    },
    [objectSchema, dataSource],
  );
}
