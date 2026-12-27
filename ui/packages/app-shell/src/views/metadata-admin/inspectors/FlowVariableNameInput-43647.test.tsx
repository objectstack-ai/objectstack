// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43647 — the boxes a flow names a variable in take only a name a
 * `{{ }}` hole reads.
 *
 * A blank becomes `_`, other characters do not enter, an input method is
 * filtered when its composition ends, and an unreadable name already stored is
 * shown as it is with the reason, blocking nothing. Asserted on the box itself
 * and at each place that renders it: the Variables panel, a step's variable
 * keys, a screen's field names and an assignment's keys.
 */

import '@testing-library/jest-dom/vitest';
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { t } from '../i18n';
import { FlowVariablesPanel } from '../previews/FlowVariablesPanel';
import { FlowKeyValueField } from './FlowKeyValueField';
import { FlowNodeConfigField } from './FlowNodeConfigField';
import { FlowObjectListField } from './FlowObjectListField';
import { FlowVariableNameInput, FlowVariableNameNote, isFlowVariableNameField } from './FlowVariableNameInput';

await loadStudioCatalogue('zh');
afterEach(cleanup);

const HINT = 'flow-variable-name-hint';
const ISSUE = 'flow-variable-name-issue';

function Box({ initial = '', dotted, onName, onEnter }: { initial?: string; dotted?: boolean; onName?: (name: string) => void; onEnter?: () => void }) {
  const [name, setName] = React.useState(initial);
  return (
    <>
      <FlowVariableNameInput
        aria-label="name"
        dotted={dotted}
        value={name}
        onValueChange={(v) => { setName(v); onName?.(v); }}
        onKeyDown={(e) => { if (e.key === 'Enter') onEnter?.(); }}
      />
      <FlowVariableNameNote dotted={dotted} name={name} locale="zh-CN" />
    </>
  );
}
const box = () => screen.getByRole('textbox') as HTMLInputElement;
const enter = (value: string) => fireEvent.change(box(), { target: { value } });

/** What the browser sends for text composed in an input method. */
function compose(el: HTMLInputElement, steps: string[], end = steps.at(-1)!) {
  fireEvent.compositionStart(el);
  for (const value of steps) {
    fireEvent.input(el, { target: { value }, isComposing: true });
    expect(el.value).toBe(value);
  }
  el.value = end;
  fireEvent.compositionEnd(el, { data: end });
}

describe('the name box', () => {
  it.each([
    ['a b', 'a_b'],
    ['订单 total', '_total'],
    ['TotalAmount', 'TotalAmount'],
    ['1st', 'st'],
    ['a-b.c$', 'abc'],
  ])('typing or pasting %j enters %j', (text, name) => {
    const onName = vi.fn();
    render(<Box onName={onName} />);
    enter(text);
    expect(box()).toHaveValue(name);
    expect(onName).toHaveBeenLastCalledWith(name);
    expect(screen.getByTestId(HINT)).toBeInTheDocument();
  });

  it('a character that does not enter reports no change', () => {
    const onName = vi.fn();
    render(<Box initial="ab" onName={onName} />);
    enter('ab-');
    expect(box()).toHaveValue('ab');
    expect(onName).not.toHaveBeenCalled();
  });

  it('keeps the caret where the author typed', () => {
    render(<Box initial="abcd" />);
    const el = box();
    el.focus();
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(el, 'ab -cd');
    el.setSelectionRange(4, 4);
    fireEvent.input(el);
    expect(el).toHaveValue('ab_cd');
    expect(el.selectionStart).toBe(3);
  });

  it('an input method shows its text while it composes and is filtered when it ends', () => {
    const onName = vi.fn();
    render(<Box onName={onName} />);
    compose(box(), ['j', 'jin', 'jin e', '金额']);
    expect(box()).toHaveValue('');
    expect(onName).not.toHaveBeenCalled();
    expect(screen.getByTestId(HINT)).toHaveTextContent(t('engine.flowVariableName.hint', 'zh-CN'));
  });

  it('a composition over a name keeps the name and drops what cannot enter', () => {
    render(<Box initial="total" />);
    compose(box(), ['totalj', 'totaljin'], 'total金');
    expect(box()).toHaveValue('total');
  });

  it('Enter while composing picks a candidate and commits nothing', () => {
    const onEnter = vi.fn();
    render(<Box onEnter={onEnter} />);
    fireEvent.compositionStart(box());
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onEnter).not.toHaveBeenCalled();
    fireEvent.compositionEnd(box());
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onEnter).toHaveBeenCalledTimes(1);
  });

  it.each(['金额', 'a b', 'a-b'])('a stored %j is shown as it is, marked, with the reason', (name) => {
    render(<Box initial={name} />);
    expect(box()).toHaveValue(name);
    expect(box()).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByTestId(ISSUE)).toHaveTextContent(name);
    enter(`${name}x`);
    expect(screen.queryByTestId(ISSUE)).toBeNull();
  });

  it.each(['1a', 'a.b', 'a$b', 'class', '$error', ''])('CONTROL: a stored %j, which a hole reads or which binds nothing, is not marked', (name) => {
    render(<Box initial={name} />);
    expect(box()).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByTestId(ISSUE)).toBeNull();
  });
});

describe('the name box of a step, which takes dots', () => {
  it('a dotted name typed one character at a time enters whole, and no unfinished name is reported', () => {
    const onName = vi.fn();
    render(<Box dotted onName={onName} />);
    for (let i = 1; i <= 'cfg.mode'.length; i++) {
      enter('cfg.mode'.slice(0, i));
      expect(box()).toHaveValue('cfg.mode'.slice(0, i));
      expect(screen.queryByTestId(ISSUE)).toBeNull();
    }
    expect(onName.mock.calls.map(([name]) => name)).toEqual(['c', 'cf', 'cfg', 'cfg.m', 'cfg.mo', 'cfg.mod', 'cfg.mode']);
    expect(screen.getByTestId(HINT)).toHaveTextContent(t('engine.flowVariableName.hintDotted', 'zh-CN'));
  });

  it.each([
    ['its last part', ['cfg.mod', 'cfg.', 'cfg.s', 'cfg.state'], 'cfg.state'],
    ['its first part, emptied on the way', ['c.mode', '.mode', 's.mode', 'set.mode'], 'set.mode'],
    ['a new part between two', ['cfg..mode', 'cfg.x.mode'], 'cfg.x.mode'],
  ])('a stored `cfg.mode` keeps its dot when the author rewrites %s', (_label, steps, name) => {
    const onName = vi.fn();
    render(<Box dotted initial="cfg.mode" onName={onName} />);
    for (const step of steps) {
      enter(step);
      expect(box()).toHaveValue(step);
    }
    fireEvent.blur(box());
    expect(box()).toHaveValue(name);
    expect(onName).toHaveBeenLastCalledWith(name);
  });

  it('a dot left at the end is gone once the author leaves the box', () => {
    render(<Box dotted />);
    enter('cfg.');
    expect(box()).toHaveValue('cfg.');
    fireEvent.blur(box());
    expect(box()).toHaveValue('cfg');
  });

  it.each([['cfg.a 金额', 'cfg.a_'], ['items.0.name', 'items.0.name'], ['1st.x', 'st.x']])('pasting %j enters %j', (text, name) => {
    render(<Box dotted />);
    enter(text);
    expect(box()).toHaveValue(name);
  });

  it('a composition after a dot drops what cannot enter and keeps the dot', () => {
    render(<Box dotted initial="cfg" />);
    enter('cfg.');
    compose(box(), ['cfg.m', 'cfg.mo'], 'cfg.模');
    expect(box()).toHaveValue('cfg.');
  });

  it('a stored name with a dot at the end is shown as it is, with the reason', () => {
    render(<Box dotted initial="cfg." />);
    fireEvent.focus(box());
    fireEvent.blur(box());
    expect(box()).toHaveValue('cfg.');
    expect(screen.getByTestId(ISSUE)).toHaveTextContent('cfg.');
  });

  it('CONTROL: a declared variable\'s box takes no dot', () => {
    render(<Box />);
    enter('cfg.mode');
    expect(box()).toHaveValue('cfgmode');
  });
});

describe('every place a flow names a variable renders it', () => {
  it('the Variables panel: `a b` is written as `a_b`, and leaving a stored bad name writes nothing', () => {
    const onPatch = vi.fn();
    render(<FlowVariablesPanel variables={[{ name: '金额', type: 'number' }, { name: ' b', type: 'text' }]} nodes={[]} locale="en" onPatch={onPatch} />);
    const [first, second] = screen.getAllByTestId('flow-variable-row').map((row) => within(row).getAllByRole('textbox')[0]!);
    for (const el of [first!, second!]) {
      fireEvent.focus(el);
      fireEvent.blur(el);
    }
    expect(onPatch).not.toHaveBeenCalled();
    expect(screen.getAllByTestId(ISSUE)).toHaveLength(2);
    fireEvent.change(first!, { target: { value: 'a b' } });
    fireEvent.blur(first!);
    expect(onPatch).toHaveBeenCalledWith({ variables: [{ name: 'a_b', type: 'number' }, { name: ' b', type: 'text' }] });
  });

  it('a flow holding a bad name is still edited: its other fields write as before', () => {
    const onPatch = vi.fn();
    render(<FlowVariablesPanel variables={[{ name: '金额', type: 'number' }]} nodes={[]} locale="en" onPatch={onPatch} />);
    fireEvent.click(screen.getByRole('checkbox', { name: t('engine.flowPreview.vars.input', 'en') }));
    expect(onPatch).toHaveBeenCalledWith({ variables: [{ name: '金额', type: 'number', isInput: true }] });
  });

  it.each(['outputVariable', 'errorVariable', 'iteratorVariable', 'indexVariable', 'idVariable'])('a step\'s %s', (key) => {
    expect(isFlowVariableNameField(['config', key])).toBe(true);
    const onCommit = vi.fn();
    render(
      <FlowNodeConfigField
        field={{ id: key, path: ['config', key], label: 'Name', kind: 'text' }}
        value="" onCommit={onCommit} locale="en"
      />,
    );
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'my 结果' } });
    expect(onCommit).toHaveBeenLastCalledWith('my_');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'saved.id' } });
    expect(onCommit).toHaveBeenLastCalledWith('saved.id');
    expect(screen.getByTestId(HINT)).toBeInTheDocument();
  });

  it('CONTROL: another text field takes any text', () => {
    const onCommit = vi.fn();
    render(<FlowNodeConfigField field={{ id: 'title', path: ['config', 'title'], label: 'Title', kind: 'text' }} value="" onCommit={onCommit} locale="en" />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'my 结果' } });
    expect(onCommit).toHaveBeenLastCalledWith('my 结果');
    expect(screen.queryByTestId(HINT)).toBeNull();
  });

  it('a screen\'s field name, and no other column or list', () => {
    const onCommit = vi.fn();
    const list = (type: string) => (
      <FlowObjectListField
        label="Fields" fieldId="fields" context={{ node: { id: 'n', type } } as never}
        columns={[{ key: 'name', label: 'Name', kind: 'text' }, { key: 'label', label: 'Label', kind: 'text' }]}
        value={[{ name: 'x', label: 'y' }]} onCommit={onCommit} addLabel="Add" removeLabel="Remove" emptyLabel="None"
      />
    );
    const { unmount } = render(list('screen'));
    const [name, label] = screen.getAllByRole('textbox');
    fireEvent.change(name!, { target: { value: '订单 total' } });
    fireEvent.change(label!, { target: { value: '订单 total' } });
    fireEvent.blur(label!);
    expect(onCommit).toHaveBeenLastCalledWith([{ name: '_total', label: '订单 total' }]);
    fireEvent.change(name!, { target: { value: 'order.total' } });
    fireEvent.blur(name!);
    expect(onCommit).toHaveBeenLastCalledWith([{ name: 'order.total', label: '订单 total' }]);
    expect(screen.getAllByTestId(HINT)).toHaveLength(1);
    unmount();
    render(list('approval'));
    expect(screen.queryByTestId(HINT)).toBeNull();
  });

  it('an assignment\'s keys', () => {
    const onCommit = vi.fn();
    const messages = { missingKey: 'missing', duplicateKey: 'duplicate' };
    render(
      <FlowKeyValueField
        keysNameVariables label="Set" value={{ 金额: 1 }} onCommit={onCommit} addLabel="Add" keyLabel="Key" valueLabel="Value"
        removeLabel="Remove" emptyLabel="None" unsavedMessages={messages}
      />,
    );
    const key = screen.getByPlaceholderText('Key');
    expect(key).toHaveValue('金额');
    expect(screen.getByTestId(ISSUE)).toBeInTheDocument();
    fireEvent.change(key, { target: { value: 'total amount' } });
    fireEvent.blur(key);
    expect(onCommit).toHaveBeenLastCalledWith({ total_amount: 1 });
  });

  it('an assignment\'s dotted key, edited, keeps its dot', () => {
    const onCommit = vi.fn();
    render(
      <FlowKeyValueField
        keysNameVariables label="Set" value={{ 'cfg.mode': 1 }} onCommit={onCommit} addLabel="Add" keyLabel="Key" valueLabel="Value"
        removeLabel="Remove" emptyLabel="None" unsavedMessages={{ missingKey: 'missing', duplicateKey: 'duplicate' }}
      />,
    );
    const key = screen.getByPlaceholderText('Key');
    fireEvent.change(key, { target: { value: 'cfg.model' } });
    fireEvent.blur(key);
    expect(onCommit).toHaveBeenLastCalledWith({ 'cfg.model': 1 });
  });
});
