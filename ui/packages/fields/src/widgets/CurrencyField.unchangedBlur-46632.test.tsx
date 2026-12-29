/**
 * A money box the person only passed through says nothing (objectstack#46632).
 * It used to hand its value back on every blur, and inline edit saved a field
 * nobody had changed.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { CurrencyField } from './CurrencyField';

function box(value: number | null, props: Record<string, unknown> = {}) {
  const onChange = vi.fn();
  function Host() {
    const [held, setHeld] = React.useState<any>(value);
    return <CurrencyField field={{ name: 'amount', type: 'currency', currency: 'USD' } as any} value={held} readonly={false} {...props}
      onChange={(next: any) => { onChange(next); setHeld(next); }} />;
  }
  render(<Host />);
  return { input: screen.getByRole('spinbutton'), onChange };
}

describe.each([['in a form', {}], ['in a list cell', { inCell: true }]])('CurrencyField %s', (_where, props) => {
  it.each([[1200], [12.5], [1.234], [null]])('says nothing when %s is left as it was', (value) => {
    const { input, onChange } = box(value, props);
    fireEvent.focus(input);
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('rounds what was typed, once', () => {
    const { input, onChange } = box(1200, props);
    fireEvent.change(input, { target: { value: '3.456' } });
    fireEvent.blur(input);
    expect(onChange.mock.calls).toEqual([[3.456], [3.46]]);
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('hands over a typed amount once when there is nothing to round', () => {
    const { input, onChange } = box(1200, props);
    fireEvent.change(input, { target: { value: '15.5' } });
    fireEvent.blur(input);
    expect(onChange.mock.calls).toEqual([[15.5]]);
  });
});
