/**
 * The platform's refused file marker `{ id, metadataRefused: true }`
 * (`FileRefusedValueSchema`, objectstack#22593): what a file field's expanded
 * read form is for a reader who may read the record but not the file's
 * `sys_file` metadata (objectui#12339).
 *
 * ⛔ Deliberately NOT re-exported from the package barrel: these two helpers
 * are shared by `file-value` and the file widgets, not published surface.
 * What renderers read is `FileValueView.metadataRefused`.
 */
import { isFileRefusedValueShape } from '@objectstack/spec/browser-safe';
import type { FileRefusedValue } from '@objectstack/spec/data';

/**
 * Is this value the platform's refused marker `{ id, metadataRefused: true }`?
 *
 * Judged by the spec's own zod-free reading of its closed
 * `FileRefusedValueSchema` (`isFileRefusedValueShape`, pinned there to the
 * schema's verdict), not by a second hand-written shape here: an object with
 * any other key is not the marker, and reads through `readFileValue`'s
 * ordinary object arm. Zod-free because every file cell on the first load
 * asks it (#40029).
 */
export function isFileRefusedValue(value: unknown): value is FileRefusedValue {
  return isFileRefusedValueShape(value);
}

/**
 * One element of a field value as an editable widget re-submits it beside or
 * after an edit (append, remove, crop): the refused marker is reduced to its
 * bare `sys_file` id — the stored form — and ⛔ never sent back as the marker
 * object, which is a read form no record write accepts. Every other element
 * passes through untouched, as before.
 */
export function fileValueForResubmit(value: unknown): unknown {
  return isFileRefusedValue(value) ? value.id : value;
}
