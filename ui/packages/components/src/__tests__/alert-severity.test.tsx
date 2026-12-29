/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The `alert` block's `severity` (ADR-0167 D5), through the real renderer:
 * each severity is drawn in one tone's status pair by a fixed map (`error` in
 * `danger`); when set it alone picks the colours, and without it `variant`
 * draws exactly as before, `destructive` included.
 */

import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import { SchemaRenderer } from '@object-ui/react';
import type { AlertSchema } from '@object-ui/types';
import { AlertSchema as AlertMirror } from '@object-ui/types/zod';
import '../renderers/data-display/alert';

function drawAlert(schema: Omit<AlertSchema, 'type'>): string[] {
  const { getByRole } = render(<SchemaRenderer schema={{ type: 'alert', title: 'Heads up', ...schema }} />);
  return getByRole('alert').className.split(/\s+/);
}

const MAP = [
  ['info', 'info'],
  ['success', 'success'],
  ['warning', 'warning'],
  ['error', 'danger'],
] as const;

describe('alert severity', () => {
  it.each(MAP)('draws severity %s in the %s status pair and no variant colours', (severity, tone) => {
    const classes = drawAlert({ severity });
    expect(classes).toEqual(expect.arrayContaining([`bg-${tone}-subtle`, `text-${tone}-subtle-foreground`]));
    expect(classes).not.toContain('bg-background');
    expect(classes).not.toContain('text-foreground');
    expect(classes.join(' ')).not.toMatch(/destructive/);
    // the primitive's own frame stays
    expect(classes).toEqual(expect.arrayContaining(['rounded-lg', 'border', 'p-4']));
  });

  it('lets severity decide over an explicit variant when both are set', () => {
    const classes = drawAlert({ variant: 'destructive', severity: 'info' });
    expect(classes).toContain('bg-info-subtle');
    expect(classes.join(' ')).not.toMatch(/destructive/);
  });

  it('draws an old variant: destructive alert exactly as before when no severity is set', () => {
    const classes = drawAlert({ variant: 'destructive' });
    expect(classes).toEqual(
      expect.arrayContaining(['border-destructive/50', 'text-destructive', 'dark:border-destructive', '[&>svg]:text-destructive']),
    );
    expect(classes.join(' ')).not.toMatch(/-subtle/);
  });

  it('keeps severity off the DOM as a raw attribute', () => {
    const { getByRole } = render(<SchemaRenderer schema={{ type: 'alert', title: 'Heads up', severity: 'warning' }} />);
    const box = getByRole('alert');
    expect(box.hasAttribute('severity')).toBe(false);
    expect(box.getAttribute('data-severity')).toBe('warning');
  });

  it('draws the default variant as before when neither is set', () => {
    const classes = drawAlert({});
    expect(classes).toEqual(expect.arrayContaining(['bg-background', 'text-foreground']));
    expect(classes.join(' ')).not.toMatch(/-subtle/);
  });

  // A stored page that skipped both gates can carry a word outside the four,
  // or one a plain object inherits. It is read as no severity, so the alert
  // draws in its `variant` colours rather than in none at all.
  it.each(['danger', 'neutral', 'toString', 'constructor'])(
    'falls back to the variant path for an unknown severity %s',
    (severity) => {
      const classes = drawAlert({ variant: 'destructive', severity } as unknown as Omit<AlertSchema, 'type'>);
      expect(classes).toEqual(expect.arrayContaining(['border-destructive/50', 'text-destructive']));
      expect(classes.join(' ')).not.toMatch(/-subtle/);
    },
  );

  it("offers in the designer exactly the mirror's severity words", () => {
    const input = ComponentRegistry.getMeta('alert', 'ui')?.inputs?.find((i) => i.name === 'severity');
    expect(input?.enum).toEqual(AlertMirror.shape.severity.unwrap().options);
  });
});
