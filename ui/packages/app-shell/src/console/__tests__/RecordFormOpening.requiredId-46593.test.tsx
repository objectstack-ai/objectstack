// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46593: a New form asks for the key of an external record that
 * needs one, so the sign that the form is on its way counts that field too and
 * has the form's width from the start.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it } from 'vitest';
import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import '@objectstack/formula/eval-permissions'; // paid while the file loads, not inside a case
import { RecordFormOpening } from '../RecordFormOpening';

afterEach(cleanup);

const ORDERS = {
  name: 'erp_orders',
  external: { remoteName: 'orders' },
  fields: {
    id: { type: 'text', label: 'Order No', required: true },
    ...Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((name) => [name, { type: 'text', label: name }])),
  },
};

describe('RecordFormOpening', () => {
  it.each([['create', 'sm:max-w-5xl'], ['edit', 'sm:max-w-2xl']] as const)('six fields and a required key, on %s: %s', async (flow, width) => {
    render(<RecordFormOpening objectDef={ORDERS} flow={flow} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId('record-form-opening').className).toContain(width));
  });
});
