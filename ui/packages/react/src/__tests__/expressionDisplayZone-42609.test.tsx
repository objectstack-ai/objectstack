/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42609 — an evaluated expression follows the display zone.
 *
 * `DATEFORMAT` prints an instant in the display zone, and a console learns
 * that zone after it has started to draw. An evaluation kept from before then
 * would name the moment by another clock than the `datetime` cell beside it.
 */

import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { ComponentRegistry, setDisplayTimeZone } from '@object-ui/core';
import { SchemaRenderer } from '../SchemaRenderer';
import { PredicateScopeProvider, useExpression } from '../hooks/useExpression';

ComponentRegistry.register('probe-42609', ({ schema }: { schema: { content?: string } }) => <p>{schema.content}</p>);

const SCOPE = { at: '2026-12-21T21:04:00Z' };
const NODE = { type: 'probe-42609', content: "${DATEFORMAT(at, 'DD HH:mm')}" } as never;

function Hook() {
  return <i>{String(useExpression("${DATEFORMAT(at, 'DD HH:mm')}", SCOPE))}</i>;
}

afterEach(() => {
  cleanup();
  setDisplayTimeZone(undefined);
});

describe('an expression on screen when the display zone arrives (objectstack#42609)', () => {
  it.each([
    ['a schema node', <SchemaRenderer key="n" schema={NODE} />],
    ['useExpression', <Hook key="h" />],
  ])('%s is evaluated again in it', (_name, face) => {
    const { container } = render(<PredicateScopeProvider scope={SCOPE}>{face}</PredicateScopeProvider>);
    act(() => setDisplayTimeZone('UTC'));
    expect(container.textContent).toBe('21 21:04');
    act(() => setDisplayTimeZone('Asia/Shanghai'));
    expect(container.textContent).toBe('22 05:04');
  });
});
