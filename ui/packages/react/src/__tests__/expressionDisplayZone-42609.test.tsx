/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42609 — an evaluated expression follows the display zone.
 *
 * `DATEFORMAT` prints an instant in the display zone, and a console learns
 * that zone after it has started to draw. An evaluation kept from before then
 * would name the moment by another clock than the `datetime` cell beside it.
 * A node that names no `DATEFORMAT` takes no part: it is neither rendered again
 * nor handed a new schema, on which data blocks would load a second time.
 */

import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { ComponentRegistry, setDisplayTimeZone } from '@object-ui/core';
import { SchemaRenderer } from '../SchemaRenderer';
import { PredicateScopeProvider, useCondition, useExpression } from '../hooks/useExpression';

ComponentRegistry.register('probe-42609', ({ schema }: { schema: { content?: string } }) => <p>{schema.content}</p>);

const drawn: unknown[] = [];
ComponentRegistry.register('probe-42609-box', ({ schema }: { schema: { children?: never[] } }) => {
  drawn.push(schema);
  return <>{schema.children?.map((child, i) => <SchemaRenderer key={i} schema={child} />)}</>;
});

const SCOPE = { at: '2026-12-21T21:04:00Z' };
const NODE = { type: 'probe-42609', content: "${DATEFORMAT(at, 'DD HH:mm')}" } as never;

function Hook() {
  return <i>{String(useExpression("${DATEFORMAT(at, 'DD HH:mm')}", SCOPE))}</i>;
}

function Gate() {
  return <b>{useCondition("${DATEFORMAT(at, 'DD') == '22'}", SCOPE) ? '22 05:04' : '21 21:04'}</b>;
}

afterEach(() => {
  cleanup();
  setDisplayTimeZone(undefined);
});

describe('an expression on screen when the display zone arrives (objectstack#42609)', () => {
  it.each([
    ['a schema node', <SchemaRenderer key="n" schema={NODE} />],
    ['a node inside another', <SchemaRenderer key="c" schema={{ type: 'probe-42609-box', children: [NODE] } as never} />],
    ['useExpression', <Hook key="h" />],
    ['useCondition', <Gate key="g" />],
  ])('%s is evaluated again in it', (_name, face) => {
    const { container } = render(<PredicateScopeProvider scope={SCOPE}>{face}</PredicateScopeProvider>);
    act(() => setDisplayTimeZone('UTC'));
    expect(container.textContent).toBe('21 21:04');
    act(() => setDisplayTimeZone('Asia/Shanghai'));
    expect(container.textContent).toBe('22 05:04');
  });
  it('a tree that names no DATEFORMAT is not rendered again', () => {
    const plain = { type: 'probe-42609-box', children: [{ type: 'probe-42609-box', content: '${at}' }] } as never;
    render(<PredicateScopeProvider scope={SCOPE}><SchemaRenderer schema={plain} /></PredicateScopeProvider>);
    drawn.length = 0;
    act(() => setDisplayTimeZone('Asia/Shanghai'));
    expect(drawn).toEqual([]);
  });

  it('declaring the same zone again renders nothing', () => {
    setDisplayTimeZone('Asia/Shanghai');
    render(
      <PredicateScopeProvider scope={SCOPE}>
        <SchemaRenderer schema={{ type: 'probe-42609-box', children: [NODE] } as never} />
      </PredicateScopeProvider>,
    );
    drawn.length = 0;
    act(() => setDisplayTimeZone('Asia/Shanghai'));
    expect(drawn).toEqual([]);
    act(() => setDisplayTimeZone('UTC'));
    expect(drawn.length).toBeGreaterThan(0);
  });
});
