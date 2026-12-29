/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type * as React from 'react';

/**
 * What a list face opened in place puts on its search box, the control that
 * takes the focus there: the host's `id` and every `aria-*` it handed over (the
 * field's name, its refusal text, that it is required), with the widget's own
 * validation state. The rest of the pass-through belongs to the form face.
 */
export function inCellSearchProps(domProps: object, error: unknown): React.InputHTMLAttributes<HTMLInputElement> {
  const handed = Object.entries(domProps).filter(([key]) => key === 'id' || key.startsWith('aria-'));
  return { ...Object.fromEntries(handed), 'aria-invalid': !!error };
}
