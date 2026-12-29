// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The last answer of a read, kept for the page's lifetime so that coming back
 * to the home draws it at once while the read runs again (objectstack#46560).
 *
 * An answer belongs to one data source, one person and one organization: none
 * of them ever sees what another was served, and with no person signed in
 * nothing is held or answered. It is what was last shown, never a substitute
 * for the read.
 *
 * @module
 */

import { useAuth } from '@object-ui/auth';
import { useAdapter } from '../providers/AdapterProvider.js';

let held = new WeakMap<object, { owner: string; values: Map<string, unknown> }>();

/** Forget every held answer (tests). */
export function __resetHeldAnswers(): void {
  held = new WeakMap();
}

export interface HeldAnswer<T> {
  get(): T | undefined;
  set(value: T): void;
}

/** Holds nothing, for a reader with no data source or no person. */
const NOTHING: HeldAnswer<never> = { get: () => undefined, set: () => undefined };

/** The held answer called `name` for the person, organization and data source now in use. */
export function useHeldAnswer<T>(name: string): HeldAnswer<T> {
  const adapter = useAdapter() as object | null;
  const { user, activeOrganization } = useAuth();
  if (!adapter || !user?.id) return NOTHING as HeldAnswer<T>;
  const owner = JSON.stringify([user.id, activeOrganization?.id ?? null]);
  return {
    get: () => {
      const entry = held.get(adapter);
      return entry?.owner === owner ? (entry.values.get(name) as T | undefined) : undefined;
    },
    set: (value) => {
      const entry = held.get(adapter);
      // Another owner's answers go with the first one kept for this owner.
      if (entry?.owner === owner) entry.values.set(name, value);
      else held.set(adapter, { owner, values: new Map([[name, value]]) });
    },
  };
}
