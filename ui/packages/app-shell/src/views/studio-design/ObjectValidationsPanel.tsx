/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Data pillar — Validations view.
 *
 * Edits `ObjectSchema.validations` (spec `ValidationRuleSchema`, a discriminated
 * union on `type`). Every rule type in the spec is authorable here — not just
 * `script` — so the no-code surface is a faithful config panel for the metadata:
 *
 *   - script        — a CEL FAIL predicate (TRUE ⇒ the write is rejected).
 *   - cross_field   — a CEL predicate plus the participating fields.
 *   - state_machine — a status field + the states a record may start in +
 *                     allowed from→to transitions.
 *   - format        — a field + a built-in format or a regex pattern.
 *   - json_schema   — a JSON field validated against a JSON Schema.
 *   - conditional   — a CEL guard + a nested rule applied when it holds.
 *
 * Adding a rule starts from the "New" menu, which opens on a few common rules in
 * plain words (objectui#11861, `validationPresets.ts`) and keeps every spec type
 * under "Advanced" — see "Starting points" below. A new rule starts on
 * Create + Update (objectui#11820). A new rule is NOT written to the object
 * draft until the author has filled in what its type needs: a type whose rule
 * carries a CEL guard (`script`, `cross_field`, `conditional`) waits for a
 * condition, and a type whose rule names one field (`state_machine`, `format`,
 * `json_schema`) waits for that field and an error message — see "A new rule
 * waits until it is complete" below. Each is seeded with a skeleton the spec
 * accepts, so the object-draft save never 422s. The common fields
 * (name / label / message / severity / events / priority / active) are shared
 * by all types; the type-specific fields render below them. CEL conditions
 * reuse the metadata-admin `ConditionBuilder`, fed the DRAFT field list so
 * unpublished fields are pickable.
 *
 * Persistence: like actions, validations live ON the object draft — this panel
 * calls `onPatch({ validations })` and the Data pillar's Save draft owns the
 * write. Nothing here fetches or saves on its own.
 *
 * ## A new rule waits until it is complete (objectui#11820, objectstack#26731)
 *
 * A guard-bearing rule used to be written at once with the placeholder guard
 * `'false'`: the draft autosave stored a rule that can never fire, and nothing
 * on screen said so. Now the new rule is held HERE, in the panel, until its
 * guard is non-empty (for `conditional`, its `then` rule's guard too). It is
 * listed and editable like any rule, marked as not saved, and the editor shows
 * the line the Data pillar uses for an edit it holds (objectui#11786,
 * `engine.studio.held.lineExplicit`) plus that hold's input hint under the guard. The
 * first edit that gives it a guard writes it to the draft; from then on it is an
 * ordinary rule.
 *
 * The field-bearing types (`state_machine`, `format`, `json_schema`) were
 * still written at once, seeded with the object's first field and no message,
 * so the autosave stored a live rule on a field the author never chose
 * (objectstack#26731 saw `created_at`). They now take the same hold: a new one
 * starts with no field, and waits for a field and an error message, with the
 * hint under whichever input it waits on. See {@link missingPart}.
 *
 * Why the panel and not the pillar's hold: the pillar holds a draft its write
 * guard would refuse (`objectHeldEdit` in `metadataError.ts`) and routes "Show
 * me" to a field. A rule that has never been written is not an edit of that
 * draft, and nothing it needs lives in the draft yet. So leaving the Rules view,
 * or the object, before the rule is complete drops it; the panel registers it
 * with the shell's leave guard (`chrome/unsavedEdits.ts`), which asks first
 * (objectstack#46635). Publish does not wait for it (it was never in the draft,
 * and the line says it is not saved).
 *
 * A `state_machine` rule also waits for a starting state while the publish door
 * would refuse it without one (`owesStartingStates` in `stateMachineEntry.ts`).
 *
 * An EXISTING rule is edited exactly as before, including a type switch, which
 * still seeds the `'false'` placeholder and the first field: a rule already in
 * the draft must stay saveable while it is being reshaped. The one edit held is
 * one that would leave it owing a starting state (`useHeldRuleEdits`): the
 * draft keeps the rule as it was, so the object's other changes still publish.
 *
 * ## Starting points (objectui#11861)
 *
 * "New" opens on the presets of `validationPresets.ts` — each a rule of a type
 * the spec already has, labelled by what it does rather than by its type — and
 * the per-type list, unchanged, under "Advanced". A preset is applied through
 * the same door as a type: the new-rule skeleton, then the keys the preset
 * fills. So the hold above covers it as it covers any new rule: a preset that
 * fills its condition from the object's fields is written at once, and one that
 * leaves it empty is held, and opens with the condition editor focused. A preset
 * whose fields the object lacks is listed disabled, saying what it needs.
 *
 * ## An installed object: the package's rules, and the customer's (objectstack#39471)
 *
 * On an object of a read-only package the Data pillar mounts this panel with
 * the customer's rules as `draft.validations` (the object's extension in the
 * base's paired `.custom` package, `pairValidations.ts`) and the package's
 * own rules as `packageRules`. The package's rules are listed first, marked as
 * the package's, and open read-only, whatever `disabled` says. A new rule, a
 * derived name or a typed one never takes a name a package rule holds, and a
 * name the panel derives ends in `__c` (objectstack#39661): the extension door
 * refuses a customer rule under a package rule's name or without the suffix,
 * and the registry never lets one replace or switch off a package rule. A
 * customer rule the server reports as held (`heldRules`, objectstack#39738:
 * the served object read's rule provenance) does not run: it is listed beside
 * the package's rule, marked as not running and why, naming the package whose
 * rule runs, and stays editable so it can be renamed or deleted. A customer
 * rule not yet published under a package rule's name is only refused, as the
 * extension door refuses it at Save. The two share a name, so a package rule
 * is selected by a key of its own ({@link PACKAGE_RULE_KEY}).
 */

import React from 'react';
import { Plus, Trash2, ShieldAlert, ChevronDown, ChevronRight, AlertCircle } from 'lucide-react';
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@object-ui/components';
import { ConditionBuilder, RECORD_CONDITION_SUBJECTS } from '../metadata-admin/inspectors/ConditionBuilder.js';
import { expressionSource, writeExpressionSource } from '../metadata-admin/inspectors/expression-envelope.js';
import {
  DraftVerdictBodyContext,
  DraftVerdictContext,
  serverHoldAt,
  valueAtPath,
  type ServerDiagnosticEntry,
} from '../metadata-admin/draftVerdict.js';
import { readFields, toFieldNameOrEmpty } from '../metadata-admin/previews/object-fields-io.js';
import { declaredFieldOptions } from '../metadata-admin/previews/useObjectFields.js';
import { t, tFormat, useMetadataLocale } from '../metadata-admin/i18n.js';
import type { ExpressionInput } from '@objectstack/spec/shared';
import { ScriptValidationSchema, type ScriptValidationParsed } from '@objectstack/spec/data';
import { VALIDATION_PRESETS, type PresetPlan, type ValidationPreset } from './validationPresets.js';
import { romanizeHan, useWhenRomanizerLands } from '../metadata-admin/romanizeHan.js';
import { StudioEmptyState, StudioEmptyStateAction } from './StudioEmptyState.js';
import { customerRuleSuffix } from './pairValidations.js';
import { ruleTypeBadgeLabel } from './ruleTypeBadge.js';
import { StartingStatesField } from './StartingStatesField.js';
import { TransitionsField } from './TransitionsField.js';
import { owesStartingStates, useHeldRuleEdits } from './stateMachineEntry.js';
import { useRegisterUnsavedEdits } from '../../chrome/unsavedEdits.js';

/** objectstack#39661 — the selection key of a package rule is its name behind this prefix, never a rule name's spelling. */
const PACKAGE_RULE_KEY = 'package:';

/**
 * objectui#11781 — the look a disabled control takes: the pair the
 * `@object-ui/components` primitives (`Input`, `SelectTrigger`, `Textarea`)
 * carry, and so the one the read-only field inspector's inputs wear. This
 * panel's text controls are plain elements, which keep the editable look
 * (white fill, dark text) when disabled unless they are given it too. Its
 * pickers are the primitive itself ({@link RulePicker}) and wear its look
 * without help. Plain checkboxes are left to the browser's own disabled look,
 * as the inspector's are.
 */
const DISABLED_LOOK = 'disabled:cursor-not-allowed disabled:opacity-50';

/** The rule editor's scrolling body. */
const EDITOR_BODY = 'flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4';

/** The item a stored value none of a picker's options carries is shown by. */
const OUTSIDE_OPTIONS = 'outside';

/**
 * objectui#11865 — one of the rule editor's pickers (type, field, format,
 * severity), drawn with the shared `Select`, the control the condition
 * builder beside it already picks with. It used to be a browser-native
 * `<select>`. What a pick writes is unchanged: `onPick` receives the picked
 * option's own `value`, the string the native control's `change` carried, and
 * re-picking the current option writes nothing, as it did there.
 *
 * - Items carry their option's INDEX, not its value. The field and format
 *   pickers open on an option whose value is `''`, which `SelectItem`
 *   refuses; an index cannot collide with a field's name, as any stand-in
 *   string could.
 * - A stored value none of the options carries gets an item of its own,
 *   labelled with the value, so the trigger shows what the rule holds. The
 *   native control showed its first option instead ("pick a field", "none",
 *   "error"), which is not what the rule says. Picking that item writes
 *   nothing.
 * - Read-only follows the primitive (objectui#11781): `disabled` disables
 *   the trigger, which wears `SelectTrigger`'s own disabled look.
 * - Each caller keeps the picker inside its `<label>`, which names the
 *   trigger as it named the native control.
 */
function RulePicker({
  value,
  options,
  onPick,
  disabled,
  className,
  testId,
}: {
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  onPick: (value: string) => void;
  disabled?: boolean;
  className: string;
  testId: string;
}) {
  const at = options.findIndex((o) => o.value === value);
  const outside = at === -1 && value !== '';
  return (
    <Select
      value={at !== -1 ? String(at) : outside ? OUTSIDE_OPTIONS : ''}
      onValueChange={(token) => {
        // `undefined` for the outside item: it is the stored value, so there is nothing to write.
        const picked = options[Number(token)];
        if (picked) onPick(picked.value);
      }}
      disabled={disabled}
    >
      <SelectTrigger data-testid={testId} className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {outside && <SelectItem value={OUTSIDE_OPTIONS}>{value}</SelectItem>}
        {options.map((o, i) => (
          <SelectItem key={`${i}:${o.value}`} value={String(i)}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The classes a full-width picker takes, to sit at the height of the editor's inputs. */
const PICKER_FULL = 'h-7 px-2 py-1 text-[12px]';

type RuleType = 'script' | 'cross_field' | 'state_machine' | 'format' | 'json_schema' | 'conditional';

interface ValidationRuleDraft {
  type?: string;
  name?: string;
  label?: string;
  description?: string;
  message?: string;
  /**
   * `ExpressionInput`, not `string`: the spec's validation-rule `condition` is
   * `ExpressionInputSchema`, so a rule loaded off a saved object carries the
   * ADR-0089 envelope. Typing it `string` was the same over-narrow local
   * mirror #3202 / #3216 closed elsewhere, and it made the guard render empty
   * here (#3218).
   */
  condition?: ExpressionInput;
  /**
   * The `conditional` rule type's guard — a SECOND live spelling, not an alias.
   * `ConditionalValidationSchema` spells it `when` and refuses `condition` BY
   * NAME on that shape (an `unrecognized_keys` issue whose message suggests the
   * rename); symmetrically `ScriptValidationSchema` refuses `when`. So neither
   * key may be assumed — read and write the guard through `guardKey(rule.type)`.
   */
  when?: ExpressionInput;
  severity?: 'error' | 'warning' | 'info';
  active?: boolean;
  events?: string[];
  priority?: number;
  // type-specific
  field?: string;
  fields?: string[];
  regex?: string;
  format?: string;
  transitions?: Record<string, string[]>;
  initialStates?: string[];
  schema?: Record<string, unknown>;
  then?: unknown;
  otherwise?: unknown;
  [key: string]: unknown;
}

interface FieldOpt {
  name: string;
  label?: string;
  hidden?: boolean;
  /** The field's declared type and `multiple` flag — what `ConditionBuilder`
   *  words and compiles its value-less operators by (objectui#11894). The New
   *  menu's presets also pick their fields by `type` (objectui#11861). */
  type?: string;
  multiple?: boolean;
  /** Read by the New menu's presets only (objectui#11861), to pick their fields. */
  system?: boolean;
  /** The field's declared choices — the condition builder's value cell picks
   *  from them on a choice field and stores the value (objectstack#39405). */
  options?: Array<{ value: string; label: string }>;
}

/** Rule types, in menu order. `json_schema` matches the spec literal (not `json`). */
const RULE_TYPES: ReadonlyArray<{ value: RuleType; labelKey: string }> = [
  { value: 'script', labelKey: 'engine.studio.rules.typeScript' },
  { value: 'cross_field', labelKey: 'engine.studio.rules.typeCrossField' },
  { value: 'state_machine', labelKey: 'engine.studio.rules.typeStateMachine' },
  { value: 'format', labelKey: 'engine.studio.rules.typeFormat' },
  { value: 'json_schema', labelKey: 'engine.studio.rules.typeJsonSchema' },
  { value: 'conditional', labelKey: 'engine.studio.rules.typeConditional' },
];

/** The example the empty message box shows, one per rule type that has its own. */
const MESSAGE_EXAMPLE: Readonly<Partial<Record<RuleType, string>>> = {
  cross_field: 'engine.studio.rules.messageExample.crossField',
  state_machine: 'engine.studio.rules.messageExample.stateMachine',
  format: 'engine.studio.rules.messageExample.format',
  json_schema: 'engine.studio.rules.messageExample.jsonSchema',
};

/** An event a validation rule may run on: the spec's enum, not a local list. */
type RuleEvent = ScriptValidationParsed['events'][number];

/**
 * objectui#11923 — the "Runs on" row reads the spec's `events` contract
 * (`events` in `BASE_VALIDATION_SHAPE`, which every rule type spreads). A local
 * list here offered `delete`, which the spec refuses (the server's rule
 * validator runs only on insert and update), and showed a rule with no `events`
 * key as running on nothing, while the spec defaults it to both and the server
 * runs it on both.
 *
 * Both halves come off the spec's own schema: the enum's options are the boxes
 * the row offers, and what the schema makes of an absent key is what the row
 * shows for one. Read on first use rather than at import, as the spec builds
 * its schemas lazily. `ScriptValidationSchema` is read because every rule type
 * spreads the same key; `ObjectValidationsPanel.runsOn-11923.test.tsx` pins
 * that every type's schema agrees.
 */
let runsOnSpec: { offered: readonly RuleEvent[]; absent: readonly RuleEvent[] } | undefined;
function runsOnContract(): { offered: readonly RuleEvent[]; absent: readonly RuleEvent[] } {
  if (!runsOnSpec) {
    const events = ScriptValidationSchema.shape.events;
    runsOnSpec = { offered: events.unwrap().element.options, absent: events.parse(undefined) };
  }
  return runsOnSpec;
}

/**
 * The events a rule runs on, as the "Runs on" boxes show them: its own list, or
 * the spec's default when it names none. The one place the row reads `events`,
 * so no box falls back on its own.
 *
 * A stored value the spec does not offer (a `delete` written before
 * objectui#11923) has no box. The server never ran a rule on it, so the boxes
 * still show what the rule runs on; an unrelated edit keeps it, and the next
 * write from this row leaves it out (see `writeRunsOn`).
 */
function ruleRunsOn(rule: ValidationRuleDraft): readonly string[] {
  if (rule.events === undefined) return runsOnContract().absent;
  return Array.isArray(rule.events) ? rule.events : [];
}

/**
 * The full list a tick or an untick on the "Runs on" row writes: every offered
 * event whose box is checked afterwards, in the spec's order. Unticking the last
 * box writes `[]`, which the spec accepts and the server reads as running on
 * nothing; it is not the absent key, so the row then shows no box checked.
 */
function writeRunsOn(rule: ValidationRuleDraft, event: RuleEvent, on: boolean): RuleEvent[] {
  const current = ruleRunsOn(rule);
  return runsOnContract().offered.filter((ev) => (ev === event ? on : current.includes(ev)));
}

/**
 * The events a NEW rule starts on: Create + Update (objectui#11820). They are
 * also the spec's own default for a rule that names none (`events` in
 * `BASE_VALIDATION_SHAPE`), so writing them changes nothing the server runs —
 * it makes the "Runs on" boxes say what the rule does.
 */
const NEW_RULE_EVENTS = ['insert', 'update'] as const;
const BUILTIN_FORMATS = ['', 'url', 'email', 'phone', 'json'] as const;

/** The rule types whose rule carries a CEL guard (`guardKey` names its key). */
const GUARDED_TYPES: ReadonlySet<string> = new Set(['script', 'cross_field', 'conditional']);

/**
 * The rule types whose rule names one `field` and carries no guard. A new one
 * waits for that field and an error message (objectstack#26731).
 */
const FIELD_RULE_TYPES: ReadonlySet<string> = new Set(['state_machine', 'format', 'json_schema']);

/** What a new, not-yet-saved rule still lacks ({@link missingPart}). */
type MissingPart = 'rule' | 'then' | 'field' | 'message' | 'startingStates';

/** The held line's clause and the rule list's not-saved mark, per {@link MissingPart}. */
const MISSING_WORDING: Readonly<Record<MissingPart, { clause: string; mark: string }>> = {
  rule: { clause: 'engine.studio.held.needsCondition', mark: 'engine.studio.rules.notSaved' },
  then: { clause: 'engine.studio.held.needsThenCondition', mark: 'engine.studio.rules.notSaved' },
  field: { clause: 'engine.studio.held.needsRuleField', mark: 'engine.studio.rules.notSavedField' },
  message: { clause: 'engine.studio.held.needsRuleMessage', mark: 'engine.studio.rules.notSavedMessage' },
  startingStates: {
    clause: 'engine.studio.held.needsRuleStartingState',
    mark: 'engine.studio.rules.notSavedStartingState',
  },
};

function readRules(input: unknown): ValidationRuleDraft[] {
  if (!Array.isArray(input)) return [];
  return input.filter((r): r is ValidationRuleDraft => !!r && typeof r === 'object');
}

function nextRuleName(existing: string[], suffix = ''): string {
  let i = existing.length + 1;
  let name = `validation_${i}${suffix}`;
  const taken = new Set(existing);
  while (taken.has(name)) name = `validation_${++i}${suffix}`;
  return name;
}

/** The longest rule name {@link ruleNameFrom} derives, before a suffix. */
const DERIVED_RULE_NAME_MAX = 48;

/**
 * A rule name read off its words, the display name or, while that is empty, the
 * message (`Hours over 40` → `hours_over_40`), made unique against `taken`;
 * `null` when they yield no machine name, so the minted name stays. Chinese
 * words derive through its pinyin
 * (`工时超过四十` → `gongshi_chaoguo_sishi`), as every other Studio door that
 * names an item from its words does (`romanizeHan`); only a script with no
 * romanisation, or Chinese words typed before the dictionary landed,
 * keeps the minted name here.
 */
function ruleNameFrom(words: string, taken: ReadonlySet<string>, suffix = ''): string | null {
  const base = toFieldNameOrEmpty(romanizeHan(words)).slice(0, DERIVED_RULE_NAME_MAX).replace(/_+$/, '');
  if (!base) return null;
  let name = `${base}${suffix}`;
  for (let i = 2; taken.has(name); i++) name = `${base}_${i}${suffix}`;
  return name;
}

/** The words a rule is named from: its display name, else its message. */
function wordsOf(rule: Pick<ValidationRuleDraft, 'label' | 'message'>): string {
  return (typeof rule.label === 'string' && rule.label.trim() ? rule.label : rule.message) ?? '';
}

/**
 * Which key carries a rule's CEL guard, per rule type.
 *
 * The spec does NOT use one spelling: `script` and `cross_field` carry
 * `condition`, while `conditional` carries `when` — and each shape refuses the
 * other's key by name rather than accepting it as an alias. Measured against
 * the resolved `@objectstack/spec`: a `conditional` bearing `condition` fails
 * `ConditionalValidationSchema` with `unrecognized_keys`, and a `script`
 * bearing `when` fails `ScriptValidationSchema` the same way. `whenKeyPin` in
 * this directory re-derives both directions through the spec's own parser.
 *
 * ⇒ every read and write of the guard goes through here. Assuming either
 * spelling silently produces metadata the object-draft save refuses.
 */
function guardKey(type: unknown): 'when' | 'condition' {
  return type === 'conditional' ? 'when' : 'condition';
}

/**
 * A minimal skeleton for a rule of `type`. The guard's KEY is per-type
 * (`guardKey`) — `conditional` spells it `when`.
 *
 * `guard` says whose skeleton it is, and so what it is seeded with:
 *
 *   - `'false'` — a VALID skeleton (an empty guard is rejected by the spec's
 *     ExpressionInputSchema), used when an EXISTING rule switches type: it is
 *     already in the draft, so the next save must not 422. `'false'` never
 *     fires, which the editor's guard caption says. A required `field` seeds
 *     from the first field.
 *   - `''` — a NEW rule (objectui#11820): the guard is left for the author,
 *     and the panel keeps the rule out of the draft until it is filled
 *     ({@link missingPart}). The conditional's nested `then` gets the same
 *     empty `condition`, so its JSON shows where the condition goes. A
 *     required `field` is left for the author too (objectstack#26731): the
 *     first field is whatever the object lists first, often a system column.
 *
 * "Valid" is a claim about a foreign schema, so it is pinned against that
 * schema rather than asserted in prose: `whenKeyPin` parses what this panel
 * emits through the spec's own `ValidationRuleSchema` and `ObjectSchema`.
 * Before that pin, this docblock's promise was re-derived by nothing, and the
 * `conditional` skeleton contradicted it for its whole life.
 */
function makeSkeleton(type: RuleType, name: string, firstField: string | undefined, guard: 'false' | ''): ValidationRuleDraft {
  const base = { name, message: '', severity: 'error' as const, active: true };
  // A new rule leaves its guard key out; `missingGuard` reads absent as empty.
  const own = guard ? { [guardKey(type)]: guard } : {};
  const field = guard ? (firstField ?? '') : '';
  switch (type) {
    case 'script':
      return { ...base, type, ...own };
    case 'cross_field':
      return { ...base, type, ...own, fields: firstField ? [firstField] : [] };
    case 'state_machine':
      return { ...base, type, field, transitions: {} };
    case 'format':
      return { ...base, type, field };
    case 'json_schema':
      return { ...base, type, field, schema: {} };
    case 'conditional':
      return {
        ...base,
        type,
        ...own,
        // The nested branch is a `script` rule, so ITS guard stays `condition`.
        then: { type: 'script', name: `${name}_then`, message: '', condition: guard, severity: 'error' },
      };
  }
}

/** A rule the "New" menu adds: an empty guard and Create + Update (objectui#11820). */
function newRule(type: RuleType, name: string, firstField?: string): ValidationRuleDraft {
  return { ...makeSkeleton(type, name, firstField, ''), events: [...NEW_RULE_EVENTS] };
}

/**
 * Which guard a rule still lacks, or `null` when it has every guard its type
 * carries: `'rule'` — its own (`condition`, or `when` on a `conditional`);
 * `'then'` — a `conditional` whose own guard is set but whose `then` rule's is
 * not. A guard is lacking when its source is blank, the state the spec's
 * ExpressionInputSchema refuses. A type with no guard never lacks one.
 */
function missingGuard(rule: ValidationRuleDraft): 'rule' | 'then' | null {
  if (typeof rule.type !== 'string' || !GUARDED_TYPES.has(rule.type)) return null;
  if (!expressionSource(rule[guardKey(rule.type)]).trim()) return 'rule';
  if (rule.type === 'conditional' && rule.then && typeof rule.then === 'object' && !Array.isArray(rule.then)) {
    if (missingGuard(rule.then as ValidationRuleDraft) !== null) return 'then';
  }
  return null;
}

/**
 * What a new rule still lacks before the panel writes it, or `null` when it is
 * complete for its type: a guarded type's guard ({@link missingGuard}), or a
 * field type's `'field'`, then its `'message'` (objectstack#26731) — each
 * lacking while blank. The spec accepts both blank; the author has simply not
 * said yet which field the rule checks, or what it tells the user. A state
 * machine then waits for its `'startingStates'`, where the publish needs one.
 */
function missingPart(rule: ValidationRuleDraft): MissingPart | null {
  if (typeof rule.type === 'string' && FIELD_RULE_TYPES.has(rule.type)) {
    if (!(typeof rule.field === 'string' && rule.field.trim())) return 'field';
    if (!(typeof rule.message === 'string' && rule.message.trim())) return 'message';
    return owesStartingStates(rule) ? 'startingStates' : null;
  }
  return missingGuard(rule);
}

/**
 * objectstack#43492 — the served errors that name the input at `path` or
 * something inside it (a branch's JSON holds a whole rule: `then.condition`,
 * `otherwise.then.when`, `then.regex`), while `value` still reads there as the
 * server judged it. The terms are the condition inputs' own (`serverHoldAt`);
 * a judged object (a JSON schema, an expression's envelope) is compared by what
 * it holds, since that reader compares text. The host provides every rule at its
 * position (`refusedPublishVerdict.ts`), however the server spelled it. Shown
 * only: the pillar holds a refused Save by rule.
 */
function useServerErrorsIn(path: string | undefined, value: unknown): readonly ServerDiagnosticEntry[] {
  const verdict = React.useContext(DraftVerdictContext);
  const judged = React.useContext(DraftVerdictBodyContext);
  if (!path || !judged || typeof judged !== 'object') return [];
  const reading = (v: unknown) => expressionSource(v) || JSON.stringify(v);
  return (verdict?.errors ?? []).flatMap((error) => {
    if (error.path !== path && !error.path.startsWith(`${path}.`)) return [];
    const now = error.path === path ? value : valueAtPath(value, error.path.slice(path.length + 1));
    const was = valueAtPath(judged, error.path);
    if (was && typeof was === 'object') return reading(now) === reading(was) ? [error] : [];
    return serverHoldAt({ valid: false, errors: [error] }, judged, error.path, expressionSource(now));
  });
}

/** What the publish refuses in the input above it, as served and as the condition editor draws it. */
function ServerErrors({ id, errors }: { id: string; errors: readonly ServerDiagnosticEntry[] }) {
  if (errors.length === 0) return null;
  return (
    <ul id={id} className="mt-1 space-y-1" aria-live="polite">
      {errors.map((e, i) => (
        <li key={i} className="flex items-start gap-1.5 text-2xs text-destructive" data-testid="rule-server-error">
          <AlertCircle className="mt-px h-3 w-3 shrink-0" />
          <span>{e.message}</span>
        </li>
      ))}
    </ul>
  );
}

/** A `format` rule's pattern, with what the publish refuses in it. */
function PatternField({
  value,
  onChange,
  disabled,
  locale,
  verdictPath,
}: {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  locale: string;
  /** Where the served verdict locates this pattern (`validations.1.regex`); omitted, none is read. */
  verdictPath?: string;
}) {
  const errorsId = React.useId();
  const errors = useServerErrorsIn(verdictPath, value);
  return (
    <div>
      <label className="block">
        <span className="mb-1 block text-[11px] text-muted-foreground">{t('engine.studio.rules.regex', locale)}</span>
        <input
          value={value}
          disabled={disabled}
          placeholder="^[A-Z]{2}\d{4}$"
          aria-invalid={errors.length > 0 || undefined}
          aria-describedby={errors.length > 0 ? errorsId : undefined}
          onChange={(e) => onChange(e.target.value)}
          className={`w-full rounded border bg-background px-2 py-1 font-mono text-[12px] ${DISABLED_LOOK}`}
        />
      </label>
      <ServerErrors id={errorsId} errors={errors} />
    </div>
  );
}

/** A JSON <textarea> that keeps invalid text local and only commits parsed objects. */
function JsonField({
  label,
  value,
  onCommit,
  disabled,
  locale,
  verdictPath,
}: {
  label: string;
  value: unknown;
  onCommit: (parsed: unknown) => void;
  disabled?: boolean;
  locale: string;
  /** Where the served verdict locates this value (`validations.1.then`); omitted, none is read. */
  verdictPath?: string;
}) {
  const serialized = React.useMemo(() => {
    if (value == null) return '';
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return '';
    }
  }, [value]);
  const [text, setText] = React.useState(serialized);
  const [err, setErr] = React.useState<string | null>(null);
  // Re-sync when the selected rule changes underneath us.
  React.useEffect(() => {
    setText(serialized);
    setErr(null);
  }, [serialized]);
  const errorsId = React.useId();
  const served = useServerErrorsIn(verdictPath, value);
  // The verdict judged the committed value, not text still being typed over it.
  const errors = text === serialized ? served : [];
  return (
    <div>
      <label className="block">
        <span className="mb-1 block text-[11px] text-muted-foreground">{label}</span>
        <textarea
          value={text}
          disabled={disabled}
          spellCheck={false}
          rows={5}
          aria-invalid={err !== null || errors.length > 0 || undefined}
          aria-describedby={errors.length > 0 ? errorsId : undefined}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            const raw = text.trim();
            if (!raw) {
              setErr(null);
              onCommit(undefined);
              return;
            }
            try {
              onCommit(JSON.parse(raw));
              setErr(null);
            } catch {
              setErr(t('engine.studio.rules.invalidJson', locale));
            }
          }}
          className={`w-full rounded border bg-background px-2 py-1 font-mono text-[11px] ${DISABLED_LOOK}`}
        />
        {err && <span className="mt-1 block text-[11px] text-destructive">{err}</span>}
      </label>
      <ServerErrors id={errorsId} errors={errors} />
    </div>
  );
}

/**
 * The hint the Data pillar's hold puts under the input an edit waits on
 * (objectui#11786), under the input a new rule waits on.
 */
function HeldHint({ locale }: { locale: string }) {
  return (
    <span data-testid="rule-held-hint" className="mt-1 block text-[11px] text-muted-foreground">
      {t('engine.studio.held.inputHint', locale)}
    </span>
  );
}

/** The type-specific fields for the selected rule (below the shared common fields). */
function RuleTypeFields({
  rule,
  fields,
  patch,
  disabled,
  locale,
  onBlockingIssuesChange,
  missing,
  guardRef,
  ruleIndex,
  editorKey,
}: {
  rule: ValidationRuleDraft;
  fields: FieldOpt[];
  patch: (p: Partial<ValidationRuleDraft>) => void;
  disabled?: boolean;
  locale: string;
  /** Blocking CEL error count for this rule's guard (objectui#4527). */
  onBlockingIssuesChange?: (count: number) => void;
  /**
   * objectui#11820 — what a new, not-yet-saved rule still needs
   * ({@link missingPart}); the input it names carries the hold's hint.
   */
  missing?: MissingPart | null;
  /**
   * objectui#11861 — the condition group, which the panel focuses when a
   * preset leaves the condition to the author.
   */
  guardRef?: React.Ref<HTMLDivElement>;
  /**
   * objectstack#27644 — the rule's index in the draft's `validations` list, the
   * index the publish verdict locates its findings by; `-1` for a rule not in
   * the draft yet, which no verdict has judged.
   */
  ruleIndex: number;
  /** Which rule is open, for state the editor keeps: a rename keeps it, unlike the rule's name. */
  editorKey: string;
}) {
  const captionId = React.useId();
  const verdictPathOf = (slot: string) => (ruleIndex >= 0 ? `validations.${ruleIndex}.${slot}` : undefined);
  const heldHint = <HeldHint locale={locale} />;
  const fieldSelect = (label: string, value: string | undefined, onSet: (v: string) => void) => (
    <div>
      <label className="block">
        <span className="mb-1 block text-[11px] text-muted-foreground">{label}</span>
        <RulePicker
          testId="rule-field"
          value={value ?? ''}
          disabled={disabled}
          onPick={onSet}
          className={PICKER_FULL}
          options={[
            { value: '', label: t('engine.studio.rules.pickField', locale) },
            ...fields.map((f) => ({
              value: f.name,
              label: f.label && f.label !== f.name ? `${f.label} (${f.name})` : f.name,
            })),
          ]}
        />
      </label>
      {missing === 'field' && heldHint}
    </div>
  );

  // ONE element serves `script`, `cross_field` and `conditional`, and the spec
  // does not spell their guard alike — so the key is resolved per rule, not
  // baked in. It was baked in as `condition`, which made every conditional
  // rule this panel wrote refused by the very save the docblock above promises.
  const guard = guardKey(rule.type);

  const conditionField = (
    // A group named by its caption, and focusable from script only
    // (`tabIndex={-1}`): where a preset that leaves the condition empty puts
    // the author (objectui#11861).
    <div
      ref={guardRef}
      role="group"
      aria-labelledby={captionId}
      tabIndex={-1}
      className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {/* A `conditional`'s `when` is no fail condition: it says WHEN the
          `then` rule applies (`ConditionalValidationSchema`), so it has its
          own caption (objectstack#26731). */}
      <span id={captionId} className="mb-1 block text-[11px] text-muted-foreground">
        {t(rule.type === 'conditional' ? 'engine.studio.rules.whenPre' : 'engine.studio.rules.celPre', locale)}
        <b>{t('engine.studio.rules.celTrue', locale)}</b>
        {t(rule.type === 'conditional' ? 'engine.studio.rules.whenMid' : 'engine.studio.rules.celMid', locale)}
      </span>
      {/* `scope="record"` (objectui#8167). The authority for a validation rule
          is the SERVER: objectql's rule validator evaluates a `script` /
          `cross_field` `condition` with `{ record, previous }` and nothing
          else, and since objectstack#4649 an unevaluable predicate there is
          fail-CLOSED — it rejects the write. So a bare `amount > 100` authored
          here does not merely fail to match, it makes every write to the
          object fail, while this editor linted it clean under `celAuthoring`'s
          `hint.scope ?? 'flattened'` default.

          ⚠️ What this is NOT resting on. The dispatch that ordered this change
          said the draft-level validator for THIS surface already runs
          `scope: 'record'`. It does not: `clientValidation`'s
          `validateObjectFieldRules` lints `visibleWhen` / `readonlyWhen` /
          `requiredWhen` and `formula` expressions — a sibling surface, which
          is the word the filing card itself uses. Nothing validates a
          validation rule's `condition` at draft level at all. The server
          binding above is the reason, and it is the stronger one.

          The counter-datum, recorded so it is not re-discovered as an
          objection: `ObjectValidationEngine.scopeFor` in `@object-ui/core`
          binds the bare field names AND `record`. That engine is deprecated
          and deliberately unwired — `validation-engine-stays-unwired.test.ts`
          reddens if a production module imports it — so it is not an
          authority on what an author should type. */}
      <ConditionBuilder
        value={expressionSource(rule[guard])}
        onCommit={(cel) => patch({ [guard]: writeExpressionSource(rule[guard], cel) })}
        fields={fields}
        disabled={disabled}
        scope="record"
        labelSubjects
        /* objectui#9855 — the SUBJECT dropdown's half of the narrowing the
           `scope` above buys for the autocomplete. objectql's rule validator
           evaluates this guard against `{ record, previous }` and nothing else
           (`checkPredicate` for `condition`, `checkConditional` for `when`),
           and an unevaluable predicate there is fail-CLOSED — so a `user.*`
           subject builds a row that rejects every write to the object.
           Declared at the mount, not defaulted: `scope="record"` does not
           imply a server host — see `RECORD_CONDITION_SUBJECTS`. */
        subjects={{ context: RECORD_CONDITION_SUBJECTS }}
        onBlockingIssuesChange={onBlockingIssuesChange}
        /* objectstack#27644 — where the draft's served verdict locates this
           guard (`validations.1.condition`, a conditional's `.when`): what the
           publish refuses there holds the Data pillar's autosave. */
        verdictPath={verdictPathOf(guard)}
      />
      {missing === 'rule' && heldHint}
    </div>
  );

  switch (rule.type) {
    case 'script':
      return conditionField;
    case 'cross_field': {
      const selected = Array.isArray(rule.fields) ? rule.fields : [];
      const toggle = (name: string, on: boolean) =>
        patch({ fields: on ? [...new Set([...selected, name])] : selected.filter((f) => f !== name) });
      return (
        <>
          {conditionField}
          <div>
            <span className="mb-1 block text-[11px] text-muted-foreground">{t('engine.studio.rules.fields', locale)}</span>
            <div className="flex flex-wrap gap-2 rounded border p-2">
              {fields.length === 0 && (
                <span className="text-[11px] text-muted-foreground">{t('engine.studio.rules.noFields', locale)}</span>
              )}
              {fields.map((f) => (
                <label key={f.name} className="flex items-center gap-1 text-[12px]">
                  <input
                    type="checkbox"
                    checked={selected.includes(f.name)}
                    disabled={disabled}
                    onChange={(e) => toggle(f.name, e.target.checked)}
                  />
                  {f.label && f.label !== f.name ? `${f.label} (${f.name})` : f.name}
                </label>
              ))}
            </div>
          </div>
        </>
      );
    }
    case 'state_machine':
      return (
        <>
          {fieldSelect(t('engine.studio.rules.statusField', locale), rule.field, (v) => patch({ field: v }))}
          <StartingStatesField
            /* Its typed text belongs to this rule's field, not to the next one's. */
            key={`${rule.name}:${rule.field}`}
            states={rule.initialStates}
            options={fields.find((f) => f.name === rule.field)?.options}
            onCommit={(next) => patch({ initialStates: next })}
            disabled={disabled}
            locale={locale}
          >
            {missing === 'startingStates' && heldHint}
            {/* In the draft already, so not held: say what the publish will. */}
            {!missing && !disabled && owesStartingStates(rule) && (
              <span data-testid="rule-starting-states-owed" className="mt-1 block text-2xs text-destructive">
                {t('engine.studio.rules.startingStatesOwed', locale)}
              </span>
            )}
          </StartingStatesField>
          <TransitionsField
            /* An unfinished row belongs to this rule, not to the next one opened. */
            key={editorKey}
            field={fields.find((f) => f.name === rule.field)}
            transitions={rule.transitions && typeof rule.transitions === 'object' ? rule.transitions : {}}
            onCommit={(next) => patch({ transitions: next })}
            disabled={disabled}
            locale={locale}
          />
        </>
      );
    case 'format':
      return (
        <>
          {fieldSelect(t('engine.studio.rules.field', locale), rule.field, (v) => patch({ field: v }))}
          <label className="block">
            <span className="mb-1 block text-[11px] text-muted-foreground">{t('engine.studio.rules.format', locale)}</span>
            <RulePicker
              testId="rule-format"
              value={typeof rule.format === 'string' ? rule.format : ''}
              disabled={disabled}
              onPick={(v) => patch({ format: v || undefined })}
              className={PICKER_FULL}
              options={BUILTIN_FORMATS.map((f) => ({
                value: f,
                // A built-in format is the field type of the same name, so it wears that type's words.
                label: t(f ? `engine.fieldType.${f}` : 'engine.studio.rules.formatNone', locale),
              }))}
            />
          </label>
          <PatternField
            value={typeof rule.regex === 'string' ? rule.regex : ''}
            onChange={(next) => patch({ regex: next || undefined })}
            disabled={disabled}
            locale={locale}
            verdictPath={verdictPathOf('regex')}
          />
        </>
      );
    case 'json_schema':
      return (
        <>
          {fieldSelect(t('engine.studio.rules.field', locale), rule.field, (v) => patch({ field: v }))}
          <JsonField
            label={t('engine.studio.rules.jsonSchema', locale)}
            value={rule.schema}
            onCommit={(parsed) => patch({ schema: (parsed as Record<string, unknown>) ?? {} })}
            disabled={disabled}
            locale={locale}
            verdictPath={verdictPathOf('schema')}
          />
        </>
      );
    case 'conditional':
      return (
        <>
          {conditionField}
          <div>
            <JsonField
              label={t('engine.studio.rules.then', locale)}
              value={rule.then}
              onCommit={(parsed) => patch({ then: parsed })}
              disabled={disabled}
              locale={locale}
              verdictPath={verdictPathOf('then')}
            />
            {missing === 'then' && heldHint}
          </div>
          <JsonField
            label={t('engine.studio.rules.otherwise', locale)}
            value={rule.otherwise}
            onCommit={(parsed) => patch({ otherwise: parsed })}
            disabled={disabled}
            locale={locale}
            verdictPath={verdictPathOf('otherwise')}
          />
        </>
      );
    default:
      return null;
  }
}

export function ObjectValidationsPanel({
  draft,
  onPatch,
  disabled,
  onBlockingIssuesChange,
  onCelVerdictsChange,
  focus,
  packageRules,
  heldRules,
}: {
  draft: Record<string, unknown>;
  onPatch: (patch: Record<string, unknown>) => void;
  disabled?: boolean;
  /**
   * objectstack#39471 — an installed object's own rules, as its package ships
   * them: listed before `draft.validations` and always read-only. Their names
   * are taken (see the header).
   */
  packageRules?: readonly unknown[];
  /**
   * objectstack#39738 — the customer's rules the server holds (the served
   * object read's rule provenance), each with the package whose rule runs
   * under its name: listed as not running. The server's word, never the
   * panel's guess from the names above.
   */
  heldRules?: ReadonlyMap<string, string | undefined>;
  /**
   * Report how many BLOCKING author-time issues the panel is showing — rule
   * guards whose CEL does not parse (objectui#4527). This panel owns no Save;
   * the Data pillar's "Save draft" writes the object, so it holds this count
   * and refuses to write.
   */
  onBlockingIssuesChange?: (count: number) => void;
  /**
   * objectstack#27629 — the same verdicts per rule NAME (only rules in the
   * draft, `0` included), so the Data pillar can keep each one with the draft
   * once this panel unmounts and name the rule it holds.
   */
  onCelVerdictsChange?: (verdicts: Readonly<Record<string, number>>) => void;
  /**
   * objectstack#27629 — the rule the Data pillar's "Show me" asks for, on a
   * held edit. Each new object selects it once; the author's own picks are
   * free after that.
   */
  focus?: { name: string } | null;
}) {
  const locale = useMetadataLocale();
  const rules = React.useMemo(() => readRules(draft.validations), [draft.validations]);
  // objectui#11820 — new rules still waiting for their condition: listed and
  // edited here, and NOT in the draft (see "A new rule waits for its condition"
  // in the header). The first edit that gives one its guard writes it.
  const [unsaved, setUnsaved] = React.useState<ValidationRuleDraft[]>([]);
  // Edits of the draft's own rules kept back until they name a starting state.
  const { shown: shownRules, held: heldEdits, hold: holdEdit, drop: dropHeldEdit } = useHeldRuleEdits(rules);
  // objectstack#46635 — both live in this panel alone, so the menu, another tab,
  // the close button and a reload ask before they are dropped.
  const holdsEdits = unsaved.length > 0 || rules.some((r) => heldEdits.has(r.name ?? ''));
  useRegisterUnsavedEdits(holdsEdits, t('engine.edit.unsavedLeaveConfirm', locale), true);
  // objectstack#39471 — the package's rules, read-only, and the names they hold.
  const locked = React.useMemo(() => readRules(packageRules), [packageRules]);
  const lockedNames = React.useMemo(() => new Set(locked.map((r) => r.name ?? '')), [locked]);
  // objectstack#39738 — a customer rule the server holds does not run: the package's runs.
  const isHeld = (r: ValidationRuleDraft) => !locked.includes(r) && heldRules?.has(r.name ?? '') === true;
  // …and one not yet published under a package rule's name is refused at Save.
  const isNameTaken = (r: ValidationRuleDraft) => !locked.includes(r) && !isHeld(r) && lockedNames.has(r.name ?? '');
  const heldLine = (r: ValidationRuleDraft) => {
    const holder = heldRules?.get(r.name ?? '');
    return holder
      ? tFormat('engine.studio.rules.heldDoesNotRun', locale, { name: r.name ?? '', package: holder })
      : tFormat('engine.studio.rules.heldDoesNotRunUnnamed', locale, { name: r.name ?? '' });
  };
  const keyOf = (r: ValidationRuleDraft) => (locked.includes(r) ? `${PACKAGE_RULE_KEY}${r.name ?? ''}` : (r.name ?? null));
  // objectstack#39661 — on an installed object every derived name ends in `__c`.
  const suffix = customerRuleSuffix(packageRules !== undefined);
  const [nameTaken, setNameTaken] = React.useState<string | null>(null);
  const listed = React.useMemo(() => [...locked, ...shownRules, ...unsaved], [locked, shownRules, unsaved]);
  const [selected, setSelected] = React.useState<string | null>(() => focus?.name ?? null);
  const [focusSeen, setFocusSeen] = React.useState(focus);
  if (focus !== focusSeen) {
    setFocusSeen(focus);
    if (focus) setSelected(focus.name);
  }
  const [addOpen, setAddOpen] = React.useState(false);
  // Default to the first rule so the detail pane isn't a dead "pick one" empty
  // state whenever rules already exist. Falls back automatically when `selected`
  // no longer matches the current rule list (deleted, or the object switched).
  const effectiveSelected = listed.some((r) => keyOf(r) === selected) ? selected : (listed[0] ? keyOf(listed[0]) : null);

  const fields = React.useMemo<FieldOpt[]>(
    () =>
      readFields(draft.fields).entries.map((e) => ({
        name: e.name,
        label: typeof e.def.label === 'string' ? (e.def.label as string) : undefined,
        hidden: e.def.hidden === true,
        // objectui#11894 — the type the condition builder compiles "is empty"
        // by. Without it every field here read as undeclared, and a rule built
        // as "due date is empty" saved as `!record.due_date`, which the server
        // cannot evaluate on a date, so it refused every matching write.
        // `multiple` puts a multi-capable field declared `multiple` on the
        // null-or-empty-list check.
        type: typeof e.def.type === 'string' ? (e.def.type as string) : undefined,
        multiple: e.def.multiple === true,
        // objectui#11861 — the New menu's presets pick their fields by `type`
        // and leave out `system` ones.
        system: e.def.system === true,
        readonly: e.def.readonly === true,
        // objectstack#39405 — the options a choice field's value cell picks
        // from. Without them the builder kept a text box, an admin typed the
        // label they see (`紧急`), and the rule compared the stored value
        // (`jinji`) with it, so it never fired.
        options: declaredFieldOptions(e.def),
      })),
    [draft.fields],
  );
  const firstField = fields.find((f) => !f.hidden)?.name ?? fields[0]?.name;

  // objectui#11861 — what each preset would do on THIS object, read before the
  // author picks one so its menu row can say which fields it uses, or what the
  // object lacks.
  const presetPlans = React.useMemo(
    () => VALIDATION_PRESETS.map((preset) => ({ preset, plan: preset.plan(fields, locale) })),
    [fields, locale],
  );
  const [advancedOpen, setAdvancedOpen] = React.useState(false);
  const presetIds = React.useId();
  // Set when a preset leaves its condition to the author: the menu's closing
  // focus goes to the condition editor instead of back to "New".
  const focusGuardOnClose = React.useRef(false);
  const guardRef = React.useRef<HTMLDivElement>(null);
  // objectui#12514 — the header's "New": where the menu hands focus back once
  // the empty block that opened it has given way to the list.
  const headerNewRef = React.useRef<HTMLButtonElement>(null);
  // objectui#12691 — the panel's title, and the read-only reason the rule editor is described by.
  const titleId = React.useId();
  const readOnlyReasonId = React.useId();

  /* ─── Blocking CEL verdicts → the Data pillar's Save gate (objectui#4527) ──
   *
   * Master-detail: only the SELECTED rule's ConditionBuilder is mounted, so
   * the map is keyed by rule NAME and a verdict deliberately SURVIVES
   * deselection — a rule whose guard does not parse is still in the document
   * and saving would still publish it, and it stays reachable by selecting it
   * again. What must not survive is a DELETED rule: its editor is gone and can
   * never report `0`, so the total is DERIVED against the live rule-name set
   * rather than repaired by a reset effect.
   *
   * Known limit: the lint lives in the editor, so a faulty rule the author
   * never opens is never counted. Strictly better than no gate, and the
   * mechanical scope the #4527 phase-2 ruling asked for. */
  const [celErrors, setCelErrors] = React.useState<Record<string, number>>({});
  // objectstack#27482 — a rename moves the rule's verdict to its new name. The
  // guard's editor reports only when its count CHANGES, so a verdict left under
  // the old name is pruned below and never reported again: a rule whose name
  // follows its words would autosave a guard the server refuses. A report
  // still in flight under the old name (the editor's effect ran on the render
  // before the rename) follows the rename too.
  const renamedTo = React.useRef(new Map<string, string>());
  const reportCel = React.useCallback((ruleName: string, count: number) => {
    let name = ruleName;
    for (const seen = new Set<string>(); renamedTo.current.has(name) && !seen.has(name); ) {
      seen.add(name);
      name = renamedTo.current.get(name)!;
    }
    setCelErrors((prev) => (prev[name] === count ? prev : { ...prev, [name]: count }));
  }, []);
  const renameCel = React.useCallback((from: string, to: string) => {
    if (from === to) return;
    renamedTo.current.delete(to);
    renamedTo.current.set(from, to);
    setCelErrors((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, from)) return prev;
      const { [from]: count, ...rest } = prev;
      return { ...rest, [to]: count };
    });
  }, []);
  // Which rule the editor has open, by a key a rename keeps: a name that follows
  // the rule's words must not drop what the author is part-way through
  // (an unfinished transition row). A new rule never takes a key a rename left.
  const [editorKeys, setEditorKeys] = React.useState<ReadonlyMap<string, string>>(() => new Map());
  const newEditorKeys = React.useRef(0);
  const liveRuleNames = React.useMemo(
    () => new Set(rules.map((r) => r.name ?? '')),
    [rules],
  );
  const liveCelErrors = React.useMemo(() => {
    const live: Record<string, number> = {};
    for (const [name, count] of Object.entries(celErrors)) {
      if (liveRuleNames.has(name)) live[name] = count; // else pruned: the rule is gone
    }
    return live;
  }, [celErrors, liveRuleNames]);
  const blockingIssues = Object.values(liveCelErrors).reduce((total, count) => total + count, 0);
  // Held in refs so an unmemoized host callback cannot re-fire the effects.
  const onBlockingIssuesChangeRef = React.useRef(onBlockingIssuesChange);
  const onCelVerdictsChangeRef = React.useRef(onCelVerdictsChange);
  React.useEffect(() => {
    onBlockingIssuesChangeRef.current = onBlockingIssuesChange;
    onCelVerdictsChangeRef.current = onCelVerdictsChange;
  });
  React.useEffect(() => {
    onBlockingIssuesChangeRef.current?.(blockingIssues);
  }, [blockingIssues]);
  // Keyed on the verdicts' text, not on the memo's identity (ui/AGENTS.md #10).
  const celVerdictsKey = JSON.stringify(liveCelErrors);
  React.useEffect(() => {
    onCelVerdictsChangeRef.current?.(JSON.parse(celVerdictsKey) as Record<string, number>);
  }, [celVerdictsKey]);

  const commit = (next: ValidationRuleDraft[]) => onPatch({ validations: next });

  const isUnsaved = (name: string | undefined) => unsaved.some((r) => r.name === name);

  /** What a listed rule still lacks before the panel writes it; `null` for one that waits on nothing. */
  const waitsOn = (r: ValidationRuleDraft): MissingPart | null => {
    if (isUnsaved(r.name)) return missingPart(r);
    return heldEdits.get(r.name ?? '') === r ? 'startingStates' : null;
  };
  /** The rule list's not-saved mark for `r`, or `null` when it waits on nothing. */
  const notSavedMark = (r: ValidationRuleDraft): string | null => {
    const lacks = waitsOn(r);
    return lacks && t(MISSING_WORDING[lacks].mark, locale);
  };

  /**
   * objectui#11820 — put `next` in place of the unsaved rule named `name`: it
   * stays here while it still lacks a part ({@link missingPart}), and is
   * written to the draft (and leaves this list) the moment it lacks none.
   */
  const settleUnsaved = (name: string, next: ValidationRuleDraft) => {
    if (missingPart(next) === null) {
      commit([...rules, next]);
      setUnsaved((prev) => prev.filter((r) => r.name !== name));
      return;
    }
    setUnsaved((prev) => prev.map((r) => (r.name === name ? next : r)));
  };

  // The names this panel minted for rules it added: such a name follows the
  // rule's words until the author edits the name, never an authored one.
  const derivedNames = React.useRef(new Set<string>());
  const patchWords = (rule: ValidationRuleDraft, patch: Pick<ValidationRuleDraft, 'label' | 'message'>) => {
    const name = rule.name!;
    const next = derivedNames.current.has(name)
      ? ruleNameFrom(wordsOf({ ...rule, ...patch }), new Set(listed.map((r) => r.name ?? '').filter((n) => n !== name)), suffix)
      : null;
    if (!next || next === name) {
      patchRule(name, patch);
      return;
    }
    derivedNames.current.delete(name);
    derivedNames.current.add(next);
    patchRule(name, { ...patch, name: next });
    setSelected(next);
  };

  const patchRule = (name: string, patch: Partial<ValidationRuleDraft>) => {
    if (typeof patch.name === 'string' && patch.name !== name) {
      const to = patch.name;
      renameCel(name, to);
      setEditorKeys((prev) => {
        const next = new Map(prev);
        next.delete(name);
        return next.set(to, prev.get(name) ?? name);
      });
    }
    const pending = unsaved.find((r) => r.name === name);
    if (pending) {
      settleUnsaved(name, { ...pending, ...patch });
      return;
    }
    const stored = rules.find((r) => r.name === name);
    const held = heldEdits.get(name);
    if (stored && holdEdit(stored, { ...(held ?? stored), ...patch })) {
      // The name is the key an edit is held by, so a rename is never held.
      if (patch.name !== undefined) commit(rules.map((r) => (r === stored ? { ...r, name: patch.name } : r)));
      return;
    }
    dropHeldEdit(name);
    commit(
      rules.map((r) => {
        if (r.name !== name) return r;
        return { ...(held && r === stored ? held : r), ...patch };
      }),
    );
  };

  /** Put a new rule in place: written when it lacks nothing, held otherwise (objectui#11820, objectstack#26731). */
  const placeNewRule = (rule: ValidationRuleDraft) => {
    // A new rule may take a name a rename left: its reports are its own.
    if (rule.name) renamedTo.current.delete(rule.name);
    if (rule.name) dropHeldEdit(rule.name);
    if (rule.name) derivedNames.current.add(rule.name);
    const editorKey = `new:${++newEditorKeys.current}`;
    setEditorKeys((prev) => new Map(prev).set(rule.name ?? '', editorKey));
    if (missingPart(rule) === null) commit([...rules, rule]);
    else setUnsaved((prev) => [...prev, rule]);
    setSelected(rule.name ?? null);
  };

  const addRule = (type: RuleType) => {
    placeNewRule(newRule(type, nextRuleName(listed.map((r) => r.name ?? ''), suffix), firstField));
  };

  /**
   * objectui#11861 — the same new rule a type gets, then the keys the preset
   * fills. Its condition decides the rest: filled ⇒ written now; empty ⇒ held,
   * and the editor opens on the condition.
   */
  const addPreset = (preset: ValidationPreset, plan: Extract<PresetPlan, { ready: true }>) => {
    const taken = listed.map((r) => r.name ?? '');
    const rule: ValidationRuleDraft = {
      ...newRule(preset.type, ruleNameFrom(plan.message, new Set(taken), suffix) ?? nextRuleName(taken, suffix), firstField),
      message: plan.message,
    };
    if (plan.fields) rule.fields = plan.fields;
    if (plan.condition) rule[guardKey(preset.type)] = plan.condition;
    focusGuardOnClose.current = missingGuard(rule) !== null;
    placeNewRule(rule);
  };

  const removeRule = (name: string) => {
    if (isUnsaved(name)) setUnsaved((prev) => prev.filter((r) => r.name !== name));
    else {
      dropHeldEdit(name);
      commit(rules.filter((r) => r.name !== name));
    }
    if (selected === name) setSelected(null);
  };

  const sel = listed.find((r) => keyOf(r) === effectiveSelected) ?? null;
  // objectstack#39471 — a package rule opens read-only, whatever `disabled` says.
  const selLocked = sel !== null && locked.includes(sel);
  const selHeld = sel !== null && isHeld(sel);
  const editorDisabled = disabled || selLocked;
  const selType = (typeof sel?.type === 'string' ? sel.type : 'script') as RuleType;
  const selMissing = sel ? waitsOn(sel) : null;

  // The pinyin dictionary is a lazy chunk: Chinese words typed before it
  // landed left the minted name in place. When it lands, a name this panel
  // still owns takes the one its words derive — once, as the object,
  // report and dataset designers do; a name the author typed never moves.
  useWhenRomanizerLands(() => {
    if (disabled || !sel?.name || !derivedNames.current.has(sel.name)) return;
    const taken = new Set(listed.map((r) => r.name ?? '').filter((n) => n !== sel.name));
    const next = ruleNameFrom(wordsOf(sel), taken, suffix);
    if (next && next !== sel.name) patchWords(sel, {});
  }, sel ? wordsOf(sel) : '');

  // Switching a rule's type REPLACES it with a fresh valid skeleton (so stale
  // type-specific keys — a state_machine's `transitions`, a format's `regex` —
  // don't linger on the new shape) while carrying the shared fields across.
  const changeType = (name: string, nextType: RuleType) => {
    const cur = [...shownRules, ...unsaved].find((r) => r.name === name);
    if (!cur) return;
    const unsavedRule = isUnsaved(name);
    // An existing rule is reshaped into a VALID skeleton (it is in the draft);
    // an unsaved one keeps its empty guard (objectui#11820).
    const next = makeSkeleton(nextType, name, firstField, unsavedRule ? '' : 'false');
    // Carry a CEL condition across the types that share one — envelope
    // INCLUDED. A `typeof === 'string'` test here dropped a persisted guard on
    // the floor and left the skeleton's never-firing `'false'` in its place
    // (#3218). Carried verbatim: no `source` was edited, so `ast` stays valid.
    // Each side uses ITS OWN spelling: converting script → conditional moves the
    // guard from `condition` to `when`, and back again the other way.
    const from = guardKey(cur.type);
    const to = guardKey(nextType);
    if (
      (nextType === 'script' || nextType === 'cross_field' || nextType === 'conditional') &&
      expressionSource(cur[from])
    ) {
      next[to] = cur[from];
    }
    for (const k of ['label', 'description', 'message', 'severity', 'active', 'events', 'priority'] as const) {
      if (cur[k] !== undefined) (next as Record<string, unknown>)[k] = cur[k];
    }
    if (unsavedRule) {
      settleUnsaved(name, next);
      return;
    }
    const stored = rules.find((r) => r.name === name);
    if (stored && holdEdit(stored, next)) return;
    dropHeldEdit(name);
    commit(rules.map((r) => (r.name === name ? next : r)));
  };

  const headerTrigger = (
    <button
      ref={headerNewRef}
      type="button"
      className="ms-auto inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] hover:bg-muted"
    >
      <Plus className="h-3 w-3" /> {t('engine.studio.new', locale)}
      <ChevronDown className="h-3 w-3 text-muted-foreground" />
    </button>
  );
  // objectui#12514 — the one "New" menu. While the object holds no rule it
  // opens from the empty block's button, and once the first one lists it hands
  // focus to the header's "New", the trigger that is then on the page.
  const menuFromEmpty = listed.length === 0;
  const addMenu = (
    <Popover
      open={addOpen}
      onOpenChange={(open) => {
        setAddOpen(open);
        // Every opening starts on the presets, Advanced folded.
        if (open) setAdvancedOpen(false);
      }}
    >
      <PopoverTrigger asChild>
        {menuFromEmpty ? (
          <StudioEmptyStateAction data-testid="rules-empty-new" label={t('engine.studio.rules.newButton', locale)} />
        ) : (
          headerTrigger
        )}
      </PopoverTrigger>
      <PopoverContent
        align={menuFromEmpty ? 'center' : 'end'}
        sideOffset={4}
        className="w-64 p-1"
        onCloseAutoFocus={(e) => {
          // objectui#11861 — a preset that left its condition empty
          // hands focus to the condition editor, not back to "New".
          if (focusGuardOnClose.current) {
            focusGuardOnClose.current = false;
            e.preventDefault();
            guardRef.current?.focus();
            return;
          }
          if (menuFromEmpty && headerNewRef.current) {
            e.preventDefault();
            headerNewRef.current.focus();
          }
        }}
      >
        <p className="px-2 pb-1 pt-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
          {t('engine.studio.rules.presets', locale)}
        </p>
        {presetPlans.map(({ preset, plan }) => (
          <button
            key={preset.id}
            type="button"
            data-testid={`rule-preset-${preset.id}`}
            disabled={!plan.ready}
            aria-labelledby={`${presetIds}-${preset.id}-label`}
            aria-describedby={`${presetIds}-${preset.id}-hint`}
            onClick={() => {
              if (!plan.ready) return;
              addPreset(preset, plan);
              setAddOpen(false);
            }}
            className="flex w-full flex-col items-start rounded-md px-2 py-1.5 text-start hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
          >
            <span id={`${presetIds}-${preset.id}-label`} className="text-[12px]">
              {t(preset.labelKey, locale)}
            </span>
            <span id={`${presetIds}-${preset.id}-hint`} className="text-[11px] text-muted-foreground">
              {plan.hint}
            </span>
          </button>
        ))}
        <div className="my-1 border-t" />
        <button
          type="button"
          aria-expanded={advancedOpen}
          // Names the list only while it is on the page.
          aria-controls={advancedOpen ? `${presetIds}-advanced` : undefined}
          onClick={() => setAdvancedOpen((v) => !v)}
          className="flex w-full items-center gap-1 rounded-md px-2 py-1.5 text-start text-[12px] text-muted-foreground hover:bg-muted"
        >
          {advancedOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
          {t('engine.studio.rules.advanced', locale)}
        </button>
        {/* The per-type menu, unchanged, folded under Advanced. */}
        {advancedOpen && (
          <div id={`${presetIds}-advanced`}>
            <p className="px-2 pb-1 pt-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              {t('engine.studio.rules.newType', locale)}
            </p>
            {RULE_TYPES.map((rt) => (
              <button
                key={rt.value}
                type="button"
                onClick={() => {
                  addRule(rt.value);
                  setAddOpen(false);
                }}
                className="flex w-full items-center rounded-md px-2 py-1.5 text-start text-[12px] hover:bg-muted"
              >
                {t(rt.labelKey, locale)}
              </button>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );

  // objectui#12691 — on a read-only package every control in the rule editor is
  // disabled for one reason, the package's. It rides the treatment the Data
  // pillar's Field properties rail got (objectui#12303): the editor body is the
  // tooltip trigger, so hovering any disabled control in it shows the reason,
  // and a tab stop described by an `sr-only` copy of it, so a keyboard or
  // screen-reader user reaches it too (a disabled control takes neither hover
  // nor focus, and Tab skipped the whole editor). One trigger for the editor
  // rather than one per control: the reason is the same for all of them.
  const ruleEditorBody = (content: React.ReactNode) => {
    if (!editorDisabled) return <div className={EDITOR_BODY}>{content}</div>;
    const reason = t(disabled ? 'engine.studio.pkg.readonlyHint' : 'engine.studio.rules.packageRuleReadOnly', locale);
    return (
      <TooltipProvider delayDuration={200}>
        <Tooltip>
          <TooltipTrigger asChild>
            <div
              role="group"
              aria-labelledby={titleId}
              tabIndex={0}
              aria-describedby={readOnlyReasonId}
              data-disabled-reason=""
              className={`${EDITOR_BODY} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring`}
            >
              {content}
              <span id={readOnlyReasonId} className="sr-only">{reason}</span>
            </div>
          </TooltipTrigger>
          <TooltipContent side="left" align="start">{reason}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  };

  if (listed.length === 0) {
    return (
      <StudioEmptyState
        testId="rules-empty"
        icon={ShieldAlert}
        sentence={t('engine.studio.rules.none', locale)}
        action={disabled ? undefined : addMenu}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 gap-4">
      {/* rule list */}
      <div className="flex w-72 shrink-0 flex-col rounded-lg border">
        <header className="flex items-center gap-2 border-b px-3 py-2">
          <ShieldAlert className="h-3.5 w-3.5" />
          <span id={titleId} className="text-[13px] font-medium">{t('engine.studio.rules.title', locale)}</span>
          <span className="text-[11px] text-muted-foreground">({listed.length})</span>
          {!disabled && addMenu}
        </header>
        <div className="min-h-0 flex-1 overflow-auto">
          {listed.map((r) => (
            <button
              key={keyOf(r) ?? undefined}
              type="button"
              onClick={() => {
                setSelected(keyOf(r));
                setNameTaken(null);
              }}
              className={
                'flex w-full items-start gap-2 border-b px-3 py-2 text-start text-[12px] ' +
                (effectiveSelected === keyOf(r) ? 'bg-muted' : 'hover:bg-muted/50')
              }
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{r.label || r.name}</span>
                <span className="block truncate text-[11px] text-muted-foreground">
                  {r.message || t('engine.studio.rules.noMessage', locale)}
                </span>
                {locked.includes(r) && (
                  <span data-testid="rule-from-package" className="block truncate text-[11px] text-muted-foreground">
                    {t('engine.studio.rules.fromPackage', locale)}
                  </span>
                )}
                {isHeld(r) && (
                  <span data-testid="rule-held-by-package" className="block text-[11px] text-destructive">
                    {heldLine(r)}
                  </span>
                )}
                {isNameTaken(r) && (
                  <span data-testid="rule-name-taken-by-package" className="block truncate text-[11px] text-destructive">
                    {tFormat('engine.studio.rules.nameTakenByPackage', locale, { name: r.name ?? '' })}
                  </span>
                )}
                {notSavedMark(r) && (
                  <span data-testid="rule-unsaved" className="block truncate text-[11px] italic text-muted-foreground">
                    {notSavedMark(r)}
                  </span>
                )}
              </span>
              <span
                data-testid="rule-type-badge"
                title={r.type ?? 'script'}
                className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary"
              >
                {ruleTypeBadgeLabel(r.type ?? 'script', RULE_TYPES, locale)}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* rule editor — the list always selects a rule, so it is never blank
          for want of a pick (objectui#12514 retired that sentence). */}
      <div className="flex min-w-0 flex-1 flex-col rounded-lg border">
        {!sel ? null : ruleEditorBody(
          <>
            {/* objectui#11820 — the line the Data pillar shows for an edit it
                holds (objectui#11786), for a new rule this panel holds. */}
            {selMissing && (
              <p
                data-testid="rule-held"
                role="status"
                className="rounded-md border bg-muted/40 px-3 py-1.5 text-[11px] text-muted-foreground"
              >
                {tFormat('engine.studio.held.lineExplicit', locale, {
                  clause: tFormat(MISSING_WORDING[selMissing].clause, locale, { rule: sel.label || sel.name || '' }),
                })}
              </p>
            )}
            {selHeld && (
              <p
                data-testid="rule-held-copy"
                role="status"
                className="rounded-md border border-destructive/40 px-3 py-1.5 text-[11px] text-destructive"
              >
                {heldLine(sel)}
              </p>
            )}
            <label className="block">
              <span className="mb-1 block text-[11px] text-muted-foreground">{t('engine.studio.rules.type', locale)}</span>
              <RulePicker
                testId="rule-type"
                value={selType}
                disabled={editorDisabled}
                onPick={(v) => changeType(sel.name!, v as RuleType)}
                className={PICKER_FULL}
                options={RULE_TYPES.map((rt) => ({ value: rt.value, label: t(rt.labelKey, locale) }))}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] text-muted-foreground">{t('engine.studio.rules.nameLabelFromWords', locale)}</span>
              <input
                value={sel.name ?? ''}
                disabled={editorDisabled}
                onChange={(e) => {
                  const name = e.target.value;
                  // objectstack#39471 — a package rule's name is refused, not written.
                  if (lockedNames.has(name)) {
                    setNameTaken(name);
                    return;
                  }
                  setNameTaken(null);
                  derivedNames.current.delete(sel.name!);
                  patchRule(sel.name!, { name });
                  setSelected(name);
                }}
                className={`w-full rounded border bg-background px-2 py-1 text-[12px] ${DISABLED_LOOK}`}
              />
            </label>
            {nameTaken !== null && !selLocked && (
              <p data-testid="rule-name-taken" role="alert" className="text-[11px] text-destructive">
                {tFormat('engine.studio.rules.nameTakenByPackage', locale, { name: nameTaken })}
              </p>
            )}
            <label className="block">
              <span className="mb-1 block text-[11px] text-muted-foreground">{t('engine.studio.rules.label', locale)}</span>
              <input
                value={sel.label ?? ''}
                disabled={editorDisabled}
                onChange={(e) => patchWords(sel, { label: e.target.value || undefined })}
                className={`w-full rounded border bg-background px-2 py-1 text-[12px] ${DISABLED_LOOK}`}
              />
            </label>
            <div>
              <label className="block">
                <span className="mb-1 block text-[11px] text-muted-foreground">{t('engine.studio.rules.messageLabel', locale)}</span>
                <input
                  value={sel.message ?? ''}
                  disabled={editorDisabled}
                  onChange={(e) => patchWords(sel, { message: e.target.value })}
                  placeholder={t(MESSAGE_EXAMPLE[selType] ?? 'engine.studio.rules.messagePlaceholder', locale)}
                  className={`w-full rounded border bg-background px-2 py-1 text-[12px] ${DISABLED_LOOK}`}
                />
              </label>
              {selMissing === 'message' && <HeldHint locale={locale} />}
            </div>

            {/* type-specific configuration */}
            <RuleTypeFields
              rule={sel}
              fields={fields}
              patch={(p) => patchRule(sel.name!, p)}
              disabled={editorDisabled}
              locale={locale}
              // A package rule's verdict is not the customer's, though a held copy shares its name.
              onBlockingIssuesChange={(count) => {
                if (!selLocked) reportCel(sel.name!, count);
              }}
              missing={selMissing}
              guardRef={guardRef}
              // The raw list, as the verdict indexes it: a non-rule member
              // `readRules` skips still takes its place.
              ruleIndex={Array.isArray(draft.validations) ? draft.validations.indexOf(sel) : -1}
              editorKey={selLocked ? (keyOf(sel) ?? '') : (editorKeys.get(sel.name ?? '') ?? sel.name ?? '')}
            />

            {/* runs-on events: the spec's events, an absent key shown as its default (objectui#11923) */}
            <div>
              <span className="mb-1 block text-[11px] text-muted-foreground">{t('engine.studio.rules.events', locale)}</span>
              <div className="flex items-center gap-4">
                {runsOnContract().offered.map((ev) => (
                  <label key={ev} className="flex items-center gap-1.5 text-[12px]">
                    <input
                      type="checkbox"
                      checked={ruleRunsOn(sel).includes(ev)}
                      disabled={editorDisabled}
                      onChange={(e) => patchRule(sel.name!, { events: writeRunsOn(sel, ev, e.target.checked) })}
                    />
                    {t(`engine.studio.rules.event.${ev}`, locale)}
                  </label>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-4">
              <label className="flex items-center gap-1.5 text-[12px]">
                <span className="text-muted-foreground">{t('engine.studio.rules.severity', locale)}</span>
                <RulePicker
                  testId="rule-severity"
                  value={sel.severity ?? 'error'}
                  disabled={editorDisabled}
                  onPick={(v) => patchRule(sel.name!, { severity: v as ValidationRuleDraft['severity'] })}
                  className="h-6 w-auto gap-1.5 px-1.5 py-0.5 text-[12px]"
                  options={[
                    { value: 'error', label: t('engine.studio.rules.severityError', locale) },
                    { value: 'warning', label: t('engine.inspector.pageBlock.option.severity.warning', locale) },
                    { value: 'info', label: t('engine.inspector.pageBlock.option.severity.info', locale) },
                  ]}
                />
              </label>
              <label className="flex items-center gap-1.5 text-[12px]">
                <span className="text-muted-foreground">{t('engine.studio.rules.priority', locale)}</span>
                <input
                  type="number"
                  value={typeof sel.priority === 'number' ? sel.priority : ''}
                  disabled={editorDisabled}
                  onChange={(e) =>
                    patchRule(sel.name!, { priority: e.target.value === '' ? undefined : Number(e.target.value) })
                  }
                  className={`w-20 rounded border bg-background px-1.5 py-0.5 text-[12px] ${DISABLED_LOOK}`}
                />
              </label>
              <label className="flex items-center gap-1.5 text-[12px]">
                <input
                  type="checkbox"
                  checked={sel.active !== false}
                  disabled={editorDisabled}
                  onChange={(e) => patchRule(sel.name!, { active: e.target.checked })}
                />
                {t('engine.studio.rules.enabled', locale)}
              </label>
              {!editorDisabled && (
                <button
                  type="button"
                  data-testid="rule-delete"
                  onClick={() => removeRule(sel.name!)}
                  className="ms-auto inline-flex items-center gap-1 rounded border border-destructive/40 px-2 py-1 text-[11px] text-destructive hover:bg-destructive/10"
                >
                  <Trash2 className="h-3 w-3" /> {t('engine.studio.rules.delete', locale)}
                </button>
              )}
            </div>
          </>,
        )}
      </div>
    </div>
  );
}
