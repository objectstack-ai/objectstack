/**
 * Corners belong to the components, not to a console rule (objectstack#35411,
 * #35980, #40001, #40006).
 *
 * `index.css` used to give every `role="dialog"` surface a 1.25rem radius. A
 * left or right Sheet is fixed against the top, side and bottom of the
 * viewport, so the radius showed as a notch at each inner corner; #35411 made
 * the rule skip the Sheet's edge variants. #35980 moved the dialog's look onto
 * the dialog itself (a 12px card), #40001 took the popover out of the rule,
 * and #40006 moved the last surface it named, the bottom drawer, into the
 * drawer component (`rounded-t-[1.25rem]`) and deleted the rule. So the console
 * sheet rounds nothing, and each surface's corner is read from the class list
 * the real primitive renders.
 *
 * The record drawer is a floating card (objectstack#35854) that sets its own
 * radius. The input border pin (#40001) now reads the base token block, where
 * the theme's palette lives since #40006.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { stripComments } from '../../../../scripts/js-comment-mask.mjs';
import { render, screen } from '@testing-library/react';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  NavigationOverlay,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sheet,
  SheetContent,
  SheetTitle,
} from '@object-ui/components';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CSS = fs.readFileSync(path.resolve(HERE, '../index.css'), 'utf8');

/** The sheet with its comments taken out, so prose naming a selector is not read as a rule. */
const RULES = stripComments(CSS);

function renderSheet(side: 'left' | 'right' | 'bottom' | 'top'): HTMLElement {
  render(
    <Sheet open>
      <SheetContent side={side}>
        <SheetTitle>{`${side} sheet`}</SheetTitle>
      </SheetContent>
    </Sheet>,
  );
  return screen.getByRole('dialog');
}

describe('edge sheets, dialogs, popovers and the bottom drawer carry their own corners (#35411, #35980, #40001, #40006)', () => {
  it('the console sheet sets no corner on any overlay surface', () => {
    expect(RULES).not.toContain('data-vaul-drawer');
    expect(RULES).not.toMatch(/\[role=/);
    expect(RULES).not.toMatch(/border-radius:[^;]*!important/);
  });

  it('a popover keeps its own 8px corner, like a menu', () => {
    render(
      <Popover open>
        <PopoverTrigger>anchor</PopoverTrigger>
        <PopoverContent data-field-in-place-editor="close_date">editor</PopoverContent>
      </Popover>,
    );
    expect(screen.getByRole('dialog').className.split(/\s+/)).toContain('rounded-md');
  });

  it.each(['left', 'right', 'bottom', 'top'] as const)('a %s sheet draws no rounded corner', (side) => {
    const classes = renderSheet(side).className.split(/\s+/);
    expect(classes.filter((c) => /(^|:)rounded/.test(c))).toEqual([]);
  });

  it('a centred dialog carries its own corner', () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>centred</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    expect(screen.getByRole('dialog').className.split(/\s+/)).toContain('sm:rounded-[12px]');
  });
});

describe('the record drawer keeps its own floating-card radius (#35411, #35854)', () => {
  // Renders the real NavigationOverlay drawer. Its own radius is asserted on
  // the className it ships: the test DOM has no compiled Tailwind, so the
  // utility's computed value is not readable here.
  function renderRecordDrawer(): HTMLElement {
    render(
      <NavigationOverlay
        isOpen
        isOverlay
        selectedRecord={{ id: 'r1' }}
        mode="drawer"
        close={() => {}}
        setIsOpen={() => {}}
        title="Lead"
        width="720px"
        mainContent={<div />}
      >
        {() => <div>record body</div>}
      </NavigationOverlay>,
    );
    return screen.getByRole('dialog', { name: 'Lead' });
  }

  it('is the record drawer card', () => {
    expect(renderRecordDrawer().hasAttribute('data-record-drawer-card')).toBe(true);
  });

  it('carries its own radius class', () => {
    expect(renderRecordDrawer().className.split(/\s+/)).toContain('sm:rounded-xl');
  });
});

describe('an input border is the colour of every other border (#40001)', () => {
  /** The declarations of the base token block for `selector` (`:root` or `.dark`). */
  function themeBlock(selector: string): string {
    const base = CSS.slice(CSS.indexOf('@layer base {'));
    const at = base.indexOf(`  ${selector} {`);
    expect(at).toBeGreaterThan(-1);
    return base.slice(at, base.indexOf('\n  }', at));
  }

  it.each([':root', '.dark'])('the base token block sets --input to --border in %s', (selector) => {
    const block = themeBlock(selector);
    expect(block).toMatch(/--border:\s*[^;]+;/);
    expect(block).toContain('--input: var(--border);');
  });
});
