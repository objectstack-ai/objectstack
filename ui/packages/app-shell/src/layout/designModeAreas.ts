// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An app's areas under the design mode (objectstack#46246), from the menu's
 * editor (`DesignModeMenu`), which reads the stored app, to the sidebar's
 * first row and app menu, which name and list them. The served app will not
 * do: it leaves out an area none of whose entries this admin may open.
 *
 * @module
 */

/**
 * Why an area's menu has nothing to show: it holds nothing (`empty`), so
 * nobody sees the area, or only what this admin may not open (`hidden`).
 */
export type DesignModeAreaState = 'empty' | 'hidden';

export interface DesignModeArea {
  readonly id: string;
  /** Its name in the reader's language. */
  readonly label: string;
  readonly icon?: string;
  readonly state?: DesignModeAreaState;
}

type Translate = (key: string, options: { defaultValue: string }) => string;

/** What an area's {@link DesignModeAreaState} means for the people who use the app. */
export function designModeAreaNote(state: DesignModeAreaState | undefined, t: Translate): string | undefined {
  if (state === 'empty') {
    return t('designMode.menu.areaEmpty', { defaultValue: 'This area is empty. People do not see it until it holds a menu item.' });
  }
  if (state === 'hidden') {
    return t('designMode.menu.areaHidden', { defaultValue: 'This area holds only menu items you may not open. They are kept as they are.' });
  }
  return undefined;
}
