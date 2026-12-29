// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Registers the controls of Setup's sharing-rule form that `sys_sharing_rule` names by
 * `widget`, and the field list `recipient-picker` draws for a rule that takes the
 * business unit from the record. Imported for its side effect from the package entry.
 *
 * They load on the first form that draws one: `@object-ui/fields` rides the console's
 * first load, whose size has a ceiling, and only this form needs them.
 */

import * as React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import { SelectField, type FieldWidgetComponentProps } from '@object-ui/fields';

type Widget = React.ComponentType<FieldWidgetComponentProps<string>>;

const LazyRecipientKind = React.lazy(() => import('./RecipientKindField.js').then((m) => ({ default: m.RecipientKindField as Widget })));
const LazyAccessLevel = React.lazy(() => import('./SharingAccessLevelField.js').then((m) => ({ default: m.SharingAccessLevelField as Widget })));
const LazyRecordUnitField = React.lazy(() => import('./RecordUnitField.js').then((m) => ({ default: m.RecordUnitField as Widget })));

/** The plain list, closed, while a control arrives. */
function Waiting({ onAutofill: _onAutofill, dependentValues: _record, ...props }: FieldWidgetComponentProps<string> & { onAutofill?: unknown }) {
  return <SelectField {...props} disabled />;
}

function RecipientKindWidget(props: FieldWidgetComponentProps<string>) {
  return <React.Suspense fallback={<Waiting {...props} />}><LazyRecipientKind {...props} /></React.Suspense>;
}
function SharingAccessLevelWidget(props: FieldWidgetComponentProps<string>) {
  return <React.Suspense fallback={<Waiting {...props} />}><LazyAccessLevel {...props} /></React.Suspense>;
}
function RecordUnitFieldWidget(props: FieldWidgetComponentProps<string>) {
  return <React.Suspense fallback={null}><LazyRecordUnitField {...props} /></React.Suspense>;
}

ComponentRegistry.register('recipient-kind', RecipientKindWidget, { namespace: 'field', skipFallback: true });
ComponentRegistry.register('sharing-access-level', SharingAccessLevelWidget, { namespace: 'field', skipFallback: true });
ComponentRegistry.register('record-unit-field', RecordUnitFieldWidget, { namespace: 'field', skipFallback: true });
