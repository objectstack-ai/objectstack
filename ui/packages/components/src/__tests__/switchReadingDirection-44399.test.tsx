/**
 * objectstack#44399 — a switch that is on keeps its thumb inside the track in
 * Arabic.
 *
 * The thumb rests at the start of the track. That is the right in a
 * right-to-left page, so it has to move left there; one shift to the right for
 * both directions moved it out of the track.
 *
 * The test DOM resolves no Tailwind, so this reads class tokens: every shift of
 * a thumb has its opposite for a right-to-left page.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Switch } from '../ui/switch';

/** The shifts to the right, and those a right-to-left page has in their place. */
function shifts(classes: string) {
  const tokens = classes.split(/\s+/);
  const shift = /(?:^|:)translate-x-(?!0$)/;
  return {
    toTheRight: tokens.filter((c) => shift.test(c)),
    opposite: tokens.filter((c) => c.startsWith('rtl:')).map((c) => c.slice(4).replace(/-translate-x-(?!0$)/, 'translate-x-')),
  };
}

describe('a switch follows the reading direction (objectstack#44399)', () => {
  it('the thumb moves the other way in a right-to-left page', () => {
    render(<Switch defaultChecked aria-label="Active" />);
    const thumb = screen.getByRole('switch').firstElementChild as HTMLElement;
    expect(thumb).toHaveAttribute('data-state', 'checked');
    const { toTheRight, opposite } = shifts(thumb.className);
    expect(toTheRight).toEqual(['data-[state=checked]:translate-x-5']);
    expect(opposite).toEqual(toTheRight);
  });

  it.each([
    ['the switch of a flow in Studio\'s list', 'FlowLedgerSwitch.tsx'],
    ['the on/off switch in Studio\'s flow header', 'AutomationsPillar.tsx'],
  ])('so does %s (objectstack#44676)', (_name, file) => {
    const src = readFileSync(path.resolve(import.meta.dirname, '../../../app-shell/src/views/studio-design', file), 'utf-8');
    const lines = src.split('\n').filter((line) => /(?:^|[\s'"])translate-x-/.test(line));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      const { toTheRight, opposite } = shifts(line.replace(/['"]/g, ' '));
      expect(opposite).toEqual(toTheRight);
    }
  });

  it('so does the smaller switch of a list\'s view settings', () => {
    const src = readFileSync(
      path.resolve(import.meta.dirname, '../../../plugin-list/src/components/ViewSettingsPopover.tsx'),
      'utf-8',
    );
    const { toTheRight, opposite } = shifts(src.match(/<Switch\s+className="([^"]+)"/)![1]);
    expect(toTheRight).toEqual(['[&>span[data-state=checked]]:translate-x-4']);
    expect(opposite).toEqual(toTheRight);
  });
});
