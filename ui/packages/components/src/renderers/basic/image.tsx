/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { ComponentRegistry } from '@object-ui/core';
import type { ImageSchema } from '@object-ui/types';
import type { RendererHostProps } from '../../lib/renderer-host-props';

ComponentRegistry.register('image',
  ({ schema, className, ...props }: { schema: ImageSchema; className?: string; [key: string]: unknown } & RendererHostProps) => {
    // Extract designer-related props
    const { 
        'data-obj-id': dataObjId, 
        'data-obj-type': dataObjType,
        style, 
        ...imgProps 
    } = props;

    return (
    <img
      src={schema.src}
      alt={schema.alt || ''}
      className={className}
      {...imgProps}
      // Apply designer props
      data-obj-id={dataObjId}
      data-obj-type={dataObjType}
      style={style}
    />
  );
  },
  {
    namespace: 'ui',
    label: 'Image',
    icon: 'image',
    category: 'basic',
    inputs: [
      { name: 'src', type: 'string' },
      { name: 'alt', type: 'string' },
      { name: 'className', type: 'string' }
    ],
    defaultProps: {
      className: 'max-w-full h-auto'
    }
  }
);
