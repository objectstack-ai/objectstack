/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The `form` renderer's computed-default source of one record form
 * (objectstack#44589): `resolveCreateDefaults` over the payload this form
 * would send for the values it holds now.
 *
 * Every layout that renders a `form` node provides the answer of this hook
 * through `ComputedDefaultsContext`, `null` included: on an edit or view form
 * `null` is what keeps the form from reading the source of a form around it.
 */

import { useMemo, useRef } from 'react';
import type { ComputedDefaultsSource } from '@object-ui/components';
import { useLocalization } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { usePredicateScope } from '@object-ui/react';
import { expressionDefaultFields, resolveCreateDefaults, type CreateDefaultsSchema } from './expressionDefaults';
import { fieldWriteGate } from './fieldWriteGate';
import { resolveInitialRecord, type InitialRecordSchemaLike } from './initialRecord';
import { isCreateFormMode } from './schemaDefaults';
import { formWritePayload, type FormWriteTarget } from './writePayload';

type RecordFormSchema = Omit<FormWriteTarget, 'mode'> &
  InitialRecordSchemaLike & { mode?: 'create' | 'edit' | 'view'; readOnly?: boolean };

/**
 * Does this form write a NEW record? Stricter than `isCreateFormMode`, which a
 * read-only form and a stored row handed over as values (a line editor's
 * `mode: 'edit'` with no `recordId`) also satisfy.
 */
function writesNewRecord(form: RecordFormSchema, initial: Record<string, unknown>): boolean {
  if (form.mode === 'view' || form.readOnly) return false;
  return form.mode === 'create' || (isCreateFormMode(form) && initial.id == null);
}

export function useComputedDefaultsSource(
  form: RecordFormSchema,
  objectSchema: CreateDefaultsSchema | null | undefined,
): ComputedDefaultsSource | null {
  const perms = usePermissions();
  const scope = usePredicateScope();
  const { organizationTimezone: timeZone } = useLocalization();
  const latest = useRef(form);
  latest.current = form;

  const initial = resolveInitialRecord(form);
  const enabled = writesNewRecord(form, initial);
  const fieldNames = useMemo(
    () => new Set(enabled ? expressionDefaultFields(objectSchema) : []),
    [enabled, objectSchema],
  );
  // A caller's explicit `null` is "leave this blank" (`seedCreateValues`).
  const blankKey = JSON.stringify([...fieldNames].filter((name) => initial[name] === null));
  const user = (scope as { current_user?: { id?: unknown; positions?: unknown } } | undefined)?.current_user;
  const userKey = JSON.stringify([user?.id ?? null, user?.positions ?? null]);

  return useMemo(() => {
    if (fieldNames.size === 0) return null;
    const leftBlank = JSON.parse(blankKey) as string[];
    const [id, positions] = JSON.parse(userKey) as [unknown, unknown];
    return {
      fieldNames,
      resolve: (values) => {
        const target = latest.current;
        const { payload } = formWritePayload(values, target, {
          objectSchema: objectSchema as Parameters<typeof formWritePayload>[2]['objectSchema'],
          canEdit: fieldWriteGate(perms, target.objectName, target.mode),
          snapshot: null,
          createBaseline: null,
        });
        const answers = resolveCreateDefaults(objectSchema, payload, {
          currentUserId: perms.userId,
          scope: { current_user: { id, positions } },
          timeZone,
        });
        for (const name of leftBlank) delete answers[name];
        return answers;
      },
    };
  }, [fieldNames, blankKey, userKey, objectSchema, perms, timeZone]);
}
