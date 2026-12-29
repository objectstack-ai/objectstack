/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The badge's `tone`: which status colour pair a chip is drawn in
 * (ADR-0167 D5). Exactly these five words, no aliases: `error` is an alert
 * severity, not a tone.
 *
 * The payload of the `badge-tone-*` local patches on `ui/badge.tsx`
 * (`scripts/shadcn-local-patches.mjs`): the primitive takes one anchored
 * reference to {@link BADGE_TONE_CLASSES} and everything else lives here,
 * where a Shadcn sync never writes.
 *
 * Each tone is the subtle background and its text colour from the status
 * pair tokens (`--TONE-subtle` / `--TONE-subtle-foreground`, both themes),
 * never a raw palette class. Size, line height, weight and the pill shape are
 * the badge's own base classes (12px on a 16px line, 500, `rounded-full`).
 */
export const BADGE_TONES = ['neutral', 'info', 'success', 'warning', 'danger'] as const;

export type BadgeTone = (typeof BADGE_TONES)[number];

export const BADGE_TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'border-transparent bg-neutral-subtle text-neutral-subtle-foreground',
  info: 'border-transparent bg-info-subtle text-info-subtle-foreground',
  success: 'border-transparent bg-success-subtle text-success-subtle-foreground',
  warning: 'border-transparent bg-warning-subtle text-warning-subtle-foreground',
  danger: 'border-transparent bg-danger-subtle text-danger-subtle-foreground',
};

/** Whether `value` is one of the five tones — for a reader of untyped props. */
export function isBadgeTone(value: unknown): value is BadgeTone {
  return typeof value === 'string' && (BADGE_TONES as readonly string[]).includes(value);
}
