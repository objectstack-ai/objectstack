/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40010 — a record page reads `code` and `json` through the
 * fields' own read face, the code box (`CodeSurface`), indented and in the
 * field's language, instead of the grid's one-line cells.
 */
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import * as React from 'react';
import { DetailSection } from '../DetailSection';
import type { DetailViewSection } from '@object-ui/types';

beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});
afterEach(cleanup);

const objectSchema = {
  fields: {
    snippet: { type: 'code', label: 'Snippet', language: 'sql' },
    payload: { type: 'json', label: 'Payload' },
    note: { type: 'text', label: 'Note' },
  },
};

const section = { title: 'Details', fields: [{ name: 'snippet' }, { name: 'payload' }, { name: 'note' }] } as DetailViewSection;

const rowOf = (name: string) => document.querySelector(`[data-detail-field="${name}"]`) as HTMLElement;

describe('record page code and json read faces (objectstack#40010)', () => {
  it('draws code in the code box, in its language, read-only', () => {
    render(<DetailSection section={section} data={{ snippet: 'SELECT 1\nFROM t', payload: { a: 1 }, note: 'x' }} objectSchema={objectSchema} />);
    const box = rowOf('snippet').querySelector('[data-slot="code-surface"]');
    expect(box).not.toBeNull();
    expect(box?.getAttribute('data-language')).toBe('sql');
    expect(box?.querySelector('textarea')).toBeNull();
    expect(box?.textContent).toContain('SELECT 1\nFROM t');
  });

  it('draws json indented in the code box', () => {
    render(<DetailSection section={section} data={{ snippet: 'x', payload: { a: 1 }, note: 'x' }} objectSchema={objectSchema} />);
    const box = rowOf('payload').querySelector('[data-slot="code-surface"]');
    expect(box?.getAttribute('data-language')).toBe('json');
    expect(box?.textContent).toContain('{\n  "a": 1\n}');
  });

  it('leaves other types on their own read faces (control)', () => {
    render(<DetailSection section={section} data={{ snippet: 'x', payload: { a: 1 }, note: 'plain' }} objectSchema={objectSchema} />);
    expect(rowOf('note').querySelector('[data-slot="code-surface"]')).toBeNull();
  });
});
