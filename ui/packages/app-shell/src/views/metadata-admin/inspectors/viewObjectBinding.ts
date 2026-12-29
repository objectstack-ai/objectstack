// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The object a view body is bound to, and where that name is stored.
 *
 * The binding is declared on the body's render data source (`data.object`), on
 * the body itself (`object`), or on the row that holds the body
 * (`draft.object`: a view container, or a view item beside its `config`). The
 * body's own binding wins; the row's name answers for a body that names none.
 *
 * One reading for every view inspector: they load the object's field catalog
 * by this name, and a panel that read fewer places than its neighbour would
 * call the view's real fields missing.
 */
export function readObjectBinding(
  variant: Record<string, unknown>,
  draft: Record<string, unknown>,
): { value: string; path: 'data.object' | 'object' | 'top' } {
  const data = variant.data as Record<string, unknown> | undefined;
  if (data && typeof data === 'object' && typeof data.object === 'string' && data.object) {
    return { value: data.object, path: 'data.object' };
  }
  if (typeof variant.object === 'string' && variant.object) {
    return { value: variant.object, path: 'object' };
  }
  if (typeof draft.object === 'string' && draft.object) {
    return { value: draft.object, path: 'top' };
  }
  return { value: '', path: 'top' };
}
