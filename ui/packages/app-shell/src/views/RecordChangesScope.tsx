// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { ReactNode } from 'react';
import { RecordChangesProvider, useDroppableRecordChanges } from '@object-ui/react';
import { useRegisterUnsavedEdits } from '../chrome/unsavedEdits.js';

/** Registers what leaving the page would drop with the shell's leave question. */
function LeaveGuard({ unsavedMessage }: { unsavedMessage: string }) {
  const { droppable } = useDroppableRecordChanges();
  useRegisterUnsavedEdits(droppable, unsavedMessage);
  return null;
}

/**
 * One record page's unsaved changes (objectstack#44855). What the page holds is
 * reported and read below here: its record actions wait for it, and leaving
 * asks before the changes a block keeps to itself are dropped (typed lines of a
 * `record:line_items`, a grid cell whose save was refused). The page's own edit
 * session registers its question itself.
 */
export function RecordChangesScope({ unsavedMessage, children }: { unsavedMessage: string; children: ReactNode }) {
  return (
    <RecordChangesProvider>
      <LeaveGuard unsavedMessage={unsavedMessage} />
      {children}
    </RecordChangesProvider>
  );
}
