/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * The row of the field that titles the record, while the record is edited in
 * place (objectstack#47140).
 *
 * Read, `record:details` leaves that row out: the page heading shows the value.
 * A heading takes no typing, so while the record is edited the row stands where
 * the layout puts it — as an input, or not at all. A name this reader may not
 * edit (no write grant, read-only, an auto-number, a formula) would only repeat
 * the heading as text, so its row stays out.
 *
 * Asked below the block's `RecordFieldAccessForRecord`, never beside the other
 * folds of `record:details`: a field lock that names some rows only is answered
 * there for the stored row, and above it reads as locked on every row.
 */
import * as React from 'react';
import { usePermissions } from '@object-ui/permissions';
import { usePredicateScope } from '@object-ui/react';
import type { DetailViewField, DetailViewSchema } from '@object-ui/types';
import { detailFieldEditability } from './fieldEditability';

/**
 * The field whose row is drawn only because the record is being edited, or
 * `null`. `DetailSection` keeps the row in its authored place and out of the
 * read layout it holds. Module-internal: neither a prop nor a schema key.
 */
export const TitleRowInEditContext = React.createContext<string | null>(null);

export interface TitleRowInEditProps {
  /** The title's field while the record is edited; `null` leaves the body as it is. */
  titleRow: string | null;
  /** The body, the title's row included. */
  schema: DetailViewSchema;
  objectSchema: unknown;
  objectName: string;
  saved: Readonly<Record<string, unknown>> | undefined;
  draft: Readonly<Record<string, unknown>> | undefined;
  /** Draws the body it is given. */
  children: (schema: DetailViewSchema) => React.ReactNode;
}

export function TitleRowInEdit({
  titleRow,
  schema,
  objectSchema,
  objectName,
  saved,
  draft,
  children,
}: TitleRowInEditProps) {
  const perms = usePermissions();
  const scope = usePredicateScope();
  // A name already typed stays on the page when another value of the same edit
  // locks the field: Save still writes it.
  const stays = (field: DetailViewField): boolean => {
    if (field.name !== titleRow) return true;
    if (draft !== undefined && Object.prototype.hasOwnProperty.call(draft, field.name)) return true;
    const data = { ...saved, ...draft };
    return !field.render && detailFieldEditability(field, { objectSchema, objectName, data, scope, perms }).editable;
  };
  const drawn: DetailViewSchema = titleRow === null ? schema : {
    ...schema,
    fields: schema.fields?.filter(stays),
    sections: schema.sections?.map((section) => ({ ...section, fields: section.fields?.filter(stays) })),
  };
  // One tree in both states: Edit and Save must not mount the body again.
  return <TitleRowInEditContext.Provider value={titleRow}>{children(drawn)}</TitleRowInEditContext.Provider>;
}
