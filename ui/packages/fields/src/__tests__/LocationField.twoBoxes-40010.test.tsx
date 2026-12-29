/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40010 — the location editor is two boxes, latitude and
 * longitude. A pair typed or pasted into either fills both; the range
 * refusal and its sentence stay; "Use my location" shows only where the
 * browser can locate.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { loadSpecDataValueSchemas } from '../loadSpecDataValueSchemas';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { LocationField } from '../widgets/LocationField';
import { latitudeBox, longitudeBox } from './locationPairBoxes';

// The widget judges a typed pair with the spec's location schema, which loads on
// first need (#40029); load it before any test, as a page that has been open a
// moment has.
beforeAll(() => loadSpecDataValueSchemas());

const field = { name: 'site', label: 'Site', type: 'location' } as any;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LocationField draws two boxes (objectstack#40010)', () => {
  it('labels a latitude and a longitude box, decimal keyboards, w-32 each', () => {
    render(<LocationField field={field} value={{ lat: 30.2741, lng: 120.1551 }} onChange={vi.fn()} />);
    expect(screen.getByLabelText('latitude')).toBe(latitudeBox());
    expect(screen.getByLabelText('longitude')).toBe(longitudeBox());
    for (const box of [latitudeBox(), longitudeBox()]) {
      expect(box).toHaveAttribute('inputmode', 'decimal');
      expect(box).toHaveClass('w-32');
    }
    expect(latitudeBox()).toHaveValue('30.2741');
    expect(longitudeBox()).toHaveValue('120.1551');
  });

  it.each([
    ['latitude', latitudeBox],
    ['longitude', longitudeBox],
  ])('splits "31.23, 121.47" pasted into the %s box into both', (_name, box) => {
    const onChange = vi.fn();
    render(<LocationField field={field} value={null} onChange={onChange} />);
    fireEvent.change(box(), { target: { value: '31.23, 121.47' } });
    expect(latitudeBox()).toHaveValue('31.23');
    expect(longitudeBox()).toHaveValue('121.47');
    expect(onChange).toHaveBeenLastCalledWith({ lat: 31.23, lng: 121.47 });
  });

  it('writes when each half is typed into its own box', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<LocationField field={field} value={null} onChange={onChange} />);
    await user.type(latitudeBox(), '31.23');
    await user.type(longitudeBox(), '121.47');
    expect(onChange).toHaveBeenLastCalledWith({ lat: 31.23, lng: 121.47 });
  });

  it('moves on to the longitude when a comma is typed after the latitude', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<LocationField field={field} value={null} onChange={onChange} />);
    await user.type(latitudeBox(), '31.23, 121.47');
    expect(longitudeBox()).toHaveFocus();
    expect(latitudeBox()).toHaveValue('31.23');
    expect(longitudeBox()).toHaveValue('121.47');
    expect(onChange).toHaveBeenLastCalledWith({ lat: 31.23, lng: 121.47 });
  });

  it('refuses latitude 95 with the existing message, under the pair, and writes nothing', () => {
    const onChange = vi.fn();
    const { container } = render(<LocationField field={field} value={{ lat: 10, lng: 20 }} onChange={onChange} />);
    fireEvent.change(latitudeBox(), { target: { value: '95' } });
    expect(onChange).not.toHaveBeenCalled();
    expect(latitudeBox()).toHaveValue('95');
    expect(latitudeBox()).toHaveAttribute('aria-invalid', 'true');
    expect(longitudeBox()).toHaveAttribute('aria-invalid', 'true');
    const notice = container.querySelector('p');
    expect(notice?.textContent).toMatch(/^Not saved: lat: /);
  });

  it('keeps the emitted shape: lat and lng, optional keys carried', () => {
    const onChange = vi.fn();
    render(<LocationField field={field} value={{ lat: 10, lng: 20, altitude: 5 }} onChange={onChange} />);
    fireEvent.change(longitudeBox(), { target: { value: '21' } });
    expect(onChange).toHaveBeenLastCalledWith({ lat: 10, lng: 21, altitude: 5 });
  });
});

describe('"Use my location" (objectstack#40010)', () => {
  it('is hidden where the browser cannot locate', () => {
    vi.stubGlobal('navigator', { ...navigator, geolocation: undefined });
    render(<LocationField field={field} value={null} onChange={vi.fn()} />);
    expect(screen.queryByTestId('location-use-my-location')).toBeNull();
  });

  it('fills both boxes from the device position, through the same check', () => {
    const getCurrentPosition = vi.fn((ok: PositionCallback) =>
      ok({ coords: { latitude: 31.23, longitude: 121.47 } } as GeolocationPosition),
    );
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition } });
    const onChange = vi.fn();
    render(<LocationField field={field} value={null} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(latitudeBox()).toHaveValue('31.23');
    expect(longitudeBox()).toHaveValue('121.47');
    expect(onChange).toHaveBeenLastCalledWith({ lat: 31.23, lng: 121.47 });
  });
});
