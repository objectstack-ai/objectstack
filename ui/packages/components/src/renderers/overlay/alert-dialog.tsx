/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { ComponentRegistry } from '@object-ui/core';
import type { AlertDialogSchema } from '@object-ui/types';
import { 
  AlertDialog, 
  AlertDialogTrigger, 
  AlertDialogContent, 
  AlertDialogHeader, 
  AlertDialogFooter, 
  AlertDialogTitle, 
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
  buttonVariants
} from '../../ui';
import { renderChildren, renderTriggerSlot } from '../../lib/utils';
import { RecordHeaderBarContext } from '../layout/record-header-bar-context';
import { triggerReturnFocus } from './trigger-return-focus';

ComponentRegistry.register('alert-dialog', 
  ({ schema, className, ...props }: { schema: AlertDialogSchema; className?: string; [key: string]: unknown }) => (
    <AlertDialog defaultOpen={schema.defaultOpen} {...props}>
      {renderTriggerSlot(AlertDialogTrigger, schema.trigger)}
      <AlertDialogContent {...triggerReturnFocus} className={className}>
        <AlertDialogHeader>
          {schema.title && <AlertDialogTitle>{schema.title}</AlertDialogTitle>}
          {schema.description && <AlertDialogDescription>{schema.description}</AlertDialogDescription>}
        </AlertDialogHeader>
        {/* Over the record, not in its bar: a page header here draws its own row (objectstack#43736). */}
        <RecordHeaderBarContext.Provider value={null}>
          {renderChildren(schema.content)}
        </RecordHeaderBarContext.Provider>
        <AlertDialogFooter>
          {schema.cancelText && <AlertDialogCancel>{schema.cancelText}</AlertDialogCancel>}
          {/*
            * `actionVariant` (objectui#8978). `packages/components/src/ui/**` is a
            * No-Touch zone (AGENTS.md #7) and `AlertDialogAction` bakes in
            * `cn(buttonVariants(), className)` with no variant prop, so the variant
            * is expressed as a className OVERRIDE that `cn()`'s tailwind-merge
            * resolves over the baked-in default - the same shape
            * `notifications/NotificationAlerts.tsx` already uses for this button.
            * `undefined` when the key is absent, so an existing document's confirm
            * button keeps the exact class it has today.
            */}
          {schema.actionText && (
            <AlertDialogAction
              className={schema.actionVariant ? buttonVariants({ variant: schema.actionVariant }) : undefined}
              onClick={schema.onAction}
            >
              {schema.actionText}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  ),
  {
    namespace: 'ui',
    label: 'Alert Dialog',
    inputs: [
      { name: 'title', type: 'string' },
      { name: 'description', type: 'string' },
      { name: 'cancelText', type: 'string' },
      { name: 'actionText', type: 'string' },
      {
        name: 'actionVariant',
        type: 'enum',
        enum: ['default', 'destructive']
      },
       { name: 'defaultOpen', type: 'boolean' },
      { 
        name: 'trigger', 
        type: 'slot'      },
       { 
        name: 'content', 
        type: 'slot'      },
      { name: 'className', type: 'string' }
    ],
    defaultProps: {
      title: 'Are you sure?',
      description: 'This action cannot be undone.',
      cancelText: 'Cancel',
      actionText: 'Continue',
      trigger: [{ type: 'button', label: 'Open Alert', variant: 'destructive' }]
    }
  }
);
