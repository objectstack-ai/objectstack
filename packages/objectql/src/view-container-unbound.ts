// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The words for a `views:` container that binds to no object: one judge, read
 * by the boot loop (`ObjectQL.registerMetadataCollections`), which skips such a
 * container and logs this, and by `os validate`, `os build` and `os lint`,
 * which say it to the author before the server drops anything.
 *
 * WHETHER a container binds is not decided here. That is
 * `deriveViewContainerObject`'s one answer; this module only says why there was
 * none, from the bindings the container wrote.
 */

import { isAggregatedViewContainer } from '@objectstack/spec';
import { deriveViewContainerObject } from '@objectstack/metadata/view-container';

/** Why one container binds to no object, and what to write. */
export interface UnboundViewContainer {
  /** The verdict: the views the server drops, and the reason. The caller names the entry. */
  message: string;
  /** The fix, one sentence. */
  hint: string;
}

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The object one list view reads, or `undefined` when it names none. */
function readsObject(view: unknown): string | undefined {
  const data = isRec(view) ? view.data : undefined;
  return isRec(data) && data.provider === 'object' && typeof data.object === 'string' && data.object
    ? data.object
    : undefined;
}

/**
 * The finding for a `views:` entry that is a container binding to no object,
 * or `undefined` for one that binds and for an entry that holds no view the
 * server could drop (no container, or one with no member).
 */
export function unboundViewContainer(entry: unknown): UnboundViewContainer | undefined {
  if (!isAggregatedViewContainer(entry) || deriveViewContainerObject(entry)) return undefined;
  const container = entry as Record<string, unknown>;
  const listViews = isRec(container.listViews) ? Object.entries(container.listViews) : [];
  const own = ['list', 'form'].filter((key) => container[key]).map((key) => `\`${key}\``);
  const members = [
    ...own,
    ...listViews.map(([key]) => `\`listViews.${key}\``),
    ...(isRec(container.formViews) ? Object.keys(container.formViews).map((key) => `\`formViews.${key}\``) : []),
  ];
  if (members.length === 0) return undefined;
  const read = listViews.map(([key, view]) => ({ key, object: readsObject(view) }));
  const objects = [...new Set(read.flatMap(({ object }) => (object === undefined ? [] : [object])))];
  const unnamed = read.filter(({ object }) => object === undefined).map(({ key }) => `\`${key}\``);
  // Every entry agrees and still nothing bound: `list` wrote an empty name, which is read first.
  const silent = unnamed.length > 0 ? unnamed : own;

  const reason = objects.length > 1
    ? `its \`listViews\` read different objects (${objects.map((object) => `'${object}'`).join(', ')})`
    : objects.length === 1
      ? `${silent.join(', ')} name${silent.length === 1 ? 's' : ''} no object to read`
      : 'none of its views names an object to read';
  const hint = objects.length > 1
    ? 'Split it into one container per object, each with its own top-level `object`.'
    : `Write the container's top-level \`object\`: \`object: '${objects[0] ?? '<object_name>'}'\`.`;
  return {
    message:
      `This container binds to no object, so the server registers none of its views ` +
      `(${members.join(', ')}): it has no \`object\`, and ${reason}`,
    hint,
  };
}
