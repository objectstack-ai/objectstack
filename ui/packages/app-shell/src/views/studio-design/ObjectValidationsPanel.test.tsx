/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import React from 'react';
import { ObjectValidationsPanel } from './ObjectValidationsPanel';
import { tFormat } from '../metadata-admin/i18n';
import { I18nProvider } from '@object-ui/i18n';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
// The rule editor's CEL authoring loads these lazily; paid here at collection,
// never inside a clocked case.
import '@objectstack/lint';
import '@object-ui/core';

const draft = {
  fields: {
    name: { type: 'text', label: '名称' },
    amount: { type: 'number', label: '金额' },
    status: { type: 'select', label: '状态' },
  },
  validations: [
    { type: 'script', name: 'no_negative', message: '金额不能为负', condition: 'record.amount < 0', severity: 'error' },
    { type: 'state_machine', name: 'status_flow', message: '非法状态转移', field: 'status', transitions: {} },
  ],
};

describe('ObjectValidationsPanel', () => {
  it('default-selects the first rule so the detail pane is never a dead pick-one empty state', () => {
    render(<ObjectValidationsPanel draft={draft} onPatch={() => {}} />);
    // The first rule ("no_negative", a script rule) should already be open —
    // its message input is visible without clicking anything.
    expect(screen.getByDisplayValue('金额不能为负')).toBeTruthy();
  });

  it('lists every rule with its type badge', () => {
    render(<ObjectValidationsPanel draft={draft} onPatch={() => {}} />);
    expect(screen.getByText('no_negative')).toBeTruthy();
    expect(screen.getByText('status_flow')).toBeTruthy();
    // The badge names the type as the Type picker does (the row's head); the
    // stored value is its tooltip.
    const badges = screen.getAllByTestId('rule-type-badge');
    expect(badges.map((b) => b.textContent)).toEqual(['Condition', 'State machine']);
    expect(badges.map((b) => b.getAttribute('title'))).toEqual(['script', 'state_machine']);
  });

  it('adds a script rule from the New menu WITHOUT writing it until it has a condition (objectui#11820)', () => {
    const onPatch = vi.fn();
    render(<ObjectValidationsPanel draft={draft} onPatch={onPatch} />);
    fireEvent.click(screen.getByText('New'));
    // The per-type list sits under Advanced since objectui#11861.
    fireEvent.click(screen.getByRole('button', { name: 'Advanced' }));
    // Target the menu <button> (the Type picker shows the same text — its
    // trigger is role "combobox", not "button").
    fireEvent.click(screen.getByRole('button', { name: 'Condition — reject the save when it is true' }));
    // An empty condition 422s the whole draft save (spec ExpressionInputSchema),
    // and the old `'false'` placeholder saved a rule that never fires — so a new
    // guarded rule is listed and open, and nothing reaches the draft yet.
    expect(onPatch).not.toHaveBeenCalled();
    expect(screen.getByText('validation_3')).toBeTruthy();
    expect(screen.getByTestId('rule-unsaved')).toBeTruthy();
  });

  it('adds a non-script rule type from the New menu with a valid skeleton', async () => {
    const onPatch = vi.fn();
    render(<ObjectValidationsPanel draft={draft} onPatch={onPatch} />);
    fireEvent.click(screen.getByText('New'));
    fireEvent.click(screen.getByRole('button', { name: 'Advanced' }));
    fireEvent.click(screen.getByRole('button', { name: 'State machine — allowed transitions' }));
    // objectstack#26731 — held until the author picks its field and writes its message.
    expect(onPatch).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByTestId('rule-field'), { key: 'ArrowDown' });
    fireEvent.click(within(await screen.findByRole('listbox')).getByRole('option', { name: /\(name\)$/ }));
    fireEvent.change(screen.getByPlaceholderText('e.g. Completion date is required when status is Done'), {
      target: { value: 'Bad move' },
    });
    expect(onPatch).toHaveBeenCalledTimes(1);
    const patch = onPatch.mock.calls[0][0];
    const added = patch.validations[patch.validations.length - 1];
    // Seeded valid: the picked `field` + an (empty) transitions map.
    expect(added).toMatchObject({ type: 'state_machine', name: 'bad_move', field: 'name', message: 'Bad move' });
    expect(added.transitions).toEqual({});
    // objectui#11820 — and it starts on Create + Update.
    expect(added.events).toEqual(['insert', 'update']);
  });

  it('edits a script rule message via onPatch without touching other rules', () => {
    const onPatch = vi.fn();
    render(<ObjectValidationsPanel draft={draft} onPatch={onPatch} />);
    fireEvent.click(screen.getByText('no_negative'));
    const msg = screen.getByDisplayValue('金额不能为负');
    fireEvent.change(msg, { target: { value: '金额必须 ≥ 0' } });
    const patch = onPatch.mock.calls[0][0];
    expect(patch.validations[0].message).toBe('金额必须 ≥ 0');
    expect(patch.validations[1]).toEqual(draft.validations[1]);
  });

  it('makes non-script rules editable (metadata-driven, no longer read-only)', () => {
    const onPatch = vi.fn();
    render(<ObjectValidationsPanel draft={draft} onPatch={onPatch} />);
    fireEvent.click(screen.getByText('status_flow'));
    // The state-machine rule's message is an editable input (not a read-only note).
    const msg = screen.getByDisplayValue('非法状态转移');
    fireEvent.change(msg, { target: { value: '状态流转不允许' } });
    const patch = onPatch.mock.calls[0][0];
    expect(patch.validations[1].message).toBe('状态流转不允许');
    expect(patch.validations[1].type).toBe('state_machine');
  });

  it('converts a rule to another type, reseeding type-specific fields', async () => {
    const onPatch = vi.fn();
    render(<ObjectValidationsPanel draft={draft} onPatch={onPatch} />);
    fireEvent.click(screen.getByText('no_negative'));
    // The Type picker (the shared Select, objectui#11865) holds the current
    // type; switching it converts the rule.
    const typePicker = screen.getByTestId('rule-type');
    expect(typePicker).toHaveTextContent('Condition — reject the save when it is true');
    fireEvent.keyDown(typePicker, { key: 'ArrowDown' });
    fireEvent.click(
      within(await screen.findByRole('listbox')).getByRole('option', { name: 'Format — regex / built-in format' }),
    );
    const patch = onPatch.mock.calls[0][0];
    expect(patch.validations[0]).toMatchObject({ type: 'format', name: 'no_negative', message: '金额不能为负' });
    // format has no `condition`; the reseed drops it.
    expect(patch.validations[0].condition).toBeUndefined();
  });

  it('deletes a rule', () => {
    const onPatch = vi.fn();
    render(<ObjectValidationsPanel draft={draft} onPatch={onPatch} />);
    fireEvent.click(screen.getByText('no_negative'));
    fireEvent.click(screen.getByTestId('rule-delete'));
    const patch = onPatch.mock.calls[0][0];
    expect(patch.validations).toHaveLength(1);
    expect(patch.validations[0].name).toBe('status_flow');
  });

  it('hides authoring affordances when disabled (read-only package)', () => {
    render(<ObjectValidationsPanel draft={draft} onPatch={() => {}} disabled />);
    expect(screen.queryByText('New')).toBeNull();
    expect(screen.queryByTestId('rule-delete')).toBeNull();
  });
});

describe('an installed object: the package rules read-only beside the customer rules (objectstack#39471)', () => {
  const packageRule = {
    type: 'script',
    name: 'validation_2',
    message: 'Package says no',
    condition: 'record.amount > 100',
  };
  const customer = {
    fields: draft.fields,
    validations: [{ type: 'script', name: 'no_negative', message: '金额不能为负', condition: 'record.amount < 0' }],
  };

  it('lists the package rule first, marked as the package’s, and opens it read-only; the customer rule stays editable', () => {
    render(<ObjectValidationsPanel draft={customer} onPatch={() => {}} packageRules={[packageRule]} />);
    const marks = screen.getAllByTestId('rule-from-package');
    expect(marks).toHaveLength(1);
    expect(marks[0].closest('button')).toHaveTextContent('validation_2');
    // Selected first: the package rule, every control disabled, no Delete.
    expect(screen.getByDisplayValue('Package says no')).toBeDisabled();
    expect(screen.queryByTestId('rule-delete')).toBeNull();
    fireEvent.click(screen.getByText('no_negative'));
    expect(screen.getByDisplayValue('金额不能为负')).toBeEnabled();
    expect(screen.getByTestId('rule-delete')).toBeInTheDocument();
  });

  it('a new rule never takes a name a package rule holds', () => {
    const onPatch = vi.fn();
    render(<ObjectValidationsPanel draft={customer} onPatch={onPatch} packageRules={[packageRule]} />);
    fireEvent.click(screen.getByText('New'));
    fireEvent.click(screen.getByRole('button', { name: 'Advanced' }));
    fireEvent.click(screen.getByRole('button', { name: 'Condition — reject the save when it is true' }));
    // `validation_2` is the package's: the new rule is named past it, with
    // the customer suffix (objectstack#39661).
    expect(screen.getAllByText('validation_2')).toHaveLength(1);
    expect(screen.getByText('validation_3__c')).toBeInTheDocument();
  });

  it('typing a package rule’s name into a customer rule is refused, and nothing is written', () => {
    const onPatch = vi.fn();
    render(<ObjectValidationsPanel draft={customer} onPatch={onPatch} packageRules={[packageRule]} />);
    fireEvent.click(screen.getByText('no_negative'));
    const nameInput = screen.getByDisplayValue('no_negative');
    fireEvent.change(nameInput, { target: { value: 'validation_2' } });
    expect(screen.getByTestId('rule-name-taken')).toHaveTextContent('validation_2');
    expect(onPatch).not.toHaveBeenCalled();
    // CONTROL: a free name is written.
    fireEvent.change(nameInput, { target: { value: 'no_negative_amount' } });
    expect(screen.queryByTestId('rule-name-taken')).toBeNull();
    expect(onPatch).toHaveBeenLastCalledWith({
      validations: [expect.objectContaining({ name: 'no_negative_amount' })],
    });
  });

  it('CONTROL: with no package rules, nothing is marked and every rule is editable', () => {
    render(<ObjectValidationsPanel draft={draft} onPatch={() => {}} />);
    expect(screen.queryByTestId('rule-from-package')).toBeNull();
    expect(screen.getByDisplayValue('金额不能为负')).toBeEnabled();
  });
});

/**
 * objectstack#39661 (ruling 7411414171, B) — on an installed object every name
 * the panel derives for a customer rule ends in `__c`, the customer suffix the
 * extension door requires, so a package's next version can never take it.
 * The minted name and the name read off the message both carry it.
 */
describe('an installed object: a customer rule’s derived name ends in __c (objectstack#39661)', () => {
  const packageRule = {
    type: 'script',
    name: 'validation_2',
    message: 'Package says no',
    condition: 'record.amount > 100',
  };
  const customer = {
    fields: draft.fields,
    validations: [{ type: 'script', name: 'no_negative__c', message: '金额不能为负', condition: 'record.amount < 0' }],
  };

  function PairHarness({ onPatch }: { onPatch: (p: Record<string, unknown>) => void }) {
    const [d, setD] = React.useState<Record<string, unknown>>(customer);
    return (
      <ObjectValidationsPanel
        draft={d}
        onPatch={(p) => {
          onPatch(p);
          setD((prev) => ({ ...prev, ...p }));
        }}
        packageRules={[packageRule]}
      />
    );
  }
  const addCondition = () => {
    fireEvent.click(screen.getByText('New'));
    fireEvent.click(screen.getByRole('button', { name: 'Advanced' }));
    fireEvent.click(screen.getByRole('button', { name: 'Condition — reject the save when it is true' }));
  };
  const nameBox = () => screen.getByRole('textbox', { name: /API name/ }) as HTMLInputElement;
  const messageBox = () => screen.getByRole('textbox', { name: /Error message/ }) as HTMLInputElement;

  it('the minted name of a new rule ends in __c', () => {
    render(<PairHarness onPatch={() => {}} />);
    addCondition();
    expect(nameBox().value).toBe('validation_3__c');
  });

  it('the name read off the message ends in __c, and follows the message', () => {
    render(<PairHarness onPatch={() => {}} />);
    addCondition();
    fireEvent.change(messageBox(), { target: { value: 'Too big' } });
    expect(nameBox().value).toBe('too_big__c');
    fireEvent.change(messageBox(), { target: { value: 'Way too big' } });
    expect(nameBox().value).toBe('way_too_big__c');
  });

  it('CONTROL: on an object of the customer’s own, a minted name carries no suffix', () => {
    render(<ObjectValidationsPanel draft={draft} onPatch={() => {}} />);
    addCondition();
    expect(nameBox().value).toBe('validation_3');
  });
});

/**
 * objectstack#39661 (ruling 7411414171, B), objectstack#39738 — a customer rule
 * under a name a package rule holds does not run: the registry leaves the copy
 * out and runs the package's rule, and the served object read says so
 * (`heldRules`). The panel lists the package's rule as the package's
 * (read-only, its name refused) and lists the customer's copy beside it,
 * marked as not running and why, never as a live rule of the customer's;
 * renaming the copy frees it.
 */
describe('an installed object: a customer copy under a package rule’s name is held (objectstack#39661)', () => {
  const packageRule = {
    type: 'script',
    name: 'credit_check',
    message: 'Package says no',
    condition: 'record.amount > 100',
  };
  const heldCopy = { ...packageRule, message: 'Mine now', active: false };
  const freeRule = { type: 'script', name: 'no_negative__c', message: '金额不能为负', condition: 'record.amount < 0' };
  const customer = { fields: draft.fields, validations: [heldCopy, freeRule] };

  const HELD = new Map([['credit_check', 'com.acme.billing']]);

  function HeldHarness({
    onPatch,
    heldRules = HELD,
  }: {
    onPatch: (p: Record<string, unknown>) => void;
    heldRules?: ReadonlyMap<string, string | undefined>;
  }) {
    const [d, setD] = React.useState<Record<string, unknown>>(customer);
    return (
      <ObjectValidationsPanel
        draft={d}
        onPatch={(p) => {
          onPatch(p);
          setD((prev) => ({ ...prev, ...p }));
        }}
        packageRules={[packageRule]}
        heldRules={heldRules}
      />
    );
  }

  it('lists the package’s rule as the package’s and the customer’s copy as held, each in its own row', () => {
    render(<HeldHarness onPatch={() => {}} />);
    const fromPackage = screen.getAllByTestId('rule-from-package');
    expect(fromPackage).toHaveLength(1);
    expect(fromPackage[0].closest('button')).toHaveTextContent('Package says no');
    const held = screen.getAllByTestId('rule-held-by-package');
    expect(held).toHaveLength(1);
    // It says the rule does not run, and why: the package whose rule runs in its place.
    expect(held[0]).toHaveTextContent(
      tFormat('engine.studio.rules.heldDoesNotRun', 'en', { name: 'credit_check', package: 'com.acme.billing' }),
    );
    expect(held[0].closest('button')).toHaveTextContent('Mine now');
    // CONTROL: the customer's free rule carries neither mark.
    const free = screen.getByText('no_negative__c').closest('button')!;
    expect(within(free).queryByTestId('rule-held-by-package')).toBeNull();
    expect(within(free).queryByTestId('rule-from-package')).toBeNull();
  });

  it('selecting each row opens that rule: the package’s read-only, the customer’s copy editable and named as taken', () => {
    render(<HeldHarness onPatch={() => {}} />);
    // Selected first: the package's rule, read-only.
    expect(screen.getByDisplayValue('Package says no')).toBeDisabled();
    fireEvent.click(screen.getByTestId('rule-held-by-package').closest('button')!);
    expect(screen.getByDisplayValue('Mine now')).toBeEnabled();
    expect(screen.queryByDisplayValue('Package says no')).toBeNull();
    expect(screen.getByTestId('rule-held-copy')).toHaveTextContent(
      tFormat('engine.studio.rules.heldDoesNotRun', 'en', { name: 'credit_check', package: 'com.acme.billing' }),
    );
    fireEvent.click(screen.getByTestId('rule-from-package').closest('button')!);
    expect(screen.getByDisplayValue('Package says no')).toBeDisabled();
  });

  it('renaming the held copy to a free name writes it and frees it; the package’s name stays refused', () => {
    const onPatch = vi.fn();
    render(<HeldHarness onPatch={onPatch} />);
    fireEvent.click(screen.getByTestId('rule-held-by-package').closest('button')!);
    const nameInput = screen.getByDisplayValue('credit_check');
    fireEvent.change(nameInput, { target: { value: 'credit_check__c' } });
    expect(onPatch).toHaveBeenLastCalledWith({
      validations: [expect.objectContaining({ name: 'credit_check__c', message: 'Mine now' }), freeRule],
    });
    expect(screen.queryByTestId('rule-held-by-package')).toBeNull();
    expect(screen.queryByTestId('rule-held-copy')).toBeNull();
    // The package's rule is untouched and still listed as the package's.
    expect(screen.getAllByTestId('rule-from-package')).toHaveLength(1);
    // Typing the package's name back is refused, and nothing is written.
    const calls = onPatch.mock.calls.length;
    fireEvent.change(screen.getByDisplayValue('credit_check__c'), { target: { value: 'credit_check' } });
    expect(screen.getByTestId('rule-name-taken')).toHaveTextContent('credit_check');
    expect(onPatch.mock.calls.length).toBe(calls);
  });
});

describe('the held mark is the server’s word, never the panel’s guess from names (objectstack#39738)', () => {
  const packageRule = { type: 'script', name: 'credit_check', message: 'Package says no', condition: 'record.amount > 100' };
  const copy = { ...packageRule, message: 'Mine now' };
  const freeRule = { type: 'script', name: 'no_negative__c', message: '金额不能为负', condition: 'record.amount < 0' };

  it('a held copy whose holder the server does not name still says it does not run', () => {
    render(
      <ObjectValidationsPanel
        draft={{ fields: draft.fields, validations: [copy] }}
        onPatch={() => {}}
        packageRules={[packageRule]}
        heldRules={new Map([['credit_check', undefined]])}
      />,
    );
    expect(screen.getByTestId('rule-held-by-package')).toHaveTextContent(
      tFormat('engine.studio.rules.heldDoesNotRunUnnamed', 'en', { name: 'credit_check' }),
    );
  });

  it('a customer rule the server holds is marked even when no package rule of its name is listed', () => {
    render(
      <ObjectValidationsPanel
        draft={{ fields: draft.fields, validations: [freeRule] }}
        onPatch={() => {}}
        packageRules={[]}
        heldRules={new Map([['no_negative__c', 'com.partner.ext']])}
      />,
    );
    expect(screen.getByTestId('rule-held-by-package')).toHaveTextContent('com.partner.ext');
  });

  it('a copy not yet published under a package rule’s name is refused, not marked as held: the server holds nothing unserved', () => {
    render(
      <ObjectValidationsPanel
        draft={{ fields: draft.fields, validations: [copy] }}
        onPatch={() => {}}
        packageRules={[packageRule]}
        heldRules={new Map()}
      />,
    );
    expect(screen.queryByTestId('rule-held-by-package')).toBeNull();
    expect(screen.getByTestId('rule-name-taken-by-package')).toHaveTextContent('credit_check');
  });
});

describe('the rule card names its type in the reader’s language (objectstack#39710)', () => {
  const zhDraft = {
    ...draft,
    validations: [
      ...draft.validations,
      { type: 'not_a_rule_type', name: 'odd_one', message: '未知类型' },
    ],
  };

  it('a zh reader reads the Type picker’s name on the badge, never the stored `script`', async () => {
    await loadStudioCatalogue('zh');
    render(
      <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }}>
        <ObjectValidationsPanel draft={zhDraft} onPatch={() => {}} />
      </I18nProvider>,
    );
    const badges = screen.getAllByTestId('rule-type-badge');
    // The script rule's badge is the head of its picker row, 「条件——条件为真时拒绝保存」.
    expect(badges[0].textContent).toBe('条件');
    expect(badges[0].getAttribute('title')).toBe('script');
    expect(screen.queryByText('script')).toBeNull();
  });

  it('CONTROL: a type the picker does not offer keeps its stored value', () => {
    render(<ObjectValidationsPanel draft={zhDraft} onPatch={() => {}} />);
    expect(screen.getAllByTestId('rule-type-badge')[2].textContent).toBe('not_a_rule_type');
  });
});
