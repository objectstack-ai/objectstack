/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The location schema loads on first need (objectstack#40029): what the box and
 * the stored-value rule do with a value that arrives BEFORE the load lands.
 *
 * Each test takes a fresh module graph and holds the schema module behind a
 * gate, so "not loaded yet" is a state the test controls rather than a race.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, fireEvent, cleanup, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as actualSchemas from '../specDataValueSchemas';
import { latitudeBox } from './locationPairBoxes';

const field = { name: 'site', label: 'Site', type: 'location' } as any;

/** A fresh graph whose schema module resolves only when `open()` is called. */
function gatedSchemas() {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => { open = resolve; });
  vi.resetModules();
  vi.doMock('../specDataValueSchemas', async () => {
    await gate;
    return actualSchemas;
  });
  return { open };
}

afterEach(() => {
  cleanup();
  vi.doUnmock('../specDataValueSchemas');
  vi.resetModules();
});

/** Let the gated import and the `.then` after it settle. */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); });
}

describe('LocationField before its schema has loaded (objectstack#40029)', () => {
  it('judges a typed pair when the load lands, and emits it then', async () => {
    const { open } = gatedSchemas();
    const { LocationField } = await import('../widgets/LocationField');
    const onChange = vi.fn();
    render(<LocationField field={field} value={null} onChange={onChange} />);
    fireEvent.change(latitudeBox(), { target: { value: '30.27, 120.15' } });
    // Not judged yet, so not emitted yet: an unjudged pair never reaches the form.
    expect(onChange).not.toHaveBeenCalled();
    open();
    await settle();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ lat: 30.27, lng: 120.15 });
  });

  it('refuses an out-of-range pair when the load lands, with the spec\'s complaint', async () => {
    const { open } = gatedSchemas();
    const { LocationField } = await import('../widgets/LocationField');
    const onChange = vi.fn();
    const onInvalid = vi.fn();
    render(<LocationField field={field} value={null} onChange={onChange} onInvalidInputChange={onInvalid} />);
    fireEvent.change(latitudeBox(), { target: { value: '91, 0' } });
    open();
    await settle();
    expect(onChange).not.toHaveBeenCalled();
    expect(onInvalid).toHaveBeenLastCalledWith(expect.stringContaining('lat'));
  });

  it('drops the verdict of an edit a later edit has replaced', async () => {
    const { open } = gatedSchemas();
    const { LocationField } = await import('../widgets/LocationField');
    const onChange = vi.fn();
    const onInvalid = vi.fn();
    render(<LocationField field={field} value={null} onChange={onChange} onInvalidInputChange={onInvalid} />);
    fireEvent.change(latitudeBox(), { target: { value: '91, 0' } });
    fireEvent.change(latitudeBox(), { target: { value: '30, 120' } });
    open();
    await settle();
    // Only the latest edit is judged: the refused 91 never announces, and the
    // accepted pair is emitted once.
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ lat: 30, lng: 120 });
    expect(onInvalid.mock.calls.filter(([m]) => m != null && !/still loading/.test(m))).toEqual([]);
    expect(onInvalid).toHaveBeenLastCalledWith(null);
  });

  it('holds the form as invalid while a typed pair waits to be judged, so no submit passes it', async () => {
    const { open } = gatedSchemas();
    const { LocationField } = await import('../widgets/LocationField');
    const onChange = vi.fn();
    const onInvalid = vi.fn();
    render(<LocationField field={field} value={{ lat: 10, lng: 20 }} onChange={onChange} onInvalidInputChange={onInvalid} />);
    fireEvent.change(latitudeBox(), { target: { value: '30, 120' } });
    await settle();
    // Waiting: the host holds an invalid-input verdict, which refuses submit
    // the way a refused pair does, and the stored value has not moved.
    expect(onInvalid).toHaveBeenLastCalledWith(expect.stringMatching(/still loading/));
    expect(onChange).not.toHaveBeenCalled();
    open();
    await settle();
    // Judged: the verdict is withdrawn and the pair is emitted.
    expect(onInvalid).toHaveBeenLastCalledWith(null);
    expect(onChange).toHaveBeenCalledWith({ lat: 30, lng: 120 });
  });
});

describe('the location stored-value rule before its schema has loaded (objectstack#40029)', () => {
  it('answers asynchronously with the same verdict, then synchronously once loaded', async () => {
    const { open } = gatedSchemas();
    const { buildValidationRules } = await import('../index');
    const rule = buildValidationRules(field).validate.location as (v: unknown) => unknown;
    const early = rule({ lat: 91, lng: 0 });
    expect(early).toBeInstanceOf(Promise);
    open();
    await expect(early).resolves.toMatch(/^Invalid location: lat/);
    // Loaded now: the same rule answers on the spot, as it did with a static import.
    expect(rule({ lat: 91, lng: 0 })).toMatch(/^Invalid location: lat/);
    expect(rule({ lat: 30, lng: 120 })).toBe(true);
    // Absence is `required`'s business, judged without the schema.
    expect(rule(null)).toBe(true);
  });

  it('refuses the value when the schema cannot load, and tries again next time', async () => {
    vi.resetModules();
    let fail = true;
    vi.doMock('../specDataValueSchemas', async () => {
      if (fail) throw new Error('chunk load failed');
      return actualSchemas;
    });
    const { buildValidationRules } = await import('../index');
    const rule = buildValidationRules(field).validate.location as (v: unknown) => unknown;
    await expect(rule({ lat: 30, lng: 120 })).resolves.toMatch(/could not be loaded/);
    fail = false;
    await expect(rule({ lat: 30, lng: 120 })).resolves.toBe(true);
  });
});
