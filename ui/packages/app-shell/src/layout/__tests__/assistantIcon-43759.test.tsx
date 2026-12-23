// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43759 — in the page's top-right group the comments button and
 * 「Ask AI」 were two bubbles, which a narrow header leaves side by side with
 * no words. The group's assistant draws the assistant's icon, the comments
 * button keeps its bubble, and the three buttons are 28 px high.
 *
 * Real subjects: the group, `AssistantTopBarButton`, `HelpMenu` and
 * `@object-ui/plugin-detail`'s `CommentsButton`. jsdom has no layout, so the
 * heights are the classes that set them; the pixels are read in a browser. The
 * other entries' icon is asserted where each is drawn: the record drawer
 * (`recordDrawerAssistant-36998`), the record pane
 * (`ObjectDataPage.openRule-35875`), Home (`HomePage.askAiEntry-37858`) and
 * the workbench's box (`WorkbenchHomePage`).
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { CommentsButton } from '@object-ui/plugin-detail';

vi.mock('../../hooks/useAiSurface', () => ({
  useAiSurfaceEnabled: () => ({ enabled: true, isLoading: false }),
}));
vi.mock('../../providers/MetadataProvider', () => ({ useMetadata: () => ({ apps: [] }) }));

import { ShellPageActionsScope } from '../ShellPageActions';
import { AssistantTopBarButton } from '../AssistantTopBarButton';
import { useShellPageActionsSlot } from '../shellPageActionsSlot';
import { ChatDockControlProvider, type ChatDockControl } from '../chatDockControl';

const setWidth = (value: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value });
const CONTROL: ChatDockControl = { expanded: false, fullWindow: false, toggle: vi.fn(), open: vi.fn() };

/** The group as a header draws it, its words folded or not. */
function Group({ iconOnly }: { iconOnly: boolean }) {
  const renderGroup = useShellPageActionsSlot();
  return (
    <>
      {renderGroup?.({
        comments: <CommentsButton count={2} pressed={false} onPressedChange={() => {}} />,
        assistantIconOnly: iconOnly,
      })}
    </>
  );
}

function mount(iconOnly: boolean, appless = false) {
  render(
    <MemoryRouter initialEntries={['/apps/crm/crm_account']}>
      <ChatDockControlProvider value={CONTROL}>
        <ShellPageActionsScope appless={appless}>
          <Group iconOnly={iconOnly} />
        </ShellPageActionsScope>
      </ChatDockControlProvider>
    </MemoryRouter>,
  );
  const group = screen.getByTestId('shell-page-actions');
  return {
    comments: group.querySelector('[data-comments-button]')!,
    help: screen.getByTestId('shell-page-actions-help'),
    assistant: screen.getByTestId('topbar-ai-assistant'),
  };
}

const classes = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/);
/** The glyph an icon draws, whatever its size and class are. */
const glyph = (el: Element) => el.querySelector('svg')!.innerHTML;

beforeEach(() => setWidth(1280));
afterEach(() => {
  cleanup();
  setWidth(1024);
});

describe('the assistant and the comments are told apart by their icons (objectstack#43759)', () => {
  it.each([
    ['with its words', false],
    ['with its words folded', true],
  ])('%s: the assistant draws its own icon, the comments keep the bubble', (_name, iconOnly) => {
    const { comments, assistant } = mount(iconOnly);
    expect(assistant).toHaveAttribute('data-icon-only', String(iconOnly));
    expect(classes(assistant.querySelector('svg')!)).toContain('lucide-sparkles');
    expect(classes(comments.querySelector('svg')!)).toContain('lucide-message-square');
    expect(glyph(assistant)).not.toBe(glyph(comments));
  });

  it.each([
    ['an app page', false, false],
    ['an app page, words folded', true, false],
    ['a page in no app', false, true],
  ])('%s: comments, help and Ask AI are 28 px high', (_name, iconOnly, appless) => {
    const { comments, help, assistant } = mount(iconOnly, appless);
    expect(classes(comments)).toContain('h-7');
    expect(classes(help)).toContain('h-7');
    expect(classes(assistant)).toContain(iconOnly ? 'size-7' : 'h-7');
    // One height each: the size a button's variant sets does not survive beside it.
    for (const button of [comments, help, assistant]) {
      expect(classes(button).filter((c) => /^(h|size)-\d/.test(c))).toHaveLength(1);
    }
  });

  it('on a phone the assistant keeps its 44 px target, with the same icon', () => {
    setWidth(375);
    render(
      <MemoryRouter>
        <ChatDockControlProvider value={CONTROL}>
          <AssistantTopBarButton />
        </ChatDockControlProvider>
      </MemoryRouter>,
    );
    const button = screen.getByTestId('topbar-ai-assistant');
    expect(classes(button)).toContain('size-11');
    expect(classes(button.querySelector('svg')!)).toContain('lucide-sparkles');
  });
});
