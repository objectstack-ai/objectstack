/**
 * The client-side `accept` guard shared by the file and image widgets, for the
 * reason `file-size-guard` is shared: the type check is the only thing between
 * a declared `accept` list and a real `presigned → PUT → complete` round trip
 * once a pick gets past the native picker's own filter (the dialog's "All
 * files", a drop). A widget that skips it uploads a file the save then refuses.
 *
 * Both widgets use the one `fields.file.typeNotAccepted` key: the sentence
 * names a file and the accepted list and says nothing file-widget-specific.
 *
 * Deliberately not exported from the package barrel — an internal of the two
 * widgets, as `file-size-guard` is.
 */

import type { TranslateFn } from './file-size-guard.js';

/**
 * Does a pick satisfy one `accept` entry? The vocabulary the native picker and
 * the server's own `accept` check share: an exact MIME type, a `type/*`
 * wildcard, a `.ext` suffix matched against the file NAME, or an any-type
 * wildcard.
 */
function matchesAcceptEntry(entry: string, mime: string, name: string): boolean {
  if (entry === '*' || entry === '*/*') return true;
  if (entry.startsWith('.')) return name.toLowerCase().endsWith(entry);
  if (entry.endsWith('/*')) return mime.startsWith(entry.slice(0, -1));
  return mime === entry;
}

/**
 * One `accept` entry as the refusal names it. The any-picture wildcard is an
 * internal pattern, so it reads as a word in the reader's language. Every other
 * entry has no word and is shown as declared: a `.ext` suffix is what the
 * person sees on the file, and an exact MIME type names one format.
 */
function acceptEntryLabel(t: TranslateFn, entry: string): string {
  return entry === 'image/*' ? t('fields.file.acceptImages', { defaultValue: 'images' }) : entry;
}

/**
 * The hint for a pick whose type the field's `accept` list does not admit, or
 * `null` when the pick is admitted — so a caller reads it as `if (err) reject`.
 *
 * Judged the way the server judges the same file on save (`service-storage`'s
 * `accept` check), so the widget refuses exactly the picks the save would:
 * an entry is only weighed against what the pick reports — a MIME entry needs
 * a reported type, a `.ext` entry needs a name with an extension — and a pick
 * no entry can be weighed against is admitted, because "we cannot tell" is not
 * "not accepted". Without this, the picker's own `accept` filter was the only
 * hint: a file chosen past it (the dialog's "All files", a drop) uploaded
 * silently and the save was then refused with a sentence the form did not
 * show at the field.
 */
export function acceptError(
  t: TranslateFn,
  pick: { name: string; type: string },
  accept: string | undefined,
): string | null {
  if (!accept) return null;
  const entries = accept.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  const mime = (pick.type || '').toLowerCase();
  const hasExtension = pick.name.includes('.');
  const testable = entries.filter((e) => (e.startsWith('.') ? hasExtension : !!mime));
  if (testable.length === 0 || testable.some((e) => matchesAcceptEntry(e, mime, pick.name))) return null;
  const allowed = entries.map((e) => acceptEntryLabel(t, e)).join(', ');
  return t('fields.file.typeNotAccepted', {
    defaultValue: `"${pick.name}" is not an accepted file type (${allowed})`,
    name: pick.name,
    accept: allowed,
  });
}
