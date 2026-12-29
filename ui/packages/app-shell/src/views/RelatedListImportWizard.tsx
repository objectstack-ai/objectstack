/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { lazy, Suspense } from 'react';
import { toast } from 'sonner';
import { resolveAffordance, type AffordanceSource, type RowCrudPredicates } from '@object-ui/core';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { notifyDataChanged, type RelatedRecordHandlers } from '@object-ui/react';
import { servedObjectLabel } from '../hooks/servedObjectLabel.js';
import { importTargetFields } from './importTargetFields.js';
import { relatedListImportOf, type RelatedListImportInput, type RelatedListImportTarget } from './relatedListImport.js';

/** Lazy, as on the list page: the wizard loads when a person opens it. */
const ImportWizard = lazy(() =>
  import('@object-ui/plugin-grid').then((m) => ({ default: m.ImportWizard })),
);

/**
 * A related list's Import (objectstack#42538): offered where the child's own
 * list page offers it, by the same `listImport` row (the object's
 * `userActions.import`, its effective API operations and the caller's create
 * grant), and only where an imported row would be linked to this parent
 * (`relatedListImportOf`). `evaluate` reads its predicates on the PARENT record
 * and answers `false` for one it cannot read, so `visibleWhen` fails closed and
 * `disabledWhen` soft, as New's do.
 */
export function relatedListImportHandlers({ source, evaluate, link, open }: {
  source: AffordanceSource;
  evaluate: (predicate: unknown, label: string) => boolean;
  link: RelatedListImportInput;
  open: (target: RelatedListImportTarget) => void;
}): Pick<RelatedRecordHandlers, 'onImport' | 'importDisabled'> {
  const verdict = resolveAffordance('listImport', source);
  const predicates: RowCrudPredicates | undefined = verdict.predicates;
  if (!verdict.allowed || !evaluate(predicates?.visibleWhen ?? true, 'builtin:import:visibleWhen')) return {};
  const target = relatedListImportOf(link);
  if (!target) return {};
  const disabled = predicates?.disabledWhen != null && evaluate(predicates.disabledWhen, 'builtin:import:disabledWhen');
  return { onImport: () => open(target), ...(disabled ? { importDisabled: true } : {}) };
}

/**
 * The import wizard a related list opens (objectstack#42538): the list page's
 * own wizard, with the parent record filled in on every row.
 *
 * It offers no "Save as shared mapping" and no "Manage": a mapping saved from
 * here would lack the relationship column the list page needs.
 *
 * The child's lists refetch when the import ends, in place: the page under the
 * dialog stays the parent record.
 */
export function RelatedListImportWizard({ target, objectDef, dataSource, onClose }: {
  target: RelatedListImportTarget;
  objectDef: any;
  dataSource: any;
  onClose: () => void;
}) {
  const { t, language } = useObjectTranslation();
  const { objectLabel } = useObjectLabel();
  const perms = usePermissions();
  return (
    <Suspense fallback={null}>
      <ImportWizard
        open
        onOpenChange={(open) => { if (!open) onClose(); }}
        objectName={target.objectName}
        objectLabel={servedObjectLabel(objectDef, language, objectLabel)}
        fields={importTargetFields(target.objectName, objectDef.fields, perms) as any}
        dataSource={dataSource}
        fixedValues={target.fixedValues}
        {...(target.insertOnly ? { writeModes: ['insert'] } : {})}
        onComplete={({ importedRows, skippedRows }) => {
          notifyDataChanged({ objectName: target.objectName });
          if (skippedRows > 0) {
            toast.warning(t('console.objectView.importedWithSkipped', { ok: importedRows, skipped: skippedRows }));
          } else if (importedRows > 0) {
            toast.success(t('console.objectView.importedToast', { count: importedRows }));
          }
        }}
      />
    </Suspense>
  );
}
