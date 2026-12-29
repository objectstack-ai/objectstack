/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Placeholder emails are never shown, for any account (ruling 7828495574).
 *
 * plugin-auth stores `u-<token>@placeholder.invalid` for a user with no real
 * address: a phone-only person, or an AI service account. The rule is one
 * generic test on the reserved domain (`placeholder-email.ts` in
 * `@object-ui/components`), applied by the email faces of this package: the
 * read cell (lists, the record page, its highlights), the form widget
 * (read-only and editable), and the display-name fallback. Each face is pinned on a placeholder AND on a real address, so a
 * face that drew nothing at all would fail the control.
 */

import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { getCellRenderer, resolveCellRendererType, pickRecordDisplayName, EmailField } from '../index';
import { isPlaceholderEmail, PLACEHOLDER_EMAIL_DOMAIN } from '@object-ui/components';

afterEach(() => cleanup());

const PLACEHOLDER = 'u-abcdefghijklmnopqrst@placeholder.invalid';
const REAL = 'ada@example.com';

const emptyAffordance = (root: HTMLElement) => root.querySelector('[data-slot="empty-value"]');

function renderEmailCell(value: unknown) {
  const Renderer = getCellRenderer(resolveCellRendererType({ type: 'email' }) || 'email');
  return render(<Renderer value={value as any} field={{ type: 'email', name: 'email' } as any} />);
}

describe('isPlaceholderEmail — keyed on the reserved domain alone', () => {
  it('takes an address on the placeholder domain, in any case and with surrounding space', () => {
    expect(PLACEHOLDER_EMAIL_DOMAIN).toBe('placeholder.invalid');
    expect(isPlaceholderEmail(PLACEHOLDER)).toBe(true);
    expect(isPlaceholderEmail('U-ABC@Placeholder.Invalid')).toBe(true);
    expect(isPlaceholderEmail(`  ${PLACEHOLDER} `)).toBe(true);
  });

  it('refuses a real address, a lookalike domain, and a non-string', () => {
    expect(isPlaceholderEmail(REAL)).toBe(false);
    expect(isPlaceholderEmail('u-abc@placeholder.invalid.example.com')).toBe(false);
    expect(isPlaceholderEmail('u-abc@notplaceholder.invalid')).toBe(false);
    expect(isPlaceholderEmail('placeholder.invalid')).toBe(false);
    expect(isPlaceholderEmail(undefined)).toBe(false);
    expect(isPlaceholderEmail(null)).toBe(false);
    expect(isPlaceholderEmail(['u-abc@placeholder.invalid'])).toBe(false);
  });
});

describe('the email read cell draws no placeholder address', () => {
  it('a placeholder address draws the empty-value affordance: no text, no mailto link, no copy button', () => {
    const { container } = renderEmailCell(PLACEHOLDER);
    expect(container.textContent ?? '', 'the placeholder address must not be drawn').not.toContain('placeholder.invalid');
    expect(container.querySelector('a[href^="mailto:"]'), 'no mailto link to a placeholder').toBeNull();
    expect(container.querySelector('[data-cell-copy]'), 'no copy button for a placeholder').toBeNull();
    expect(emptyAffordance(container)).not.toBeNull();
  });

  it('the same in upper case', () => {
    const { container } = renderEmailCell('U-ABC@PLACEHOLDER.INVALID');
    expect(container.textContent ?? '').not.toMatch(/placeholder\.invalid/i);
    expect(emptyAffordance(container)).not.toBeNull();
  });

  it('CONTROL — a real address still draws as a mailto link', () => {
    const { container } = renderEmailCell(REAL);
    const link = container.querySelector('a[href^="mailto:"]');
    expect(link).not.toBeNull();
    expect(link?.getAttribute('href')).toBe(`mailto:${REAL}`);
    expect(link?.textContent).toBe(REAL);
    expect(emptyAffordance(container)).toBeNull();
  });
});

describe('the email form widget never shows a placeholder, and never loses it', () => {
  it('read-only: a placeholder draws the empty-value affordance, no link', () => {
    const { container } = render(
      <EmailField value={PLACEHOLDER} onChange={vi.fn()} field={{ name: 'email', type: 'email' } as any} readonly />,
    );
    expect(container.textContent ?? '').not.toContain('placeholder.invalid');
    expect(container.querySelector('a[href^="mailto:"]')).toBeNull();
    expect(emptyAffordance(container)).not.toBeNull();
  });

  it('CONTROL — read-only: a real address still links', () => {
    const { container } = render(
      <EmailField value={REAL} onChange={vi.fn()} field={{ name: 'email', type: 'email' } as any} readonly />,
    );
    expect(container.querySelector('a[href^="mailto:"]')?.textContent).toBe(REAL);
  });

  it('editable: the box draws empty and writes nothing until the user types', () => {
    const onChange = vi.fn();
    const { container } = render(
      <EmailField value={PLACEHOLDER} onChange={onChange} field={{ name: 'email', type: 'email' } as any} />,
    );
    const input = container.querySelector('input[type="email"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.value, 'the placeholder address must not be shown in the box').toBe('');
    // Nothing was written: a form that leaves the field alone saves the value it loaded.
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: REAL } });
    expect(onChange).toHaveBeenCalledWith(REAL);
  });

  it('in a list cell editor: the box draws empty and writes nothing until the user types', () => {
    const onChange = vi.fn();
    const { container } = render(
      <EmailField value={PLACEHOLDER} onChange={onChange} field={{ name: 'email', type: 'email' } as any} inCell />,
    );
    const input = container.querySelector('input[type="email"]') as HTMLInputElement;
    expect(input.value).toBe('');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('CONTROL — editable: a real address is in the box', () => {
    const { container } = render(
      <EmailField value={REAL} onChange={vi.fn()} field={{ name: 'email', type: 'email' } as any} />,
    );
    expect((container.querySelector('input[type="email"]') as HTMLInputElement).value).toBe(REAL);
  });
});

describe('pickRecordDisplayName does not fall back to a placeholder address', () => {
  it('skips a placeholder email like an absent one', () => {
    expect(pickRecordDisplayName({ id: 'usr_1', email: PLACEHOLDER })).toBeUndefined();
    expect(pickRecordDisplayName({ name: 'Invoice Bot', email: PLACEHOLDER })).toBe('Invoice Bot');
  });

  it('CONTROL — a real email is still the last-resort name', () => {
    expect(pickRecordDisplayName({ id: 'usr_1', email: REAL })).toBe(REAL);
  });
});
