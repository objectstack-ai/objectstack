/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { ComponentRegistry } from '@object-ui/core';
import type { AvatarSchema } from '@object-ui/types';
import { cn } from '../../lib/utils';
import {
  Avatar,
  AvatarImage,
  AvatarFallback
} from '../../ui';

/** The box each declared `size` draws; `default` is the `Avatar` primitive's own 40 px. */
const SIZE_CLASSES: Record<NonNullable<AvatarSchema['size']>, string> = {
  sm: 'h-8 w-8 text-xs',
  default: '',
  lg: 'h-12 w-12 text-base',
  xl: 'h-16 w-16 text-base',
};

ComponentRegistry.register('avatar', 
  // `size` and `shape` arrive as props too: taken out here so neither lands on the DOM node.
  ({ schema, className, size: _size, shape: _shape, ...props }: { schema: AvatarSchema; className?: string; [key: string]: unknown }) => {
    const square = schema.shape === 'square';
    return (
      <Avatar className={cn(schema.size && SIZE_CLASSES[schema.size], square && 'rounded-md', className)} {...props}>
        <AvatarImage src={schema.src} alt={schema.alt} />
        <AvatarFallback className={square ? 'rounded-[inherit]' : undefined}>{schema.fallback}</AvatarFallback>
      </Avatar>
    );
  },
  {
    namespace: 'ui',
    label: 'Avatar',
    inputs: [
      { name: 'src', type: 'string' },
      { name: 'alt', type: 'string' },
      { name: 'fallback', type: 'string' },
      { name: 'size', type: 'enum', enum: ['sm', 'default', 'lg', 'xl'], description: 'The box: 32, 40, 48 or 64 px. default (40 px) when omitted; a className size wins.' },
      { name: 'shape', type: 'enum', enum: ['circle', 'square'], description: 'circle when omitted, or square: a square with rounded corners, for a logo.' },
      { name: 'className', type: 'string' }
    ],
    defaultProps: {
      fallback: 'CN',
      alt: 'Avatar'
    }
  }
);
