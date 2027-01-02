// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * FlowReferenceListField — a list of strings whose entries the contract marks
 * as references (`xRef` on the array's `items`): {@link FlowStringListField}'s
 * rows, each drawn with the picker a single reference gets
 * ({@link ReferenceCombobox}). It stores what the plain list stores, an array of
 * the entries, and an entry the picker does not know stays as it is written.
 */

import { FlowStringListField, type FlowStringListFieldProps } from './FlowStringListField.js';
import { ReferenceCombobox, type FlowReferenceContext, type ResolvedRef } from './FlowReferenceField.js';

/**
 * The lists of record fields that are read for the people they hold, by node
 * type and path: their picker offers the fields that can name a person first,
 * and the object's other fields after them. Keyed here because the contract's
 * `xRef` names the object and no kind of field.
 */
const PEOPLE_FIELD_LISTS: ReadonlyArray<{ nodeType: string; path: string }> = [
  { nodeType: 'approval', path: 'config.excludeUsersInFields' },
];

/** Whether the list at `path` on a node of `nodeType` is read for the people its fields hold. */
export function listsPeopleFields(nodeType: unknown, path: readonly string[]): boolean {
  return PEOPLE_FIELD_LISTS.some((l) => l.nodeType === nodeType && l.path === path.join('.'));
}

export interface FlowReferenceListFieldProps
  extends Omit<FlowStringListFieldProps, 'itemText' | 'suggestions' | 'renderEntry'> {
  /** What one entry refers to, or undefined: the entries are then plain text boxes. */
  resolved: ResolvedRef | undefined;
  /** Draft + node, so an entry resolves the object its fields come from. */
  context?: FlowReferenceContext;
}

export function FlowReferenceListField({ resolved, context, ...list }: FlowReferenceListFieldProps) {
  return (
    <FlowStringListField
      {...list}
      renderEntry={({ value, onChange, onPick, onBlur, last }) => (
        <div
          className="min-w-0 flex-1"
          // Enter commits the entry, as it does in the plain list.
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.target.blur();
          }}
        >
          <ReferenceCombobox
            resolved={resolved}
            value={value}
            onCommit={(v) => onChange(v == null ? '' : String(v))}
            onBlur={onBlur}
            onSelect={onPick}
            disabled={list.disabled}
            placeholder={list.itemLabel}
            context={context}
            // One hint for the whole list, under its last entry.
            showHint={last}
            ariaLabel={list.label}
          />
        </div>
      )}
    />
  );
}
