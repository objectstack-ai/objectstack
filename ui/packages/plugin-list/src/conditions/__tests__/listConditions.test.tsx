/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The list's condition controls: the shared field list, the quick filter (a
 * field, then its values by type, applied on every pick), the sort panel and
 * the condition row of sort chips, the view's own locked chips and the
 * reader's filter chips. Click budgets are counted from the view bar trigger,
 * which the host owns: one click is spent before any of these panels mounts.
 */

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import * as React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { FilterBuilderRowGroup, SortItem } from '@object-ui/components';
import { FieldList, fieldTypeIcon, moveFieldInOrder, orderFieldList } from '../FieldList';
import { FilterValuePanel, quickDateWindowValue } from '../FilterValuePanel';
import { ConditionChipRow, FilterPanel, SortPanel, describeConditionValue } from '../ListConditionControls';
import {
  addSortLevel,
  chipsAreIndependent,
  quickFilterFamily,
  readViewConditions,
  type ConditionField,
} from '../conditionModel';
import { LIST_CONDITION_DEFAULT_TRANSLATIONS } from '../conditionTranslations';

import { defaultQuickOperator, quickFilterOperators, quickOperatorsForRow } from '../conditionModel';
import type { FilterBuilderRow } from '@object-ui/components';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { operatorsForField } from '@object-ui/components';
import { builtInLocales, en as enPack, zh as zhPack } from '@object-ui/i18n/locales';
import { I18nProvider } from '@object-ui/i18n';
import { parseFilterAST } from '@objectstack/spec/data';
import { convertFilterGroupToAST } from '../../ListView';
import { PhoneFilterSheet } from '../../phone/PhoneListPanels';
import { setDisplayTimeZone } from '@object-ui/core';

// The server's JSON-column refusal set, read from the module every server face
// imports it from (`@objectstack/core`, which no UI package depends on): the
// string members of its `JSON_COLUMN_INCOMPATIBLE_OPERATORS` literal.
const HERE = dirname(fileURLToPath(import.meta.url));
const REFUSAL_SOURCE = readFileSync(
  resolve(HERE, '../../../../../../packages/core/src/utils/json-column-operator-refusal.ts'),
  'utf8',
);
const REFUSAL_LITERAL = /JSON_COLUMN_INCOMPATIBLE_OPERATORS[^=]*=\s*new Set\(\[([^\]]*)\]/.exec(REFUSAL_SOURCE)?.[1] ?? '';
const JSON_COLUMN_INCOMPATIBLE_OPERATORS: ReadonlySet<string> = new Set(
  [...REFUSAL_LITERAL.matchAll(/'([^']+)'/g)].map((m) => m[1]),
);

const STAGE: ConditionField = {
  value: 'stage',
  label: 'Stage',
  type: 'select',
  options: [
    { value: 'prospecting', label: 'Prospecting', color: 'blue' },
    { value: 'proposal', label: 'Proposal', color: '#f59e0b' },
    { value: 'negotiation', label: 'Negotiation', color: 'green' },
    { value: 'closed_won', label: 'Closed won', color: 'gray' },
  ],
};
const FIELDS: ConditionField[] = [
  { value: 'name', label: 'Name', type: 'text' },
  STAGE,
  { value: 'amount', label: 'Amount', type: 'currency' },
  { value: 'close_date', label: 'Close date', type: 'date' },
  { value: 'is_won', label: 'Won', type: 'boolean' },
  { value: 'account', label: 'Account', type: 'lookup', referenceTo: 'account' },
  { value: 'secret_note', label: 'Internal note', type: 'textarea' },
];
const SHOWN = ['name', 'amount', 'stage'];
const EMPTY: FilterBuilderRowGroup = { id: 'root', logic: 'and', conditions: [] };

/** Echo the host: hold the group the panel hands back and hand it in again. */
function ControlledFilterPanel({ onGroup }: { onGroup: (g: FilterBuilderRowGroup) => void }) {
  const [group, setGroup] = React.useState<FilterBuilderRowGroup>(EMPTY);
  return (
    <FilterPanel
      fields={FIELDS}
      shownFields={SHOWN}
      value={group}
      onChange={(next) => {
        setGroup(next);
        onGroup(next);
      }}
      renderAdvanced={() => <div data-testid="advanced-builder">advanced</div>}
    />
  );
}

describe('FieldList — the shared field list', () => {
  it('lists the fields the view shows first, in column order, then the hidden ones', () => {
    render(<FieldList fields={FIELDS} shownFields={SHOWN} onPick={() => {}} />);
    const shown = within(screen.getByTestId('field-list-shown')).getAllByRole('option').map((o) => o.getAttribute('data-field'));
    const hidden = within(screen.getByTestId('field-list-hidden')).getAllByRole('option').map((o) => o.getAttribute('data-field'));
    expect(shown).toEqual(['name', 'amount', 'stage']);
    expect(hidden).toEqual(['close_date', 'is_won', 'account', 'secret_note']);
    expect(screen.getByText(LIST_CONDITION_DEFAULT_TRANSLATIONS['listConditions.fieldList.hidden'])).toBeTruthy();
  });

  it('draws a type icon on every row, one icon per type family', () => {
    render(<FieldList fields={FIELDS} shownFields={SHOWN} onPick={() => {}} />);
    expect(screen.getAllByTestId('field-list-icon')).toHaveLength(FIELDS.length);
    expect(fieldTypeIcon('date')).not.toBe(fieldTypeIcon('text'));
    expect(fieldTypeIcon('select')).not.toBe(fieldTypeIcon('lookup'));
    expect(fieldTypeIcon('no_such_type')).toBe(fieldTypeIcon('text'));
  });

  it('narrows to the search on label or name, and Enter picks the first match', () => {
    const onPick = vi.fn();
    render(<FieldList fields={FIELDS} shownFields={SHOWN} onPick={onPick} />);
    const search = screen.getByTestId('field-list-search');
    fireEvent.change(search, { target: { value: 'sta' } });
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('data-field'))).toEqual(['stage']);
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ value: 'stage' }));
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.getByTestId('field-list-empty')).toBeTruthy();
  });

  it('orderFieldList keeps a shown name the field list does not carry out of both halves', () => {
    const { shown, hidden } = orderFieldList(FIELDS.slice(0, 2), ['ghost', 'stage']);
    expect(shown.map((f) => f.value)).toEqual(['stage']);
    expect(hidden.map((f) => f.value)).toEqual(['name']);
  });
});

/** Echo ux-3's host (Options → Fields): hold the columns and their order, and hand them in again. */
function ManagedFieldList({
  spy,
  initialShown = SHOWN,
  initialOrder,
  addable,
  searchPlaceholder,
}: {
  spy: { order: (o: string[]) => void; hide: (n: string) => void; show: (n: string) => void; add: (n: string) => void };
  initialShown?: string[];
  initialOrder?: string[];
  addable?: string[];
  searchPlaceholder?: string;
}) {
  const [shown, setShown] = React.useState<string[]>(initialShown);
  const [order, setOrder] = React.useState<string[]>(initialOrder ?? initialShown);
  const [extra, setExtra] = React.useState<string[] | undefined>(addable);
  return (
    <FieldList
      fields={FIELDS}
      shownFields={shown}
      order={order}
      onOrderChange={(next) => {
        spy.order(next);
        setOrder(next);
      }}
      onHide={(name) => {
        spy.hide(name);
        setShown((s) => s.filter((n) => n !== name));
      }}
      onShow={(name) => {
        spy.show(name);
        setShown((s) => [...s, name]);
        setOrder((o) => [...o.filter((n) => n !== name), name]);
      }}
      addable={extra}
      onAdd={(name) => {
        spy.add(name);
        setExtra((e) => e?.filter((n) => n !== name));
        setShown((s) => [...s, name]);
        setOrder((o) => [...o, name]);
      }}
      searchPlaceholder={searchPlaceholder}
      testId="columns"
    />
  );
}

const spies = () => ({ order: vi.fn(), hide: vi.fn(), show: vi.fn(), add: vi.fn() });
const shownNames = (testId = 'columns') =>
  Array.from(screen.getByTestId(`${testId}-shown`).querySelectorAll('[data-field]')).map((el) => el.getAttribute('data-field'));
const hiddenNames = (testId = 'columns') =>
  Array.from(screen.getByTestId(`${testId}-hidden`).querySelectorAll('[data-field]')).map((el) => el.getAttribute('data-field'));

describe('FieldList — the field manager (Options → Fields), every change applied at once', () => {
  it('reorders a shown field by drag and hands back the whole new order', () => {
    const spy = spies();
    render(<ManagedFieldList spy={spy} />);
    const stage = screen.getByTestId('columns-row-stage');
    expect(stage.getAttribute('draggable')).toBe('true');
    fireEvent.dragStart(stage);
    fireEvent.dragOver(screen.getByTestId('columns-row-name'));
    fireEvent.drop(screen.getByTestId('columns-row-name'));
    expect(spy.order).toHaveBeenCalledTimes(1);
    expect(spy.order).toHaveBeenLastCalledWith(['stage', 'name', 'amount']);
    expect(shownNames()).toEqual(['stage', 'name', 'amount']);
  });

  it('keeps the places of hidden fields the order names when a shown field moves', () => {
    expect(moveFieldInOrder(['name', 'secret_note', 'amount', 'stage'], 'stage', 'amount')).toEqual([
      'name',
      'secret_note',
      'stage',
      'amount',
    ]);
    const spy = spies();
    render(<ManagedFieldList spy={spy} initialOrder={['name', 'secret_note', 'amount', 'stage']} />);
    fireEvent.dragStart(screen.getByTestId('columns-row-stage'));
    fireEvent.drop(screen.getByTestId('columns-row-amount'));
    expect(spy.order).toHaveBeenLastCalledWith(['name', 'secret_note', 'stage', 'amount']);
  });

  it('reorders by keyboard from a grip handle with an accessible name, and keeps focus on it', () => {
    const spy = spies();
    render(<ManagedFieldList spy={spy} />);
    const grip = screen.getByRole('button', { name: 'Move Stage' });
    expect(grip.getAttribute('aria-describedby')).toBe('columns-move-hint');
    expect(document.getElementById('columns-move-hint')?.textContent).toMatch(/arrow keys/);
    grip.focus();
    fireEvent.keyDown(grip, { key: 'ArrowUp' });
    expect(spy.order).toHaveBeenLastCalledWith(['name', 'stage', 'amount']);
    expect(shownNames()).toEqual(['name', 'stage', 'amount']);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move Stage' }));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(shownNames()).toEqual(['stage', 'name', 'amount']);
    // At the top there is nowhere to go: no change is handed back.
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(spy.order).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(shownNames()).toEqual(['name', 'stage', 'amount']);
  });

  it('turns reordering off while a search narrows the list', () => {
    render(<ManagedFieldList spy={spies()} />);
    fireEvent.change(screen.getByTestId('columns-search'), { target: { value: 'a' } });
    expect(screen.queryByTestId('columns-move-stage')).toBeNull();
    expect(screen.getByTestId('columns-row-stage').getAttribute('draggable')).toBeNull();
  });

  it('hides a shown field with its eye toggle and shows a hidden one again with one click', () => {
    const spy = spies();
    render(<ManagedFieldList spy={spy} />);
    fireEvent.click(screen.getByRole('button', { name: 'Hide Amount' }));
    expect(spy.hide).toHaveBeenCalledWith('amount');
    expect(shownNames()).toEqual(['name', 'stage']);
    expect(hiddenNames()).toContain('amount');
    // No eye toggle on a hidden row; the row itself shows it.
    expect(screen.queryByTestId('columns-hide-amount')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show Amount' }));
    expect(spy.show).toHaveBeenCalledWith('amount');
    expect(shownNames()).toEqual(['name', 'stage', 'amount']);
    expect(screen.queryByRole('button', { name: /^apply$/i })).toBeNull();
  });

  it('lists the addable fields under the hidden ones and adds one with one click', () => {
    const spy = spies();
    render(<ManagedFieldList spy={spy} addable={['account', 'close_date']} />);
    const sections = Array.from(screen.getByTestId('columns').querySelectorAll('[data-testid="columns-shown"], [data-testid="columns-hidden"], [data-testid="columns-addable"]')).map((el) => el.getAttribute('data-testid'));
    expect(sections).toEqual(['columns-shown', 'columns-hidden', 'columns-addable']);
    const addable = Array.from(screen.getByTestId('columns-addable').querySelectorAll('[data-field]')).map((el) => el.getAttribute('data-field'));
    expect(addable).toEqual(['account', 'close_date']);
    expect(hiddenNames()).not.toContain('account');
    fireEvent.click(screen.getByRole('button', { name: 'Add Account' }));
    expect(spy.add).toHaveBeenCalledWith('account');
    expect(shownNames()).toEqual(['name', 'amount', 'stage', 'account']);
  });

  it('takes a custom search placeholder as the placeholder and the accessible name', () => {
    render(<ManagedFieldList spy={spies()} searchPlaceholder="Search columns" />);
    const search = screen.getByTestId('columns-search');
    expect(search.getAttribute('placeholder')).toBe('Search columns');
    expect(screen.getByRole('textbox', { name: 'Search columns' })).toBe(search);
  });

  it('CONTROL: without the manager props the filter and sort list only picks — no grip, eye, add section or reorder', () => {
    const onPick = vi.fn();
    render(<FieldList fields={FIELDS} shownFields={SHOWN} addable={['account']} onPick={onPick} />);
    expect(screen.getByTestId('field-list-search').getAttribute('placeholder')).toBe('Search fields');
    expect(screen.getByRole('listbox')).toBeTruthy();
    expect(screen.queryByTestId('field-list-addable')).toBeNull();
    expect(screen.queryAllByRole('button', { name: /^(Move|Hide|Show|Add) / })).toHaveLength(0);
    expect(screen.getByTestId('field-list').querySelector('[draggable]')).toBeNull();
    // A hidden row still picks, as the filter and sort panels need.
    fireEvent.click(screen.getByTestId('field-list-item-account'));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ value: 'account' }));
    expect(hiddenNames('field-list')).toContain('account');
  });
});

describe('FilterPanel — field, then values by type, applied on every pick', () => {
  it('filters on one stage in two clicks after the trigger (three in all) and on two stages in four', () => {
    const groups: FilterBuilderRowGroup[] = [];
    render(<ControlledFilterPanel onGroup={(g) => groups.push(g)} />);
    // click 2: the field
    fireEvent.click(screen.getByTestId('filter-panel-fields-item-stage'));
    // click 3: a value — the list filters now, no Apply
    fireEvent.click(within(screen.getByTestId('filter-panel-values-option-negotiation')).getByRole('checkbox'));
    expect(groups).toHaveLength(1);
    expect(groups[0].conditions).toEqual([
      expect.objectContaining({ field: 'stage', operator: 'in', value: ['negotiation'] }),
    ]);
    // click 4: a second value, applied again at once
    fireEvent.click(within(screen.getByTestId('filter-panel-values-option-proposal')).getByRole('checkbox'));
    expect(groups).toHaveLength(2);
    expect(groups[1].conditions[0]).toEqual(expect.objectContaining({ operator: 'in', value: ['negotiation', 'proposal'] }));
    // one row, edited in place
    expect(groups[1].conditions[0].id).toBe(groups[0].conditions[0].id);
  });

  it('removes the row once its last value is unpicked, and hands nothing up before a value is picked', () => {
    const groups: FilterBuilderRowGroup[] = [];
    render(<ControlledFilterPanel onGroup={(g) => groups.push(g)} />);
    fireEvent.click(screen.getByTestId('filter-panel-fields-item-stage'));
    expect(groups).toHaveLength(0);
    const box = () => within(screen.getByTestId('filter-panel-values-option-negotiation')).getByRole('checkbox');
    fireEvent.click(box());
    fireEvent.click(box());
    expect(groups.at(-1)?.conditions).toEqual([]);
  });

  it('draws option values as coloured pills with checkboxes (a multi-pick), never a single-pick dropdown', () => {
    render(<ControlledFilterPanel onGroup={() => {}} />);
    fireEvent.click(screen.getByTestId('filter-panel-fields-item-stage'));
    const options = STAGE.options!.map((o) => screen.getByTestId(`filter-panel-values-option-${o.value}`));
    expect(options).toHaveLength(4);
    expect(screen.getByRole('listbox').getAttribute('aria-multiselectable')).toBe('true');
    // the declared hex reaches the pill through custom properties only
    const hexPill = within(options[1]).getByText('Proposal');
    expect(hexPill.getAttribute('style') ?? '').toContain('--os-badge-bg');
    expect(hexPill.getAttribute('style') ?? '').not.toMatch(/(^|;)\s*(background-color|color)\s*:/);
  });

  it('a text field filters on what is typed (contains), after the typing pauses', () => {
    vi.useFakeTimers();
    try {
      const groups: FilterBuilderRowGroup[] = [];
      render(<ControlledFilterPanel onGroup={(g) => groups.push(g)} />);
      fireEvent.click(screen.getByTestId('filter-panel-fields-item-name'));
      fireEvent.change(screen.getByTestId('filter-panel-values-text'), { target: { value: 'acme' } });
      expect(groups).toHaveLength(0);
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(groups.at(-1)?.conditions[0]).toEqual(expect.objectContaining({ field: 'name', operator: 'contains', value: 'acme' }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('a date field offers relative windows, stored as the spec preset macros', () => {
    const groups: FilterBuilderRowGroup[] = [];
    render(<ControlledFilterPanel onGroup={(g) => groups.push(g)} />);
    fireEvent.click(screen.getByTestId('filter-panel-fields-item-close_date'));
    fireEvent.click(screen.getByTestId('filter-panel-values-window-this_month'));
    expect(groups.at(-1)?.conditions[0]).toEqual(
      expect.objectContaining({ operator: 'between', value: quickDateWindowValue('this_month') }),
    );
    expect(screen.getByTestId('filter-panel-values-custom')).toBeTruthy();
  });

  it('a boolean field is yes / no; a number field is ≥ and a value', () => {
    const groups: FilterBuilderRowGroup[] = [];
    render(<ControlledFilterPanel onGroup={(g) => groups.push(g)} />);
    fireEvent.click(screen.getByTestId('filter-panel-fields-item-is_won'));
    fireEvent.click(screen.getByTestId('filter-panel-values-boolean-false'));
    expect(groups.at(-1)?.conditions[0]).toEqual(expect.objectContaining({ field: 'is_won', operator: 'equals', value: false }));
    fireEvent.click(screen.getByTestId('filter-panel-values-back'));
    fireEvent.click(screen.getByTestId('filter-panel-fields-item-amount'));
    fireEvent.change(screen.getByTestId('filter-panel-values-number'), { target: { value: '5000' } });
    expect(groups.at(-1)?.conditions[1]).toEqual(
      expect.objectContaining({ field: 'amount', operator: 'greater_than_or_equal', value: 5000 }),
    );
  });

  it('opens the host’s advanced panel from its footer, and straight away on an OR group', () => {
    const { unmount } = render(<ControlledFilterPanel onGroup={() => {}} />);
    fireEvent.click(screen.getByTestId('filter-panel-open-advanced'));
    expect(screen.getByTestId('advanced-builder')).toBeTruthy();
    unmount();
    const orGroup: FilterBuilderRowGroup = {
      id: 'root',
      logic: 'or',
      conditions: [
        { id: 'a', field: 'stage', operator: 'in', value: ['proposal'] },
        { id: 'b', field: 'amount', operator: 'greater_than_or_equal', value: 10 },
      ],
    };
    expect(chipsAreIndependent(orGroup)).toBe(false);
    render(<FilterPanel fields={FIELDS} value={orGroup} onChange={() => {}} renderAdvanced={() => <div data-testid="advanced-builder" />} />);
    expect(screen.getByTestId('advanced-builder')).toBeTruthy();
  });

  it('never says 「Where」 / 「其中」', () => {
    const { container } = render(<ControlledFilterPanel onGroup={() => {}} />);
    fireEvent.click(screen.getByTestId('filter-panel-fields-item-stage'));
    expect(container.textContent).not.toMatch(/Where|其中/);
  });
});

describe('FilterValuePanel', () => {
  it('names the operator on top and keeps a row’s own operator selectable', () => {
    render(
      <FilterValuePanel
        field={STAGE}
        row={{ id: 'r', field: 'stage', operator: 'equals', value: 'proposal' }}
        onChange={() => {}}
      />,
    );
    expect(screen.getByTestId('filter-values-operator').textContent).toBe('equals');
  });
});

describe('FilterValuePanel — option chips are coloured only when declared (objectstack#36882)', () => {
  it('an undeclared option chip is neutral (light and dark), a declared family keeps its classes', () => {
    const field: ConditionField = {
      value: 'stage',
      label: 'Stage',
      type: 'select',
      options: [
        // `won` and `critical` were coloured by the retired value table.
        { value: 'won', label: 'Won' },
        { value: 'critical', label: 'Critical', color: 'red' },
      ],
    };
    render(
      <FilterValuePanel
        field={field}
        row={{ id: 'r', field: 'stage', operator: 'in', value: [] }}
        onChange={() => {}}
      />,
    );
    const chip = (label: string) =>
      Array.from(document.querySelectorAll<HTMLElement>('span.rounded-full')).find(
        (el) => el.textContent?.trim() === label,
      )!;
    expect(chip('Won').className).toContain('bg-muted text-muted-foreground border-border');
    expect(chip('Won').className).not.toMatch(
      /(^|\s)(dark:)?(bg|text|border)-(gray|red|orange|yellow|green|blue|indigo|purple|pink)-\d/,
    );
    // `red` is a status family: it draws the danger tone pair, whose theme
    // tokens cover light and dark with no `dark:` class and no palette class.
    expect(chip('Critical').className).toContain('bg-danger-subtle text-danger-subtle-foreground');
    expect(chip('Critical').className).not.toMatch(
      /(^|\s)(dark:)?(bg|text|border)-(gray|red|orange|yellow|green|blue|indigo|purple|pink)-\d/,
    );
  });
});

describe('multi-value fields — the quick filter and the advanced panel offer only what the server accepts', () => {
  const OPTIONS = [
    { value: 'quality_lead', label: 'Quality lead' },
    { value: 'safety_officer', label: 'Safety officer' },
  ];
  const MULTI_VALUE: ConditionField[] = [
    { value: 'responsibilities', label: 'Responsibilities', type: 'select', multiple: true, options: OPTIONS },
    { value: 'labels', label: 'Labels', type: 'multiselect', options: OPTIONS },
    { value: 'channels', label: 'Channels', type: 'checkboxes', options: OPTIONS },
    { value: 'tags', label: 'Tags', type: 'tags' },
    { value: 'team', label: 'Team', type: 'user', multiple: true },
    { value: 'accounts', label: 'Accounts', type: 'lookup', multiple: true, referenceTo: 'account' },
  ];
  const STRUCTURED: ConditionField = { value: 'address', label: 'Address', type: 'address' };
  const MULTI_OFFER = ['contains', 'not_contains', 'is_empty', 'is_not_empty'];

  /** The `$`-operators the server sees for one builder row, through the list's own lowering and the spec's parse. */
  function wireOperators(field: string, operator: string, value: unknown): string[] {
    const ast = convertFilterGroupToAST({
      id: 'root',
      logic: 'and',
      conditions: [{ id: 'r', field, operator: operator as never, value: value as never }],
    });
    const parsed = parseFilterAST(ast) as Record<string, unknown> | undefined;
    const ops: string[] = [];
    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      for (const [key, sub] of Object.entries(node as Record<string, unknown>)) {
        if (key === '$and' || key === '$or') {
          (sub as unknown[]).forEach(walk);
        } else if (sub !== null && typeof sub === 'object' && !Array.isArray(sub)) {
          ops.push(...Object.keys(sub as object));
        } else {
          ops.push('$eq'); // the bare `{ field: value }` spelling is implicit equality
        }
      }
    };
    walk(parsed);
    return ops;
  }
  const sample = (op: string) => (op === 'in' || op === 'not_in' ? ['quality_lead'] : 'quality_lead');

  it('reads the refusal set it checks against (lit control: equals and in are in it, contains and the empty test are not)', () => {
    for (const op of ['$eq', '$ne', '$in', '$nin', '$startsWith']) expect(JSON_COLUMN_INCOMPATIBLE_OPERATORS.has(op), op).toBe(true);
    for (const op of ['$contains', '$notContains', '$empty', '$null']) expect(JSON_COLUMN_INCOMPATIBLE_OPERATORS.has(op), op).toBe(false);
  });

  it('offers contains / not contains / is empty / is not empty on every multi-value field, contains first', () => {
    for (const field of MULTI_VALUE) {
      expect(quickFilterOperators(field), field.type).toEqual(MULTI_OFFER);
      expect(defaultQuickOperator(field)).toBe('contains');
      expect(operatorsForField(field).map((op) => op.value), field.type).toEqual(MULTI_OFFER);
    }
  });

  it('offers a structured-JSON field the empty pair only: it has no members to name', () => {
    expect(quickFilterOperators(STRUCTURED)).toEqual(['is_empty', 'is_not_empty']);
    expect(operatorsForField(STRUCTURED).map((op) => op.value)).toEqual(['is_empty', 'is_not_empty']);
  });

  it('offers a password or secret field the empty pair only, first of all, and a held row keeps its own (objectstack#45129)', () => {
    for (const type of ['password', 'secret']) {
      const field = { value: 'token', label: 'Token', type };
      expect(quickFilterOperators(field), type).toEqual(['is_empty', 'is_not_empty']);
      expect(defaultQuickOperator(field), type).toBe('is_empty');
      expect(quickOperatorsForRow(field, { operator: 'contains', value: 'x' }), type).toEqual(['contains', 'is_empty', 'is_not_empty']);
    }
  });

  it('no offered operator reaches the server as one its JSON-column refusal names', () => {
    for (const field of [...MULTI_VALUE, STRUCTURED]) {
      const offered = new Set([...quickFilterOperators(field), ...operatorsForField(field).map((op) => op.value)]);
      for (const op of offered) {
        const refused = wireOperators(field.value, op, sample(op)).filter((w) => JSON_COLUMN_INCOMPATIBLE_OPERATORS.has(w));
        expect(refused, `${field.type} ${op}`).toEqual([]);
      }
    }
  });

  it('every operator offered before (equals / not equals / in / not in) is one the server refuses — the control leg', () => {
    for (const op of ['equals', 'not_equals', 'in', 'not_in']) {
      const refused = wireOperators('responsibilities', op, sample(op)).filter((w) => JSON_COLUMN_INCOMPATIBLE_OPERATORS.has(w));
      expect(refused.length, op).toBeGreaterThan(0);
    }
  });

  it('「包含」 sends one member under $contains, the shape the refusal prescribes', () => {
    expect(
      convertFilterGroupToAST({
        id: 'root',
        logic: 'and',
        conditions: [{ id: 'r', field: 'responsibilities', operator: 'contains', value: 'quality_lead' }],
      }),
    ).toEqual(['responsibilities', 'contains', 'quality_lead']);
    expect(wireOperators('responsibilities', 'contains', 'quality_lead')).toEqual(['$contains']);
    expect(wireOperators('responsibilities', 'not_contains', 'quality_lead')).toEqual(['$notContains']);
  });

  it('a single-value select keeps its operators (CONTROL)', () => {
    expect(quickFilterOperators(STAGE)).toEqual(['in', 'not_in', 'is_empty', 'is_not_empty']);
    expect(operatorsForField(STAGE).map((op) => op.value)).toContain('equals');
    expect(operatorsForField(STAGE).map((op) => op.value)).toContain('in');
    expect(operatorsForField({ type: 'select', multiple: false }).map((op) => op.value)).toContain('equals');
  });

  it('contains on an option field picks ONE option; picking another replaces it', () => {
    const rows: FilterBuilderRow[] = [];
    function Host() {
      const [row, setRow] = React.useState<FilterBuilderRow>({ id: 'r', field: 'responsibilities', operator: 'contains', value: '' });
      return (
        <FilterValuePanel
          field={MULTI_VALUE[0]}
          row={row}
          onChange={(next) => {
            rows.push(next);
            setRow(next);
          }}
        />
      );
    }
    render(<Host />);
    expect(screen.getByRole('listbox').getAttribute('aria-multiselectable')).toBeNull();
    fireEvent.click(within(screen.getByTestId('filter-values-option-quality_lead')).getByRole('checkbox'));
    fireEvent.click(within(screen.getByTestId('filter-values-option-safety_officer')).getByRole('checkbox'));
    expect(rows.map((r) => r.value)).toEqual(['quality_lead', 'safety_officer']);
  });

  it('a saved view holding a refused operator still draws it, so the reader can change it', () => {
    render(
      <FilterValuePanel
        field={MULTI_VALUE[0]}
        row={{ id: 'r', field: 'responsibilities', operator: 'equals', value: 'quality_lead' }}
        onChange={() => {}}
      />,
    );
    expect(screen.getByTestId('filter-values-operator').textContent).toBe('equals');
  });

  it('reads 包含 / 不包含 / 为空 / 不为空 in zh-CN and contains / does not contain in en, on both surfaces', () => {
    const zhQuick = zhPack.listConditions.operators as Record<string, string>;
    const zhAdvanced = zhPack.filterBuilder.operators as Record<string, string>;
    expect(MULTI_OFFER.map((op) => zhQuick[op])).toEqual(['包含', '不包含', '为空', '不为空']);
    expect(MULTI_OFFER.map((op) => zhAdvanced[op])).toEqual(['包含', '不包含', '为空', '不为空']);
    const enQuick = enPack.listConditions.operators as Record<string, string>;
    expect(MULTI_OFFER.map((op) => enQuick[op])).toEqual(['contains', 'does not contain', 'is empty', 'is not empty']);
    const t = (key: string) => LIST_CONDITION_DEFAULT_TRANSLATIONS[key] ?? key;
    expect(describeConditionValue(MULTI_VALUE[0], 'contains', 'quality_lead', t as never, undefined, 'en-US')).toBe('contains Quality lead');
  });
});

describe('SortPanel — the same field list with the direction on top', () => {
  it('sorts by amount descending in two clicks after the trigger (three in all)', () => {
    const onChange = vi.fn();
    const onDone = vi.fn();
    render(<SortPanel fields={FIELDS} shownFields={SHOWN} value={[]} onChange={onChange} onDone={onDone} />);
    expect(screen.getByTestId('sort-panel-order-asc').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByTestId('sort-panel-order-desc'));
    fireEvent.click(screen.getByTestId('sort-panel-fields-item-amount'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0]).toEqual([expect.objectContaining({ field: 'amount', order: 'desc' })]);
    expect(onDone).toHaveBeenCalled();
  });

  it('adds a second level after the first; a field already sorting takes the new direction instead', () => {
    const first: SortItem[] = [{ id: '1', field: 'stage', order: 'asc' }];
    expect(addSortLevel(first, 'amount', 'desc', '2').map((s) => [s.field, s.order])).toEqual([
      ['stage', 'asc'],
      ['amount', 'desc'],
    ]);
    expect(addSortLevel(first, 'stage', 'desc', '2')).toEqual([{ id: '1', field: 'stage', order: 'desc' }]);
  });

  it('opens every sort level as its advanced step from the footer, as the filter panel does', () => {
    render(
      <SortPanel
        fields={FIELDS}
        shownFields={SHOWN}
        value={[]}
        onChange={() => {}}
        renderAdvanced={() => <div data-testid="sort-builder">all levels</div>}
      />,
    );
    expect(screen.queryByTestId('sort-builder')).toBeNull();
    fireEvent.click(screen.getByTestId('sort-panel-open-advanced'));
    expect(screen.getByTestId('sort-panel-advanced')).toContainElement(screen.getByTestId('sort-builder'));
    expect(screen.queryByTestId('sort-panel-fields')).toBeNull();
  });

  it('CONTROL: without renderAdvanced the sort panel has no footer entry', () => {
    render(<SortPanel fields={FIELDS} shownFields={SHOWN} value={[]} onChange={() => {}} />);
    expect(screen.queryByTestId('sort-panel-open-advanced')).toBeNull();
  });
});

describe('ConditionChipRow — the row under the view bar', () => {
  const twoStages: FilterBuilderRowGroup = {
    id: 'root',
    logic: 'and',
    conditions: [{ id: 'r1', field: 'stage', operator: 'in', value: ['negotiation', 'proposal'] }],
  };

  function Row(props: Partial<React.ComponentProps<typeof ConditionChipRow>>) {
    return (
      <ConditionChipRow
        sort={[]}
        sortFields={FIELDS}
        onSortChange={() => {}}
        filters={EMPTY}
        filterFields={FIELDS}
        onFiltersChange={() => {}}
        renderAdvanced={() => <div data-testid="advanced-builder" />}
        renderSortLevels={() => <div data-testid="sort-levels-builder" />}
        {...props}
      />
    );
  }


  it('a filter chip names the field and its values; × removes it', () => {
    const onFiltersChange = vi.fn();
    render(<Row filters={twoStages} onFiltersChange={onFiltersChange} />);
    expect(screen.getByTestId('filter-chip-stage').textContent).toContain('Stage: Negotiation, Proposal');
    fireEvent.click(screen.getByTestId('filter-chip-remove-stage'));
    expect(onFiltersChange).toHaveBeenCalledWith(expect.objectContaining({ conditions: [] }));
  });

  it('clicking a filter chip reopens that condition’s values', () => {
    render(<Row filters={twoStages} />);
    fireEvent.click(screen.getByTestId('filter-chip-open-stage'));
    const panel = screen.getByTestId('condition-panel-r1-values');
    expect(panel.getAttribute('data-field')).toBe('stage');
    expect(within(panel).getByTestId('condition-panel-r1-values-option-negotiation').getAttribute('data-checked')).toBe('true');
  });

  it('draws the view’s own conditions as locked chips with no ×', () => {
    render(
      <Row
        viewFilter={[
          { field: 'stage', operator: 'not_in', value: ['closed_won'] },
          ['amount', '>=', 10],
          { or: [{ field: 'is_won', operator: 'equals', value: false }, { field: 'name', operator: 'contains', value: 'x' }] },
        ]}
      />,
    );
    const chips = screen.getAllByTestId('view-condition-chip');
    expect(chips).toHaveLength(3);
    expect(chips[0].textContent).toBe('Stage: is none of Closed won');
    expect(chips[0].getAttribute('data-locked')).toBe('true');
    for (const chip of chips) expect(within(chip).queryByRole('button')).toBeNull();
    expect(chips[2].textContent).toContain(' or ');
  });



  it('「Reset」 calls the host, and is not drawn at all while the host passes none (objectstack#35727)', () => {
    const onReset = vi.fn();
    const { rerender } = render(<Row filters={twoStages} onReset={onReset} />);
    fireEvent.click(screen.getByTestId('condition-reset'));
    expect(onReset).toHaveBeenCalledTimes(1);
    // The list is the view's own: the host passes no `onReset`, and the row
    // draws no 「Reset」, disabled or otherwise, beside the locked chip.
    rerender(<Row viewFilter={[['amount', '>=', 10]]} />);
    expect(screen.getByTestId('view-condition-chip')).toBeInTheDocument();
    expect(screen.queryByTestId('condition-reset')).toBeNull();
  });

  describe('conditions the host draws itself, and lookup names (objectstack#35727)', () => {
    const ACCOUNT_DEF = { name: 'account', fields: { title: { type: 'text' } }, nameField: 'title' };
    function lookupSource(answer: () => Promise<{ data: unknown[] }>) {
      return {
        find: vi.fn(answer),
        getObjectSchema: vi.fn(async () => ACCOUNT_DEF),
      };
    }

    it('a field the host draws gets no locked chip; the view\'s other conditions keep theirs', () => {
      render(<Row viewFilter={[['account', '=', 'a1'], ['amount', '>=', 10]]} hostDrawnFields={['account']} />);
      const chips = screen.getAllByTestId('view-condition-chip');
      expect(chips.map((c) => c.getAttribute('data-field'))).toEqual(['amount']);
    });

    it('CONTROL: without `hostDrawnFields` both conditions are locked chips', () => {
      render(<Row viewFilter={[['account', '=', 'a1'], ['amount', '>=', 10]]} />);
      expect(screen.getAllByTestId('view-condition-chip').map((c) => c.getAttribute('data-field'))).toEqual(['account', 'amount']);
    });


    it('a locked lookup chip names the record it points at, read through the data source', async () => {
      const ds = lookupSource(async () => ({ data: [{ id: 'a1', title: 'Globex' }] }));
      render(<Row viewFilter={[['account', '=', 'a1']]} dataSource={ds as never} />);
      const chip = screen.getByTestId('view-condition-chip');
      await vi.waitFor(() => expect(chip.textContent).toBe('Account: = Globex'));
      expect(ds.find).toHaveBeenCalledWith('account', { $top: 1, $filter: { id: { $in: ['a1'] } } });
      expect(chip.textContent).not.toContain('a1');
    });

    it('the reader\'s own lookup chip names the record too', async () => {
      const ds = lookupSource(async () => ({ data: [{ id: 'a1', title: 'Globex' }, { id: 'a2', title: 'Initech' }] }));
      const filters: FilterBuilderRowGroup = {
        id: 'root',
        logic: 'and',
        conditions: [{ id: 'c1', field: 'account', operator: 'in', value: ['a1', 'a2'] }],
      };
      render(<Row filters={filters} dataSource={ds as never} />);
      await vi.waitFor(() => expect(screen.getByTestId('filter-chip-open-account').textContent).toBe('Account: Globex, Initech'));
    });

    it('falls back to the id when the name cannot be read', async () => {
      const ds = lookupSource(async () => {
        throw new Error('offline');
      });
      render(<Row viewFilter={[['account', '=', 'a1']]} dataSource={ds as never} />);
      await vi.waitFor(() => expect(ds.find).toHaveBeenCalled());
      await act(async () => {});
      expect(screen.getByTestId('view-condition-chip').textContent).toBe('Account: = a1');
    });
  });

  it('an OR group is one chip that opens the advanced panel', () => {
    render(
      <Row
        filters={{
          id: 'root',
          logic: 'or',
          conditions: [
            { id: 'a', field: 'stage', operator: 'in', value: ['proposal'] },
            { id: 'b', field: 'name', operator: 'contains', value: 'x' },
          ],
        }}
      />,
    );
    expect(screen.queryByTestId('filter-chip-stage')).toBeNull();
    fireEvent.click(screen.getByTestId('filter-chip-open-advanced'));
    expect(screen.getByTestId('advanced-builder')).toBeTruthy();
  });

});

describe('condition model', () => {
  it('picks the value control from the field type', () => {
    expect(quickFilterFamily(STAGE)).toBe('option');
    expect(quickFilterFamily({ type: 'lookup' })).toBe('lookup');
    expect(quickFilterFamily({ type: 'currency' })).toBe('number');
    expect(quickFilterFamily({ type: 'datetime' })).toBe('date');
    expect(quickFilterFamily({ type: 'boolean' })).toBe('boolean');
    expect(quickFilterFamily(undefined)).toBe('text');
  });

  it('reads a view filter of rules, triples and any-of groups; any other shape is one unnamed chip', () => {
    expect(readViewConditions(undefined)).toEqual([]);
    expect(readViewConditions([])).toEqual([]);
    expect(readViewConditions(['status', '=', 'open'])).toEqual([{ key: 'view-0', field: 'status', operator: '=', value: 'open' }]);
    expect(readViewConditions({ status: { $ne: 'closed' } })).toEqual([{ key: 'view-0' }]);
    expect(readViewConditions(['and', ['a', '=', 1], ['b', '=', 2]])).toEqual([{ key: 'view-0' }]);
  });

  it('describes a chip value by operator: a bare list for 「is any of」, the operator named otherwise', () => {
    const t = (key: string, o?: Record<string, unknown>) =>
      (LIST_CONDITION_DEFAULT_TRANSLATIONS[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, k) => String(o?.[k] ?? ''));
    expect(describeConditionValue(STAGE, 'in', ['proposal', 'negotiation'], t as never, undefined, 'en-US')).toBe('Proposal, Negotiation');
    expect(describeConditionValue(FIELDS[2], 'greater_than_or_equal', 100, t as never, undefined, 'en-US')).toBe('≥ 100');
    expect(describeConditionValue(FIELDS[3], 'between', quickDateWindowValue('today'), t as never, undefined, 'en-US')).toBe('Today');
    expect(describeConditionValue(STAGE, 'is_empty', undefined, t as never, undefined, 'en-US')).toBe('is empty');
  });
});

describe('ConditionChipRow — the resident row of the two-row toolbar (objectstack#35878)', () => {
  const sortPanel = (close: () => void) => (
    <button type="button" data-testid="sort-panel-stand-in" onClick={close}>panel</button>
  );
  function TwoRow(props: Partial<React.ComponentProps<typeof ConditionChipRow>>) {
    return (
      <ConditionChipRow
        sort={[]}
        sortFields={FIELDS}
        onSortChange={() => {}}
        filters={EMPTY}
        filterFields={FIELDS}
        onFiltersChange={() => {}}
        renderAdvanced={() => <div data-testid="advanced-builder" />}
        renderSortLevels={() => <div data-testid="sort-levels-builder" />}
        renderSortPanel={sortPanel}
        {...props}
      />
    );
  }
  const stageFilter: FilterBuilderRowGroup = {
    id: 'root',
    logic: 'and',
    conditions: [{ id: 'c1', field: 'stage', operator: 'in', value: ['negotiation'] }],
  };

  it('with nothing set it is there, with the dashed 「Sort」 and 「Filter」 buttons and nothing else', () => {
    render(<TwoRow />);
    expect(screen.getByTestId('condition-sort')).toHaveTextContent('Sort');
    expect(screen.getByTestId('condition-sort')).toHaveAttribute('data-levels', '0');
    expect(screen.getByTestId('condition-add-filter')).toHaveTextContent('Filter');
    expect(screen.getByTestId('condition-add-filter')).toHaveAttribute('data-empty', 'true');
    expect(screen.getByTestId('condition-sort').className).toContain('border-dashed');
    expect(screen.queryByTestId('condition-reset')).toBeNull();
  });

  it('a sort of any number of levels is ONE chip, 「Sorted by X」 with 「+N」, before the filter chips; it opens every level and changes no sort (objectstack#35876)', () => {
    const sort: SortItem[] = [
      { id: 's1', field: 'amount', order: 'desc' },
      { id: 's2', field: 'name', order: 'asc' },
      { id: 's3', field: 'stage', order: 'asc' },
    ];
    const onSortChange = vi.fn();
    render(<TwoRow sort={sort} filters={stageFilter} onSortChange={onSortChange} />);
    const chips = screen.getAllByTestId('condition-sort');
    expect(chips).toHaveLength(1);
    expect(chips[0]).toHaveTextContent('Sorted by Amount');
    expect(screen.getByTestId('sort-chip-more')).toHaveTextContent('+2');
    expect(chips[0].compareDocumentPosition(screen.getByTestId('filter-chip-stage')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(chips[0]);
    expect(within(screen.getByTestId('sort-chip-panel')).getByTestId('sort-levels-builder')).toBeInTheDocument();
    expect(screen.queryByTestId('sort-panel-stand-in')).toBeNull();
    expect(onSortChange).not.toHaveBeenCalled();
  });

  it('with no sort the dashed 「Sort」 opens the sort panel, whose close closes it', () => {
    render(<TwoRow />);
    fireEvent.click(screen.getByTestId('condition-sort'));
    expect(screen.queryByTestId('sort-chip-panel')).toBeNull();
    fireEvent.click(screen.getByTestId('sort-panel-stand-in'));
    expect(screen.queryByTestId('sort-panel-stand-in')).toBeNull();
  });

  it('CONTROL: one level reads no 「+N」', () => {
    render(<TwoRow sort={[{ id: 's1', field: 'name', order: 'asc' }]} />);
    expect(screen.getByTestId('condition-sort')).toHaveTextContent('Sorted by Name');
    expect(screen.queryByTestId('sort-chip-more')).toBeNull();
  });

  it('with a filter of the reader\'s own: its chip, then 「+」, which opens the field list', () => {
    render(<TwoRow filters={stageFilter} />);
    expect(screen.getByTestId('filter-chip-stage')).toBeInTheDocument();
    const add = screen.getByTestId('condition-add-filter');
    expect(add).not.toHaveAttribute('data-empty');
    expect(add).toHaveAccessibleName('Add filter');
    expect(add.compareDocumentPosition(screen.getByTestId('filter-chip-stage')) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    fireEvent.click(add);
    expect(screen.getByTestId('filter-panel-fields')).toBeInTheDocument();
  });

  it('the host\'s end takes the place of the row\'s own Reset', () => {
    render(<TwoRow filters={stageFilter} onReset={() => {}} end={<span data-testid="host-end">Personalized</span>} />);
    expect(screen.getByTestId('condition-row-end')).toContainElement(screen.getByTestId('host-end'));
    expect(screen.queryByTestId('condition-reset')).toBeNull();
  });

  it('without a sort panel or a filter to offer, and nothing set, the row draws nothing', () => {
    const { container } = render(<TwoRow renderSortPanel={undefined} filterOffered={false} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('one line: what does not fit scrolls sideways', () => {
    render(<TwoRow filters={stageFilter} />);
    const row = screen.getByTestId('condition-chips');
    expect(row.className.split(/\s+/)).toEqual(expect.arrayContaining(['flex-nowrap', 'overflow-x-auto']));
  });
});

describe('ConditionChipRow — a view condition on a related record\'s field (objectstack#36507)', () => {
  // The HotCRM industry-donut drill: the drilled list is a child of
  // `crm_account`, its slice is a condition on the account's industry. The
  // base object's lookup is labelled by the host (as the list translates its
  // own fields); the related field and its options live on `crm_account`.
  const LOOKUP_EN: ConditionField = { value: 'crm_account', label: 'Account', type: 'lookup', referenceTo: 'crm_account' };
  const LOOKUP_ZH: ConditionField = { ...LOOKUP_EN, label: '所属客户' };
  const AMOUNT: ConditionField = { value: 'amount', label: 'Amount', type: 'currency' };
  const ACCOUNT_DEF = {
    name: 'crm_account',
    fields: {
      name: { type: 'text', label: 'Account Name' },
      industry: {
        type: 'select',
        label: 'Industry',
        options: [
          { value: 'technology', label: 'Technology' },
          { value: 'finance', label: 'Finance' },
        ],
      },
    },
  };
  const ZH_BUNDLE = {
    'zh-CN': {
      crm: {
        fields: { crm_account: { industry: '行业' } },
        fieldOptions: { crm_account: { industry: { technology: '科技' } } },
      },
    },
  };
  // The drill's base filter as the list receives it: the nested form
  // `{ crm_account: { industry: 'technology' } }`, lowered by `toFilterNode`.
  const DRILLED = ['crm_account', '=', { industry: 'technology' }];

  function source(def: () => Promise<unknown>) {
    return { find: vi.fn(async () => ({ data: [] })), getObjectSchema: vi.fn(def) };
  }

  function Row(props: Partial<React.ComponentProps<typeof ConditionChipRow>>) {
    return (
      <ConditionChipRow
        sort={[]}
        sortFields={[LOOKUP_EN, AMOUNT]}
        filters={EMPTY}
        filterFields={[LOOKUP_EN, AMOUNT]}
        onFiltersChange={() => {}}
        renderAdvanced={() => <div />}
        renderSortLevels={() => <div />}
        {...props}
      />
    );
  }

  it('reads the nested-relation form, as written and as lowered, into one chip on the path', () => {
    const chip = { key: 'view-0', field: 'crm_account.industry', operator: 'equals', value: 'technology' };
    expect(readViewConditions(DRILLED)).toEqual([chip]);
    expect(readViewConditions({ crm_account: { industry: 'technology' } })).toEqual([chip]);
    expect(readViewConditions([{ crm_account: { industry: 'technology' } }, ['amount', '>=', 10]])).toEqual([
      chip,
      { key: 'view-1', field: 'amount', operator: '>=', value: 10 },
    ]);
    // Under an operator it is the row the filter panel writes for it (objectstack#43834).
    expect(readViewConditions(['crm_account', '=', { industry: { $in: ['technology'] } }]))
      .toEqual([{ ...chip, operator: 'in', value: ['technology'] }]);
    // A nested condition one row cannot say is the view's condition, never a
    // value printed as `[object Object]`.
    expect(readViewConditions(['crm_account', '=', { industry: 'technology', name: 'Acme' }])).toEqual([{ key: 'view-0' }]);
    // CONTROL: a condition on the list's own field reads as before.
    expect(readViewConditions(['amount', '>=', 10])).toEqual([{ key: 'view-0', field: 'amount', operator: '>=', value: 10 }]);
  });

  it('en: labels the chip from the lookup, the related field and its option', async () => {
    const ds = source(async () => ACCOUNT_DEF);
    render(<Row viewFilter={DRILLED} dataSource={ds as never} />);
    const chip = screen.getByTestId('view-condition-chip');
    expect(chip.getAttribute('data-field')).toBe('crm_account.industry');
    expect(chip.getAttribute('data-locked')).toBe('true');
    await vi.waitFor(() => expect(chip.textContent).toBe('Account › Industry: Technology'));
    expect(ds.getObjectSchema).toHaveBeenCalledTimes(1);
    expect(ds.getObjectSchema).toHaveBeenCalledWith('crm_account');
    // No record-name read for it: the value is an option, not a record id.
    expect(ds.find).not.toHaveBeenCalled();
  });

  it('zh-CN: the related field and option labels come from the locale bundle', async () => {
    const ds = source(async () => ACCOUNT_DEF);
    render(
      <I18nProvider config={{ defaultLanguage: 'zh-CN', detectBrowserLanguage: false, resources: ZH_BUNDLE }} persistLanguage={false}>
        <Row viewFilter={DRILLED} filterFields={[LOOKUP_ZH, AMOUNT]} dataSource={ds as never} />
      </I18nProvider>,
    );
    const chip = await screen.findByTestId('view-condition-chip');
    await vi.waitFor(() => expect(chip.textContent).toBe('所属客户的行业：科技'));
    expect(chip.getAttribute('aria-label')).toContain('所属客户的行业：科技');
  });

  it('falls back to the raw names when the lookup is not among the list\'s fields', async () => {
    const ds = source(async () => {
      throw new Error('offline');
    });
    render(<Row viewFilter={DRILLED} filterFields={[AMOUNT]} dataSource={ds as never} />);
    await act(async () => {});
    // No lookup in the field list (one the reader may not read) ⇒ no target
    // to read, and every name raw.
    expect(ds.getObjectSchema).not.toHaveBeenCalled();
    expect(screen.getByTestId('view-condition-chip').textContent).toBe('crm_account › industry: equals technology');
  });

  it('falls back to the raw related names when the definition read fails', async () => {
    const ds = source(async () => {
      throw new Error('offline');
    });
    render(<Row viewFilter={DRILLED} dataSource={ds as never} />);
    await vi.waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalledWith('crm_account'));
    await act(async () => {});
    expect(screen.getByTestId('view-condition-chip').textContent).toBe('Account › industry: equals technology');
  });

  it('CONTROL: a condition on the list\'s own field beside it is unchanged, and reads no definition', async () => {
    const ds = source(async () => ACCOUNT_DEF);
    render(<Row viewFilter={[['amount', '>=', 10]]} dataSource={ds as never} />);
    const chip = screen.getByTestId('view-condition-chip');
    expect(chip.getAttribute('data-field')).toBe('amount');
    expect(chip.textContent).toBe('Amount: >= 10');
    await act(async () => {});
    expect(ds.getObjectSchema).not.toHaveBeenCalled();
  });
});

describe('ConditionChipRow — an operator only the advanced panel writes (objectstack#36462)', () => {
  // A drill dialog's base filter carries the panel's own operators as view
  // triples (`['amount', 'is_not_null', true]`); a reader's filter can carry
  // them too, written by the advanced panel. Each chip names the operator in
  // the panel's own words, never by its id.
  const PANEL_ONLY = ['not_equals', 'greater_than', 'less_than', 'is_null', 'is_not_null', 'icontains', 'ends_with'] as const;
  const fieldsIn = (amount: string, stage: string, name: string, lost: string): ConditionField[] => [
    { value: 'amount', label: amount, type: 'currency' },
    { value: 'stage', label: stage, type: 'select', options: [{ value: 'lost', label: lost }] },
    { value: 'name', label: name, type: 'text' },
  ];
  const EN_FIELDS = fieldsIn('Deal Value', 'Stage', 'Name', 'Lost');
  const ZH_FIELDS = fieldsIn('金额', '阶段', '名称', '输单');
  const VIEW_FILTER = [
    ['stage', 'not_equals', 'lost'],
    ['amount', 'greater_than', 100],
    ['amount', 'less_than', 500],
    ['amount', 'is_null', true],
    ['amount', 'is_not_null', true],
    ['name', 'icontains', 'acme'],
    ['name', 'ends_with', 'inc'],
  ];

  function Row(props: Partial<React.ComponentProps<typeof ConditionChipRow>>) {
    return (
      <ConditionChipRow
        sort={[]}
        sortFields={EN_FIELDS}
        filters={EMPTY}
        filterFields={EN_FIELDS}
        onFiltersChange={() => {}}
        renderAdvanced={() => <div />}
        renderSortLevels={() => <div />}
        {...props}
      />
    );
  }
  const chipTexts = () => screen.getAllByTestId('view-condition-chip').map((chip) => chip.textContent);

  it('en: each chip reads the panel\'s word for its operator', () => {
    render(<Row viewFilter={VIEW_FILTER} />);
    expect(chipTexts()).toEqual([
      'Stage: Does not equal Lost',
      'Deal Value: Greater than 100',
      'Deal Value: Less than 500',
      'Deal Value: Is null',
      'Deal Value: Is not null',
      'Name: Contains (ignore case) acme',
      'Name: Ends with inc',
    ]);
  });

  it('zh-CN: each chip reads the panel\'s word for its operator', async () => {
    render(
      <I18nProvider config={{ defaultLanguage: 'zh-CN', detectBrowserLanguage: false }} persistLanguage={false}>
        <Row viewFilter={VIEW_FILTER} filterFields={ZH_FIELDS} />
      </I18nProvider>,
    );
    await screen.findAllByTestId('view-condition-chip');
    expect(chipTexts()).toEqual([
      '阶段：不等于 输单',
      '金额：大于 100',
      '金额：小于 500',
      '金额：无值',
      '金额：有值',
      '名称：包含（忽略大小写） acme',
      '名称：以…结尾 inc',
    ]);
  });

  it('the reader\'s own filter chip and its operator choice read the same words', () => {
    const filters: FilterBuilderRowGroup = {
      id: 'root',
      logic: 'and',
      conditions: [{ id: 'c1', field: 'amount', operator: 'is_not_null', value: undefined }],
    };
    render(<Row filters={filters} />);
    expect(screen.getByTestId('filter-chip-open-amount').textContent).toBe('Deal Value: Is not null');
  });

  it('every pack words each of them, as the panel does, and never as the id', () => {
    for (const [tag, pack] of Object.entries(builtInLocales)) {
      const words = pack.filterBuilder.operators as Record<string, string>;
      for (const op of PANEL_ONLY) {
        expect(words[op], `${tag} ${op}`).toBeTruthy();
        expect(words[op], `${tag} ${op}`).not.toBe(op);
      }
    }
  });

  it('an operator nothing words is named as a condition, never by its id, in en and zh-CN', async () => {
    const unknown = [['amount', 'nin', [1, 2]], { field: 'amount', operator: 'exists' }];
    const { unmount } = render(<Row viewFilter={unknown} />);
    expect(chipTexts()).toEqual(['Deal Value: Condition 1, 2', 'Deal Value: Condition']);
    unmount();
    render(
      <I18nProvider config={{ defaultLanguage: 'zh-CN', detectBrowserLanguage: false }} persistLanguage={false}>
        <Row viewFilter={unknown} filterFields={ZH_FIELDS} />
      </I18nProvider>,
    );
    await screen.findAllByTestId('view-condition-chip');
    expect(chipTexts()).toEqual(['金额：条件 1、2', '金额：条件']);
  });

  it('CONTROL: a view triple\'s comparison symbol still reads as written', () => {
    render(<Row viewFilter={[['amount', '>=', 10], ['amount', '!=', 0]]} />);
    expect(chipTexts()).toEqual(['Deal Value: >= 10', 'Deal Value: != 0']);
  });
});

// objectstack#37034 — a date condition's value reads as a date in the viewer's
// language, by the field's type, on every condition row (the desktop chips and
// the phone filter sheet's rows). On the wire a `date` bound is `YYYY-MM-DD`
// and a `datetime` bound an ISO instant: the card's sighting was a drilled
// month bucket on `created_at`, 「创建时间：≥ 2026-10-01T00:00:00.000Z」.
// The display zone is pinned to UTC, so an instant's day and time do not
// depend on the zone the runner sits in.
describe('date condition values read as dates (objectstack#37034)', () => {
  beforeAll(() => setDisplayTimeZone('UTC'));
  afterAll(() => setDisplayTimeZone(undefined));

  const ISSUED_ON: ConditionField = { value: 'issued_on', label: '开具日期', type: 'date' };
  const CREATED_AT: ConditionField = { value: 'created_at', label: '创建时间', type: 'datetime' };
  const STARTS_AT: ConditionField = { value: 'starts_at', label: 'Starts at', type: 'time' };
  const rows = (conditions: Array<[string, string, unknown]>): FilterBuilderRowGroup => ({
    id: 'root',
    logic: 'and',
    conditions: conditions.map(([field, operator, value], i) => ({ id: `r${i}`, field, operator, value }) as FilterBuilderRow),
  });
  const inZh = (node: React.ReactNode) => (
    <I18nProvider config={{ defaultLanguage: 'zh-CN', detectBrowserLanguage: false }} persistLanguage={false}>{node}</I18nProvider>
  );
  function zhChips(filters: FilterBuilderRowGroup, field: string): string[] {
    render(inZh(
      <ConditionChipRow
        sort={[]}
        sortFields={[ISSUED_ON, CREATED_AT]}
        onSortChange={() => {}}
        filters={filters}
        filterFields={[ISSUED_ON, CREATED_AT]}
        onFiltersChange={() => {}}
        renderAdvanced={() => <div />}
        renderSortLevels={() => <div />}
      />,
    ));
    return screen.getAllByTestId(`filter-chip-open-${field}`).map((b) => b.textContent ?? '');
  }
  const NOT_ISO = /T\d\d:\d\d|\d{4}-\d{2}-\d{2}/;

  it('the sighting: a drilled month bucket on a datetime field reads as two localized date-times, not ISO', () => {
    const chips = zhChips(rows([
      ['created_at', 'greater_than_or_equal', '2026-10-01T00:00:00.000Z'],
      ['created_at', 'before', '2026-11-01T00:00:00.000Z'],
    ]), 'created_at');
    expect(chips).toHaveLength(2);
    expect(chips[0]).toMatch(/^创建时间：≥ 2026年10月1日.*00:00$/);
    expect(chips[1]).toMatch(/^创建时间：.*2026年11月1日.*00:00$/);
    for (const chip of chips) expect(chip).not.toMatch(NOT_ISO);
  });

  it('a date field bound, as the wire writes it (YYYY-MM-DD), reads as its day', () => {
    const chips = zhChips(rows([
      ['issued_on', 'greater_than_or_equal', '2026-10-01'],
      ['issued_on', 'before', '2026-11-01'],
    ]), 'issued_on');
    expect(chips).toHaveLength(2);
    expect(chips[0]).toBe('开具日期：≥ 2026年10月1日');
    expect(chips[1]).toContain('2026年11月1日');
    for (const chip of chips) expect(chip).not.toMatch(NOT_ISO);
  });

  it('a date field compared with an instant at UTC midnight reads as that day', () => {
    const [chip] = zhChips(rows([['issued_on', 'greater_than_or_equal', '2026-10-01T00:00:00.000Z']]), 'issued_on');
    expect(chip).toBe('开具日期：≥ 2026年10月1日');
  });

  it('a datetime reads in the display zone', () => {
    const [chip] = zhChips(rows([['created_at', 'greater_than_or_equal', '2026-10-15T12:00:00.000Z']]), 'created_at');
    expect(chip).toMatch(/^创建时间：≥ 2026年10月15日.*12:00$/);
  });

  it('a date between reads both ends as dates', () => {
    const [chip] = zhChips(rows([['issued_on', 'between', ['2026-10-01', '2026-10-31']]]), 'issued_on');
    expect(chip).toContain('2026年10月1日 – 2026年10月31日');
  });

  it("the phone filter sheet's row reads the date in the viewer's language, not the runtime default", () => {
    // The runtime's own locale here is English: a row that left the locale out
    // would read 「Oct 1, 2026」 on a zh-CN session.
    expect(new Intl.DateTimeFormat().resolvedOptions().locale).toMatch(/^en/);
    render(inZh(
      <PhoneFilterSheet
        open
        onOpenChange={() => {}}
        fields={[ISSUED_ON, CREATED_AT]}
        value={rows([['issued_on', 'greater_than_or_equal', '2026-10-01']])}
        onApply={() => {}}
      />,
    ));
    expect(screen.getByTestId('phone-filter-item-condition').textContent).toBe('≥ 2026年10月1日');
  });

  it('CONTROL: a time field and an unreadable value are shown as written', () => {
    const { t } = { t: (k: string) => LIST_CONDITION_DEFAULT_TRANSLATIONS[k] ?? k };
    expect(describeConditionValue(STARTS_AT, 'after', '09:30', t as never, undefined, 'zh-CN')).toBe('after 09:30');
    expect(describeConditionValue(ISSUED_ON, 'after', 'not a date', t as never, undefined, 'zh-CN')).toBe('after not a date');
  });
});
