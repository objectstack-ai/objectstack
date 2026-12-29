/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40010 — without its highlighter (the chunk has not arrived, or
 * cannot be fetched) the code surface is still a working editor in plain
 * text. A file of its own: the module mock below must not reach the
 * highlighting tests.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';

vi.mock('../widgets/code-highlight/highlightCode.js', () => {
  throw new Error('chunk failed to load');
});

import { CodeSurface, loadCodeHighlighter } from '../widgets/CodeSurface';

describe('CodeSurface without a highlighter (objectstack#40010)', () => {
  it('edits in plain text when the highlighter cannot load', async () => {
    await expect(loadCodeHighlighter()).resolves.toBeNull();
    const onChange = vi.fn();
    const { container } = render(<CodeSurface value={'{"a": 1}'} onChange={onChange} language="json" />);
    expect(container.querySelector('[data-slot="code-surface"]')).toHaveAttribute('data-highlighted', 'false');
    expect(container.querySelector('pre')?.textContent).toBe('{"a": 1}');
    expect(container.querySelector('[class^="hljs-"]')).toBeNull();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '{"a": 2}' } });
    expect(onChange).toHaveBeenCalledWith('{"a": 2}');
  });
});
