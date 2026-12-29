/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Guards every update of a business unit in the Console (objectstack#44086), so
 * that `./UnitCompanyChangeDialog` can ask before one gets another kind or
 * another parent. Mounted once, around the app.
 *
 * The app mounts this on every page, so it loads the dialog with the first unit
 * that is saved. ⛔ No static value import of the dialog or of `./moveCompany`:
 * each brings the grid and the record page into the first page load. When the
 * dialog cannot be loaded, the save goes on without it, as for any guard that fails.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { useObjectTranslation } from '@object-ui/i18n';
import type { UnitCompanyQuestions } from './UnitCompanyChangeDialog.js';

const UNIT_OBJECT = 'sys_business_unit';

export function UnitCompanyChangeHost({ dataSource, children }: { dataSource: unknown; children: ReactNode }) {
  const { t } = useObjectTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const [dialog, setDialog] = useState<ReactNode>(null);
  const adapter = typeof (dataSource as Partial<ObjectStackAdapter> | null)?.guardWrites === 'function' ? (dataSource as ObjectStackAdapter) : null;

  useEffect(() => {
    if (!adapter) return;
    let questions: Promise<UnitCompanyQuestions> | undefined;
    const remove = adapter.guardWrites(async (write) => {
      if (write.resource !== UNIT_OBJECT) return;
      questions ??= import('./UnitCompanyChangeDialog.js').then((m) => m.unitCompanyQuestions(adapter, tRef, setDialog));
      const { guard } = await questions.catch((err: unknown) => {
        questions = undefined; // The next save tries to load it again.
        throw err;
      });
      return guard(write);
    });
    return () => {
      remove();
      void questions?.then(({ stop }) => stop(), () => undefined);
    };
  }, [adapter]);

  return <>{children}{dialog}</>;
}
