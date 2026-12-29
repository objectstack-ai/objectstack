/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Korean is written with spaces and breaks between words, while a browser's
 * default breaks it after any syllable (objectstack#45247). A word longer than
 * the line still breaks. `:lang()` reads the language the element stands in, so
 * the text of every other language wraps as before.
 */
export const KOREAN_WRAP_CLASS = '[&:lang(ko)]:break-keep [&:lang(ko)]:wrap-break-word';
