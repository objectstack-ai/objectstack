// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which known block a type nobody knows is probably a slip of
 * (objectstack#43572).
 *
 * The save and `os validate` warn on such a type (`component-type-unknown`,
 * `@objectstack/lint`); the inspector's Type field says it before the save, by
 * the SAME rule: this module hands `validateComponentTypes` a one-block page
 * and reads the name it answers. ⛔ The measure is not restated here.
 *
 * The rule compares names without a namespace, because an unknown name in a
 * reserved namespace is refused at the save. The palette's names mostly carry
 * one (`page:tabs`), so both sides are handed over with `-` for `:`. A type that
 * then equals a known name (`page-tabs`) is that name with the wrong separator:
 * it is answered here, since the rule would take it as known.
 *
 * The lint module is imported lazily, as this package's other in-browser lint
 * callers do, so the Console's first chunk does not carry it.
 */

import * as React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import { BLOCK_TYPE_META } from './block-types.js';

/** Is `type` in the palette, or does the running app register it (loaded or not yet)? */
export function isKnownBlockType(type: string): boolean {
  return Object.keys(BLOCK_TYPE_META).includes(type) || ComponentRegistry.has(type) || ComponentRegistry.hasLazy(type);
}

const plain = (name: string): string => name.replace(/:/g, '-');

/** The known name `type` is a slip of; `undefined` when it is known, or resembles nothing. */
export async function nearestKnownBlockType(type: string): Promise<string | undefined> {
  if (!type || isKnownBlockType(type)) return undefined;
  const byPlainName = new Map<string, string>();
  for (const name of ComponentRegistry.getKnownTypes()) if (!name.includes(':')) byPlainName.set(name, name);
  // Last, so that a spelling both sides hold answers with the palette's.
  for (const name of Object.keys(BLOCK_TYPE_META)) byPlainName.set(plain(name), name);
  const sameLetters = byPlainName.get(plain(type));
  if (sameLetters !== undefined) return sameLetters;
  const { validateComponentTypes } = await import('@objectstack/lint');
  const [finding] = validateComponentTypes(
    { pages: [{ name: 'page', regions: [{ name: 'main', components: [{ type: plain(type) }] }] }] },
    { components: Object.fromEntries([...byPlainName.keys()].map((name) => [name, {}])) },
  );
  const nearest = finding?.userTextParams?.suggestion;
  return typeof nearest === 'string' ? byPlainName.get(nearest) : undefined;
}

/** {@link nearestKnownBlockType} of the value on screen; `undefined` until it is read. */
export function useNearestKnownBlockType(type: string): string | undefined {
  const [read, setRead] = React.useState<{ type: string; nearest: string | undefined }>();
  React.useEffect(() => {
    let live = true;
    nearestKnownBlockType(type).then(
      (nearest) => { if (live) setRead({ type, nearest }); },
      // The check did not load: the field says nothing, and the save still warns.
      () => {},
    );
    return () => { live = false; };
  }, [type]);
  return read?.type === type ? read.nearest : undefined;
}
