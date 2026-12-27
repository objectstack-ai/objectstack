// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_attachment_version — one row per version of an attachment.
 *
 * One attachment stays one `sys_attachment` row, whose `file_id` names the
 * current file. The rows here name every file the attachment has had, the
 * current one included. An attachment with no row here is its own version 1,
 * so existing attachments need no backfill. The upload of its second version
 * writes the rows of the first and the second: the first file's row is what
 * holds it once the attachment has moved on. Two rows of one attachment may name
 * the same file: restoring an old version adds a row, not a copy of the bytes.
 *
 * A row HOLDS its file (the third holder beside `sys_attachment` rows and the
 * `ref_*` ownership columns), and whoever may read the attachment's parent
 * record may read it. Both answers have one definition,
 * `../attachment-held-file.ts`.
 *
 * `managedBy: 'engine-owned'` and no data API: a row makes a file readable to
 * the readers of a record, so a caller who could write one could open any file
 * whose id they know. Only the storage service writes rows, as the system.
 *
 * `attachment_id` and `file_id` are plain ids and not lookups: the storage
 * lifecycle deletes the rows with their attachment
 * (`../attachment-version-rows.ts`) and keeps the file while a row names it, so
 * the engine's own reference clearing has nothing to do here.
 *
 * @namespace sys
 */
export const SystemAttachmentVersion = ObjectSchema.create({
  name: 'sys_attachment_version',
  label: 'Attachment Version',
  pluralLabel: 'Attachment Versions',
  icon: 'history',
  isSystem: true,
  managedBy: 'engine-owned',
  access: { default: 'private' },
  description: 'The files an attachment has had, one row per version',
  nameField: 'file_name', // [ADR-0079] canonical primary-title pointer
  highlightFields: ['version_number', 'file_name', 'size', 'uploaded_by', 'created_at'],

  fields: {
    id: Field.text({
      label: 'Attachment Version ID',
      required: true,
      readonly: true,
    }),

    attachment_id: Field.text({
      label: 'Attachment',
      required: true,
      readonly: true,
      maxLength: 64,
      description: 'The sys_attachment row this is a version of',
    }),

    version_number: Field.number({
      label: 'Version',
      required: true,
      readonly: true,
      description: 'Counts up from 1 within one attachment',
    }),

    file_id: Field.text({
      label: 'File',
      required: true,
      readonly: true,
      maxLength: 64,
      description: 'The sys_file row that holds the bytes of this version',
    }),

    file_name: Field.text({
      label: 'File Name',
      readonly: true,
      maxLength: 255,
    }),

    mime_type: Field.text({
      label: 'MIME Type',
      readonly: true,
      maxLength: 128,
    }),

    size: Field.number({
      label: 'Size (bytes)',
      readonly: true,
    }),

    uploaded_by: Field.lookup('sys_user', {
      label: 'Uploaded By',
      readonly: true,
    }),

    note: Field.textarea({
      label: 'Note',
      readonly: true,
      maxLength: 1024,
      description: 'What changed in this version, in the words of the person who uploaded it',
    }),

    created_at: Field.datetime({
      label: 'Created At',
      required: true,
      defaultValue: 'NOW()',
      readonly: true,
    }),
  },

  indexes: [
    // [ADR-0120 D1] `'global'`: `attachment_id` is a record id, unique across
    // the deployment, so the pair needs no tenant column to scope it. This index
    // decides which of two concurrent uploads gets a number.
    { fields: ['attachment_id', 'version_number'], unique: 'global' },
    // "Does a version name this file": asked on every download and every sweep.
    { fields: ['file_id'], unique: false },
  ],

  enable: {
    trackHistory: false,
    fieldHistory: false,
    searchable: false,
    // No generic data API: see the header.
    apiEnabled: false,
    apiMethods: [],
    clone: false,
  },
});
