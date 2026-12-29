/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { AlertCircle } from 'lucide-react';
import { useObjectTranslation } from '@object-ui/i18n';

/**
 * What a page of the docs portal says when the read of the book and doc lists
 * failed (`useBookData().state === 'error'`): the documentation could not be
 * loaded, with the failed read's own message beneath. The lists were never read,
 * so no page may say that something is missing from them (objectstack#45077).
 */
export function DocsLoadFailure({ message }: { message?: string }) {
  const { t } = useObjectTranslation();
  return (
    <div className="mx-auto flex max-w-3xl flex-col items-center gap-3 p-10 text-center">
      <AlertCircle className="h-10 w-10 text-destructive" />
      <h1 className="text-lg font-semibold">{t('help.loadDocsFailed', { defaultValue: 'Failed to load documentation' })}</h1>
      {message ? <p className="text-sm text-muted-foreground">{message}</p> : null}
    </div>
  );
}
