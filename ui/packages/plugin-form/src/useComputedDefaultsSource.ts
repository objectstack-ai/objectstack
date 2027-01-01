/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The `form` renderer's computed-default source of one record form
 * (objectstack#44589): `settleCreateDefaults` over the payload this form
 * would send for the values it holds now.
 *
 * Every layout that renders a `form` node provides the answer of this hook
 * through `ComputedDefaultsContext`, `null` included: on an edit or view form
 * `null` is what keeps the form from reading the source of a form around it.
 */

import { useMemo, useRef } from 'react';
import type { ComputedDefaultsForm, ComputedDefaultsSource } from '@object-ui/components';
import { useLocalization } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { usePredicateScope } from '@object-ui/react';
import {
  expressionDefaultFields,
  settleCreateDefaults,
  type CreateDefaultsFacts,
  type CreateDefaultsSchema,
} from './expressionDefaults';
import { fieldWriteGate } from './fieldWriteGate';
import { resolveInitialRecord, type InitialRecordSchemaLike } from './initialRecord';
import { isCreateFormMode } from './schemaDefaults';
import { formWritePayload, type FormWriteTarget } from './writePayload';

type RecordFormSchema = Omit<FormWriteTarget, 'mode'> &
  InitialRecordSchemaLike & {
    mode?: 'create' | 'edit' | 'view';
    readOnly?: boolean;
    /** A host slot, never metadata: see `ComputedDefaultsSource.connect`. */
    connectComputedDefaults?: (form: ComputedDefaultsForm) => void;
  };

/**
 * Does this form write a NEW record? Stricter than `isCreateFormMode`, which a
 * read-only form and a stored row handed over as values (a line editor's
 * `mode: 'edit'` with no `recordId`) also satisfy.
 */
function writesNewRecord(form: RecordFormSchema, initial: Record<string, unknown>): boolean {
  if (form.mode === 'view' || form.readOnly) return false;
  return form.mode === 'create' || (isCreateFormMode(form) && initial.id == null);
}

/** What this session knows about an insert: the acting user and the organization's day. */
export function useCreateDefaultsFacts(): CreateDefaultsFacts {
  const { userId: currentUserId } = usePermissions();
  const { organizationTimezone: timeZone } = useLocalization();
  const user = (usePredicateScope() as { current_user?: { id?: unknown; positions?: unknown } } | undefined)?.current_user;
  // Keyed on the two members read, so a rebuilt scope object changes nothing.
  const userKey = JSON.stringify([user?.id ?? null, user?.positions ?? null]);
  return useMemo(() => {
    const [id, positions] = JSON.parse(userKey) as [unknown, unknown];
    return { currentUserId, timeZone, scope: { current_user: { id, positions } } };
  }, [currentUserId, timeZone, userKey]);
}

export function useComputedDefaultsSource(
  form: RecordFormSchema,
  objectSchema: CreateDefaultsSchema | null | undefined,
): ComputedDefaultsSource | null {
  const perms = usePermissions();
  const facts = useCreateDefaultsFacts();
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

  return useMemo(() => {
    if (fieldNames.size === 0) return null;
    const leftBlank = JSON.parse(blankKey) as string[];
    return {
      fieldNames,
      connect: (rendered) => latest.current.connectComputedDefaults?.(rendered),
      resolve: (values) => {
        const target = latest.current;
        const { payload } = formWritePayload(values, target, {
          objectSchema: objectSchema as Parameters<typeof formWritePayload>[2]['objectSchema'],
          canEdit: fieldWriteGate(perms, target.objectName, target.mode),
          snapshot: null,
          createBaseline: null,
        });
        const answers = settleCreateDefaults(objectSchema, payload, facts);
        for (const name of leftBlank) if (answers[name] !== null) delete answers[name];
        return answers;
      },
    };
  }, [fieldNames, blankKey, objectSchema, perms, facts]);
}
