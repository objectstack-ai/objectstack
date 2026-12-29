/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46763 — the one line that says why the page offers this reader
 * the decision and nothing else: only their pending approval opens the record
 * to them (`recordReadBasis.ts`). Its words load on demand
 * (`@object-ui/i18n/namespaces/block-words`), and nothing is drawn until the
 * page can say it in its own language.
 */

import { useObjectTranslation } from '@object-ui/i18n';
import { useBlockWordsNamespace } from '@object-ui/i18n/namespaces/block-words';

function Note() {
  const { t } = useObjectTranslation();
  return (
    <p className="shrink-0 border-b bg-muted/40 px-4 py-1.5 text-xs text-muted-foreground" data-testid="record-read-basis-note">
      {t('recordReadBasis.approvalStep', { defaultValue: 'This record is open to you only while your approval is pending. You can read it and decide.' })}
    </p>
  );
}

/** ⛔ The namespace is asked in the PARENT of what reads its key: it joins the translator while this renders. */
export function RecordReadBasisNote() {
  return useBlockWordsNamespace().status === 'loading' ? null : <Note />;
}
