/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { isObjectUIError, type ObjectUIError } from '@object-ui/core';
import { useObjectTranslation } from '@object-ui/i18n';
import { isChunkFetchError } from './chunkFetchError.js';

/** Stands in a block's place while the plugin that registers its type loads. */
export function LoadingBlockLine({ type }: { type: string }) {
  const { t } = useObjectTranslation();
  return (
    <div
      className="p-2 text-sm text-muted-foreground animate-pulse"
      role="status"
      aria-live="polite"
      data-lazy-loading={type}
    >
      {t('common.loading', { defaultValue: 'Loading…' })}
    </div>
  );
}

/** What `SchemaErrorBoundary` draws. A function, so it can read the language. */
export function FailedBlockPanel({
  componentType,
  error,
  onRetry,
}: {
  componentType?: string;
  error: Error;
  onRetry: () => void;
}) {
  const { t } = useObjectTranslation();
  const isDev = (globalThis as any).process?.env?.NODE_ENV !== 'production';
  const objuiError = isObjectUIError(error) ? error as ObjectUIError : null;

  return (
    <div className="p-4 border border-warning/30 rounded bg-warning-subtle text-warning-subtle-foreground my-2" role="alert">
      <p className="font-medium">
        {componentType
          ? t('errors.namedBlockFailed', {
              type: componentType,
              defaultValue: 'Component "{{type}}" failed to render',
            })
          : t('errors.blockFailed', { defaultValue: 'Component failed to render' })}
      </p>
      <p className="text-sm mt-1">{error.message}</p>
      {isDev && objuiError?.code && (
        <p className="text-xs mt-1">
          Error code: {objuiError.code}
          {objuiError.details?.suggestion ? (
            <span className="block mt-0.5">💡 {String(objuiError.details.suggestion)}</span>
          ) : null}
        </p>
      )}
      {/* A chunk that failed to load keeps its rejection for the page's
          life, so Retry would throw the same error at once: offer a page
          reload, on click only (objectstack#43262). */}
      {isChunkFetchError(error) ? (
        <button type="button"
          onClick={() => window.location.reload()}
          className="mt-2 text-sm underline hover:no-underline"
        >
          {t('common.refresh', { defaultValue: 'Refresh' })}
        </button>
      ) : (
        <button type="button"
          onClick={onRetry}
          className="mt-2 text-sm underline hover:no-underline"
        >
          {t('common.retry', { defaultValue: 'Retry' })}
        </button>
      )}
    </div>
  );
}
