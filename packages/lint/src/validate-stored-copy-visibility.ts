// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { recordsOf } from './object-graph.js';
import {
  computedFieldsNotServed,
  computedIndexOf,
  fieldUnreadable,
  objectUnreadable,
  objectViews,
  partlyReadLinkedSource,
  targetReader,
} from './validate-rollup-source-visibility.js';

/** MEASUREMENT ONLY: every (set, stored field) pair the note would name. */
export function detectStoredCopies(stack: Record<string, unknown>) {
  const byName = objectViews(stack);
  const computed = computedIndexOf(byName);
  const targetOf = targetReader(stack);
  const hits: Array<{ set: string; field: string; via: string; linked: string; by: string }> = [];
  let judged = 0;
  recordsOf(stack.permissions).forEach((set) => {
    const notServed = computedFieldsNotServed(set, byName, computed, targetOf);
    for (const [objectName, fields] of computed) {
      const obj = byName.get(objectName)!;
      if (objectUnreadable(set, obj)) continue;
      for (const name of fields.keys()) {
        if (obj.fields.get(name)?.type === 'formula') continue;
        if (fieldUnreadable(set, obj, name) || notServed.get(objectName)?.has(name)) continue;
        judged++;
        const hit = partlyReadLinkedSource(set, obj, name, byName, computed, targetOf);
        if (hit) hits.push({ set: String(set.name), field: `${objectName}.${name}`, via: hit.ref, linked: `${hit.linked.name}.${hit.leaf}`, by: hit.by });
      }
    }
  });
  return { hits, judged, computed, byName, targetOf };
}
