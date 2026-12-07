/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39988 — a field's read face and its in-place editor show the
 * same thing. The record page and the list grid read a value through the same
 * cell renderer (`getCellRenderer`), so each case below renders through the
 * registry, the way both hosts resolve a read-mode value.
 */

import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { getCellRenderer, resolveCellRendererType } from '../index';
import { BooleanField } from '../widgets/BooleanField';
import { TagsField } from '../widgets/TagsField';

afterEach(() => cleanup());

function renderCell(type: string, value: unknown, field: Record<string, unknown> = {}) {
  const Renderer = getCellRenderer(resolveCellRendererType({ type }) || type);
  return render(<Renderer value={value} field={{ type, ...field } as never} />);
}

describe('objectstack#39988 — a toggle reads as the switch its form draws', () => {
  it('`toggle` draws a switch, checked for true, named by the field', () => {
    renderCell('toggle', true, { name: 'f_toggle', label: 'Toggle' });
    expect(screen.getByRole('switch', { name: 'Toggle' })).toBeChecked();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('`toggle` holding false draws an unchecked switch', () => {
    renderCell('toggle', false, { name: 'f_toggle', label: 'Toggle' });
    expect(screen.getByRole('switch', { name: 'Toggle' })).not.toBeChecked();
  });

  it('the read face and the form control are the same control for both types', () => {
    for (const [type, role] of [['toggle', 'switch'], ['boolean', 'checkbox']] as const) {
      const field = { name: `f_${type}`, label: type, type };
      const read = renderCell(type, true, field);
      const readRole = read.container.querySelector('[role="switch"], [role="checkbox"]')?.getAttribute('role');
      cleanup();
      const edit = render(<BooleanField field={field as never} value onChange={() => {}} />);
      const editRole = edit.container.querySelector('[role="switch"], [role="checkbox"]')?.getAttribute('role');
      cleanup();
      expect(readRole, `${type}: read face`).toBe(role);
      expect(editRole, `${type}: form control`).toBe(role);
    }
  });

  it('an explicit boolean `widget` decides the read face as it decides the form (one map)', () => {
    renderCell('boolean', true, { name: 'f_boolean', label: 'Boolean', widget: 'switch' });
    expect(screen.getByRole('switch', { name: 'Boolean' })).toBeChecked();
  });

  it('CONTROL — `boolean` keeps the checkbox', () => {
    renderCell('boolean', true, { name: 'f_boolean', label: 'Boolean' });
    expect(screen.getByRole('checkbox', { name: 'Boolean' })).toBeChecked();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('CONTROL — a non-boolean toggle value draws "No value" and no control', () => {
    const { container } = renderCell('toggle', 'true', { name: 'f_toggle', label: 'Toggle' });
    expect(screen.queryByRole('switch')).toBeNull();
    expect(container.querySelector('[data-slot="empty-value"]')).not.toBeNull();
  });
});

describe('objectstack#39988 — a tag reads as it is stored, the text its editor lists', () => {
  const TAGS = { name: 'f_tags', label: 'Tags', type: 'tags' };

  it('the read face draws `alpha`, `beta` — not humanized to `Alpha`, `Beta`', () => {
    renderCell('tags', ['alpha', 'beta'], TAGS);
    expect(screen.getByText('alpha')).toBeInTheDocument();
    expect(screen.getByText('beta')).toBeInTheDocument();
    expect(screen.queryByText('Alpha')).toBeNull();
  });

  it('the read face and the in-cell editor list show the same words', () => {
    const value = ['alpha', 'in_progress', 'Mixed Case'];
    const read = renderCell('tags', value, TAGS);
    const readWords = Array.from(read.container.querySelectorAll('[data-select-badge]')).map((b) => b.textContent);
    cleanup();
    render(<TagsField field={TAGS as never} value={value} onChange={() => {}} inCell />);
    const editWords = screen.getAllByRole('option').map((o) => o.textContent?.trim());
    expect(readWords).toEqual(value);
    for (const word of value) expect(editWords).toContain(word);
  });

  it('a tag naming a declared option still reads as the option label', () => {
    renderCell('tags', ['vip'], { ...TAGS, options: [{ value: 'vip', label: 'VIP customer' }] });
    expect(screen.getByText('VIP customer')).toBeInTheDocument();
  });

  it('CONTROL — a `multiselect` code with no option keeps its humanized words', () => {
    renderCell('multiselect', ['in_progress'], { name: 'f_ms', type: 'multiselect' });
    expect(screen.getByText('In Progress')).toBeInTheDocument();
  });
});
