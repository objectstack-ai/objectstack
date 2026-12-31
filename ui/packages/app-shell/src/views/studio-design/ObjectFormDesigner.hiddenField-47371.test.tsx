// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** A hidden field's card on the layout canvas says so (objectstack#47371). */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
// The source loads these on demand; the first load is paid here, outside any test's clock.
import '@objectstack/spec/kernel';
import { ObjectFormDesigner } from './ObjectFormDesigner';

afterEach(() => cleanup());

it('marks the hidden field and no other', () => {
  render(
    <ObjectFormDesigner
      draft={{ name: 'visit', fields: { name: { type: 'text', label: 'Name' }, note: { type: 'text', label: 'Note', hidden: true } } }}
      systemFieldNames={new Set()}
      onChange={() => {}}
      onSelectField={() => {}}
      selectedField={null}
    />,
  );
  const badge = screen.getByTestId('field-hidden-badge');
  expect(badge).toHaveTextContent('Hidden');
  expect(badge.closest('.cursor-grab')).toHaveTextContent('Note');
});
