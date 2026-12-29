/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The plain-text face of a rich-content field value (objectstack#40112). The
 * reading itself lives in `@objectstack/spec/data` (objectstack#40138), where
 * plugin-audit's activity summary writer takes the same one, so the text a
 * summary stores and the text a change line draws cannot drift apart. This
 * module keeps the import path objectui's change line and its tests use. It
 * re-exports them from `@objectstack/spec/browser-safe`, the same objects
 * without the `data` schema graph (#40029).
 */
export {
  PLAIN_TEXT_READING_OF_TYPE,
  fieldValuePlainText,
  htmlToPlainText,
  markdownToPlainText,
} from '@objectstack/spec/browser-safe';
