// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `field:record-unit-field` — which field of the shared object a rule takes the
 * business unit from. `recipient-picker` (`@object-ui/fields`) draws it in place of
 * its own lists when the rule's type is one of the two that read the record.
 *
 * The fields are the ones the server's verdict accepts (`shareableObjects.ts`), under
 * their labels. With none, the server's reason stands in place of the list, and the
 * empty required field keeps the form from saving. A stored field the verdict no
 * longer accepts stays on screen, marked, with that reason under it, so opening the
 * rule never drops it. It is marked only by an answer: where the server gave none,
 * nothing is said about it. A change of the object clears a field the new one lacks.
 */

import * as React from 'react';
import { Combobox, EmptyValue, cn } from '@object-ui/components';
import { toDomProps, type FieldWidgetComponentProps } from '@object-ui/fields';
import { TriangleAlert } from 'lucide-react';
import { SetupAccessInlineFrame, useSetupAccessWords } from '../positions/setupAccessWords.js';
import { useFieldLabels } from './useFieldLabels.js';
import { useShareableUnits } from './shareableObjects.js';

export function RecordUnitField(props: FieldWidgetComponentProps<string>): React.ReactElement {
  return (
    <SetupAccessInlineFrame fallback={<Combobox {...triggerProps(props)} options={[]} value="" onValueChange={() => {}} placeholder="" disabled className="w-full" />}>
      <RecordUnitFieldList {...props} />
    </SetupAccessInlineFrame>
  );
}

/** What reaches the trigger, the control the form's label names; it is a button and submits nothing, so it takes no `name`. */
function triggerProps(props: FieldWidgetComponentProps<string>) {
  const { name: _name, className: _className, ...dom } = toDomProps(props);
  return dom;
}

function RecordUnitFieldList(props: FieldWidgetComponentProps<string>): React.ReactElement {
  const { value, onChange, readonly, error, className, dependentValues, dataSource } = props;
  const { say } = useSetupAccessWords('sharingRule');
  const objectName = String(dependentValues?.object_name ?? '');
  const units = useShareableUnits(!readonly);
  const labels = useFieldLabels(objectName, dataSource);
  const labelOf = (field: string): string => labels?.get(field) ?? field;

  // Answered: the door spoke, and the object is one it lists or refuses.
  const answered = units !== 'loading' && units !== null;
  const refused = answered && !!value && !units.objects.get(objectName)?.unitFields.includes(value);
  const last = React.useRef({ objectName, value });
  React.useEffect(() => {
    const before = last.current;
    const changed = before.objectName !== '' && before.objectName !== objectName;
    // Held while no object is chosen or no answer is here, so the change is still seen after.
    if (changed && (!answered || !objectName)) return;
    last.current = { objectName, value };
    if (!readonly && changed && before.value === value && refused) onChange('');
  }, [objectName, value, answered, refused, readonly, onChange]);

  if (readonly) return value ? <span className={className}>{labelOf(value)}</span> : <EmptyValue />;
  if (!objectName) return <p className={cn('text-sm text-muted-foreground', className)}>{say('objectFirst')}</p>;

  const loading = units === 'loading' || labels === undefined;
  const object = answered ? units.objects.get(objectName) : undefined;
  const fields = object?.unitFields ?? [];
  const reason = object?.missing && (
    <>
      <p className="flex items-start gap-2 rounded-md bg-warning-subtle px-3 py-2 text-sm text-warning-subtle-foreground">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>{object.missing.message}</span>
      </p>
      {object.missing.remedy && <p className="text-xs text-muted-foreground">{object.missing.remedy}</p>}
    </>
  );
  if (reason && !value) {
    return (
      <div {...triggerProps(props)} role="status" className={cn('space-y-1', className)} data-testid="record-unit-no-field">
        {reason}
      </div>
    );
  }

  const options = fields.map((field) => ({ value: field, label: labelOf(field) }));
  if (value && !fields.includes(value)) {
    options.unshift({ value, label: refused && labels !== undefined ? say('fieldGone', { field: labelOf(value) }) : labelOf(value) });
  }
  const list = (
    <Combobox
      {...triggerProps(props)}
      options={options}
      value={value ?? ''}
      onValueChange={(next) => onChange(next)}
      placeholder={loading ? say('loading') : say('pickField')}
      searchPlaceholder={say('search')}
      emptyText={loading ? say('loading') : say('noMatch')}
      disabled={props.disabled}
      className={cn('w-full', className)}
      aria-invalid={!!error}
    />
  );
  if (!reason) return list;
  return (
    <div className="space-y-1">
      {list}
      <div role="status" className="space-y-1" data-testid="record-unit-no-field">{reason}</div>
    </div>
  );
}
