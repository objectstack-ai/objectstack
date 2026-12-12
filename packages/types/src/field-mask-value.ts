// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The value transform of a field's `maskingRule` (#8993): what a caller the
 * rule applies to is served in place of the stored value.
 *
 * ONE implementation, read by every surface that serves a masked value: the
 * security plugin's result masker (`FieldMasker`, which re-exports these
 * names) and the public share-link answer (`share-link-field-shape.ts`). It
 * lives here, beside the share-link answer both of that route's mounts build,
 * because those mounts cannot reach the security plugin; the plugin already
 * depends on this package, so the move adds no edge.
 *
 * Which callers a rule applies to is not decided here: that is the security
 * plugin's verdict (the field's `requiredPermissions` as the unmask gate).
 */

import type { FieldMaskingRule } from '@objectstack/spec/data';

/** The one masking character partial masks are built from (#8993). */
export const MASK_CHAR = '*';

/**
 * Keep the first `keepHead` and last `keepTail` characters (code points) of
 * `s`, masking everything between with {@link MASK_CHAR}. Length-preserving
 * and deterministic — the same input always yields the same output, so list
 * rendering and grouping stay stable (#8993 scope pin). A value too short to
 * keep both ends is masked ENTIRELY: the safe direction is more masking.
 */
function maskSpan(s: string, keepHead: number, keepTail: number): string {
  const chars = Array.from(s);
  const len = chars.length;
  if (len === 0) return s;
  if (len <= keepHead + keepTail) return MASK_CHAR.repeat(len);
  return (
    chars.slice(0, keepHead).join('') +
    MASK_CHAR.repeat(len - keepHead - keepTail) +
    chars.slice(len - keepTail).join('')
  );
}

/** Apply `rule` to a STRING value. Every branch is a {@link maskSpan} — the
 * presets are named parameterizations, so all outputs share one shape and the
 * whole family is idempotent (masking a masked value returns it unchanged),
 * which is what makes the security plugin's masked-echo refusal
 * (`FieldMasker.detectMaskedEchoWrites`) sound. */
export function maskStringByRule(s: string, rule: FieldMaskingRule): string {
  if (typeof rule !== 'string') return maskSpan(s, rule.keepHead, rule.keepTail);
  switch (rule) {
    case 'phone': return maskSpan(s, 3, 4);
    case 'id_card': return maskSpan(s, 6, 4);
    case 'bank_account': return maskSpan(s, 0, 4);
    case 'name': return maskSpan(s, 1, 0);
    case 'email': {
      const at = s.indexOf('@');
      // No/leading '@' → treat as an opaque identifier (keep first char).
      if (at <= 0) return maskSpan(s, 1, 0);
      return maskSpan(s.slice(0, at), 1, 0) + s.slice(at);
    }
    default: {
      // Unreachable for a spec-valid rule; an unknown preset that slips
      // through fails CLOSED (full mask), never open.
      return maskSpan(s, 0, 0);
    }
  }
}

/**
 * Apply a partial-masking rule to a stored VALUE (#8993).
 *
 * - `null` / `undefined` pass through (nothing to hide).
 * - strings mask per the rule; numbers/bigints mask their decimal rendering
 *   (a phone stored numerically must not leak on a technicality).
 * - arrays mask element-wise (multi-value fields).
 * - any other shape (boolean, object, date) collapses to a fixed opaque
 *   `'***'` — deterministic and value-independent, so not even a length or a
 *   truthiness bit leaks from a shape the rule was never written for.
 */
export function maskFieldValue(value: unknown, rule: FieldMaskingRule): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((v) => maskFieldValue(v, rule));
  if (typeof value === 'string') return maskStringByRule(value, rule);
  if (typeof value === 'number' || typeof value === 'bigint') {
    return maskStringByRule(String(value), rule);
  }
  return MASK_CHAR.repeat(3);
}
