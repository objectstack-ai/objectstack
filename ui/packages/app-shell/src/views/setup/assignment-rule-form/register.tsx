// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Registers `field:record-condition`, the control `sys_assignment_rule` names by `widget`
 * for a condition over the records of the object the rule picks. Imported for its side
 * effect from the package entry.
 *
 * It loads on the first form that draws one, because the condition builder it mounts
 * brings the expression editor with it, and the console's first load has a ceiling. The
 * plain text box stands in until then, so the stored text is on screen at once.
 */

import * as React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import { TextAreaField, type FieldWidgetComponentProps } from '@object-ui/fields';

type Widget = React.ComponentType<FieldWidgetComponentProps<string>>;

const LazyRecordCondition = React.lazy(() => import('./RecordConditionField.js').then((m) => ({ default: m.RecordConditionField as Widget })));

function RecordConditionWidget(props: FieldWidgetComponentProps<string>) {
  const { dependentValues: _record, ...text } = props;
  if (props.readonly) return <TextAreaField {...text} />;
  return <React.Suspense fallback={<TextAreaField {...text} disabled />}><LazyRecordCondition {...props} /></React.Suspense>;
}

ComponentRegistry.register('record-condition', RecordConditionWidget, { namespace: 'field', skipFallback: true, labelling: 'group' });
