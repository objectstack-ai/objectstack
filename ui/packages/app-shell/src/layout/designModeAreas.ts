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
 * nobody sees the area, or only what this admin may not open (`hidden`). Or
 * why it is shown and not changed: `other` is the area the console adds for
 * what is in none (`OTHER_AREA_ID`, objectstack#46266), which no app stores.
 */
export type DesignModeAreaState = 'empty' | 'hidden' | 'other';

export interface DesignModeArea {
  readonly id: string;
  /** Its name in the reader's language. */
  readonly label: string;
  readonly icon?: string;
  readonly state?: DesignModeAreaState;
}

/**
 * What the app menu's panel asks of the menu's editor, which stages it. `back`
 * gives the focus back to the panel's button once the question asked is closed.
 */
export interface DesignModeAreaActions {
  /** Ask for a new area's name and icon. */
  readonly onAdd: (back: () => void) => void;
  /** Ask for the area's name and icon. */
  readonly onEdit: (areaId: string, back: () => void) => void;
  /** Ask where the area's entries go, and delete it. */
  readonly onDelete: (areaId: string, back: () => void) => void;
  /** Put the area at the place `index`. */
  readonly onMove: (areaId: string, index: number) => void;
}

export interface DesignModeAreas {
  /** In their order; the one the console adds (`other`), when there is one, is last. */
  readonly areas: readonly DesignModeArea[];
  /** `null` while the menu is read-only. */
  readonly actions: DesignModeAreaActions | null;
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
  if (state === 'other') {
    return t('designMode.menu.areaOther', { defaultValue: 'Menu items that are in no area, mostly added by other packages. They cannot be changed here.' });
  }
  return undefined;
}
