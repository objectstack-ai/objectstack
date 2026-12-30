// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A stored color setting beside a native `<input type="color">`, which knows
 * `#rrggbb` and no transparency. The rule is the one the record form's color
 * field follows (`ColorField` in `@object-ui/fields`): the picker shows the
 * color without its transparency, and a color picked there keeps it.
 */

const COLOR_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** `value` as `#rrggbb` and the two digits of its transparency (`''` for none); `undefined` when it is no hex color. */
function splitColor(value: string | undefined): { rgb: string; alpha: string } | undefined {
  if (!value || !COLOR_RE.test(value)) return undefined;
  let digits = value.slice(1).toLowerCase();
  if (digits.length < 6) digits = digits.replace(/./g, '$&$&');
  return { rgb: `#${digits.slice(0, 6)}`, alpha: digits.slice(6) };
}

/** What the native picker shows for the stored `value`. */
export function pickerColorOf(value: string | undefined): string {
  return splitColor(value)?.rgb ?? '#000000';
}

/** What a color `picked` in the native picker stores over `value`. */
export function pickedColorOver(value: string | undefined, picked: string): string {
  return `${picked}${splitColor(value)?.alpha ?? ''}`;
}
