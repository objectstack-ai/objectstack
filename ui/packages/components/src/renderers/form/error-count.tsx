/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { useFormState, type Control } from 'react-hook-form';
import { createSafeTranslation } from '@object-ui/i18n';
import { cn } from '../../lib/utils';

/**
 * The sink a host provides for the number of fields a refused submit left to
 * fix. A host that draws the form's Save bar outside the `<form>` (a dialog, a
 * drawer, a wizard) mounts it and draws {@link FormErrorCount} in that bar; the
 * form then draws no line of its own.
 *
 * The renderer provides `null` to its own descendants, so a form nested inside
 * another never reports into the outer form's sink. It is a host slot, never
 * metadata: `null` (the default) means the form draws the line itself.
 */
export type FormErrorCountSink = (count: number) => void;

export const FormErrorCountContext = React.createContext<FormErrorCountSink | null>(null);

const useErrorCountTranslation = createSafeTranslation(
  // The section navigation's sentence for the same count.
  { 'form.sectionNavErrors': 'Fields to fix: {{number}}' },
  'form.sectionNavErrors',
);

/** The line beside the Save button: how many fields are left to fix. */
export function FormErrorCount({ count, className }: { count: number; className?: string }) {
  const { t } = useErrorCountTranslation();
  if (count === 0) return null;
  return (
    <p role="status" data-testid="form-error-count" className={cn('text-sm text-destructive', className)}>
      {t('form.sectionNavErrors', { number: count })}
    </p>
  );
}

/**
 * Counts the fields in error once a submit was refused, and hands the number to
 * the host's sink or draws it. A component of its own, so that only this line
 * renders again when an error comes or goes.
 */
export function FormErrorCounter({
  control,
  held,
  sink,
  className,
}: {
  control: Control;
  /** Fields whose server reason is held while an attempt is judged. */
  held: readonly string[];
  sink: FormErrorCountSink | null;
  className?: string;
}) {
  const { errors, isSubmitted } = useFormState({ control });
  const count = isSubmitted ? new Set([...Object.keys(errors), ...held]).size : 0;
  React.useEffect(() => {
    sink?.(count);
  }, [sink, count]);
  React.useEffect(() => () => sink?.(0), [sink]);
  return sink ? null : <FormErrorCount count={count} className={className} />;
}
