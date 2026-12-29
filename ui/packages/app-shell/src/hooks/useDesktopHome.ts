// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { useEffect, useState } from 'react';

/**
 * The width from which the workbench is the home with the apps in its left menu
 * (objectstack#46560). A phone and a tablet held upright keep the layout they
 * had: the home's app Dock, and the workbench's own menu.
 */
export const DESKTOP_HOME_FROM_WIDTH = 1024;

/** Is the window at least {@link DESKTOP_HOME_FROM_WIDTH} wide right now? */
export function isDesktopHomeNow(): boolean {
  return typeof window !== 'undefined' && window.innerWidth >= DESKTOP_HOME_FROM_WIDTH;
}

/** {@link isDesktopHomeNow}, live. The first answer is read synchronously, so no frame draws the other layout. */
export function useDesktopHome(): boolean {
  const [desktop, setDesktop] = useState<boolean>(isDesktopHomeNow);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(`(min-width: ${DESKTOP_HOME_FROM_WIDTH}px)`);
    const onChange = () => setDesktop(isDesktopHomeNow());
    mql.addEventListener('change', onChange);
    onChange();
    return () => mql.removeEventListener('change', onChange);
  }, []);
  return desktop;
}
