// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The navigation entries *Add nav item* made that nobody has touched since
 * (objectstack#47411).
 *
 * Such an entry names no target yet, which the spec refuses. It is where the
 * author is about to pick one, so the page does not call it an error until they
 * edit it or ask for a save.
 *
 * An entry is known by the object itself: every edit of a draft writes a new
 * object in its place, so an entry that was edited, and one that was read from
 * the server or typed as source, is never in the set. A move keeps the object,
 * unless it writes the entry a new `order`: that entry is judged from then on.
 *
 * @module
 */
const asAdded = new WeakSet<object>();

/** Marks the entry the canvas just made, and returns it. */
export function navEntryAdded<T extends object>(entry: T): T {
  asAdded.add(entry);
  return entry;
}

/** Whether `path`, a dot-joined issue path into `draft`, lies inside an entry that is still as it was added. */
export function inNavEntryAsAdded(draft: unknown, path: string): boolean {
  let at: unknown = draft;
  for (const segment of path.split('.')) {
    if (!at || typeof at !== 'object') return false;
    at = (at as Record<string, unknown>)[segment];
    if (at && typeof at === 'object' && asAdded.has(at)) return true;
  }
  return false;
}

/** The author asked for a save: every entry `value` holds, at any depth, is judged like any other from now on. */
export function judgeNavEntriesAsAdded(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  asAdded.delete(value);
  for (const held of Object.values(value)) judgeNavEntriesAsAdded(held);
}
