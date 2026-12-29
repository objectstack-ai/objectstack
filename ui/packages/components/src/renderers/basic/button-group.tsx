/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { ComponentRegistry } from '@object-ui/core';
import type { ButtonGroupSchema } from '@object-ui/types';
import { Button } from '../../ui';
import { cn } from '../../lib/utils';
import type { RendererHostProps } from '../../lib/renderer-host-props';

ComponentRegistry.register('button-group', 
  ({ schema, ...props }: { schema: ButtonGroupSchema; [key: string]: unknown } & RendererHostProps) => {
    const { 
        'data-obj-id': dataObjId, 
        'data-obj-type': dataObjType,
        style,
        ...buttonGroupProps
    } = props;
    
    return (
      <div 
        className={cn('flex flex-wrap sm:inline-flex rounded-md shadow-sm', schema.className)} 
        role="group"
        {...buttonGroupProps}
        {...{ 'data-obj-id': dataObjId, 'data-obj-type': dataObjType, style }}
      >
        {schema.buttons?.map((button, idx) => (
          <Button
            key={idx}
            variant={button.variant || schema.variant}
            size={button.size || schema.size}
            disabled={button.disabled}
            className={cn(
              'rounded-none',
              idx === 0 && 'rounded-s-md',
              idx === (schema.buttons?.length || 0) - 1 && 'rounded-e-md',
              idx > 0 && '-ms-px',
              button.className
            )}
          >
            {button.label}
          </Button>
        ))}
      </div>
    );
  },
  {
    namespace: 'ui',
    label: 'Button Group',
    inputs: [
      { 
        name: 'variant', 
        type: 'enum', 
        enum: ['default', 'destructive', 'outline', 'secondary', 'ghost', 'link']      },
      { 
        name: 'size', 
        type: 'enum', 
        enum: ['default', 'sm', 'lg', 'icon']      },
      { name: 'className', type: 'string' }
    ],
    defaultProps: {
      variant: 'default',
      size: 'default',
      buttons: [
        { label: 'Left' },
        { label: 'Middle' },
        { label: 'Right' }
      ]
    }
  }
);
