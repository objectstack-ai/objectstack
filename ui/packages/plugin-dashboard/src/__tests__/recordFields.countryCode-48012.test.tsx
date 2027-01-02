/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48012: a country code reads as the country's name in the
 * dashboard's table cells and record drawer.
 */
import { afterEach, expect, it } from 'vitest';
import * as React from 'react';
import { cleanup, render } from '@testing-library/react';
import { buildFieldMeta, renderFieldValue } from '../recordFields';

afterEach(cleanup);

it('draws the name of a country code, and a value that is no code as stored', () => {
  const meta = buildFieldMeta({ accessorKey: 'country', label: 'Country', def: { type: 'text', valueDomain: 'iso_3166_alpha2' } });
  const text = (value: string) => {
    const { container, unmount } = render(<>{renderFieldValue(value, meta, undefined, 'en-US', {})}</>);
    const out = container.textContent;
    unmount();
    return out;
  };
  expect(text('FR')).toBe('France');
  expect(text('ZZ')).toBe('ZZ');
});
