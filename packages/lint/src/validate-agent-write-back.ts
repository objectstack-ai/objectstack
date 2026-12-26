// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [cloud#5023 slice 1, #41535] An agent's `writeBack` target judged against
 * the stack: reported by `os validate` / `build` / `lint` and by the runtime
 * publish gate, with one set of rule ids and messages.
 *
 * `writeBack: { object, fields }` (or the older `{ object, field }`, read as
 * one entry by `agentWriteBackTargets`) names where a run writes its answer on
 * the record it ran against: up to five fields, one value each (ADR-0164 D6,
 * the Note of 2026-12-16). The schema refuses more than five entries and a
 * target that names both spellings or neither; everything that needs the
 * object's definition is judged here. Every verdict here that is certain is an
 * `error`, and the publish door refuses it (422):
 *
 * - `agent-write-back-object-unknown`: `writeBack.object` names no object of
 *   the stack, of a package of its artifact (`packages[]`), or, at the publish
 *   door, of the objects the host serves. An `error` wherever the snapshot is
 *   enough to know: under the package closure the door states (worded for the
 *   closure with {@link closureDependencyRemedy}), at the door with no closure
 *   (the whole collection the host serves), and on the CLI for a stack whose
 *   manifest declares no dependency the artifact does not carry. On the CLI a
 *   platform object a known package registers is not judged when the stack
 *   does not carry it (its declaration is not in hand), and a stack whose
 *   manifest declares a dependency the build cannot see hears a `warning`:
 *   the publish door judges the same target against the closure, which holds
 *   that package's objects. These are the `validateKnowledgeSource` ladder,
 *   kept to the arms an agent target needs; one arm is deliberately dropped:
 *   a platform-prefixed name no known package registers is an `error` here
 *   (a `warning` only on the unseen-dependency arm above, like any other
 *   name), not that rule's warning, because an answer written to an object nobody
 *   provides is lost either way, and the hint names the remedy. Under a
 *   closure an absent system object is worded apart: the closure keeps every
 *   system object the host serves, so no dependency brings one in.
 *
 *   Objects are judged with every extension of the artifact folded in,
 *   including one a package adds to a sibling package's object.
 * - `agent-write-back-field-unknown` (`error`): a write-back field is no field
 *   the object declares (every extension of the artifact folded in,
 *   `objectsAsServed`). A system column the platform injects is no target
 *   either; it is reported by the next verdict, which names it.
 * - `agent-write-back-field-not-text` (`error`): the field is declared with a
 *   type outside {@link AGENT_WRITE_BACK_FIELD_TYPES} (`text`, `textarea`,
 *   `markdown`, `number`, `boolean`, `select`), or it is a system column the
 *   platform injects. The id is the slice-1 one, kept when the types widened.
 * - `agent-write-back-field-duplicate` (`error`): the target names one field
 *   twice; a run writes each field once.
 * - `agent-write-back-select-multiple` (`error`): a select field that holds
 *   several values (`multiple: true`); a run writes one option.
 * - `agent-write-back-select-no-inline-options` (`error`): a select field that
 *   declares no options of its own, whether it reads a shared `picklist` or
 *   declares nothing: the values a run may write must be on the field, where
 *   publish can check them. A `picklist` field is judged the same when the
 *   object is read as served, with the list's options written beside it.
 * - `agent-write-back-number-unbounded` (`error`): a number field that does
 *   not declare both `min` and `max`; a model's number is written only inside
 *   bounds the author set.
 * - `agent-write-back-allowed-values` (`error`): `allowedValues` on a field
 *   that is not a select, or naming a value that is not one of the select's
 *   options.
 *
 * An object whose definition is not in hand is reported once and its field is
 * not judged; an object with no readable field map is not field-judged.
 */

import { AGENT_WRITE_BACK_FIELD_TYPES, agentWriteBackTargets, type AgentWriteBackTarget } from '@objectstack/spec/ai';
import { isPlatformProvidedObjectName } from '@objectstack/spec/system';
import { collectionEntries } from './collection-entries.js';
import { closureDependencyRemedy, objectsAsServed, packagesOf, recordsOf, suggestName } from './object-graph.js';
import { injectedColumnsFor } from './system-fields.js';
import { topLevelObjectsAsServed, withFieldsExtensionsAdd } from './top-level-context.js';
import { isSystemObject } from './validate-security-posture.js';

export type AgentWriteBackSeverity = 'error' | 'warning';

export interface AgentWriteBackFinding {
  severity: AgentWriteBackSeverity;
  rule: string;
  /** Human-readable location, e.g. `agent "ticket_triage"`. */
  where: string;
  /** Config path, e.g. `agents[0].writeBack.field`. */
  path: string;
  message: string;
  hint: string;
}

export const AGENT_WRITE_BACK_OBJECT_UNKNOWN = 'agent-write-back-object-unknown';
export const AGENT_WRITE_BACK_FIELD_UNKNOWN = 'agent-write-back-field-unknown';
export const AGENT_WRITE_BACK_FIELD_NOT_TEXT = 'agent-write-back-field-not-text';
export const AGENT_WRITE_BACK_FIELD_DUPLICATE = 'agent-write-back-field-duplicate';
export const AGENT_WRITE_BACK_SELECT_MULTIPLE = 'agent-write-back-select-multiple';
export const AGENT_WRITE_BACK_SELECT_NO_INLINE_OPTIONS = 'agent-write-back-select-no-inline-options';
export const AGENT_WRITE_BACK_NUMBER_UNBOUNDED = 'agent-write-back-number-unbounded';
export const AGENT_WRITE_BACK_ALLOWED_VALUES = 'agent-write-back-allowed-values';

type AnyRec = Record<string, unknown>;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

const WRITABLE_TYPES: ReadonlySet<string> = new Set(AGENT_WRITE_BACK_FIELD_TYPES);
const WRITABLE_TYPES_PHRASE = AGENT_WRITE_BACK_FIELD_TYPES.map((t) => `\`${t}\``).join(', ');

/**
 * The fields `writeBack` names, each with the config path it is written at:
 * `writeBack.fields[i].field`, or `writeBack.field` for the older spelling.
 * Each entry is read through `agentWriteBackTargets`, so what this rule judges
 * is what every other reader of the target reads.
 */
function targetsWithPaths(writeBack: AnyRec, base: string): Array<AgentWriteBackTarget & { path: string; entryPath: string }> {
  if (Array.isArray(writeBack.fields)) {
    const out: Array<AgentWriteBackTarget & { path: string; entryPath: string }> = [];
    writeBack.fields.forEach((entry, i) => {
      const [target] = agentWriteBackTargets({ fields: [entry] });
      const entryPath = `${base}.writeBack.fields[${i}]`;
      if (target) out.push({ ...target, path: `${entryPath}.field`, entryPath });
    });
    return out;
  }
  return agentWriteBackTargets(writeBack).map((t) => ({ ...t, path: `${base}.writeBack.field`, entryPath: `${base}.writeBack` }));
}

/**
 * The values of a select field's inline options; `undefined` when it declares
 * none. A field that names a shared `picklist` declares none of its own even
 * when `options` sit beside it: the registry folds the picklist's list into
 * every object it serves, so the publish door reads a picklist field with
 * options the author never wrote (and the schema refuses an authored field
 * carrying both).
 */
function inlineOptionValues(field: AnyRec): string[] | undefined {
  if (str(field.picklist) !== '') return undefined;
  const options = field.options;
  if (!Array.isArray(options) || options.length === 0) return undefined;
  // A run writes a string, and `allowedValues` lists strings, so a number or
  // boolean option value is compared by its string form ('3', 'true').
  return options
    .map((o) => (isRec(o) ? o.value : o))
    .map((v) => (typeof v === 'number' || typeof v === 'boolean' ? String(v) : v))
    .filter((v): v is string => typeof v === 'string' && v !== '');
}

/**
 * The ids of the packages the manifest declares in `dependencies` that the
 * artifact (`packages[]`) does not carry: objects the build cannot see.
 */
function unseenDeclaredDependencies(stack: AnyRec): string[] {
  const manifest = stack.manifest;
  if (!isRec(manifest)) return [];
  const declared = manifest.dependencies;
  const ids = Array.isArray(declared)
    ? declared.filter((d): d is string => typeof d === 'string' && d !== '')
    : isRec(declared)
      ? Object.keys(declared)
      : [];
  if (ids.length === 0) return [];
  const carried = new Set<string>();
  for (const entry of packagesOf(stack)) {
    const id = isRec(entry.manifest) ? str(entry.manifest.id) : '';
    if (id) carried.add(id);
  }
  return ids.filter((id) => !carried.has(id) && id !== str(manifest.id));
}

/**
 * Report every agent of `stack` whose `writeBack` names an object the stack
 * does not have, a field that object does not declare, or a field a run
 * cannot write (the verdicts listed in this module's header). Reads `stack.agents`, `stack.objects` and the objects of
 * `stack.packages[]` (with every extension of the artifact folded in) and
 * `stack.manifest.dependencies`; safe on any shape.
 *
 * @param options.packageScope The package closure the runtime publish gate
 *   narrowed `stack.objects` to, present only when one was in force.
 * @param options.wholeCollection `true` when `stack.objects` is the whole
 *   collection a runtime host serves (a gated write that names no package).
 */
export function validateAgentWriteBack(
  stack: AnyRec,
  options: {
    packageScope?: { readonly packageId: string; readonly dependencies: readonly string[] };
    wholeCollection?: boolean;
  } = {},
): AgentWriteBackFinding[] {
  const out: AgentWriteBackFinding[] = [];
  if (!isRec(stack)) return out;
  const agents = collectionEntries(stack.agents, 'agents');
  if (agents.length === 0) return out;
  const closure = options.packageScope;
  const whole = !closure && options.wholeCollection === true;
  const atDoor = !!closure || whole;

  // The stack's own objects, then what a package of its artifact ships, each
  // with every extension of the artifact folded in: a text field one package
  // adds to a sibling's object (`objectExtensions`) is a target the registry
  // serves, and the per-package pass of `os build` sees that object only
  // through `packages[]`.
  const own = recordsOf(stack.objects);
  const ownNames = new Set(own.map((o) => str(o.name)));
  const shipped: AnyRec[] = [];
  for (const entry of packagesOf(stack)) {
    const body = entry.manifest;
    if (!isRec(body)) continue;
    for (const o of recordsOf(body.objects)) {
      const name = str(o.name);
      if (name && !ownNames.has(name)) {
        ownNames.add(name);
        shipped.push(o);
      }
    }
  }
  const objects = new Map<string, AnyRec>();
  for (const o of objectsAsServed({ ...stack, objects: [...own, ...shipped] }).objects) {
    if (str(o.name)) objects.set(str(o.name), o);
  }
  // An object only the top level declares takes the top level's own extensions
  // too, which no entry of `packages[]` carries. No package holds its name.
  for (const o of topLevelObjectsAsServed(stack)) if (str(o.name)) objects.set(str(o.name), o);
  // [#45531] A package's object takes the fields a top-level extension adds.
  for (const o of withFieldsExtensionsAdd(stack, [...objects.values()])) objects.set(str(o.name), o);
  // An empty whole collection means the host supplied no universe (a failed
  // registry read): no object verdict is drawn from it.
  const noUniverse = whole && objects.size === 0;
  const unseen = atDoor ? [] : unseenDeclaredDependencies(stack);

  for (const { rec, path } of agents) {
    const writeBack = rec.writeBack;
    if (!isRec(writeBack)) continue;
    const objectName = str(writeBack.object);
    const targets = targetsWithPaths(writeBack, path);
    if (!objectName || targets.length === 0) continue;
    const where = `agent "${str(rec.name) || path}"`;
    const objectPath = `${path}.writeBack.object`;
    const def = objects.get(objectName);

    if (!def) {
      if (noUniverse) continue;
      // A platform object a known package registers: its declaration is not
      // in this stack, so its field cannot be judged here. At the door the
      // host's objects are in hand, and its absence is final.
      if (!atDoor && isPlatformProvidedObjectName(objectName)) continue;
      const lost = "so a run's answer has no record to be written to.";
      if (closure && isSystemObject({ name: objectName })) {
        // The closure keeps every system object the host serves, so no
        // dependency brings an absent one in.
        out.push({
          severity: 'error',
          rule: AGENT_WRITE_BACK_OBJECT_UNKNOWN,
          where,
          path: objectPath,
          message:
            `\`writeBack.object\` names '${objectName}', a system object the host does not serve. The closure of ` +
            `package "${closure.packageId}" holds every system object the host serves, so no dependency brings it ` +
            `in, ${lost}` +
            suggestName(objectName, objects.keys()),
          hint: 'Name a system object the host serves (check the spelling), or another object inside that closure',
        });
      } else if (closure) {
        out.push({
          severity: 'error',
          rule: AGENT_WRITE_BACK_OBJECT_UNKNOWN,
          where,
          path: objectPath,
          message:
            `\`writeBack.object\` names '${objectName}', which is outside the closure of package ` +
            `"${closure.packageId}" (the package, the packages its manifest declares in \`dependencies\`, and ` +
            `platform objects), ${lost}` +
            suggestName(objectName, objects.keys()),
          hint: closureDependencyRemedy(objectName, closure.packageId, 'name an object inside that closure'),
        });
      } else if (whole) {
        out.push({
          severity: 'error',
          rule: AGENT_WRITE_BACK_OBJECT_UNKNOWN,
          where,
          path: objectPath,
          message:
            `\`writeBack.object\` names '${objectName}', which is not an object of this organization (neither one ` +
            `it authored nor one an installed package registers), ${lost}` +
            suggestName(objectName, objects.keys()),
          hint: `Name an object the organization has (check the spelling), or install the package that provides '${objectName}' first`,
        });
      } else if (unseen.length > 0) {
        out.push({
          severity: 'warning',
          rule: AGENT_WRITE_BACK_OBJECT_UNKNOWN,
          where,
          path: objectPath,
          message:
            `\`writeBack.object\` names '${objectName}', which this stack does not define. The manifest declares ` +
            `${unseen.map((id) => `"${id}"`).join(', ')} in \`dependencies\`, whose objects this build cannot see; ` +
            'if none of them defines it, the publish is refused.' +
            suggestName(objectName, objects.keys()),
          hint:
            "Ignore this if a declared dependency defines the object (the publish checks it against the package's " +
            'closure); otherwise name an object the stack defines (check the spelling)',
        });
      } else {
        out.push({
          severity: 'error',
          rule: AGENT_WRITE_BACK_OBJECT_UNKNOWN,
          where,
          path: objectPath,
          message: `\`writeBack.object\` names '${objectName}', which this stack does not define, ${lost}` +
            suggestName(objectName, objects.keys()),
          hint:
            'Name an object the stack defines (check the spelling); for an object another package defines, declare ' +
            "that package in the manifest's `dependencies` and install it",
        });
      }
      continue;
    }

    const rawFields = def.fields;
    if (!rawFields || typeof rawFields !== 'object') continue;
    const fields = new Map(recordsOf(rawFields).map((f) => [str(f.name), f] as const).filter(([n]) => n !== ''));
    const typeHint =
      `Name a ${WRITABLE_TYPES_PHRASE} field of '${objectName}' (add one if it has none), or remove it from \`writeBack\``;
    const seen = new Set<string>();

    for (const target of targets) {
      const fieldName = target.field;
      const fieldPath = target.path;
      const push = (rule: string, message: string, hint: string, at: string = fieldPath) =>
        out.push({ severity: 'error', rule, where, path: at, message, hint });

      if (seen.has(fieldName)) {
        push(
          AGENT_WRITE_BACK_FIELD_DUPLICATE,
          `\`writeBack\` names '${fieldName}' more than once. A run writes each field once, with one value.`,
          `List '${fieldName}' once in \`writeBack.fields\``,
        );
        continue;
      }
      seen.add(fieldName);
      const field = fields.get(fieldName);

      if (!field) {
        if (injectedColumnsFor(def).has(fieldName)) {
          push(
            AGENT_WRITE_BACK_FIELD_NOT_TEXT,
            `\`writeBack\` names '${fieldName}', a system column the platform adds to object '${objectName}', ` +
              `not a ${WRITABLE_TYPES_PHRASE} field, so a run cannot write its answer there.`,
            typeHint,
          );
        } else {
          push(
            AGENT_WRITE_BACK_FIELD_UNKNOWN,
            `\`writeBack\` names '${fieldName}', which object '${objectName}' does not declare, so a run's ` +
              'answer has no field to be written to.' +
              suggestName(fieldName, fields.keys()),
            typeHint,
          );
        }
        continue;
      }

      const type = str(field.type);
      if (!WRITABLE_TYPES.has(type)) {
        push(
          AGENT_WRITE_BACK_FIELD_NOT_TEXT,
          `\`writeBack\` names '${fieldName}', ${type ? `a \`${type}\` field` : 'a field with no type'} of ` +
            `object '${objectName}'. A run can write only a ${WRITABLE_TYPES_PHRASE} field (a select with one ` +
            'value and its own options, a number with a minimum and a maximum).',
          typeHint,
        );
        continue;
      }

      if (type === 'number' && (typeof field.min !== 'number' || typeof field.max !== 'number')) {
        const missing = [typeof field.min !== 'number' ? '`min`' : '', typeof field.max !== 'number' ? '`max`' : '']
          .filter(Boolean)
          .join(' and ');
        push(
          AGENT_WRITE_BACK_NUMBER_UNBOUNDED,
          `\`writeBack\` names '${fieldName}', a \`number\` field of object '${objectName}' that declares no ` +
            `${missing}. A run writes a number the model chose, so the field must bound it on both sides.`,
          `Declare both \`min\` and \`max\` on '${fieldName}', or write the answer into another field`,
        );
      }
      if (
        type === 'number' && typeof field.min === 'number' && typeof field.max === 'number' && field.min > field.max
      ) {
        push(
          AGENT_WRITE_BACK_NUMBER_UNBOUNDED,
          `\`writeBack\` names '${fieldName}', a \`number\` field of object '${objectName}' whose \`min\` ` +
            `(${field.min}) is greater than its \`max\` (${field.max}), so no number a run writes is in range.`,
          `Make \`min\` of '${fieldName}' no greater than its \`max\`, or write the answer into another field`,
        );
      }

      let optionValues: string[] | undefined;
      if (type === 'select') {
        if (field.multiple === true) {
          push(
            AGENT_WRITE_BACK_SELECT_MULTIPLE,
            `\`writeBack\` names '${fieldName}', a select field of object '${objectName}' that holds several ` +
              'values (`multiple: true`). A run writes one option.',
            `Name a single-value select, or write the answer into another field`,
          );
        }
        optionValues = inlineOptionValues(field);
        if (optionValues === undefined) {
          const picklist = str(field.picklist);
          push(
            AGENT_WRITE_BACK_SELECT_NO_INLINE_OPTIONS,
            `\`writeBack\` names '${fieldName}', a select field of object '${objectName}' that ` +
              (picklist
                ? `takes its options from the shared picklist '${picklist}'. `
                : 'declares no options. ') +
              'A run may write only a value publish can check, so the field must declare its own `options`.',
            picklist
              ? `Declare the options on '${fieldName}' itself instead of \`picklist\`, or write the answer into another field`
              : `Declare \`options\` on '${fieldName}', or write the answer into another field`,
          );
        }
      }

      const allowed = target.allowedValues;
      if (allowed !== undefined) {
        const allowedPath = `${target.entryPath}.allowedValues`;
        if (type !== 'select') {
          push(
            AGENT_WRITE_BACK_ALLOWED_VALUES,
            `\`writeBack\` narrows '${fieldName}' with \`allowedValues\`, but it is a \`${type}\` field. Only a ` +
              'select field has values to narrow.',
            `Remove \`allowedValues\` from '${fieldName}'`,
            allowedPath,
          );
        } else if (optionValues !== undefined) {
          const outside = allowed.filter((v) => !optionValues!.includes(v));
          if (outside.length > 0) {
            push(
              AGENT_WRITE_BACK_ALLOWED_VALUES,
              `\`writeBack\` allows ${outside.map((v) => `'${v}'`).join(', ')} on '${fieldName}', which ` +
                `${outside.length === 1 ? 'is not an option' : 'are not options'} of that select field. Its options ` +
                `are ${optionValues.map((v) => `'${v}'`).join(', ')}.`,
              `List only option values of '${fieldName}' in \`allowedValues\` (the stored value, not the label)`,
              allowedPath,
            );
          }
        }
      }
    }
  }
  return out;
}
