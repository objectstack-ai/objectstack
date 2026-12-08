// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40273 — a passage is located among the body's innermost blocks, and
 * a block is asked only about its own subtree: a body that is one large table
 * has thousands of them.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { locateQuote } from '../recordReader';

afterEach(() => vi.restoreAllMocks());

const bodyOf = (html: string) => {
  const root = document.createElement('div');
  root.innerHTML = html;
  return root;
};

describe('locateQuote', () => {
  it('marks the innermost block, not the ones around it', () => {
    const root = bodyOf('<blockquote><ul><li><p>Leave is asked for five days ahead.</p></li></ul></blockquote><p>Other text.</p>');
    expect(locateQuote(root, 'five days ahead')?.map((el) => el.tagName)).toEqual(['P']);
  });

  it('marks every cell a quoted table row spans', () => {
    const root = bodyOf('<table><tr><th>Item</th><th>Approver</th></tr><tr><td>Leave up to 3 days</td><td>Head of department</td></tr></table>');
    expect(locateQuote(root, 'Leave up to 3 days | Head of department')?.map((el) => el.textContent)).toEqual([
      'Leave up to 3 days',
      'Head of department',
    ]);
  });

  it('compares no block with the others', () => {
    const root = bodyOf(`<table>${'<tr><td>a</td><td>b</td></tr>'.repeat(500)}<tr><td>The cited cell.</td></tr></table>`);
    const contains = vi.spyOn(Node.prototype, 'contains');
    expect(locateQuote(root, 'The cited cell.')).toHaveLength(1);
    expect(contains).not.toHaveBeenCalled();
  });
});
