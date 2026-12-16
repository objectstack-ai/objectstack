// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The closed palette an object's `color` is picked from (#35985). Nine hue
 * names, no free colour values: the console draws the object's icon as a white
 * glyph on a rounded square of this colour, with a light-theme and a
 * dark-theme value per name chosen so the white glyph stays legible on both.
 * `gray` is the neutral every object without a `color` is drawn in.
 *
 * Status names (`success`, `danger`, …) are deliberately absent: an object's
 * colour tells objects apart, it does not mean a state.
 *
 * Zod-free, so the console's first load reads it without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029); `OBJECT_COLOR_SCHEMA`
 * (`./object-icon`) is built from it.
 */
export const OBJECT_COLORS = ['gray', 'blue', 'teal', 'green', 'amber', 'orange', 'red', 'pink', 'purple'] as const;

/** One name from {@link OBJECT_COLORS}. */
export type ObjectColor = (typeof OBJECT_COLORS)[number];
