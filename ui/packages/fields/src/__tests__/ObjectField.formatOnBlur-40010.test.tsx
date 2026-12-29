/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40010 — the JSON editor is the shared code surface: valid text
 * is written out with a two-space indent when the box is left; invalid text
 * stays as typed, with the refusal, and writes nothing.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ObjectField } from '../widgets/ObjectField';

const field = { name: 'payload', label: 'Payload', type: 'json' } as any;

function Host({ onChange }: { onChange: (v: unknown) => void }) {
  const [value, setValue] = React.useState<unknown>(null);
  return (
    <ObjectField
      field={field}
      value={value}
      onChange={(v: unknown) => {
        onChange(v);
        setValue(v);
      }}
    />
  );
}

describe('ObjectField formats on blur (objectstack#40010)', () => {
  it('turns {"a":1} into a two-space-indented block when the box is left', () => {
    const onChange = vi.fn();
    render(<Host onChange={onChange} />);
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: '{"a":1}' } });
    expect(onChange).toHaveBeenLastCalledWith({ a: 1 });
    expect(box.value).toBe('{"a":1}');
    fireEvent.blur(box);
    expect(box.value).toBe('{\n  "a": 1\n}');
    // Formatting is not an edit: the value written stays the one parsed.
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('keeps invalid text as typed, with the error, and writes nothing', () => {
    const onChange = vi.fn();
    render(<Host onChange={onChange} />);
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: '{"a":' } });
    fireEvent.blur(box);
    expect(box.value).toBe('{"a":');
    expect(onChange).not.toHaveBeenCalled();
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Invalid JSON')).toBeInTheDocument();
  });

  it('still calls the host onBlur', () => {
    const onBlur = vi.fn();
    render(<ObjectField field={field} value={{ a: 1 }} onChange={vi.fn()} onBlur={onBlur} />);
    fireEvent.blur(screen.getByRole('textbox'));
    expect(onBlur).toHaveBeenCalledTimes(1);
  });

  it('draws in the shared 13px code surface, highlighted as json', () => {
    const { container } = render(<ObjectField field={field} value={{ a: 1 }} onChange={vi.fn()} />);
    const surface = container.querySelector('[data-slot="code-surface"]');
    expect(surface).toHaveAttribute('data-language', 'json');
    expect(screen.getByRole('textbox')).toHaveClass('text-[13px]');
    expect(screen.getByRole('textbox')).not.toHaveClass('text-xs');
  });
});
