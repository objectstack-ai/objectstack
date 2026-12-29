/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { ComponentRegistry } from '@object-ui/core';
import type { ProgressSchema } from '@object-ui/types';
import { Progress } from '../../custom/progress';

ComponentRegistry.register('progress', 
  ({ schema, className, ...props }: { schema: ProgressSchema; className?: string; [key: string]: unknown }) => (
    <Progress value={schema.value} className={className} {...props} />
  ),
  {
    namespace: 'ui',
    label: 'Progress',
    inputs: [
      { name: 'value', type: 'number' },
      { name: 'className', type: 'string' }
    ],
    defaultProps: {
      value: 50,
      className: 'w-full'
    }
  }
);
