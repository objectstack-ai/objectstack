// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A declared sharing rule in the words of the rule form (objectstack#47960): its
 * list and its Clone dialog draw the declaration as the `sys_sharing_rule` row a
 * clone of it would store, with the cells that object's own list draws. So the
 * kind, the recipient, the access level and the condition read the same for an
 * application's rule and for an organization's, and no word is written here.
 */

import * as React from 'react';
import { EmptyValue } from '@object-ui/components';
import { SelectCellRenderer, getCellRenderer, type CellRendererProps } from '@object-ui/fields';
import { useObjectLabel } from '@object-ui/i18n';
import { useFieldDefinition } from '../setup/sharing-rule-form/useFieldLabels.js';
import { RecipientCell, RecipientKindCell } from '../widget-ref-cells/widget-ref-cell-renderers.js';
import { ORGANIZATION_SHARING_RULE_OBJECT, cloneRecordOf } from './sharing-rule-catalog.js';

type RuleRow = Readonly<Record<string, unknown>>;

/** The column `name` of the rule object, its options named in the reader's language. */
function useRuleColumn(name: string): CellRendererProps['field'] {
  const definition = useFieldDefinition(ORGANIZATION_SHARING_RULE_OBJECT, name);
  const { translateOptions } = useObjectLabel();
  const declared = definition?.options;
  const options = Array.isArray(declared) ? translateOptions(ORGANIZATION_SHARING_RULE_OBJECT, name, declared) : undefined;
  return { ...definition, name, type: 'select', options } as CellRendererProps['field'];
}

/** Whom the rule stored as `row` shares with: the kind, then who of that kind. */
export function RuleRecipient({ row }: { row: RuleRow }) {
  const kind = useRuleColumn('recipient_type');
  if (!row.recipient_type) return <EmptyValue />;
  // The kind's cell tells "no width" from "a width nobody read" by the key being there.
  const siblings = { recipient_expand_as: null, ...row };
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5">
      <RecipientKindCell value={row.recipient_type} field={kind} dependentValues={siblings} />
      <span className="min-w-0 max-w-full">
        <RecipientCell value={row.recipient_id} field={RECIPIENT_COLUMN} dependentValues={siblings} />
      </span>
    </span>
  );
}

const RECIPIENT_COLUMN = { name: 'recipient_id', type: 'text' } as CellRendererProps['field'];
const CRITERIA_COLUMN = { name: 'criteria_json', type: 'textarea' } as CellRendererProps['field'];

/** The rule's access level, under the name of its option. */
export function AccessLevelCell({ value }: { value: unknown }) {
  return <SelectCellRenderer value={value} field={useRuleColumn('access_level')} />;
}

const Criteria = getCellRenderer('filter-condition');

/** The rule's condition as a sentence, in the labels of the object it is about. */
export function RuleCriteria({ row }: { row: RuleRow }) {
  return <Criteria value={row.criteria_json} field={CRITERIA_COLUMN} dependentValues={row as Record<string, unknown>} />;
}

/** The list's Shared with cell. */
export function SharedWithCell({ rule }: { rule: RuleRow }) {
  return <RuleRecipient row={cloneRecordOf(rule as Record<string, unknown>, null, { name: '', label: '' })} />;
}
