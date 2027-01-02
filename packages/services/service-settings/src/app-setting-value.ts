// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a value saved for an app's setting counts as now.
 *
 * An app's new version may narrow the limits of a setting, or change its type,
 * while an organization keeps the value it saved. The saved row is never
 * rewritten; the resolver asks {@link countedAppSetting} instead, so the page
 * and the app's scripts read one value (ruling 8307242369 on #48395). Only the
 * pages of app packages are judged here: a platform page keeps its own rules.
 */

import { isAllowedAppNumber, nearestAllowedAppNumber, type AppSettingParsed } from '@objectstack/spec/system';

/** Is `value` of the type the setting declares? */
export function isOfAppSettingType(setting: AppSettingParsed, value: unknown): value is boolean | number {
  return setting.type === 'toggle' ? typeof value === 'boolean' : typeof value === 'number' && Number.isFinite(value);
}

/**
 * The value that counts for what is stored:
 *
 *  - a value the declaration admits: itself;
 *  - a number outside the limits or off the grid of `step`: the nearest allowed
 *    one, halfway the lower;
 *  - a value of another type: `null`, so the next layer answers, in the end the
 *    declared default.
 */
export function countedAppSetting(setting: AppSettingParsed, stored: unknown): boolean | number | null {
  if (!isOfAppSettingType(setting, stored)) return null;
  if (setting.type === 'toggle' || isAllowedAppNumber(stored as number, setting)) return stored;
  return nearestAllowedAppNumber(stored as number, setting) ?? null;
}
