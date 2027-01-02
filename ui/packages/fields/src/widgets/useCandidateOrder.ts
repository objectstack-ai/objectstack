// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#48156 — the order a picker lists its candidates in before anyone
 * sorts them: that of the referenced object's default list view
 * (`defaultListOrder`), for the lookup's dropdown, the browse-all table and the
 * people picker alike.
 *
 * The view is read from the console's metadata, which holds the objects of the
 * app in use with their views, so it costs no request there. An object outside
 * that app is asked for by name when the picker opens, never before, and the
 * candidates do not wait for the answer: `useRecordQuery` keeps the order of
 * rows already shown, so a late one counts from the next opening.
 */

import { useMemo } from 'react';
import { defaultListOrder, type LineOrderEntry, type ObjectWithListViews } from '@object-ui/core';
import { usePermissions } from '@object-ui/permissions';
import { useMetadataSelector, type MetadataContextValue } from '@object-ui/react';

function listedObject(metadata: MetadataContextValue, name: string): ObjectWithListViews | undefined {
  // Reading `objects` starts the read of the whole registry when nothing has:
  // while nothing has, the one object is asked for instead.
  const objects = metadata.readObjectScope && metadata.getTypeStatus?.('object') === 'idle'
    ? metadata.readObjectScope({ names: [name] }).objects
    : metadata.objects;
  return objects?.find((object) => object?.name === name);
}

/**
 * The order for `objectName`'s candidates, or `undefined` for none. `open` is
 * whether the picker is open. `schema` is the object as read by name, which
 * says what the server sorts by; without it the listed definition is judged.
 *
 * A field the reader may not read is left out, and so is one with a
 * `maskingRule`: the server refuses the whole read for either.
 */
export function useCandidateOrder(
  objectName: string | null | undefined,
  open: boolean,
  schema?: ObjectWithListViews | null,
): LineOrderEntry[] | undefined {
  const listed = useMetadataSelector((metadata) => (open && objectName ? listedObject(metadata, objectName) : undefined));
  const perms = usePermissions();
  return useMemo(() => {
    if (!listed || !objectName) return undefined;
    const def = schema ?? listed;
    const fields = def.fields as Record<string, { maskingRule?: unknown } | undefined> | null | undefined;
    const order = defaultListOrder(def, listed)?.filter(
      ({ field }) => fields?.[field]?.maskingRule == null && (!perms.isLoaded || perms.checkField(objectName, field, 'read')),
    );
    return order?.length ? order : undefined;
  }, [listed, objectName, schema, perms]);
}
