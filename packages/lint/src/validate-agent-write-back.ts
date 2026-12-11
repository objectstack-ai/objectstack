// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [cloud#5023 slice 1] An agent's `writeBack` target judged against the
 * stack: reported by `os validate` / `build` / `lint` and by the runtime
 * publish gate, with one set of rule ids and messages.
 *
 * `writeBack: { object, field }` names where a run writes its final answer on
 * the record it ran against. The slice's acceptance is that a target which is
 * not an existing text field is refused at publish with a reason, so every
 * verdict here that is certain is an `error`, and the publish door refuses it
 * (422). Three verdicts:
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
 * - `agent-write-back-field-unknown` (`error`): `writeBack.field` is no field
 *   the object declares (every extension of the artifact folded in,
 *   `objectsAsServed`). A system column the platform injects is no target
 *   either; it is reported by the next verdict, which names it.
 * - `agent-write-back-field-not-text` (`error`): the field is declared with a
 *   type outside {@link AGENT_WRITE_BACK_FIELD_TYPES} (`text`, `textarea`,
 *   `markdown`), or it is a system column the platform injects.
 *
 * An object whose definition is not in hand is reported once and its field is
 * not judged; an object with no readable field map is not field-judged.
 */

import { AGENT_WRITE_BACK_FIELD_TYPES } from '@objectstack/spec/ai';
import { isPlatformProvidedObjectName } from '@objectstack/spec/system';
import { collectionEntries } from './collection-entries.js';
import { closureDependencyRemedy, objectsAsServed, packagesOf, recordsOf, suggestName } from './object-graph.js';
import { injectedColumnsFor } from './system-fields.js';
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

type AnyRec = Record<string, unknown>;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

const TEXT_TYPES: ReadonlySet<string> = new Set(AGENT_WRITE_BACK_FIELD_TYPES);
const TEXT_TYPES_PHRASE = AGENT_WRITE_BACK_FIELD_TYPES.map((t) => `\`${t}\``).join(', ');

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
 * does not have, a field that object does not declare, or a field that is not
 * plain long text. Reads `stack.agents`, `stack.objects` and the objects of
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
  // An empty whole collection means the host supplied no universe (a failed
  // registry read): no object verdict is drawn from it.
  const noUniverse = whole && objects.size === 0;
  const unseen = atDoor ? [] : unseenDeclaredDependencies(stack);

  for (const { rec, path } of agents) {
    const writeBack = rec.writeBack;
    if (!isRec(writeBack)) continue;
    const objectName = str(writeBack.object);
    const fieldName = str(writeBack.field);
    if (!objectName || !fieldName) continue;
    const where = `agent "${str(rec.name) || path}"`;
    const objectPath = `${path}.writeBack.object`;
    const fieldPath = `${path}.writeBack.field`;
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
    const field = fields.get(fieldName);
    const textHint =
      `Name a ${TEXT_TYPES_PHRASE} field of '${objectName}' (add one if it has none), or remove \`writeBack\``;

    if (!field) {
      if (injectedColumnsFor(def).has(fieldName)) {
        out.push({
          severity: 'error',
          rule: AGENT_WRITE_BACK_FIELD_NOT_TEXT,
          where,
          path: fieldPath,
          message:
            `\`writeBack.field\` names '${fieldName}', a system column the platform adds to object '${objectName}', ` +
            `not a ${TEXT_TYPES_PHRASE} field, so a run cannot write its answer there.`,
          hint: textHint,
        });
      } else {
        out.push({
          severity: 'error',
          rule: AGENT_WRITE_BACK_FIELD_UNKNOWN,
          where,
          path: fieldPath,
          message:
            `\`writeBack.field\` names '${fieldName}', which object '${objectName}' does not declare, so a run's ` +
            'answer has no field to be written to.' +
            suggestName(fieldName, fields.keys()),
          hint: textHint,
        });
      }
      continue;
    }

    const type = str(field.type);
    if (!TEXT_TYPES.has(type)) {
      out.push({
        severity: 'error',
        rule: AGENT_WRITE_BACK_FIELD_NOT_TEXT,
        where,
        path: fieldPath,
        message:
          `\`writeBack.field\` names '${fieldName}', ${type ? `a \`${type}\` field` : 'a field with no type'} of ` +
          `object '${objectName}'. A run writes its answer as plain text, so the field must be ${TEXT_TYPES_PHRASE}.`,
        hint: textHint,
      });
    }
  }
  return out;
}
