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

import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { FieldStub } from './FieldStub';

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
