// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * New task and New note about the record, and the record's single keys
 * (objectstack#43809).
 *
 * New task (`sys_task`) and New note (`sys_note`) are the "+ New" of the
 * record's own task and note lists: offered where the object lists them (its
 * `relatedLists` names them), under the verdict that list's button has, and
 * run by that button's handler, so the form opens with this record linked and
 * locked. They are asked of the page's `RelatedRecordActionsBridge`, whether or
 * not the list's tab is on screen, and reported beside the header's entries.
 *
 * `E`, `T` and `N` run what the record reports under those names, on the top
 * record alone, and not while its fields are being edited.
 */

import { useRef } from 'react';
import { useRecordActionKeys, useReportDrawnHeaderActions, type DrawnActionsStore, type RecordHeaderDrawnAction } from '@object-ui/components';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { useInlineEdit, useRelatedRecordActions, type ResolveRelatedRecordActionsInput } from '@object-ui/react';
import { useAdvertiseShortcut } from '../chrome/advertisedShortcuts.js';
import {
  EDIT_RECORD_SHORTCUT,
  NEW_NOTE_SHORTCUT,
  NEW_TASK_SHORTCUT,
  RECORD_ACTION_SHORTCUTS,
  recordCreateActionKey,
} from '../chrome/recordShortcuts.js';
import { useDrawnActions, useIsTopRecord } from '../chrome/recordScopes.js';
import { servedObjectLabel } from '../hooks/servedObjectLabel.js';
import type { DerivedRelatedList } from '../utils/deriveRelatedLists.js';

/** The objects a record page offers a quick create of, in the order it lists them. */
const QUICK_CREATE_OBJECTS = ['sys_task', 'sys_note'] as const;

export function RecordPageShortcuts({ actions, recordId, relations, objects, editing }: {
  /** Where the record's header reports, from `useRecordScope`. */
  actions: DrawnActionsStore;
  recordId: string | undefined;
  /** The record's related lists (`deriveRelatedLists`). */
  relations: readonly DerivedRelatedList[];
  objects: readonly any[];
  /** The record is drawn in its edit state. */
  editing: boolean;
}) {
  const { t, language } = useObjectTranslation();
  const { objectLabel } = useObjectLabel();
  const related = useRelatedRecordActions();
  const inlineEdit = useInlineEdit();
  const rootRef = useRef<HTMLSpanElement>(null);

  const creates = QUICK_CREATE_OBJECTS.flatMap((name): RecordHeaderDrawnAction[] => {
    // The list whose rows point at this record, not one of another relation (a person's own tasks).
    const list = relations.find((relation) => relation.childObject === name && relation.pointerVia);
    const def = objects.find((object) => object?.name === name);
    if (!list || !def || !recordId) return [];
    const handlers = related?.resolve({
      objectName: name,
      relationshipField: list.referenceField,
      parentId: recordId,
      filter: list.filter as ResolveRelatedRecordActionsInput['filter'],
    });
    if (!handlers?.onCreate) return [];
    return [{
      key: recordCreateActionKey(name),
      label: t('console.objectView.newObject', {
        object: servedObjectLabel(def, language, objectLabel, name),
        defaultValue: 'New {{object}}',
      }),
      icon: typeof def.icon === 'string' ? def.icon : undefined,
      disabled: !!handlers.createDisabled,
      run: handlers.onCreate,
    }];
  });
  useReportDrawnHeaderActions(actions, creates, 1);

  const live = useDrawnActions(actions).filter((action) => !action.disabled && RECORD_ACTION_SHORTCUTS.has(action.key));
  const onTop = useIsTopRecord(actions);
  const active = onTop && !editing && !inlineEdit?.editing;
  useRecordActionKeys(
    active,
    live.map((action) => ({ key: RECORD_ACTION_SHORTCUTS.get(action.key)!.chord.key, run: action.run })),
    rootRef,
  );
  const answers = (shortcut: unknown) => active && live.some((action) => RECORD_ACTION_SHORTCUTS.get(action.key) === shortcut);
  useAdvertiseShortcut(EDIT_RECORD_SHORTCUT, answers(EDIT_RECORD_SHORTCUT));
  useAdvertiseShortcut(NEW_TASK_SHORTCUT, answers(NEW_TASK_SHORTCUT));
  useAdvertiseShortcut(NEW_NOTE_SHORTCUT, answers(NEW_NOTE_SHORTCUT));

  // Says where the record is drawn, for the open-dialog guard.
  return <span ref={rootRef} hidden />;
}
