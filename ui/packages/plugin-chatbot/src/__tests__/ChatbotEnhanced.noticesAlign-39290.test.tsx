/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39290 — on the plain surface (the app AI page) the composer is
 * a centred, width-capped column; the notices above it (the "Response failed"
 * banner, the not-sent notice, the refused-attachment notice) sit in that same
 * column, so they line up with the input instead of spanning the panel from
 * its left edge. The rail keeps its full-width notices, and an idle pane
 * draws no notice column at all.
 */
import '@testing-library/jest-dom/vitest';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ChatbotEnhanced } from '../ChatbotEnhanced';

const CENTRED = ['mx-auto', 'w-full', 'max-w-2xl'];

function notSentError(): Error {
  const e = new Error('boom') as Error & { notSent?: boolean };
  e.notSent = true;
  return e;
}

describe('ChatbotEnhanced notices line up with the composer (objectstack#39290)', () => {
  it('puts a mid-stream failure banner in the centred column on the plain surface', () => {
    render(<ChatbotEnhanced placeholder="Ask…" surface="plain" error={new Error('stream broke')} />);
    const column = screen.getByTestId('composer-notices');
    for (const cls of CENTRED) expect(column).toHaveClass(cls);
    expect(column).toHaveTextContent(/stream broke/);
  });

  it('puts a not-sent notice in the same column', () => {
    render(<ChatbotEnhanced placeholder="Ask…" surface="plain" error={notSentError()} />);
    const column = screen.getByTestId('composer-notices');
    for (const cls of CENTRED) expect(column).toHaveClass(cls);
    expect(screen.getByTestId('chat-send-error')).toBeInTheDocument();
    expect(column).toContainElement(screen.getByTestId('chat-send-error'));
  });

  it('keeps full-width notices on the rail', () => {
    render(<ChatbotEnhanced placeholder="Ask…" error={new Error('stream broke')} />);
    const column = screen.getByTestId('composer-notices');
    for (const cls of CENTRED) expect(column).not.toHaveClass(cls);
  });

  it('draws no notice column while nothing is wrong', () => {
    render(<ChatbotEnhanced placeholder="Ask…" surface="plain" />);
    expect(screen.queryByTestId('composer-notices')).not.toBeInTheDocument();
  });
});
