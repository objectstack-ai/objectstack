/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44527 — a slider that declares no `step` moves finely enough for
 * its window.
 *
 * It moved by 1, so the AI page's Temperature (0 to 2) could only be set to 0,
 * 1 or 2. The row declares no `step` on purpose: the save door enforces a
 * declared one, and 0.15 is a legal temperature.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SettingsField, sliderMovement } from '../SettingsField';
import type { Specifier } from '../types';

afterEach(cleanup);

/** What one arrow key makes of `value` on a slider of this window. */
function afterArrow(key: 'ArrowRight' | 'ArrowLeft', value: number | undefined, window: Partial<Specifier>) {
  const onChange = vi.fn();
  const spec = { type: 'slider', key: 'temperature', label: 'Temperature', ...window } as Specifier;
  render(<SettingsField spec={spec} value={value} onChange={onChange} />);
  fireEvent.keyDown(screen.getByRole('slider'), { key });
  expect(onChange).toHaveBeenCalledTimes(1);
  return onChange.mock.calls[0]![0];
}

describe('a slider with no declared step (objectstack#44527)', () => {
  it.each([
    [0.2, 'ArrowRight', 0.3],
    [0.2, 'ArrowLeft', 0.1],
    [0.7, 'ArrowRight', 0.8],
    [1.9, 'ArrowRight', 2],
  ] as const)('0 to 2: %d and %s make %d', (from, key, to) => {
    expect(afterArrow(key, from, { min: 0, max: 2 })).toBe(to);
  });

  it('a window of whole numbers still moves by 1', () => {
    expect(afterArrow('ArrowRight', 40, { min: 0, max: 100 })).toBe(41);
    cleanup();
    // The window a row that declares none is drawn with.
    expect(afterArrow('ArrowRight', 40, {})).toBe(41);
  });

  it('CONTROL: a declared step wins', () => {
    expect(afterArrow('ArrowRight', 0.5, { min: 0, max: 2, step: 0.5 })).toBe(1);
  });
});

describe('sliderMovement', () => {
  it.each([
    [0, 2, 0.1],
    [0, 1, 0.1],
    [0, 0.5, 0.1],
    [0, 0.1, 0.01],
    [-1, 1, 0.1],
    [0, 5, 1],
    [1, 10, 1],
    [0, 100, 1],
    // No window to divide.
    [3, 3, 1],
    [3, 1, 1],
  ])('%d to %d moves by %d', (min, max, movement) => {
    expect(sliderMovement(min, max)).toBe(movement);
  });
});
