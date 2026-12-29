// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the server says about sharing with the business unit a record names, read
 * from the shareable-objects door (plugin-sharing `shareable-objects-routes.ts`):
 * whether this deployment serves such a rule, which fields of an object it may name,
 * and why there are none. The sentences arrive in the reader's language.
 *
 * The verdict is the save doors' own. The form holds no copy of it, so it never
 * offers a field a save would refuse.
 */

import * as React from 'react';
import { SchemaRendererContext, type ApiFetch } from '@object-ui/react';

/** The door, as the object picker beside these controls asks it (`ShareableObjectRefField`). */
const SHAREABLE_OBJECTS_URL = '/api/v1/sharing/shareable-objects';

/** Why an object has no such field, and what to do about it. */
export interface UnitFieldsMissing {
  message: string;
  remedy?: string;
}

export interface ShareableObjectUnits {
  label: string;
  unitFields: readonly string[];
  missing?: UnitFieldsMissing;
}

export interface ShareableUnits {
  /** The door's sentence where the deployment serves no such rule; `null` where it does. */
  notServed: string | null;
  objects: ReadonlyMap<string, ShareableObjectUnits>;
}

/** `loading`, the answer, or `null` where the door gave none (a refused caller, an older server). */
export type ShareableUnitsState = 'loading' | ShareableUnits | null;

type Json = Record<string, unknown>;
const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const textOf = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

/** The door's answer, or `null` for a body that does not say whether such a rule is served. */
export function shareableUnitsOf(body: unknown): ShareableUnits | null {
  const data = isJson(body) ? body.data : undefined;
  if (!isJson(data) || !Array.isArray(data.objects) || !isJson(data.recordUnits)) return null;
  const objects = new Map<string, ShareableObjectUnits>();
  for (const entry of data.objects as unknown[]) {
    const name = isJson(entry) ? textOf(entry.name) : undefined;
    if (!isJson(entry) || !name) continue;
    const missing = isJson(entry.unitFieldsMissing) ? entry.unitFieldsMissing : undefined;
    const message = textOf(missing?.message);
    objects.set(name, {
      label: textOf(entry.label) ?? name,
      unitFields: Array.isArray(entry.unitFields) ? entry.unitFields.filter((field): field is string => typeof field === 'string') : [],
      ...(message ? { missing: { message, remedy: textOf(missing?.remedy) } } : {}),
    });
  }
  return { notServed: data.recordUnits.served === true ? null : textOf(data.recordUnits.because) ?? '', objects };
}

/**
 * The answer the mounted controls of one form share. It lives while one of them is
 * mounted and no longer, so a form opened after a field was added asks again.
 */
const shared = new WeakMap<ApiFetch, { answer: Promise<ShareableUnits | null>; readers: number }>();

function join(doFetch: ApiFetch): Promise<ShareableUnits | null> {
  let entry = shared.get(doFetch);
  if (!entry) {
    const answer = Promise.resolve(doFetch(SHAREABLE_OBJECTS_URL, { headers: { accept: 'application/json' }, credentials: 'include' }))
      .then(async (res) => (res.ok ? shareableUnitsOf(await res.json()) : null))
      .catch(() => null);
    entry = { answer, readers: 0 };
    shared.set(doFetch, entry);
  }
  entry.readers += 1;
  return entry.answer;
}

function leave(doFetch: ApiFetch): void {
  const entry = shared.get(doFetch);
  if (entry && --entry.readers === 0) shared.delete(doFetch);
}

/** The door's answer for a mounted control; not asked while `enabled` is false. */
export function useShareableUnits(enabled = true): ShareableUnitsState {
  const doFetch = React.useContext(SchemaRendererContext)?.apiFetch;
  const [read, setRead] = React.useState<{ from: ApiFetch; units: ShareableUnits | null } | null>(null);
  React.useEffect(() => {
    if (!doFetch || !enabled) return;
    let cancelled = false;
    void join(doFetch).then((units) => {
      if (!cancelled) setRead({ from: doFetch, units });
    });
    return () => {
      cancelled = true;
      leave(doFetch);
    };
  }, [doFetch, enabled]);
  if (!doFetch || !enabled) return null;
  return read?.from === doFetch ? read.units : 'loading';
}
