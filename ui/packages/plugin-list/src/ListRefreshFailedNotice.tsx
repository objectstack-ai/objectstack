// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { Button } from '@object-ui/components';
import { AlertTriangle, RotateCw } from 'lucide-react';

export interface ListRefreshFailedNoticeProps {
  message: string;
  retryLabel: string;
  onRetry: () => void;
}

/**
 * The line above rows shown from the last visit when the read behind them
 * failed (objectstack#43826): the rows stay, and may be out of date.
 */
export function ListRefreshFailedNotice({ message, retryLabel, onRetry }: ListRefreshFailedNoticeProps) {
  return (
    <div
      role="status"
      data-testid="list-refresh-failed"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
    >
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">{message}</span>
      <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onRetry} data-testid="list-refresh-failed-retry">
        <RotateCw className="me-1.5 h-3.5 w-3.5" aria-hidden="true" />
        {retryLabel}
      </Button>
    </div>
  );
}
