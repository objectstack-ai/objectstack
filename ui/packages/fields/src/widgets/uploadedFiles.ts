import { useLayoutEffect, useRef } from 'react';
import { fileValueForResubmit } from './file-refused.js';

// Not re-exported from the package barrel: only the file widgets and the line
// grid use these.

/** The files a field value holds, as a list, whatever form it arrived in. */
export function filesOf(value: unknown): any[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

/**
 * The files of a `multiple` value with newly uploaded ones after them. The
 * files already there go back as they came, except the refused marker, which is
 * reduced to its bare id (objectui#12339).
 */
export function withUploadedFiles(value: unknown, uploaded: string[]): any[] {
  return [...filesOf(value).map(fileValueForResubmit), ...uploaded];
}

/**
 * The files a widget holds NOW, for an upload to read when it ends
 * (objectstack#45500). The list of the moment the file was picked is out of
 * date by then: a file removed meanwhile would come back, and of two uploads
 * that overlap one would be lost.
 *
 * It follows `value`. A widget also sets it itself when it hands a list over,
 * because a second upload can end before the host has drawn the first one's.
 */
export function useCurrentFiles(value: unknown) {
  const current = useRef<any[]>(filesOf(value));
  useLayoutEffect(() => {
    current.current = filesOf(value);
  }, [value]);
  return current;
}
