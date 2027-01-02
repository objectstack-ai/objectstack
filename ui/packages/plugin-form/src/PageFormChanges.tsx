/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React, { useCallback, useState } from 'react';
import { useReportRecordChanges } from '@object-ui/react';
import { FormDirtyReportContext, FormSavingReportContext } from './formDirtyReport';

/**
 * A form block that sits in a page, and what it tells the record page around it
 * (objectstack#48469): input that is not saved, and a save under way. The page
 * then asks before it is left, its record actions wait, and its own Edit asks
 * before the input is dropped, as for the typed lines of a `record:line_items`.
 * Outside a record page the report goes nowhere (`useReportRecordChanges`).
 *
 * Drawer and modal forms are not wrapped: they ask for themselves on close.
 *
 * `recordId`: the record the form edits. Another one starts with nothing typed.
 */
export function PageFormChanges({ recordId, children }: { recordId?: string | number; children: React.ReactNode }) {
  const [unsaved, setUnsaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [shownRecord, setShownRecord] = useState(recordId);
  if (shownRecord !== recordId) {
    setShownRecord(recordId);
    setUnsaved(false);
  }
  // Discard draws the form again, from the record as it is stored.
  const [discards, setDiscards] = useState(0);
  const discard = useCallback(() => {
    setUnsaved(false);
    setDiscards((n) => n + 1);
  }, []);
  useReportRecordChanges({ unsaved, saving, discard });
  return (
    <FormDirtyReportContext.Provider value={setUnsaved}>
      <FormSavingReportContext.Provider value={setSaving}>
        <React.Fragment key={discards}>{children}</React.Fragment>
      </FormSavingReportContext.Provider>
    </FormDirtyReportContext.Provider>
  );
}
