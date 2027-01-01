// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A new rule is named from its display name, and from its message only while it
 * has none; the empty message box shows an example of the rule's own type.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@objectstack/lint';
import '@object-ui/core';
// The source loads these on demand; the first load is paid here, outside any test's clock.
import '@objectstack/formula/formula-return';
import { ObjectValidationsPanel } from './ObjectValidationsPanel';
import { t } from '../metadata-admin/i18n';

afterEach(() => cleanup());

function Harness() {
  const [draft, setDraft] = React.useState<Record<string, unknown>>({
    name: 'invoice',
    fields: { phone: { type: 'text', label: 'Phone' } },
    validations: [{ type: 'script', name: 'kept', message: 'Kept', condition: 'false', severity: 'error' }],
  });
  return <ObjectValidationsPanel draft={draft} onPatch={(p) => setDraft((d) => ({ ...d, ...p }))} />;
}

const box = (name: RegExp) => screen.getByRole('textbox', { name }) as HTMLInputElement;
const type = (name: RegExp, value: string) => fireEvent.change(box(name), { target: { value } });

function addRule(labelKey: string) {
  render(<Harness />);
  fireEvent.click(screen.getByText('New'));
  fireEvent.click(screen.getByRole('button', { name: 'Advanced' }));
  fireEvent.click(screen.getByRole('button', { name: t(labelKey, 'en') }));
}

describe('a new validation rule (objectstack#47371)', () => {
  it('is named from its display name, whichever of the two is typed first', () => {
    addRule('engine.studio.rules.typeFormat');
    type(/Label \(optional\)/, 'Phone format');
    expect(box(/API name/).value).toBe('phone_format');
    type(/Error message/, 'Enter 11 digits that start with 1');
    expect(box(/API name/).value).toBe('phone_format');
  });

  it('gives up a name read off the message when a display name is typed, and takes it back without one', () => {
    addRule('engine.studio.rules.typeFormat');
    type(/Error message/, 'Enter 11 digits');
    expect(box(/API name/).value).toBe('enter_11_digits');
    type(/Label \(optional\)/, 'Phone format');
    expect(box(/API name/).value).toBe('phone_format');
    type(/Label \(optional\)/, '');
    expect(box(/API name/).value).toBe('enter_11_digits');
  });

  it.each([
    ['engine.studio.rules.typeFormat', 'engine.studio.rules.messageExample.format'],
    ['engine.studio.rules.typeScript', 'engine.studio.rules.messagePlaceholder'],
  ])('%s shows its own example message', (typeKey, exampleKey) => {
    addRule(typeKey);
    expect(box(/Error message/).placeholder).toBe(t(exampleKey, 'en'));
  });
});
