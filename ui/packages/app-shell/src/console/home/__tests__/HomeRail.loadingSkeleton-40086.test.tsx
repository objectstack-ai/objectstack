// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40086 — a My-work column whose read is still in flight drew a
 * "Loading…" line, which a fresh member saw flash for 40-130 ms under the
 * drawn greeting. It now draws one skeleton row in the notice's 40 px: no
 * drawn words, the same height the empty or failed line takes when the answer
 * lands, and the words kept as the row's accessible name.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ColumnBody } from '../HomeRail';
import type { HomeInboxStatus } from '../../../hooks/useHomeInbox';

const t = (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key);

const LOADING_COPY = 'Loading…';
const EMPTY_COPY = 'Nothing waiting';
const ERROR_COPY = 'An unexpected error occurred.';

const column = (status: HomeInboxStatus) =>
  render(<ColumnBody rows={[]} total={0} status={status} empty={EMPTY_COPY} t={t} testId="col-notice" />);

describe('a My-work column with its read in flight draws a skeleton row, not a line of text (objectstack#40086)', () => {
  it.each(['idle', 'loading'] as const)('%s: no drawn words, a row of grey bars in the 40 px notice', (status) => {
    column(status);
    const notice = screen.getByTestId('col-notice');
    expect(notice).toHaveAttribute('data-status', status);
    expect(notice).toHaveTextContent(/^$/);
    expect(screen.queryByText(LOADING_COPY)).not.toBeInTheDocument();
    expect(notice).toHaveClass('h-10');
    expect(notice.querySelectorAll('.animate-pulse')).toHaveLength(3);
    expect(screen.getByRole('status', { name: LOADING_COPY })).toBeInTheDocument();
  });

  it('CONTROL: a failed read still says so, in the same 40 px line', () => {
    column('error');
    const notice = screen.getByTestId('col-notice');
    expect(notice).toHaveTextContent(ERROR_COPY);
    expect(notice).toHaveClass('h-10');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('CONTROL: an answered empty column still says its empty line', () => {
    column('ready');
    expect(screen.getByTestId('col-notice')).toHaveTextContent(EMPTY_COPY);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
