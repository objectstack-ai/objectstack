/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { ComponentRegistry } from '@object-ui/core';
import type { AlertSchema } from '@object-ui/types';
import { cn, renderChildren } from '../../lib/utils';
import {
  Alert,
  AlertTitle,
  AlertDescription
} from '../../ui';

type AlertSeverity = NonNullable<AlertSchema['severity']>;

/**
 * ADR-0167 D5: an `alert` severity is drawn in the colours of one tone, by
 * this fixed map — `error` in `danger`. Each entry is a status pair token
 * (`--TONE-subtle` background, `--TONE-subtle-foreground` text), the same
 * pair the badge `tone` draws, never a raw palette class.
 *
 * Drawn here rather than in `ui/alert.tsx`, which is a vendored Shadcn file
 * (ui AGENTS.md #7): the renderer passes `variant: null` so no variant class
 * or default fallback lands under the pair, and the primitive's base classes
 * (border width, padding, radius) stay as they are.
 *
 * Exported (and re-exported from the package root) as the ONE source of the
 * severity pairs: the record page banner (`record:alert` in plugin-detail)
 * draws the same four words, so it reads this map instead of restating it.
 */
export const SEVERITY_CLASSES: Record<AlertSeverity, string> = {
  info: 'border-transparent bg-info-subtle text-info-subtle-foreground [&>svg]:text-info-subtle-foreground',
  success: 'border-transparent bg-success-subtle text-success-subtle-foreground [&>svg]:text-success-subtle-foreground',
  warning: 'border-transparent bg-warning-subtle text-warning-subtle-foreground [&>svg]:text-warning-subtle-foreground',
  error: 'border-transparent bg-danger-subtle text-danger-subtle-foreground [&>svg]:text-danger-subtle-foreground',
};

ComponentRegistry.register('alert', 
  ({ schema, className, ...props }: { schema: AlertSchema; className?: string; [key: string]: unknown }) => {
    // `severity` never reaches the DOM: the renderer hands schema keys down as
    // props, and the primitive spreads what it is given onto its element.
    const { severity: _spreadSeverity, ...rest } = props;
    const body = (
      <>
        <AlertTitle>{schema.title}</AlertTitle>
        <AlertDescription>{schema.description || renderChildren(schema.children)}</AlertDescription>
      </>
    );
    // Own-key check, not a bare index: a stored page that skipped both gates
    // can carry a word outside the four (or `toString`, which a plain object
    // inherits). That word is read as no severity, so the alert keeps drawing
    // in its `variant` colours instead of in none at all.
    const severity = typeof schema.severity === 'string'
      && Object.prototype.hasOwnProperty.call(SEVERITY_CLASSES, schema.severity)
      ? schema.severity
      : undefined;
    if (!severity) {
      // No (known) severity: `variant` draws exactly as before, `destructive` included.
      return <Alert variant={schema.variant} className={className} {...rest}>{body}</Alert>;
    }
    // Severity set: it alone picks the colours (ADR-0167 D5). A handed-down
    // `variant` is dropped with it, so neither the variant's classes nor its
    // `default` fallback land under the pair.
    const { variant: _variant, ...withoutVariant } = rest;
    return (
      <Alert
        {...withoutVariant}
        variant={null}
        className={cn(SEVERITY_CLASSES[severity], className)}
        data-severity={severity}
      >
        {body}
      </Alert>
    );
  },
  {
    namespace: 'ui',
    label: 'Alert',
    inputs: [
      { name: 'title', type: 'string', required: true },
      { name: 'description', type: 'string' },
      {
        name: 'severity',
        type: 'enum',
        enum: ['info', 'warning', 'error', 'success'],
        description: 'How serious the notice is; when set it alone picks the colours (error in the danger colours) and `variant` is not read'
      },
      // Kept so stored pages that carry `variant` keep validating and drawing;
      // it gains no value, is no longer a palette default, and its description
      // sends a new page to `severity` (ADR-0167 D5).
      {
        name: 'variant',
        type: 'enum',
        enum: ['default', 'destructive'],
        description: 'Older colour input kept for existing pages, read only when `severity` is not set; a new page writes `severity`'
      },
      { name: 'className', type: 'string' },
      // The description slot's rich form, read when `description` is not set
      // (objectui#6771 converged it onto `children`). Declared so the tier's
      // `not-a-container` — which reads only this input (objectui#9910) — stays
      // silent on the one key this renderer renders. ⛔ Not `isContainer`: that
      // flag means layout containment and would delete `Alert` from every
      // react page's JSX scope (objectui#6804).
      { name: 'children', type: 'slot', description: 'Rich description content, rendered when `description` is not set' }
    ],
    defaultProps: {
      title: 'Alert Title',
      description: 'This is an alert message.'
    }
  }
);
