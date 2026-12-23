// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42693 — Connect an AI Assistant with the AI side panel docked.
 *
 * The panel narrows the PAGE, not the window: at 1280px with the panel docked
 * the page is about 540px wide while every viewport breakpoint (`sm:`, `lg:`)
 * still fires. The page split into two columns and the picker into six, which
 * left the steps 188px wide, each assistant tile 18px wide (its name one
 * character a line) and the address box 24px wide.
 *
 * jsdom lays nothing out, so the pin is the structure the fix rests on: every
 * width decision on this page reads a container (`@container` + `@…:`), and
 * none reads the window. Measured in a browser (PR body): at 1280 / 1440 with
 * a 420px docked panel the tiles are 163px / 104px and every name sits on
 * one line.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({ t: (key: string) => key, language: 'en' }),
}));

import { AssistantPicker, ConnectSteps } from './ConnectSteps';

const LABELS = {
  claude: 'Claude',
  codex: 'Codex',
  cursor: 'Cursor',
  workbuddy: 'WorkBuddy',
  doubao: 'Doubao Work',
  qwenwork: 'QwenWork',
} as const;

/** A viewport breakpoint variant (`sm:`, `md:`, `lg:`, `xl:`, `2xl:`), as opposed to a container one (`@…:`). */
const VIEWPORT_VARIANT = /(^|\s)(sm|md|lg|xl|2xl):/;

afterEach(cleanup);

describe('the assistant picker follows its own width', () => {
  it('is its own container, and its columns read that container, never the window', () => {
    render(<AssistantPicker value="claude" onChange={() => {}} labels={LABELS} />);
    const group = screen.getByRole('radiogroup');
    const container = screen.getByTestId('assistant-picker');
    expect(container).toContainElement(group);
    expect(container.className.split(/\s+/)).toContain('@container');
    const cls = group.className.split(/\s+/);
    // Six columns only where a tile still holds Doubao Work on one line; three, then two
    // (objectstack#42601: at 34rem the six-across tiles broke that name onto two lines).
    expect(cls).toEqual(expect.arrayContaining(['grid-cols-2', '@min-[19rem]:grid-cols-3', '@min-[38rem]:grid-cols-6']));
    expect(group.className).not.toMatch(VIEWPORT_VARIANT);
  });
});

describe('the Claude way switch keeps whole words', () => {
  it('never breaks a segment label, and wraps the segments instead of overflowing', () => {
    render(<ConnectSteps client="claude" clientLabel="Claude" mcpUrl="https://x.example/api/v1/mcp" cloudReachable />);
    const ways = screen.getByRole('radiogroup');
    expect(ways.className.split(/\s+/)).toEqual(expect.arrayContaining(['max-w-full', 'flex-wrap']));
    const segments = screen.getAllByRole('radio');
    expect(segments).toHaveLength(2);
    for (const segment of segments) expect(segment.className.split(/\s+/)).toContain('whitespace-nowrap');
  });
});
