// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `field:recipient-kind` — a sharing rule's "Recipient type" as one list in two
 * groups: a recipient that is the same for every record, and one that each record
 * names itself (ADR-0172 D6). The last two choices share with the business unit a
 * field of the record holds; `recipientChoice.ts` says which columns each stores,
 * and a pick writes them all in one change.
 *
 * Those two are offered where the server serves such a rule. Where it does not, its
 * sentence stands under the list instead. A stored rule keeps its own choice on
 * screen whatever the server answers.
 *
 * A rule by position that is limited to the record's company shows that limit under
 * the list where the form itself does not draw it (`CompanyLimitBox.tsx`).
 */

import * as React from 'react';
import {
  EmptyValue,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  cn,
} from '@object-ui/components';
import { optionDisplayLabel } from '@object-ui/core';
import { FIELD_RECIPIENT_TYPE, SelectField, toDomProps, type FieldWidgetComponentProps } from '@object-ui/fields';
import { SetupAccessInlineFrame, useSetupAccessWords } from '../positions/setupAccessWords.js';
import { CompanyLimitBox } from './CompanyLimitBox.js';
import { POSITION, RECORD_UNIT_CHOICES, choiceOfRow, columnsOf, isCompanyLimited } from './recipientChoice.js';
import { useShareableUnits } from './shareableObjects.js';

/** The form's own minimum height for a control on a phone. */
const PHONE_TOUCH_HEIGHT = 'min-h-[44px] sm:min-h-0';

/** The closed list shows its whole choice, on two lines where it must: its last words tell the two record choices apart. */
const WRAPPED_VALUE = 'h-auto min-h-[44px] text-start sm:min-h-10 [&>span]:line-clamp-none';

interface Option {
  value: string;
  label: string;
}

/** The keys the form hands this widget beside the published contract: the live record, and the writer of its other columns. */
type RecipientKindProps = FieldWidgetComponentProps<string> & {
  onAutofill?: (patch: Record<string, unknown>) => void;
};

export function RecipientKindField(props: RecipientKindProps): React.ReactElement {
  const { onAutofill: _onAutofill, dependentValues: _record, ...plain } = props;
  return (
    <SetupAccessInlineFrame fallback={<SelectField {...plain} disabled />}>
      <RecipientKindList {...props} />
    </SetupAccessInlineFrame>
  );
}

function RecipientKindList({
  value, onChange, field, readonly, error, className, dependentValues, onAutofill, dataSource, ...rest
}: RecipientKindProps): React.ReactElement {
  const { say } = useSetupAccessWords('sharingRule');
  const units = useShareableUnits(!readonly);
  const row: Record<string, unknown> = { ...dependentValues, recipient_type: value };
  const rule = row.id ?? null;
  // What the rule's limit was when its kind left `position`, for the way back.
  const left = React.useRef<{ rule: unknown; limit: unknown }>(undefined);
  // Once a rule is seen limited its box stays, so a tick taken off can be put back.
  const [limited, setLimited] = React.useState<{ rule: unknown }>();
  if (isCompanyLimited(row) && limited?.rule !== rule) setLimited({ rule });
  const chosen = choiceOfRow(row);
  const answered = units !== 'loading' && units !== null ? units : undefined;
  // With no sibling writer the width could not be stored, so the choices that need it are not offered.
  const offered = answered?.notServed === null && !!onAutofill;

  const declared = ((field as { options?: Option[] } | undefined)?.options ?? [])
    .map((option) => ({ value: String(option.value), label: optionDisplayLabel(option) }));
  const fixed = declared.filter((option) => option.value !== FIELD_RECIPIENT_TYPE);
  const onRecord = [
    ...declared.filter((option) => option.value === FIELD_RECIPIENT_TYPE),
    ...RECORD_UNIT_CHOICES
      .filter((choice) => offered || choice === chosen)
      .map((choice) => ({ value: choice, label: say(choice) })),
  ];

  if (readonly) {
    const label = [...fixed, ...onRecord].find((option) => option.value === chosen)?.label ?? value;
    return label ? <span className="text-sm">{label}</span> : <EmptyValue />;
  }

  const pick = (choice: string): void => {
    if (!choice || choice === chosen) return;
    if (!onAutofill) {
      onChange(choice);
      return;
    }
    if (value === POSITION) left.current = { rule, limit: row.within_record_company };
    const { type, siblings } = columnsOf(choice, row, left.current?.rule === rule ? left.current.limit : undefined);
    onChange(type);
    onAutofill(siblings);
  };

  const { name, disabled: _disabled, ...triggerDomProps } = toDomProps(rest);
  const group = (heading: string, options: Option[], className?: string) => (
    <SelectGroup className={className}>
      <SelectLabel className="whitespace-normal text-xs font-normal text-muted-foreground">{heading}</SelectLabel>
      {options.map((option) => (
        <SelectItem key={option.value} value={option.value} className={PHONE_TOUCH_HEIGHT} data-testid={`select-option-${option.value}`}>
          {option.label}
        </SelectItem>
      ))}
    </SelectGroup>
  );

  return (
    <>
      <Select name={name} value={chosen} onValueChange={pick} disabled={rest.disabled}>
        <SelectTrigger
          {...triggerDomProps}
          className={cn(WRAPPED_VALUE, className)}
          data-testid="select-trigger-recipient_type"
          aria-invalid={!!error}
        >
          <SelectValue placeholder={say('choose')} />
        </SelectTrigger>
        <SelectContent position="popper">
          {group(say('groupFixed'), fixed)}
          {group(say('groupRecord'), onRecord, 'mt-1 border-t pt-1')}
        </SelectContent>
      </Select>
      {limited?.rule === rule && value === POSITION && onAutofill && (
        <CompanyLimitBox
          checked={isCompanyLimited(row)}
          onChange={(within_record_company) => onAutofill({ within_record_company })}
          disabled={rest.disabled}
          dataSource={dataSource}
        />
      )}
      {answered?.notServed && (
        <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground" data-testid="record-unit-not-served">
          {answered.notServed}
        </p>
      )}
    </>
  );
}
