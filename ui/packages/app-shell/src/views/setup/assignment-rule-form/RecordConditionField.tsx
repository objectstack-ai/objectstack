// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `field:record-condition` — a condition over the records of the object named in the
 * form's `object_name`, built from that object's fields with the flow editor's
 * `ConditionBuilder` and stored as the same CEL text a person could type.
 *
 * The stored text belongs to the person: opening the form never rewrites it, text the
 * builder cannot show opens in its expression editor, and picking another object keeps
 * it. What the new object lacks is named under the control instead, and only by an
 * answer: where the object's fields could not be read, nothing is said about them.
 *
 * Only `record.` is offered: an assignment rule is judged by the server against the new
 * record alone, with no user and no prior values.
 */

import * as React from 'react';
import { cn } from '@object-ui/components';
import { collectPredicateFieldRefs } from '@object-ui/core';
import { TextAreaField, toDomProps, type FieldWidgetComponentProps } from '@object-ui/fields';
import { TriangleAlert } from 'lucide-react';
import { ConditionBuilder } from '../../metadata-admin/inspectors/ConditionBuilder.js';
import { useObjectFields } from '../../metadata-admin/previews/useObjectFields.js';
import { SetupAccessInlineFrame, useSetupAccessWords } from '../positions/setupAccessWords.js';

const RECORD_ONLY = { context: [] } as const;
const ROOTS = ['record'];

export function RecordConditionField(props: FieldWidgetComponentProps<string>): React.ReactElement {
  const { dependentValues: _record, ...text } = props;
  return (
    <SetupAccessInlineFrame fallback={<TextAreaField {...text} disabled />}>
      <RecordCondition {...props} />
    </SetupAccessInlineFrame>
  );
}

function RecordCondition(props: FieldWidgetComponentProps<string>): React.ReactElement {
  const { value, onChange, disabled, className, dependentValues } = props;
  const { say } = useSetupAccessWords('assignmentRule');
  const objectName = String(dependentValues?.object_name ?? '');
  const { fields, loading, error } = useObjectFields(objectName || undefined);
  const { name: _name, className: _className, ...dom } = toDomProps(props);
  const text = value ?? '';

  // `id` is on every record and in no object's field list.
  const known = new Set(['id', ...fields.map((f) => f.name)]);
  const answered = !loading && !error && fields.length > 0;
  const missing = answered ? collectPredicateFieldRefs([text]).filter((field) => !known.has(field)) : [];

  return (
    <div {...dom} role="group" className={cn('space-y-1.5', className)}>
      {objectName ? (
        // Keyed by the object: the text is read afresh against the fields now offered.
        <ConditionBuilder
          key={objectName}
          value={text}
          onCommit={onChange}
          objectName={objectName}
          fields={fields}
          subjects={RECORD_ONLY}
          scope="record"
          roots={ROOTS}
          disabled={disabled}
        />
      ) : (
        <>
          {text && <pre className="whitespace-pre-wrap break-words rounded bg-muted/40 px-2 py-1 font-mono text-xs">{text}</pre>}
          <p className="text-sm text-muted-foreground">{say('objectFirst')}</p>
        </>
      )}
      {missing.length > 0 && (
        <p role="status" className="flex items-start gap-2 rounded-md bg-warning-subtle px-3 py-2 text-sm text-warning-subtle-foreground" data-testid="record-condition-missing-fields">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{say('fieldsMissing', { fields: missing.join(', ') })}</span>
        </p>
      )}
    </div>
  );
}
