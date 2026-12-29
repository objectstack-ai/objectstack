/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What a copied reference cell carries beside its text (objectstack#45404): the
 * object and the records it names. A name can match several records, so pasted
 * text is never read as one; a cell copied from a list says which record it was.
 */

import { REFERENCE_VALUE_TYPES, isMultiValueField } from '@objectstack/spec/browser-safe';

interface ReferenceField {
  type?: unknown;
  reference?: unknown;
  multiple?: unknown;
}

/** The object a reference field's records are of, or `null` when the field is none. */
function targetOf(field: ReferenceField | null | undefined): string | null {
  const type = typeof field?.type === 'string' ? field.type : '';
  if (type !== 'owner' && !REFERENCE_VALUE_TYPES.has(type)) return null;
  if (typeof field?.reference === 'string' && field.reference !== '') return field.reference;
  return type === 'user' || type === 'owner' ? 'sys_user' : null;
}

function idOf(item: unknown): string | null {
  const id = item !== null && typeof item === 'object' ? (item as { id?: unknown; _id?: unknown }).id ?? (item as { _id?: unknown })._id : item;
  return typeof id === 'string' && id !== '' ? id : typeof id === 'number' ? String(id) : null;
}

/** What copying a cell of this field carries, or `null` when its text is enough. */
export function cellTokenWriter(field: ReferenceField | null | undefined): ((value: unknown) => string | undefined) | null {
  const target = targetOf(field);
  if (target === null) return null;
  return (value) => {
    const ids = (Array.isArray(value) ? value : [value]).map(idOf);
    return ids.length === 0 || ids.includes(null) ? undefined : JSON.stringify({ object: target, ids });
  };
}

/**
 * The value a copied reference stands for in this field: its record, or its
 * records where the field holds several. `undefined` for a record of another
 * object, and for several records in a field that holds one.
 */
export function cellTokenReader(field: ReferenceField | null | undefined): ((token: string) => unknown) | null {
  const target = targetOf(field);
  if (target === null) return null;
  const many = isMultiValueField({ type: String(field?.type), multiple: field?.multiple === true });
  return (token) => {
    let read: { object?: unknown; ids?: unknown } | null;
    try {
      read = JSON.parse(token);
    } catch {
      return undefined;
    }
    if (read?.object !== target || !Array.isArray(read.ids)) return undefined;
    const ids = read.ids.filter((id): id is string => typeof id === 'string' && id !== '');
    if (ids.length === 0 || ids.length !== read.ids.length) return undefined;
    if (many) return ids;
    return ids.length === 1 ? ids[0] : undefined;
  };
}
