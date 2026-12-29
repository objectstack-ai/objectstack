// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_note — a note, built into the platform, optionally about one record.
 *
 * A title and a rich-text body. A note needs no record: it is content of its
 * own, listed, searched and given views like any object. It may name the ONE
 * record it is about with `object_name` + `record_id`, the pointer pair
 * `sys_task` carries, under the same rules (`work/hooks.ts`): both halves or
 * neither, only a record the writer can read, left as it is when the record is
 * deleted, granting nothing on that record. It is an ordinary
 * customizable object — an organization adds fields and views — and comments
 * and attachments work on it as on any record.
 *
 * Every environment carries it, so an app puts notes in its menu with a
 * navigation entry naming it instead of declaring its own note object:
 * `{ type: 'object', objectName: 'sys_note', requiresObject: 'sys_note' }`.
 * The entry needs `requiresObject` — `defineStack` refuses a menu entry for an
 * object the stack does not declare unless the entry says the object comes
 * from elsewhere.
 *
 * ## The heading a list shows
 *
 * The title is optional. A list and a record header show `heading`, which the
 * platform keeps equal to the title, or to the body's first line when the
 * title is empty (`work/hooks.ts`). It is read-only: what a person edits is the
 * title and the body.
 *
 * ## Who sees a note
 *
 * Its creator: `sharingModel: 'private'` over `owner_id`, which the security
 * plugin stamps with the creating user, and whoever may read the record it
 * names, who does not edit it (ADR-0139 D7). A note about no record stays with
 * its creator. Its files are downloaded as a task's are. Anyone else reads a
 * note only through the existing sharing and permission-set machinery. A `sys_*` object is never
 * given the injected ownership column, so it is declared here.
 *
 * ## When the owner leaves
 *
 * A note is work, not platform infrastructure, so it declares no `managedBy`,
 * and the offboarding hand-over counts a banned user's notes by `owner_id` and
 * moves them to the person an administrator names, pointer as it is — the
 * rule `sys_task`'s docblock states for both.
 */
export const SysNote = ObjectSchema.create({
  name: 'sys_note',
  label: 'Note',
  pluralLabel: 'Notes',
  icon: 'notebook-pen',
  color: 'amber',
  description: 'Notes: a title and a formatted body.',
  nameField: 'heading',
  highlightFields: ['owner_id', 'updated_at'],
  sharingModel: 'private',

  listViews: {
    mine: {
      type: 'grid',
      name: 'mine',
      label: 'My Notes',
      data: { provider: 'object', object: 'sys_note' },
      columns: ['heading', 'updated_at'],
      filter: [{ field: 'owner_id', operator: 'equals', value: '{current_user_id}' }],
      sort: [{ field: 'updated_at', order: 'desc' }],
      pagination: { pageSize: 50 },
      emptyState: { title: 'No notes yet', message: 'Notes you write appear here.' },
    },
    all: {
      type: 'grid',
      name: 'all',
      label: 'All Notes',
      data: { provider: 'object', object: 'sys_note' },
      columns: ['heading', 'owner_id', 'updated_at'],
      sort: [{ field: 'updated_at', order: 'desc' }],
      pagination: { pageSize: 50 },
    },
  },

  fields: {
    title: Field.text({
      label: 'Title',
      maxLength: 255,
      searchable: true,
    }),

    body: Field.richtext({
      label: 'Body',
      searchable: true,
    }),

    heading: Field.text({
      label: 'Heading',
      maxLength: 255,
      readonly: true,
      description: 'The title, or the first line of the body when the title is empty. Kept by the platform.',
    }),

    // The primary record, as on `sys_task` (see its docblock).
    object_name: Field.text({
      label: 'Related Object',
      maxLength: 255,
      description: 'Machine name of the object of the record this note is about. Set together with Related To, or neither.',
    }),

    record_id: Field.text({
      label: 'Related To',
      maxLength: 255,
      referenceVia: 'object_name',
      description: 'The record this note is about. It can be a record of any object.',
    }),

    // The owner anchor `sharingModel: 'private'` reads (see the docblock).
    owner_id: Field.lookup('sys_user', {
      label: 'Owner',
    }),
  },

  indexes: [
    { fields: ['owner_id'] },
    { fields: ['object_name', 'record_id'] },
  ],

  enable: {
    files: true,
    // A member's agent reads notes with the MCP record tools (list, describe,
    // query, get one, aggregate), the rows the member's own list shows: this
    // object's private sharing, so its creator's. The primary record is
    // served as the raw `object_name` + `record_id` pair; no read tool names
    // that record past the member's own read of it. Read only: no MCP write
    // tool opens a `sys_*` object, so a change an agent makes goes through an
    // action that declares its own `ai.exposed`.
    aiReadable: true,
  },
});
