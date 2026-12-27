// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ParamCallerCheckField: an action param's `checkAsCaller` (objectstack#42877).
 *
 * The action's door reads the record ids a reference param carries as the
 * person who runs the action. An absent key means it does; `false` is the
 * author's exemption. So the control is Default (which removes the key) and
 * Off, never a two-state checkbox: that would draw the default as off.
 *
 * Drawn on a param that carries a record id, as the parse accepts the key: the
 * param's own `type` when it states one, else the type of the field it is bound
 * to. A stored key is drawn whatever the param is, so an author who changes the
 * type can still remove it: the save refuses it on any other param.
 */

import { REFERENCE_VALUE_TYPES } from '@objectstack/spec/browser-safe';
import type { ActionParam } from '@object-ui/types';
import { t, type SupportedLocale } from '../i18n.js';
import { defaultOnOptions, fieldHistoryChoiceOf, fieldHistoryValueOf } from '../fieldHistoryChoice.js';
import { useObjectFields } from '../previews/useObjectFields.js';
import { InspectorSelectField } from './_shared.js';

export function ParamCallerCheckField({ param, objectName, onChange, disabled, locale }: {
  param: ActionParam;
  /** The action's own object, which holds a bound field unless the param names another. */
  objectName: string | undefined;
  /** Called with the whole next param; Default leaves no `checkAsCaller` key in it. */
  onChange: (next: ActionParam) => void;
  disabled?: boolean;
  locale: SupportedLocale;
}) {
  const boundField = param.type ? undefined : param.field;
  const { fields } = useObjectFields(boundField ? param.objectOverride || objectName : undefined);
  const type = param.type || fields.find((f) => f.name === boundField)?.type;
  const { checkAsCaller, ...rest } = param;
  if (checkAsCaller === undefined && !(type && REFERENCE_VALUE_TYPES.has(type))) return null;

  return (
    <div className="space-y-1" data-testid="param-caller-check">
      <InspectorSelectField
        label={t('engine.inspector.action.paramCallerCheck', locale)}
        value={fieldHistoryChoiceOf(checkAsCaller)}
        options={defaultOnOptions(checkAsCaller, locale)}
        onCommit={(choice) => {
          const next = fieldHistoryValueOf(choice);
          onChange(next === undefined ? rest : { ...rest, checkAsCaller: next });
        }}
        disabled={disabled}
      />
      <div className="text-[11px] text-muted-foreground/70">{t('engine.inspector.action.paramCallerCheckHint', locale)}</div>
    </div>
  );
}
