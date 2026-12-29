/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';

/**
 * The record page host's way into the record's form at one field
 * (objectstack#40011).
 *
 * A row the page cannot edit in place, but the reader may change, offers
 * "Edit in form" (`password`, `secret` and the container family, see
 * `isEditInFormDetailFieldType`). Its click calls {@link open} with the
 * field's name; the host opens the same record form its header's Edit opens,
 * scrolled to that field with focus on it. The form stays the one place these
 * values are written.
 *
 * The host provides it only while that form can be opened for the record it
 * names: no value means no button. A row reads it only for that record, so a
 * section showing another record (a bound `record:details`) draws none.
 */
export interface RecordFormOpener {
  /** The object of the record the form opens for. */
  objectName: string;
  /** The record the form opens for. */
  recordId: string;
  /** Opens the record's form with `fieldName` scrolled into view and focused. */
  open: (fieldName: string) => void;
}

export const RecordFormOpenerContext = React.createContext<RecordFormOpener | null>(null);
