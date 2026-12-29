/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { ObjectGridSchema } from '@object-ui/types';
import { resolveI18nLabel } from '@objectstack/spec/browser-safe';

/** The grid's resolved title text, or `undefined` when it declares none. */
export function resolveObjectGridTitle(
  schema: Pick<ObjectGridSchema, 'label' | 'title'>,
  displayLocale: string,
): string | undefined {
  return resolveI18nLabel(schema.label, displayLocale)
    || resolveI18nLabel(schema.title, displayLocale)
    || undefined;
}
