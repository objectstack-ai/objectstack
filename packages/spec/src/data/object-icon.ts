// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { OBJECT_COLORS } from './object-colors';

/**
 * `ObjectSchema.icon` — the object's icon name — declared once for the two
 * shapes that carry it: `ObjectSchema` (`./object.zod.ts`) and the AI
 * blueprint object (`BlueprintObjectSchema` and its strict mirror,
 * `../ai/solution-blueprint.zod.ts`), so a blueprint accepts exactly the icon
 * the object accepts.
 *
 * Declared in its own module, outside the `data` barrel, so the blueprint
 * reads this leaf without the object schema joining the AI entry's module
 * graph. `OBJECT_ICON_SCHEMA` and `OBJECT_COLOR_SCHEMA` stay out of the
 * package's published exports; the palette, `OBJECT_COLORS` and its
 * `ObjectColor` type, lives in the zod-free `./object-colors` and is
 * re-exported from `@objectstack/spec/data` and `@objectstack/spec/browser-safe`
 * for the console's tile and picker.
 */
export const OBJECT_ICON_SCHEMA = z.string().optional().describe('Icon name (Lucide/Material) for UI representation');

/**
 * `ObjectSchema.color` — declared once, beside `icon`, for the same two shapes
 * (#35985): the object and the AI blueprint object accept exactly the same
 * palette names.
 */
export const OBJECT_COLOR_SCHEMA = z
  .enum(OBJECT_COLORS)
  .optional()
  .describe(
    `Object colour, one name from the fixed palette (${OBJECT_COLORS.join(', ')}). The console draws the object's icon as a white glyph on a rounded square of this colour, so one object looks the same wherever its icon appears. No free colour values. Omit to draw the neutral \`gray\`.`,
  );
