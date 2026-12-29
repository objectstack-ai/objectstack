// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The "Only within the record's company" box of a sharing rule by position, where
 * the form does not draw it: with one company the option changes nothing, so its
 * field is served `hidden` (`COMPANY_CHOICES` in `@object-ui/core`). A rule that
 * holds the limit all the same shows it, since it starts to count with the second
 * company (objectstack#46941). Where the form draws the field this draws nothing.
 *
 * The words are the field's own, as the object's definition serves them.
 */

import * as React from 'react';
import { Label } from '@object-ui/components';
import { BooleanField } from '@object-ui/fields';
import { useObjectLabel } from '@object-ui/i18n';
import { useFieldDefinition } from './useFieldLabels.js';

const RULE_OBJECT = 'sys_sharing_rule';
const LIMIT_FIELD = 'within_record_company';

interface CompanyLimitBoxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  dataSource?: unknown;
}

export function CompanyLimitBox({ checked, onChange, disabled, dataSource }: CompanyLimitBoxProps): React.ReactElement | null {
  const id = React.useId();
  const { fieldLabel } = useObjectLabel();
  const definition = useFieldDefinition(RULE_OBJECT, LIMIT_FIELD, dataSource);
  if (definition?.hidden !== true) return null;
  const label = fieldLabel(RULE_OBJECT, LIMIT_FIELD, String(definition.label ?? ''));
  const help = typeof definition.description === 'string' ? definition.description : '';
  return (
    <div className="mt-2 rounded-md border px-3 py-2" data-testid="company-limit">
      <div className="flex items-center">
        <BooleanField
          id={id}
          value={checked}
          onChange={onChange}
          field={{ ...definition, name: LIMIT_FIELD } as never}
          disabled={disabled}
          aria-describedby={help ? `${id}-help` : undefined}
        />
        <Label htmlFor={id}>{label}</Label>
      </div>
      {help && <p id={`${id}-help`} className="mt-1 text-sm text-muted-foreground">{help}</p>}
    </div>
  );
}
