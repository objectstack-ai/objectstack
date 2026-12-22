/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { lazy, Suspense } from 'react';
import { toast } from 'sonner';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { notifyDataChanged } from '@object-ui/react';
import { servedObjectLabel } from '../hooks/servedObjectLabel.js';
import { importTargetFields } from './importTargetFields.js';
import type { RelatedListImportTarget } from './relatedListImport.js';

/** Lazy, as on the list page: the wizard loads when a person opens it. */
const ImportWizard = lazy(() =>
  import('@object-ui/plugin-grid').then((m) => ({ default: m.ImportWizard })),
);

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
