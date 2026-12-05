// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup's object canvas (`ObjectFormCanvas` -> `FieldStub`) must draw a
 * two-state field with the control the record form draws. The form's
 * `BooleanField` asks `resolveBooleanControl`: `boolean` is a checkbox,
 * `toggle` a switch, and a boolean `widget` on the field overrides either.
 * The stub used to draw a switch for both types, so an admin previewing an
 * object saw a switch where users get a checkbox.
 *
 * Asserted by ARIA role, the element the form's Radix controls render
 * (`role="checkbox"` / `role="switch"`), so the pin reads what a user sees.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import { FieldStub } from './FieldStub';
import { ObjectFormCanvas } from './ObjectFormCanvas';

// The canvas's AI affordances read the shared AI-surface signal; stub it so
// the canvas mounts without a discovery data source (as ObjectFormCanvas.test).
vi.mock('../../../hooks/useAiSurface', () => ({
  useAiSurfaceEnabled: vi.fn(() => ({ enabled: false, isLoading: false, buildServed: true })),
}));

afterEach(cleanup);

function drawn(): 'checkbox' | 'switch' | 'none' {
  const checkbox = screen.queryAllByRole('checkbox').length;
  const sw = screen.queryAllByRole('switch').length;
  if (checkbox === 1 && sw === 0) return 'checkbox';
  if (sw === 1 && checkbox === 0) return 'switch';
  return 'none';
}

describe('FieldStub draws a two-state field the way the record form does', () => {
  it('a boolean field stub renders a checkbox', () => {
    render(<FieldStub type="boolean" />);
    expect(drawn()).toBe('checkbox');
  });

  it('a toggle field stub renders a switch', () => {
    render(<FieldStub type="toggle" />);
    expect(drawn()).toBe('switch');
  });

  it('a boolean field configured for a switch renders a switch', () => {
    render(<FieldStub type="boolean" widget="switch" />);
    expect(drawn()).toBe('switch');
  });

  it('a toggle field configured for a checkbox renders a checkbox', () => {
    render(<FieldStub type="toggle" widget="checkbox" />);
    expect(drawn()).toBe('checkbox');
  });

  it('a widget that is not a boolean face leaves the type default in place', () => {
    render(<FieldStub type="boolean" widget="recipient-picker" />);
    expect(drawn()).toBe('checkbox');
  });
});

describe('ObjectFormCanvas hands the field widget to its stub', () => {
  it('a boolean field with a switch widget draws a switch on the object canvas', () => {
    const draft = {
      name: 'account',
      fields: {
        opted_in: { type: 'boolean', label: 'Opted in', widget: 'switch' },
        active: { type: 'boolean', label: 'Active' },
      },
    };
    const { container } = render(<ObjectFormCanvas objectName="account" draft={draft} onPatch={vi.fn()} />);
    const stubs = Array.from(container.querySelectorAll('[data-boolean-control]')) as HTMLElement[];
    expect(stubs.map((el) => el.getAttribute('data-boolean-control'))).toEqual(['switch', 'checkbox']);
    expect(within(stubs[0]).queryAllByRole('switch')).toHaveLength(1);
    expect(within(stubs[1]).queryAllByRole('checkbox')).toHaveLength(1);
  });
});
