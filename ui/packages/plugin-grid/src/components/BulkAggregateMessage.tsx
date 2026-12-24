/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import type { AggregateSuccessReport } from '../hooks/useBulkExecutor';

type MessageReport = Extract<AggregateSuccessReport, { kind: 'message' }>;

/** One icon per tone a success toast takes. */
const TONE_ICONS: Record<MessageReport['tone'], React.ReactElement> = {
  success: <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-500" />,
  info: <Info className="h-5 w-5 shrink-0 text-blue-500" />,
  warning: <AlertTriangle className="h-5 w-5 shrink-0 text-amber-500" />,
  error: <XCircle className="h-5 w-5 shrink-0 text-destructive" />,
};

/**
 * The action's own success message in the result step of an
 * `execution: 'aggregate'` run (objectstack#44799).
 *
 * Alone, it is the whole result: the one call answered no per-row lists, so a
 * count of rows would claim more than the answer said. Beside the counts of a
 * per-row answer (`perRow`) the counts line already carries the icon.
 */
export function BulkAggregateMessage({ report, perRow }: { report: MessageReport; perRow: boolean }) {
  return (
    <div className="flex items-start gap-2 text-sm" data-testid="bulk-aggregate-message" data-tone={report.tone}>
      {perRow ? null : TONE_ICONS[report.tone]}
      <span className="min-w-0 break-words">{report.message}</span>
    </div>
  );
}
