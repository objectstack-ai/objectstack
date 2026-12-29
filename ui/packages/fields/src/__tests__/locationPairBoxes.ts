/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { fireEvent, screen, within } from '@testing-library/react';

const scope = (root?: HTMLElement) => (root ? within(root) : screen);

/**
 * `LocationField` draws two boxes since objectstack#40010, latitude then
 * longitude. A pair typed or pasted into either box fills both, so the tests
 * written against the one pair box type into the latitude box and read the
 * pair back from both.
 */
export function latitudeBox(root?: HTMLElement): HTMLInputElement {
  return scope(root).getByTestId('location-latitude') as HTMLInputElement;
}

export function longitudeBox(root?: HTMLElement): HTMLInputElement {
  return scope(root).getByTestId('location-longitude') as HTMLInputElement;
}

/** The two boxes read back as the pair text `"LAT, LNG"`; `''` when both are empty. */
export function pairText(root?: HTMLElement): string {
  const lat = latitudeBox(root).value;
  const lng = longitudeBox(root).value;
  return lat || lng ? `${lat}, ${lng}` : '';
}

/**
 * Empties the pair the way a person does with two boxes: the latitude box
 * gets `latitudeText` (blank by default), then the longitude box is emptied.
 */
export function clearPair(latitudeText = '', root?: HTMLElement): void {
  fireEvent.change(latitudeBox(root), { target: { value: latitudeText } });
  fireEvent.change(longitudeBox(root), { target: { value: '' } });
}
