// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `field:record-condition` — a condition over the records of the object named in the
 * form's `object_name`, built from that object's fields with the flow editor's
 * `ConditionBuilder` and stored as the same CEL text a person could type.
 *
 * The stored text belongs to the person: opening the form never rewrites it, text the
 * builder cannot show opens in its expression editor, and picking another object keeps
 * it. What the new object lacks is named under the control instead, and only by an
 * answer: where the object's fields could not be read, nothing is said about them.
 *
 * Only `record.` is offered: an assignment rule is judged by the server against the new
 * record alone, with no user and no prior values.
 *
 * The builder's words come from the `setup-access` catalogues, so they follow the
 * console language; Studio's own table holds English and Chinese only.
 */

import * as React from 'react';
import { cn } from '@object-ui/components';
import { collectPredicateFieldRefs } from '@object-ui/core';
import { TextAreaField, toDomProps, type FieldWidgetComponentProps } from '@object-ui/fields';
import { TriangleAlert } from 'lucide-react';
import { ConditionBuilder, type ConditionWords } from '../../metadata-admin/inspectors/ConditionBuilder.js';
import { useObjectFields } from '../../metadata-admin/previews/useObjectFields.js';
import { SetupAccessInlineFrame, useSetupAccessWords, type SetupAccessKey } from '../positions/setupAccessWords.js';

const RECORD_ONLY = { context: [] } as const;
const ROOTS = ['record'];

/** What the builder and its expression editor can say here, by the key Studio reads it under. */
const WORDS: Readonly<Record<string, SetupAccessKey<'assignmentRule'>>> = {
  'engine.inspector.condition.builder': 'condition.builder',
  'engine.inspector.condition.expression': 'condition.expression',
  'engine.inspector.condition.always': 'condition.always',
  'engine.inspector.condition.and': 'condition.and',
  'engine.inspector.condition.or': 'condition.or',
  'engine.inspector.condition.subjectPlaceholder': 'condition.pickField',
  'engine.form.searchFields': 'condition.searchFields',
  'engine.inspector.combo.noMatch': 'condition.noMatch',
  'engine.inspector.condition.remove': 'condition.remove',
  'engine.inspector.condition.valuePlaceholder': 'condition.value',
  'engine.inspector.condition.optionPlaceholder': 'condition.pickOption',
  'engine.inspector.condition.optionLabelLiteral': 'condition.labelLiteral',
  'engine.inspector.condition.optionUnknownLiteral': 'condition.unknownLiteral',
  'engine.inspector.condition.optionUseValue': 'condition.useValue',
  'engine.inspector.condition.add': 'condition.add',
  'engine.inspector.condition.op.equals': 'condition.equals',
  'engine.inspector.condition.op.notEquals': 'condition.notEquals',
  'engine.inspector.condition.op.greaterThan': 'condition.greaterThan',
  'engine.inspector.condition.op.lessThan': 'condition.lessThan',
  'engine.inspector.condition.op.truthy': 'condition.isSet',
  'engine.inspector.condition.op.falsy': 'condition.isNotSet',
  'engine.inspector.condition.op.isTrue': 'condition.isTrue',
  'engine.inspector.condition.op.isFalse': 'condition.isFalse',
  'engine.inspector.condition.op.isNotEmpty': 'condition.isNotEmpty',
  'engine.inspector.condition.op.isEmpty': 'condition.isEmpty',
  'engine.inspector.condition.op.contains': 'condition.contains',
  'engine.inspector.condition.op.notContains': 'condition.notContains',
  'engine.condition.celLabel': 'condition.celLabel',
  'engine.condition.advancedHint': 'condition.celAdvanced',
  'perm.cel.valid': 'condition.celValid',
  'perm.cel.suggestions': 'condition.celSuggestions',
  'perm.cel.kind.field': 'condition.celField',
  'perm.cel.kind.root': 'condition.celScope',
  'perm.cel.kind.function': 'condition.celFunction',
  'engine.celLint.invalidCel': 'condition.celBroken',
  'engine.celLint.notTheRow': 'condition.celNotTheRow',
  'engine.celRefusal.unknownField': 'condition.celUnknownField',
  'engine.celRefusal.unknownFieldOnObject': 'condition.celUnknownFieldOn',
  'engine.celRefusal.didYouMean': 'condition.celDidYouMean',
  'engine.celRefusal.bareReference': 'condition.celBareName',
  'engine.celRefusal.unknownFunction': 'condition.celUnknownFunction',
  'engine.celRefusal.unknownFunctionRemedy': 'condition.celUnknownFunctionFix',
  'engine.celRefusal.methodCallOn': 'condition.celCallWith',
  'engine.celRefusal.methodCall': 'condition.celCall',
  'engine.celRefusal.templateBrace': 'condition.celBraces',
  'engine.celRefusal.listEquality': 'condition.celListCompare',
  'engine.celRefusal.invalidCel': 'condition.celInvalid',
  'engine.celRefusal.optionalRead': 'condition.celOptionalRead',
  'engine.celRefusal.optionalReadNullTest': 'condition.celOptionalNullTest',
  'engine.celRefusal.optionalReadGuarded': 'condition.celOptionalGuard',
  'engine.celRefusal.optionalReadDefault': 'condition.celOptionalDefault',
  'engine.celRefusal.optionalReadUnresolved': 'condition.celOptionalUnresolved',
  'engine.celRefusal.optionalReadFilter': 'condition.celOptionalFilter',
};

/** Each hole filled with itself: the expression editor fills these sentences later. */
const HOLES = Object.fromEntries(
  ['identifier', 'canonical', 'field', 'objectName', 'suggestion', 'name', 'receiver', 'ref', 'detail', 'reference', 'operator', 'answer', 'rewrite', 'plain', 'guarded', 'defaulted', 'nullTest', 'unresolvedReference', 'filterComparison']
    .map((hole) => [hole, `{${hole}}`]),
);

export function RecordConditionField(props: FieldWidgetComponentProps<string>): React.ReactElement {
  const { dependentValues: _record, ...text } = props;
  return (
    <SetupAccessInlineFrame fallback={<TextAreaField {...text} disabled />}>
      <RecordCondition {...props} />
    </SetupAccessInlineFrame>
  );
}

function RecordCondition(props: FieldWidgetComponentProps<string>): React.ReactElement {
  const { value, onChange, disabled, className, dependentValues } = props;
  const { say } = useSetupAccessWords('assignmentRule');
  const objectName = String(dependentValues?.object_name ?? '');
  const { fields, loading, error } = useObjectFields(objectName || undefined);
  const { name, className: _className, ...dom } = toDomProps(props);
  const text = value ?? '';
  const words = React.useCallback<ConditionWords>((key, vars) => {
    const word = Object.prototype.hasOwnProperty.call(WORDS, key) ? WORDS[key] : undefined;
    return word && say(word, vars ?? HOLES);
  }, [say]);
  // An empty "Condition" takes every record. An empty "Open Work" counts nothing, and
  // the server refuses it beside "Least loaded".
  const empty = name === 'load'
    ? say(dependentValues?.strategy === 'least_loaded' ? 'condition.required' : 'condition.none')
    : undefined;

  // `id` is on every record and in no object's field list.
  const known = new Set(['id', ...fields.map((f) => f.name)]);
  const answered = !loading && !error && fields.length > 0;
  const missing = answered ? collectPredicateFieldRefs([text]).filter((ref) => !known.has(ref)) : [];

  return (
    <div {...dom} role="group" className={cn('space-y-1.5', className)}>
      {objectName ? (
        // Keyed by the object: the text is read afresh against the fields now offered.
        <ConditionBuilder
          key={objectName}
          value={text}
          onCommit={onChange}
          objectName={objectName}
          fields={fields}
          subjects={RECORD_ONLY}
          scope="record"
          roots={ROOTS}
          disabled={disabled}
          words={words}
          emptyText={empty}
        />
      ) : (
        <>
          {text && <pre className="whitespace-pre-wrap break-words rounded bg-muted/40 px-2 py-1 font-mono text-xs">{text}</pre>}
          <p className="text-sm text-muted-foreground">{say('objectFirst')}</p>
        </>
      )}
      {missing.length > 0 && (
        <p role="status" className="flex items-start gap-2 rounded-md bg-warning-subtle px-3 py-2 text-sm text-warning-subtle-foreground" data-testid="record-condition-missing-fields">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{say('fieldsMissing', { fields: missing.join(', ') })}</span>
        </p>
      )}
    </div>
  );
}
