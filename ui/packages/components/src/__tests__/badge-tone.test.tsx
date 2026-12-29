/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The `badge` block's `tone` (ADR-0167 D5): one prop picks the chip's status
 * colour pair, drawn from the status pair tokens, through the real renderer.
 * When a tone is set it alone decides the colours — `variant`'s classes, its
 * `default` fallback included, are not drawn under it.
 */

import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { SchemaRenderer } from '@object-ui/react';
import type { BadgeSchema } from '@object-ui/types';
import { BADGE_TONES } from '../lib/badge-tone';
import '../renderers/data-display/badge';

function drawBadge(schema: Omit<BadgeSchema, 'type'>): HTMLElement {
  const { getByText } = render(<SchemaRenderer schema={{ type: 'badge', ...schema }} />);
  return getByText(schema.label as string);
}

describe('badge tone', () => {
  it.each(BADGE_TONES)('draws tone %s in its subtle pair and no variant colours', (tone) => {
    const chip = drawBadge({ label: `Chip ${tone}`, tone });
    const classes = chip.className.split(/\s+/);
    expect(classes).toContain(`bg-${tone}-subtle`);
    expect(classes).toContain(`text-${tone}-subtle-foreground`);
    expect(classes).not.toContain('bg-primary');
    expect(classes).not.toContain('hover:bg-primary/80');
    // the badge's own size, weight and shape stay
    expect(classes).toEqual(expect.arrayContaining(['text-xs', 'font-medium', 'rounded-full']));
  });

  it('lets tone decide over an explicit variant', () => {
    const chip = drawBadge({ label: 'Both', variant: 'destructive', tone: 'info' });
    expect(chip.className).toContain('bg-info-subtle');
    expect(chip.className).not.toContain('bg-destructive');
  });

  it('draws variant exactly as before when no tone is set', () => {
    const chip = drawBadge({ label: 'Plain' });
    expect(chip.className.split(/\s+/)).toContain('bg-primary');
    expect(chip.className).not.toMatch(/-subtle/);
  });
});
