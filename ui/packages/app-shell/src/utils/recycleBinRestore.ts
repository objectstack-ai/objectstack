// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The console's side of a recycle-bin restore (ADR-0148 D2): the labels a
 * refusal names. Whether a restore may be offered at all is the core's one
 * answer, `recycleBinRestoreOf`, re-exported here for the console's delete
 * hosts and the Recycle bin page.
 */

import type { RecycleBinRefusalLabels } from '@object-ui/core';

export { canRestoreOwnDeletes, recycleBinRestoreOf } from '@object-ui/core';

/**
 * The labels a refused restore's sentence names: an object by the host's
 * resolver, a field of the deleted object by its definition's label. Each
 * falls back to the machine name in `recycleBinRestoreRefusalText`.
 */
export function recycleBinRefusalLabelsOf(
  objectName: string,
  objectDef: unknown,
  objectLabelOf?: (objectName: string) => string,
): RecycleBinRefusalLabels {
  const fields = (objectDef as { fields?: Record<string, { label?: unknown }> } | null | undefined)?.fields;
  return {
    objectLabel: objectLabelOf,
    fieldLabel: (object, field) => {
      if (object !== objectName) return undefined;
      const label = fields?.[field]?.label;
      return typeof label === 'string' && label !== '' ? label : undefined;
    },
  };
}
