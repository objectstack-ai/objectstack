// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The open app's areas, from the sidebar to the phone's top bar
 * (objectstack#46242). `UnifiedSidebar` works them out and elects the one
 * shown; on a phone the app switcher that lists and names them is drawn by the
 * top bar, on another branch of the tree. `ConsoleLayout` mounts the provider.
 *
 * @module
 */

import * as React from 'react';
import type { OpenAppAreas } from './appAreas.js';

const ValueContext = React.createContext<OpenAppAreas | null>(null);
const PublishContext = React.createContext<((value: OpenAppAreas | null) => void) | null>(null);

export function OpenAppAreasProvider({ children }: { children: React.ReactNode }) {
  const [value, setValue] = React.useState<OpenAppAreas | null>(null);
  return (
    <PublishContext.Provider value={setValue}>
      <ValueContext.Provider value={value}>{children}</ValueContext.Provider>
    </PublishContext.Provider>
  );
}

/** The open app's visible areas, or `null` before the sidebar has worked them out and outside an app. */
export function useOpenAppAreas(): OpenAppAreas | null {
  return React.useContext(ValueContext);
}

/**
 * Hands the areas over after each render of the sidebar. The publisher reads
 * the setter alone, so a new value re-renders the readers and not itself.
 */
export function usePublishOpenAppAreas(value: OpenAppAreas | null): void {
  const publish = React.useContext(PublishContext);
  React.useEffect(() => {
    publish?.(value);
  });
}
