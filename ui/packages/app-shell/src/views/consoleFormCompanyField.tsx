/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Turns the company of a new record on for every create form of the Console
 * (objectstack#44086): the create page, dialogs, drawers and the forms inside
 * pages and flows. The field itself is `useFormCompanyField` in
 * `@object-ui/plugin-form`; this only asks the server for it.
 *
 * Mounted once, around the app. Studio has none: its forms are previews.
 */

import { useMemo, type ReactNode } from 'react';
import { FormCompanyFieldContext, type FormCompanyHost } from '@object-ui/plugin-form/core';
import type { ObjectStackAdapter } from '@object-ui/data-objectstack';

export function FormCompanyFieldHost({ dataSource, children }: { dataSource: unknown; children: ReactNode }) {
  const host = useMemo<FormCompanyHost | null>(() => {
    const adapter = dataSource as Pick<ObjectStackAdapter, 'getClient'> | null | undefined;
    if (typeof adapter?.getClient !== 'function') return null;
    return { ask: (objectName, record) => adapter.getClient().data.defaultCompany(objectName, record) };
  }, [dataSource]);
  return <FormCompanyFieldContext.Provider value={host}>{children}</FormCompanyFieldContext.Provider>;
}
