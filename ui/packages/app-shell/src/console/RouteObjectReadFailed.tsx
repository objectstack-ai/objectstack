/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Button, DataErrorState } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import type { AnsweredLoadFailure } from '@object-ui/react';

/**
 * objectui#13052 — the route slot, or a record embedded in a page
 * (objectstack#42692), when the by-name read of the object it
 * shows obtained no answer: inside the shell, never the boot splash, with a
 * Retry that asks again once (`invalidate` drops the failed read; the next
 * render asks it). The list's own load-failure copy: this is the same
 * question, a list that could not be loaded.
 *
 * objectstack#29728 — when a server answered the read (a 5xx, a 404 with a
 * code this build does not know), `answer` carries its code and sentence
 * (`answeredLoadFailure`, the rule the list, record and app page share): the
 * sentence replaces the network one, and the code is drawn beneath it, as the
 * app page's failed-read state draws it. The network sentence is only for a
 * read no server answered.
 */
export function RouteObjectReadFailed({ answer, onRetry }: { answer: AnsweredLoadFailure | null; onRetry: () => void }) {
  const { t } = useObjectTranslation();
  // #25915 — drawn by the shared `DataErrorState`, so the failure is
  // `role="alert"` by construction. Retry is passed as `children` (not
  // `onRetry`) so it keeps its own test id.
  return (
    <div className="flex h-full w-full items-center justify-center p-8">
      <DataErrorState
        data-testid="route-object-read-failed"
        title={t('list.loadErrorTitle', { defaultValue: 'Couldn\u2019t load records' })}
        message={answer?.message ?? t('list.loadErrorMessage', {
          defaultValue: 'Something went wrong while loading this data. Check your connection and try again.',
        })}
      >
        {answer?.code ? (
          <code
            data-testid="route-object-read-failed-code"
            className="mb-3 rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground"
          >
            {answer.code}
          </code>
        ) : null}
        <Button onClick={onRetry} data-testid="route-object-read-failed-retry">
          {t('common.retry', { defaultValue: 'Retry' })}
        </Button>
      </DataErrorState>
    </div>
  );
}
