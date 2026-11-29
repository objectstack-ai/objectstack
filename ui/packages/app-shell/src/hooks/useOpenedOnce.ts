// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { useState } from 'react';

/**
 * objectstack#37444 — `true` from the first render `open` is, and from then on.
 * A lazy panel or dialog behind it loads only when someone opens it (closed, it
 * draws nothing, so mounting it with every page only fetched its chunk before
 * the page's first screen), and stays mounted after, so closing it animates and
 * keeps its state as before. The state is adjusted during render, React's way of
 * deriving state from a prop, so the opening render already mounts it.
 *
 * Package-internal: not exported from `./index.ts` or the package entry.
 */
export function useOpenedOnce(open: boolean): boolean {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return opened || open;
}
