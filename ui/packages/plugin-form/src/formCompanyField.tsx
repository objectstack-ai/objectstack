/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The company of a new record, on its create form (objectstack#44086).
 *
 * The record's company is a column the platform fills in, so no layout names it.
 * Under a host that answers for it ({@link FormCompanyFieldContext}) and in an
 * organization with two or more companies, every record form that creates adds
 * the field as its last one.
 *
 * - It shows the company the server would give the record, asked with the
 *   records the form points at, since a company comes from one of those or from
 *   the owner. Asked again when one of them changes, not at each keystroke.
 * - The form's value is what the person chose and nothing else, so a form
 *   nobody touched sends no company and the server fills it in as it always has.
 * - Where the server knows none, a choice is required. Only here: the API
 *   creates such a record without a company. It is not asked for where this
 *   person has nothing to choose or belongs to no company: the field then says
 *   that the record has none.
 * - An answer that could not be read requires nothing, and the save goes on.
 *
 * A line of a master-detail form has no field: its company is its master's.
 *
 * ⛔ Not a permission. The server offers the companies this person may name
 * (objectstack#46272) and refuses any other. A company the record gets anyway, of
 * a customer of another company for example, is shown and is not sent.
 */

import * as React from 'react';
import { Combobox } from '@object-ui/components';
import { offersOwningCompany } from '@object-ui/core';
import type { FieldWidgetComponentProps } from '@object-ui/fields';
import { createSafeTranslation } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { useSafeFieldLabel } from '@object-ui/react';
import type { FormField } from '@object-ui/types';
import { fieldWriteGate } from './fieldWriteGate';
import { FormCompanyFieldContext, type FormCompanyAnswer, type FormCompanyHost } from './formCompanyFieldContext';
import { OWNING_COMPANY_FIELD } from './writePayload';

/** The widget type of the field (`field:record-company`). */
export const RECORD_COMPANY_WIDGET_TYPE = 'record-company';

// Rows byte-identical to the `en` pack (`pnpm check:i18n-keys`).
const useCompanyTranslation = createSafeTranslation(
  {
    'form.company.choose': 'Choose the company this record belongs to.',
    'form.company.filledIn': 'Filled in for this record. You can choose another company.',
    'form.company.placeholder': 'Choose a company',
    'form.company.search': 'Search companies',
    'form.company.noMatch': 'No company found',
    'form.company.unread': 'The company could not be looked up. It is filled in when the record is saved, where one can be told.',
    'console.moveCompany.noCompany': 'No company',
  },
  'form.company.choose',
);

type Values = Record<string, unknown>;
interface FormObject {
  fields?: Record<string, Record<string, unknown> | undefined>;
  [key: string]: unknown;
}

/** One form's questions to its host: each asked once, whoever needs the answer. */
class CompanyQuestions {
  private readonly asked = new Map<string, Promise<FormCompanyAnswer | null>>();

  constructor(
    private readonly host: FormCompanyHost,
    private readonly objectName: string,
    private readonly references: readonly string[],
  ) {}

  /** What the answer depends on: the records the form points at, by id. */
  keyOf(values: Values | null | undefined): string {
    const record: Values = {};
    for (const name of this.references) {
      const value = values?.[name];
      const id = value && typeof value === 'object' ? (value as { id?: unknown }).id : value;
      if ((typeof id === 'string' && id !== '') || typeof id === 'number') record[name] = id;
    }
    return JSON.stringify(record);
  }

  /** The answer, or `null` when it could not be read; a failed question is asked again next time. */
  ask(key: string): Promise<FormCompanyAnswer | null> {
    let answer = this.asked.get(key);
    if (!answer) {
      answer = this.host.ask(this.objectName, JSON.parse(key) as Values).catch(() => {
        this.asked.delete(key);
        return null;
      });
      this.asked.set(key, answer);
    }
    return answer;
  }
}

const needsChoice = (answer: FormCompanyAnswer | null): boolean =>
  answer !== null && answer.companyId === null && answer.companies.length > 0 && !answer.noOwnCompany;

/** Is the record created without a company, and nobody asked for one? */
const staysWithout = (answer: FormCompanyAnswer): boolean => answer.companyId === null && !needsChoice(answer);

/** What the field hands its widget beside the column's own definition. */
interface CompanyFieldCarrier {
  questions: CompanyQuestions;
  onAnswer: (answer: FormCompanyAnswer | null) => void;
}

/** The fields of a create form with the company as the last one, or `fields` as they are where it is not offered. */
export function useFormCompanyField(
  form: { mode?: string; readOnly?: boolean; objectName: string },
  objectSchema: FormObject | null | undefined,
): (fields: FormField[]) => FormField[] {
  const host = React.useContext(FormCompanyFieldContext);
  const perms = usePermissions();
  const { t } = useCompanyTranslation();
  const { fieldLabel } = useSafeFieldLabel();
  const [required, setRequired] = React.useState(false);
  const { objectName } = form;
  const def = objectSchema?.fields?.[OWNING_COMPANY_FIELD];
  const mayWrite = fieldWriteGate(perms, objectName, 'create');
  const offered = !!host
    && form.mode === 'create'
    && !form.readOnly
    && !('lineHeader' in form)
    && offersOwningCompany(OWNING_COMPANY_FIELD, def, objectSchema)
    && (!mayWrite || (mayWrite(OWNING_COMPANY_FIELD) && perms.checkField(objectName, OWNING_COMPANY_FIELD, 'read')));

  const questions = React.useMemo(() => {
    if (!offered || !host) return null;
    const references = Object.entries(objectSchema?.fields ?? {})
      .filter(([name, field]) => name !== OWNING_COMPANY_FIELD && typeof field?.reference === 'string')
      .map(([name]) => name);
    return new CompanyQuestions(host, objectName, references);
  }, [offered, host, objectSchema, objectName]);

  if (!questions) return (fields) => fields;
  const carrier: CompanyFieldCarrier = { questions, onAnswer: (answer) => setRequired(needsChoice(answer)) };
  const label = fieldLabel(objectName, OWNING_COMPANY_FIELD, typeof def?.label === 'string' ? def.label : OWNING_COMPANY_FIELD);
  const company = {
    name: OWNING_COMPANY_FIELD,
    label,
    type: RECORD_COMPANY_WIDGET_TYPE,
    required,
    validation: {
      // Asked here too: a form saved before the answer came waits for it.
      validate: async (value: unknown, values: Values) =>
        !!value || !needsChoice(await questions.ask(questions.keyOf(values))) || t('form.company.choose'),
    },
    field: { name: OWNING_COMPANY_FIELD, type: RECORD_COMPANY_WIDGET_TYPE, label, ...carrier },
  } as unknown as FormField;
  return (fields) => [...fields.filter((field) => field.name !== OWNING_COMPANY_FIELD), company];
}

/** The control: the company chosen, or else the one the record would be given. */
export function RecordCompanyField({
  value, onChange, field, disabled, readonly, dependentValues, ...control
}: FieldWidgetComponentProps) {
  const { t } = useCompanyTranslation();
  const { questions, onAnswer } = field as unknown as CompanyFieldCarrier;
  const key = questions.keyOf(dependentValues as Values | undefined);
  const [read, setRead] = React.useState<{ key: string; answer: FormCompanyAnswer | null } | null>(null);
  const onAnswerRef = React.useRef(onAnswer);
  onAnswerRef.current = onAnswer;

  React.useEffect(() => {
    let live = true;
    void questions.ask(key).then((answer) => {
      if (!live) return;
      setRead({ key, answer });
      onAnswerRef.current(answer);
    });
    return () => { live = false; };
  }, [questions, key]);

  // The last answer stays drawn while the next one is on its way.
  const answer = read?.answer ?? null;
  const settled = read?.key === key;
  const chosen = typeof value === 'string' ? value : '';
  const companies = answer?.companies ?? [];
  // What the record gets anyway, where this person could not choose it: the one option that is no choice.
  const given = answer?.companyId && !companies.some((company) => company.id === answer.companyId)
    ? { id: answer.companyId, name: answer.companyName ?? answer.companyId }
    : null;
  const { id, name, 'aria-invalid': refused } = control as { id?: string; name?: string; 'aria-invalid'?: boolean };
  const hint = !settled ? null
    : !answer ? t('form.company.unread')
      : chosen ? null
        : answer.companyId ? (companies.some((company) => company.id !== answer.companyId) ? t('form.company.filledIn') : null)
          // A refused form says the same sentence below the control.
          : refused || !needsChoice(answer) ? null : t('form.company.choose');
  const aria = Object.fromEntries(Object.entries(control).filter(([prop]) => prop.startsWith('aria-')));
  return (
    <div className="grid gap-1.5">
      <Combobox
        {...aria}
        id={id}
        name={name}
        className="w-full"
        options={[...(given ? [given] : []), ...companies].map((company) => ({ value: company.id, label: company.name }))}
        value={chosen || answer?.companyId || ''}
        onValueChange={(next) => onChange(next === given?.id ? '' : next)}
        placeholder={String(answer && staysWithout(answer) ? t('console.moveCompany.noCompany') : t('form.company.placeholder'))}
        searchPlaceholder={String(t('form.company.search'))}
        emptyText={String(t('form.company.noMatch'))}
        disabled={disabled || readonly || !answer || companies.length === 0}
        data-testid="record-company-choice"
      />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
