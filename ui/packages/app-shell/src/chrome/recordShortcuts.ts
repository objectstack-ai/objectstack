// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record's single keys (objectstack#43809): `E` edits it, `T` and `N`
 * open a new task and a new note about it. Each belongs to one action the
 * record draws, by that action's key, and is live only while the action is
 * drawn and on (`views/RecordPageShortcuts.tsx`). The palette row, the
 * keyboard-shortcuts dialog and the handler read this one table.
 *
 * @module
 */

import type { AdvertisedShortcut, ShortcutLabelTranslate } from './advertisedShortcuts.js';

/** The key a record's action reports for creating a record of `objectName` about it. */
export const recordCreateActionKey = (objectName: string): string => `create:${objectName}`;

export const isRecordCreateActionKey = (key: string): boolean => key.startsWith(recordCreateActionKey(''));

/** The header's Edit, by the name `RecordDetailView` gives it. */
export const RECORD_EDIT_ACTION_KEY = 'sys_edit';

export const EDIT_RECORD_SHORTCUT: AdvertisedShortcut = {
  id: 'record-edit',
  group: 'record',
  chord: { key: 'e' },
  label: (t: ShortcutLabelTranslate) => t('console.shortcuts.editRecord'),
};

export const NEW_TASK_SHORTCUT: AdvertisedShortcut = {
  id: 'record-new-task',
  group: 'record',
  chord: { key: 't' },
  label: (t: ShortcutLabelTranslate) => t('console.shortcuts.newTask'),
};

export const NEW_NOTE_SHORTCUT: AdvertisedShortcut = {
  id: 'record-new-note',
  group: 'record',
  chord: { key: 'n' },
  label: (t: ShortcutLabelTranslate) => t('console.shortcuts.newNote'),
};

/** The shortcut of a record's action, by the action's key. */
export const RECORD_ACTION_SHORTCUTS: ReadonlyMap<string, AdvertisedShortcut> = new Map([
  [RECORD_EDIT_ACTION_KEY, EDIT_RECORD_SHORTCUT],
  [recordCreateActionKey('sys_task'), NEW_TASK_SHORTCUT],
  [recordCreateActionKey('sys_note'), NEW_NOTE_SHORTCUT],
]);
