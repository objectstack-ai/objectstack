// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Registers the Company field of Setup's webhook form, which `sys_webhook` names
 * by `widget`. Imported for its side effect from the package entry. It loads on
 * the first form that draws it, because only this form needs it.
 */

import * as React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import { LookupField, type FieldWidgetComponentProps } from '@object-ui/fields';

type Widget = React.ComponentType<FieldWidgetComponentProps<unknown>>;

const LazyRecordCompanyChoice = React.lazy(() => import('./RecordCompanyChoiceField.js').then((m) => ({ default: m.RecordCompanyChoiceField as Widget })));

function RecordCompanyChoiceWidget(props: FieldWidgetComponentProps<unknown>) {
  return <React.Suspense fallback={<LookupField {...props} disabled />}><LazyRecordCompanyChoice {...props} /></React.Suspense>;
}

ComponentRegistry.register('record-company-choice', RecordCompanyChoiceWidget, { namespace: 'field', skipFallback: true });
