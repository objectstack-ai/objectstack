/**
 * A table in a listing's description (objectstack#44676): a side its author
 * wrote stays, and a column without one starts where its text starts, which in
 * a right-to-left page is the right.
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MarkdownText } from '../MarkdownText';

afterEach(() => cleanup());

const SOURCE = ['| Plain | Left | Centre | Right |', '| --- | :-- | :-: | --: |', '| a | b | c | d |'].join('\n');

describe('the columns of a described table (objectstack#44676)', () => {
  it.each([
    ['Plain', 'a', 'text-start'],
    ['Left', 'b', 'text-left'],
    ['Centre', 'c', 'text-center'],
    ['Right', 'd', 'text-right'],
  ])('%s', (head, cell, side) => {
    render(<MarkdownText source={SOURCE} />);
    expect(screen.getByRole('columnheader', { name: head })).toHaveClass(side);
    expect(screen.getByRole('cell', { name: cell })).toHaveClass(side);
  });
});
