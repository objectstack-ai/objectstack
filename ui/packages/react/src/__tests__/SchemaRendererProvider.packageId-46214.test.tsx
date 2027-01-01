/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** The package in scope survives a nested provider, unless that one names its own or says there is none. */
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import React from 'react';
import { SchemaRendererProvider, useSchemaContext } from '../context/SchemaRendererContext';

function Show() {
  return <output>{String(useSchemaContext().packageId)}</output>;
}

describe('SchemaRendererProvider packageId', () => {
  it.each([
    ['inherits when left out', undefined, 'com.example.outer'],
    ['takes its own', 'com.example.inner', 'com.example.inner'],
    ['names none when told `null`', null, 'null'],
  ])('%s', (_label, inner, shown) => {
    const { container } = render(
      <SchemaRendererProvider dataSource={null} packageId="com.example.outer">
        <SchemaRendererProvider dataSource={null} packageId={inner}>
          <Show />
        </SchemaRendererProvider>
      </SchemaRendererProvider>,
    );
    expect(container.textContent).toBe(shown);
  });
});
