/**
 * Placeholder emails are never shown, for any account (ruling 7828495574).
 *
 * plugin-auth mints a placeholder address for every user who has no real one:
 * a phone-only person, and an AI service account (ADR-0151), which never signs
 * in. better-auth's user model needs a unique email, so the row stores
 * `u-<random token>@placeholder.invalid`. That string is a storage artefact,
 * not an address: nobody can write to it, and it tells a reader nothing.
 *
 * So no face draws a placeholder address, in its text or in an attribute (a
 * hover `title`, an `aria-*` label). The email faces of `@object-ui/fields`
 * (the read cell, the form widget, the display-name fallback) draw what they
 * draw for no address at all; the grid's cell tooltip (`data-table`) and the
 * record header's highlight tooltip (`HeaderHighlight` in plugin-detail) carry
 * none. The rule is keyed on the reserved domain alone, never on an object or
 * a column, so it holds for any field of type `email`.
 *
 * It lives here, not in `@object-ui/fields`, because the grid is in this
 * package and this package cannot import fields (fields depends on it, so the
 * import would close a cycle). Every reader imports this one module.
 *
 * Display only. The stored value is never touched: a form that does not edit
 * the field saves what it loaded.
 */

/**
 * The domain plugin-auth mints placeholder addresses under
 * (`PLACEHOLDER_EMAIL_DOMAIN` in plugin-auth's `placeholder-email.ts`). It is
 * under `.invalid`, an RFC 2606 reserved name, so no address on it can ever be
 * delivered.
 *
 * A copy, not an import: the UI cannot depend on plugin-auth, and no
 * package both sides read exports the domain. `importCoercionContract.ts` in
 * plugin-grid holds the same copy for the import preview.
 */
export const PLACEHOLDER_EMAIL_DOMAIN = 'placeholder.invalid';

/**
 * Whether this value is a placeholder address: a string ending in
 * `@placeholder.invalid`, in any case. The same test as plugin-auth's
 * `isPlaceholderEmail`, which the auth mail callbacks refuse delivery on.
 * Surrounding whitespace is ignored, as the cells trim before they draw.
 */
export function isPlaceholderEmail(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    value.trim().toLowerCase().endsWith(`@${PLACEHOLDER_EMAIL_DOMAIN}`)
  );
}
