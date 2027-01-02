// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { ReactNode } from 'react';
import { RecordChangesProvider, useRecordChangesHold } from '@object-ui/react';
import { useRegisterSaveUnderWay, useRegisterUnsavedEdits } from '../chrome/unsavedEdits.js';

/**
 * Registers the page's unsaved changes with the shell's leave question: the
 * same fact its record actions wait for, whoever reports it.
 */
function LeaveGuard({ unsavedMessage }: { unsavedMessage: string }) {
  const hold = useRecordChangesHold();
  useRegisterUnsavedEdits(hold === 'unsaved', unsavedMessage);
  useRegisterSaveUnderWay(hold === 'saving', unsavedMessage);
  return null;
}

/**
 * One record page's unsaved changes (objectstack#44855). What the page holds is
 * reported and read below here: its record actions wait for it, and leaving
 * asks before it is dropped (typed lines of a `record:line_items`, a grid cell
 * whose save was refused, a field edited in place, the edit state's own draft).
 * A save under way asks nothing by itself: leaving from a button waits for it,
 * and asks if the server refuses it (objectstack#48187).
 */
export function RecordChangesScope({ unsavedMessage, children }: { unsavedMessage: string; children: ReactNode }) {
  return (
    <RecordChangesProvider>
      <LeaveGuard unsavedMessage={unsavedMessage} />
      {children}
    </RecordChangesProvider>
  );
}
