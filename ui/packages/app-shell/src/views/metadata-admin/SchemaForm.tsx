// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * SchemaForm — minimal JSONSchema-driven form (Phase 3c).
 *
 * The framework's `/meta/types` endpoint returns a `schema` field per
 * type, generated from Zod via `zod-to-json-schema`. We render that
 * schema as a form so admins can edit *any* metadata type without
 * the platform having to write a bespoke editor for each.
 *
 * Scope (MVP):
 *   • string  → Input (or Textarea if the form declares `textarea` or `format: 'multiline'`)
 *   • number  → Input type="number"
 *   • boolean → Switch
 *   • enum    → Select
 *   • array of strings → tag editor (comma-separated for MVP)
 *   • object  → recursive collapsed section
 *   • anyOf / oneOf / unknown → JSON textarea fallback
 *
 * NOT covered (yet) — those types use bespoke editors registered via
 * `registerMetadataResource()`:
 *   • Permission matrix (rows × columns × actions)
 *   • Object/Field designers
 *   • View / dashboard / page canvas designers
 *
 * Error display:
 *   • Pass `issues` in the shape `[{ path: 'a.b', message: '...' }, ...]`
 *     to render inline error chips next to the offending fields.
 *   • Matches the framework's `error.issues` envelope from `sendError`.
 */

import * as React from 'react';
import { Input } from '@object-ui/components';
import { Textarea } from '@object-ui/components';
import { Label } from '@object-ui/components';
import { Switch } from '@object-ui/components';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@object-ui/components';
import { Button } from '@object-ui/components';
import { Plus, Trash2, ChevronDown, ChevronRight, GripVertical, Settings2 } from 'lucide-react';
import { Popover, PopoverTrigger, PopoverContent } from '@object-ui/components';
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from '@object-ui/components';
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from '@object-ui/components';
import { usePredicateScope } from '@object-ui/react';
import { resolveSectionGroupReferences } from '@object-ui/plugin-form/core';
import { ChoicePrompt } from './ChoicePrompt.js';
import { evaluatePredicate, buildPredicateCtx, visibleOptions } from './predicate.js';
import { isUnsetFieldValue } from './storedValue.js';
import type { CelRefusalRow } from './celRefusalWords.js';
import type { FormFieldSpec, FormSectionSpec, FormViewSpec, VisibilityPredicate } from './form-spec.js';
import {
  WIDGETS,
  widgetLabelling,
  resolveColorWidgetKey,
  type RegisteredWidgetKey,
  type WidgetContext,
  type WidgetLabelling,
  type WidgetRenderer,
} from './widgets.js';
import { useMetadataLocale, t, tFormat, translateSchemaIssue, translateEnumOption, translateSchemaFieldLabel, translateSchemaFieldHelp, type SupportedLocale } from './i18n.js';
import { flatRowFieldSpec } from './flat-row-field-spec.js';
import { OpenRowListEditor, isOpenRowList } from './OpenRowListEditor.js';
import { ActionLayoutArmNotice, actionLayoutAtRest, isActionLayoutArm } from './actionLayoutArm.js';
import type { SchemaIssueDetail } from './i18n.js';
import { expressionSource, writeExpressionSource } from './inspectors/expression-envelope.js';
import { prettifyFieldName as prettify, untranslatedFieldLabel } from './field-source-label.js';
import { describeIssuePath, issuePathHead, issuePathRest, splitRowIssues, useIssuePrefixRegister } from './issuePath.js';

/**
 * The form authoring surface — `FormFieldSpec` and the `VisibilityPredicate`
 * it is written in — is declared in `./form-spec.js`, a leaf that `./widgets.js`
 * imports too, so the two halves of that contract cannot drift apart again
 * (objectui#5040). Re-exported here because this is the module every importer
 * already reaches for.
 */
export type { FormFieldSpec, FormSectionSpec, FormViewSpec, VisibilityPredicate } from './form-spec.js';

type JsonSchema = Record<string, any>;

/* ----- `$ref` indirection (objectui#9912) --------------------------------- */

/**
 * JSON Schema keywords whose value is DATA, not a subschema — never walked by
 * {@link inlineSchemaRefs}. Mirrors the producer's own position-aware walk
 * (`@objectstack/metadata-protocol` `unauthorable-nodes.ts`), for the same
 * reason: a metadata `default` or `const` is an author's VALUE, and a value
 * that happens to carry a `$ref` key is not an indirection this renderer may
 * follow.
 */
const REF_WALK_DATA_KEYS: ReadonlySet<string> = new Set([
  'default', 'const', 'enum', 'examples', 'title', 'description',
  '$schema', '$id', '$comment', 'required',
]);

/**
 * Keywords whose value is a MAP of author-chosen NAME to subschema. The map is
 * not a schema node; every VALUE in it is. Reading such a map as a node is how
 * a property literally named `items` or `not` gets its own value treated as a
 * keyword.
 */
const REF_WALK_MAP_KEYS: ReadonlySet<string> = new Set([
  'properties', 'patternProperties', 'dependentSchemas',
]);

/**
 * Inline a served schema's `$ref` nodes against its own `$defs`, so the widget
 * decision sees the shape the document declares instead of an indirection it
 * has no branch for (objectui#9912).
 *
 * ## What the platform actually serves, and which rows this moves
 *
 * `/meta/types` derives each type with `z.toJSONSchema()`, and Zod emits a
 * `$defs` entry plus a `$ref` for any schema reached more than once or defined
 * recursively. The resulting node carries no `type`, no `properties` and no
 * `enum`, so it reaches {@link resolveFieldFace} with nothing to classify and
 * falls to the last-resort JSON editor — while the shape it points at is right
 * there in the same document.
 *
 * ⚠️ Measured on the installed `@objectstack/spec`, and the headline is a
 * NEGATIVE: most of the served `$ref` rows are the recursive Query-DSL
 * `FilterCondition` (`dataset.filter`, `field.relatedListFilter`,
 * `report.runtimeFilter`, `dashboard.widgets[].filter`, …), whose target
 * derives to `allOf: [ an open record, { $and / $or / $not } ]` — no top-level
 * `type`, so the face after inlining is the SAME JSON editor. Those rows are
 * NOT what this buys; `SchemaForm.refIndirection-9912.test.tsx` pins both
 * directions so a later reader does not mistake one for the other, and the
 * `widget: 'json'` the spec's own `report` form declares on `runtimeFilter`
 * says the JSON editor is the intended control there.
 *
 * ## The cycle guard is not defensive, it is load-bearing
 *
 * That same `FilterCondition` target refers to ITSELF (`$and` is an array of
 * it), so an eager resolver does not terminate. A pointer already on the
 * resolution stack is left as the `$ref` node it is — which is exactly the
 * behaviour this function replaces, applied one level in.
 *
 * ## Sibling keywords win
 *
 * JSON Schema 2020-12 allows keywords beside `$ref`, and the derivation uses
 * that for the row's own `description` — its help text in the form. The inlined
 * target is therefore the BASE and the node's own keys are laid over it, never
 * the other way round.
 *
 * Pure and copy-on-write: a document with no resolvable `$ref` is returned by
 * reference, so every type that carries none renders from the very same object
 * it does today.
 */
export function inlineSchemaRefs(doc: JsonSchema | undefined): JsonSchema | undefined {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return doc;

  /** The target of a LOCAL pointer into this document's own definitions. */
  const target = (ref: string): JsonSchema | undefined => {
    const match = /^#\/(\$defs|definitions)\/(.+)$/.exec(ref);
    if (!match) return undefined;
    // RFC 6901 escapes, in the order the spec mandates (`~1` before `~0`).
    const key = match[2].replace(/~1/g, '/').replace(/~0/g, '~');
    const dictionary = doc[match[1]];
    if (!dictionary || typeof dictionary !== 'object') return undefined;
    const found = dictionary[key];
    return found && typeof found === 'object' && !Array.isArray(found)
      ? (found as JsonSchema)
      : undefined;
  };

  function walkNode(node: unknown, stack: readonly string[]): unknown {
    if (Array.isArray(node)) {
      let changed = false;
      const out = node.map((entry) => {
        const next = walkNode(entry, stack);
        if (next !== entry) changed = true;
        return next;
      });
      return changed ? out : node;
    }
    if (!node || typeof node !== 'object') return node;
    const source = node as JsonSchema;

    const ref = typeof source.$ref === 'string' ? source.$ref : undefined;
    if (ref) {
      // A pointer already being resolved — the recursive arm. Leave it.
      if (stack.includes(ref)) return node;
      const found = target(ref);
      if (!found) return node;
      const inlined = walkNode(found, [...stack, ref]) as JsonSchema;
      const siblings: Record<string, unknown> = { ...source };
      delete siblings.$ref;
      return Object.keys(siblings).length > 0 ? { ...inlined, ...siblings } : inlined;
    }

    let out: Record<string, unknown> | undefined;
    for (const [key, entry] of Object.entries(source)) {
      if (REF_WALK_DATA_KEYS.has(key)) continue;
      // The definition dictionary stays byte-identical: pointers into it must
      // keep resolving, and each target is walked when it is inlined.
      if (key === '$defs' || key === 'definitions') continue;
      const next = REF_WALK_MAP_KEYS.has(key)
        ? walkMap(entry, stack)
        : walkNode(entry, stack);
      if (next !== entry) {
        out ??= { ...source };
        out[key] = next;
      }
    }
    return out ?? node;
  }

  function walkMap(map: unknown, stack: readonly string[]): unknown {
    if (!map || typeof map !== 'object' || Array.isArray(map)) return map;
    let out: Record<string, unknown> | undefined;
    for (const [key, entry] of Object.entries(map as Record<string, unknown>)) {
      const next = walkNode(entry, stack);
      if (next !== entry) {
        out ??= { ...(map as Record<string, unknown>) };
        out[key] = next;
      }
    }
    return out ?? map;
  }

  return walkNode(doc, []) as JsonSchema;
}

/** Widgets that don't need a custom renderer — they overlay on the
 * existing default control (textarea/input/etc) and just act as a hint. */
const KNOWN_PASSTHROUGH_WIDGETS = new Set<string>([
  'text',
  'textarea',
  'number',
  'switch',
  'select',
  'json',
]);

/**
 * The name {@link inferWidget} gives every `type: 'object'` schema by shape
 * alone. No widget registers it: it names the engine's own nested form, so an
 * object that has no properties to draw (a map of free values, such as a
 * navigation entry's `params`) falls to a plain JSON box, never to the
 * announced "no custom renderer" fallback, which is for a widget name an author
 * wrote (objectstack#41740).
 */
const INFERRED_OBJECT_WIDGET = 'object-fields';

/**
 * A union member that is ITSELF nothing but a union — no `type`, no
 * `properties`, just `oneOf` / `anyOf`. Such a member accepts exactly what its
 * own members accept, so {@link unionMembers} lists those in its place.
 */
function isBareUnion(node: unknown): node is JsonSchema {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
  const n = node as JsonSchema;
  return n.type === undefined && n.properties === undefined && Array.isArray(n.oneOf ?? n.anyOf);
}

/**
 * The branches a union offers the value, with a bare nested union
 * ({@link isBareUnion}) replaced by its own members (objectui#11251).
 *
 * The served `view` schema is the reason this exists: its top level is
 * `anyOf: [ { oneOf: [ list ViewItem, form ViewItem ] }, container, list
 * overlay, form overlay ]`. Scored as one member, the ViewItem wrapper has no
 * `type` and no `required` of its own, so it scores zero and a stored ViewItem
 * lost to the list overlay — whose form then showed that ViewItem's columns as
 * empty, and whose top-level edits the ViewItem member strips on save. Listing
 * the two ViewItem shapes directly is what lets the value reach them. The
 * wrapper's own keywords (a `title` / `description`) ride along on each member,
 * and the member's own keys win.
 */
function unionMembers(schema: JsonSchema): JsonSchema[] | undefined {
  const own = (schema.oneOf ?? schema.anyOf) as unknown;
  if (!Array.isArray(own) || own.length === 0) return undefined;
  return (own as JsonSchema[]).flatMap((member) => {
    if (!isBareUnion(member)) return [member];
    const { oneOf: _oneOf, anyOf: _anyOf, ...wrapper } = member;
    return (unionMembers(member) ?? [member]).map((inner) => ({ ...wrapper, ...inner }));
  });
}

/**
 * How many ways an object VALUE rules the branch out (objectui#11251): a key
 * the branch does not declare while it is closed (`additionalProperties:
 * false`); a primitive held under a key whose `const` / `enum` the branch pins
 * to something else; a key the branch `required` that the value lacks.
 *
 * A value that carries no key at all contradicts no branch — an empty
 * create-mode value is no evidence, and it still lands on the first branch.
 *
 * This is what tells the `view` members apart: `viewKind` is a `const` /
 * one-value `enum` on the ViewItem and the list overlay, the overlay requires
 * `object` + `viewKind` (a container carries no `viewKind`), and the ViewItem
 * member declares neither the overlay's inline keys nor the container's slots.
 */
function valueContradictions(branch: JsonSchema, value: Record<string, unknown>): number {
  const props = branch.properties as Record<string, unknown> | undefined;
  if (!props || typeof props !== 'object') return 0;
  const present = Object.keys(value).filter((key) => value[key] !== undefined);
  if (present.length === 0) return 0;
  let n = 0;
  if (Array.isArray(branch.required)) {
    for (const key of branch.required as string[]) {
      if (value[key] === undefined) n += 1;
    }
  }
  for (const key of present) {
    const held = value[key];
    const prop = props[key] as JsonSchema | undefined;
    if (!prop || typeof prop !== 'object') {
      if (branch.additionalProperties === false) n += 1;
      continue;
    }
    if (held === null || typeof held === 'object') continue;
    if ('const' in prop) {
      if (prop.const !== held) n += 1;
    } else if (Array.isArray(prop.enum) && !(prop.enum as unknown[]).includes(held)) {
      n += 1;
    }
  }
  return n;
}

/**
 * Pick the best-matching branch of a JSON Schema `oneOf` / `anyOf`
 * union for the given value. Scores each branch by how many of its
 * `required` keys are present in the value (and same `type`); falls
 * back to the first branch when nothing matches (so create-mode forms
 * with empty values still render *something* structured).
 *
 * Ranking, in order (objectui#11251):
 *  1. the branch whose `type` fits the value's kind;
 *  2. among those, the one the value contradicts least
 *     ({@link valueContradictions});
 *  3. then the items-type tiebreak and the count of `required` keys present;
 *  4. then declaration order.
 * Where the contradictions tie — every scalar and array value, an empty object,
 * and an object no branch rules out — steps 1 and 3 are the score this
 * function always computed, in the same order, so those picks are unchanged.
 * (The one order the old sum could invert — a branch with no `type`
 * outscoring a typed one on `required` keys alone — was absent from every
 * served derivation of the installed spec when this was written; nothing
 * re-checks that.) A bare nested union is scored member by member
 * ({@link unionMembers}).
 *
 * Returns the original schema unchanged when there's no union to
 * resolve. Used by the recursive renderer so View `data` (provider
 * discriminator), `columns`, `sort`, etc. produce real labelled
 * inputs instead of a raw JSON blob — and by `SchemaFormBody` for a
 * served schema whose TOP level is a union (the `view` type).
 */
export function resolveUnionBranch(
  schema: JsonSchema | undefined,
  value: unknown,
): JsonSchema | undefined {
  if (!schema) return schema;
  const branches = unionMembers(schema);
  if (!branches) return schema;

  const isPlainObj = value != null && typeof value === 'object' && !Array.isArray(value);
  const isArray = Array.isArray(value);
  const valKeys = isPlainObj ? new Set(Object.keys(value as Record<string, unknown>)) : null;

  let best: { branch: JsonSchema; kind: number; contradictions: number; rest: number } | null = null;
  const firstItem = isArray && (value as unknown[]).length ? (value as unknown[])[0] : undefined;
  const firstItemIsObj = firstItem != null && typeof firstItem === 'object' && !Array.isArray(firstItem);
  for (const b of branches) {
    let kind = 0;
    let rest = 0;
    if (b.type === 'array' && isArray) {
      kind += 5;
      // Tiebreaker for `anyOf [array<string>, array<object>]` etc — match the
      // branch's items.type against the actual element type.
      const itemType = (b.items as JsonSchema | undefined)?.type;
      if (itemType === 'object' && firstItemIsObj) rest += 3;
      else if (
        (itemType === 'string' && typeof firstItem === 'string') ||
        (itemType === 'number' && typeof firstItem === 'number') ||
        (itemType === 'integer' && typeof firstItem === 'number')
      ) rest += 3;
    }
    if (b.type === 'object' && isPlainObj) kind += 5;
    if (b.type === 'string' && typeof value === 'string') kind += 5;
    if (b.type === 'number' && typeof value === 'number') kind += 5;
    if (b.type === 'boolean' && typeof value === 'boolean') kind += 5;
    if (valKeys && Array.isArray(b.required)) {
      for (const r of b.required as string[]) {
        if (valKeys.has(r)) rest += 1;
      }
    }
    const contradictions = isPlainObj
      ? valueContradictions(b, value as Record<string, unknown>)
      : 0;
    if (
      !best ||
      kind > best.kind ||
      (kind === best.kind &&
        (contradictions < best.contradictions ||
          (contradictions === best.contradictions && rest > best.rest)))
    ) {
      best = { branch: b, kind, contradictions, rest };
    }
  }
  // Merge the branch's shape on top of any parent metadata (title /
  // description) so the recursive renderer still sees the field's
  // documentation.
  const picked = best?.branch ?? branches[0];
  return {
    ...schema,
    ...picked,
    oneOf: undefined,
    anyOf: undefined,
  } as JsonSchema;
}

/**
 * Resolve the row (item) schema for a `repeater` field. The repeater derives
 * its per-row sub-fields from `items.properties`, but the field's JSONSchema
 * may wrap the canonical array form in a union (`anyOf` / `oneOf`) — e.g. a
 * View `sort` (`anyOf: [ "field desc" string, {field,order}[] ]`, kept as a
 * union so the legacy bare-string form still validates). Reading
 * `schema.items` at the top level then misses the array branch nested inside
 * the union, leaving the repeater with zero sub-fields — a blank row with no
 * field picker or order dropdown (objectui#3379).
 *
 * Resolve the union to its ARRAY branch first (forcing an array value so the
 * score lands on that branch even before any row exists), then return its
 * `items`, itself union-resolved against the first existing row. A plain
 * array schema (no union) passes straight through unchanged.
 */
function repeaterItemSchema(
  schema: JsonSchema | undefined,
  value: unknown,
): JsonSchema {
  const items = repeaterItemUnion(schema, value);
  if (!items) return {};
  const firstRow = Array.isArray(value) && value.length ? value[0] : undefined;
  return (resolveUnionBranch(items, firstRow) ?? {}) as JsonSchema;
}

/**
 * The repeater's item schema as DECLARED — the array branch's `items`, its own
 * union (if any) left unresolved, so each row can resolve it for itself
 * ({@link repeaterRowSchema}). `undefined` when the field declares no items.
 */
function repeaterItemUnion(
  schema: JsonSchema | undefined,
  value: unknown,
): JsonSchema | undefined {
  if (!schema) return undefined;
  const arrayBranch = resolveUnionBranch(
    schema,
    Array.isArray(value) ? value : [],
  );
  const items = arrayBranch?.items as JsonSchema | undefined;
  return items && typeof items === 'object' ? items : undefined;
}

/** The one value a union member pins a key to (`const`, or a one-value `enum`). */
function pinnedValue(node: unknown): { value: unknown } | undefined {
  if (!node || typeof node !== 'object') return undefined;
  const n = node as JsonSchema;
  if ('const' in n) return { value: n.const };
  if (Array.isArray(n.enum) && (n.enum as unknown[]).length === 1) return { value: (n.enum as unknown[])[0] };
  return undefined;
}

/**
 * The discriminator of a union item schema: the key every member pins to its
 * own, distinct value (an app navigation item's `type`: `object` / `page` /
 * `url` / …), with the values in declaration order. `undefined` when the item
 * schema is no union, or no key tells its members apart.
 */
function unionDiscriminator(
  items: JsonSchema | undefined,
): { key: string; values: unknown[] } | undefined {
  const members = items ? unionMembers(items) : undefined;
  if (!members || members.length < 2) return undefined;
  const firstProps = (members[0].properties ?? {}) as Record<string, unknown>;
  for (const key of Object.keys(firstProps)) {
    const values: unknown[] = [];
    for (const m of members) {
      const pin = pinnedValue((m.properties as Record<string, unknown> | undefined)?.[key]);
      if (!pin || values.some((v) => v === pin.value)) break;
      values.push(pin.value);
    }
    if (values.length === members.length) return { key, values };
  }
  return undefined;
}

/**
 * The schema ONE repeater row renders against (objectstack#41504). A union item
 * schema is resolved per row, never against the first row for all of them: a
 * row whose discriminator names a member takes that member, any other row is
 * scored as {@link resolveUnionBranch} scores it (an empty, new row lands on the
 * first member). The discriminator's own control offers every member's value,
 * so the row can be moved to another arm. A non-union item schema is returned
 * as it is.
 */
function repeaterRowSchema(items: JsonSchema | undefined, row: unknown): JsonSchema {
  if (!items) return {};
  const members = unionMembers(items);
  if (!members) return items;
  const disc = unionDiscriminator(items);
  const held =
    disc && row != null && typeof row === 'object' && !Array.isArray(row)
      ? (row as Record<string, unknown>)[disc.key]
      : undefined;
  const named = disc && held !== undefined
    ? members.find((m) => pinnedValue((m.properties as Record<string, unknown>)[disc.key])?.value === held)
    : undefined;
  // A key held as `undefined` is no evidence: a new row carries every sub-field
  // key of the member it was added from, unset.
  const evidence =
    row != null && typeof row === 'object' && !Array.isArray(row)
      ? Object.fromEntries(Object.entries(row as Record<string, unknown>).filter(([, v]) => v !== undefined))
      : row;
  const resolved = (named
    ? { ...items, ...named, oneOf: undefined, anyOf: undefined }
    : resolveUnionBranch(items, evidence) ?? {}) as JsonSchema;
  if (!disc) return resolved;
  const props = (resolved.properties ?? {}) as Record<string, JsonSchema>;
  const own = props[disc.key];
  if (!own) return resolved;
  const { const: _const, ...rest } = own;
  return {
    ...resolved,
    properties: { ...props, [disc.key]: { ...rest, enum: disc.values } },
  } as JsonSchema;
}

/**
 * The schema a `composite` row's sub-rows are read from (objectstack#44830).
 *
 * A composite over a union (a job's `schedule`, a connector's `auth`) declares
 * no `properties` of its own, so each sub-row the form lists had no schema, and
 * a text or number box fell to the JSON editor. The value picks its member: the
 * members whose pinned keys (`type`, then `grant` or `scheme`) agree with it,
 * scored as {@link resolveUnionBranch} scores them.
 *
 *  - A key the members pin to different values is drawn as a choice of all of
 *    them, whether or not one value names one member (two `oauth2` members
 *    differ in `grant`).
 *  - A key only another member declares keeps that member's schema, so a value
 *    left over from the previous choice is still shown in its own control.
 *
 * Any other schema is returned as it is.
 */
function compositeSchema(schema: JsonSchema, value: Record<string, unknown>): JsonSchema {
  const members = schema.properties === undefined ? unionMembers(schema) : undefined;
  if (!members) return schema;
  const propsOf = (m: JsonSchema) => (m.properties ?? {}) as Record<string, JsonSchema>;
  const agreeing = members.filter((m) =>
    Object.entries(propsOf(m)).every(([key, node]) => {
      const pin = pinnedValue(node);
      return !pin || value[key] === undefined || pin.value === value[key];
    }),
  );
  const resolved = resolveUnionBranch(
    { ...schema, anyOf: undefined, oneOf: agreeing.length > 0 ? agreeing : members } as JsonSchema,
    value,
  ) as JsonSchema;
  const properties: Record<string, JsonSchema> = {};
  for (const m of members) {
    for (const [key, node] of Object.entries(propsOf(m))) properties[key] ??= node;
  }
  Object.assign(properties, propsOf(resolved));
  for (const [key, node] of Object.entries(properties)) {
    const declaring = members.filter((m) => key in propsOf(m));
    const pins = declaring.map((m) => pinnedValue(propsOf(m)[key]));
    const values = [...new Set(pins.map((pin) => pin?.value))];
    if (values.length < 2 || pins.some((pin) => !pin)) continue;
    const { const: _const, ...rest } = node;
    properties[key] = { ...rest, enum: values } as JsonSchema;
  }
  return { ...resolved, properties } as JsonSchema;
}

/** Whether any property of a row schema holds an array, in any union arm. */
function hasListColumn(rowSchema: JsonSchema): boolean {
  return Object.values((rowSchema.properties ?? {}) as Record<string, JsonSchema>).some((column) =>
    [column, ...(unionMembers(column) ?? [])].some((arm) => arm?.type === 'array'),
  );
}

/**
 * Whether a row's list column is edited as names: its items are a union that
 * takes a bare string (a book group's `pages`: a doc name or a node object) and
 * no entry held is anything else. A list holding an object keeps the face its
 * entries resolve to, since a tag can show only a name.
 */
function isNameListColumn(column: JsonSchema, value: unknown): boolean {
  if (column.type !== 'array') return false;
  if (!unionMembers(column.items as JsonSchema)?.some((arm) => arm?.type === 'string')) return false;
  if (value == null || typeof value === 'string') return true;
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

/**
 * Infer widget name from FormFieldSpec.type (Data.FieldType) and schema.
 * Priority: explicit widget > type-based inference > schema-based inference > default.
 */
function inferWidget(
  fieldSpec: FormFieldSpec | undefined,
  schema: JsonSchema | undefined,
): string | undefined {
  // 1. Explicit widget always wins
  if (fieldSpec?.widget) return fieldSpec.widget;

  // 2. Infer from Data.FieldType
  if (fieldSpec?.type) {
    const t = fieldSpec.type;
    // Text types
    if (t === 'text' || t === 'email' || t === 'url' || t === 'phone' || t === 'password') return 'text';
    if (t === 'textarea' || t === 'markdown' || t === 'html' || t === 'richtext') return 'textarea';
    
    // Number types
    if (t === 'number' || t === 'currency' || t === 'percent') return 'number';
    
    // Date/time
    if (t === 'date' || t === 'datetime' || t === 'time') return 'date-picker';
    
    // Boolean
    if (t === 'boolean' || t === 'toggle') return 'switch';
    
    // Selection
    if (t === 'select' || t === 'radio') return fieldSpec.multiple ? 'multiselect' : 'select';
    if (t === 'multiselect' || t === 'checkboxes' || t === 'tags') return 'string-tags';

    // Embedded structured (composite/repeater handled natively in FieldControl
    // BEFORE the WIDGETS registry — return the type name so the badge is
    // accurate; FieldControl short-circuits before widget lookup).
    if (t === 'composite') return 'composite';
    if (t === 'repeater') return 'repeater';
    if (t === 'record') return 'record';

    // Relational
    if (t === 'lookup' || t === 'master_detail') return 'ref-object';
    if (t === 'tree') return 'ref-object';
    
    // Media
    if (t === 'image' || t === 'file' || t === 'avatar' || t === 'video' || t === 'audio') return 'file-upload';
    
    // Code/JSON
    if (t === 'code') return 'code';
    if (t === 'json') return 'json';
    
    // Enhanced
    if (t === 'location' || t === 'address') return 'json';
    if (t === 'color') return 'color-picker';
    if (t === 'rating') return 'number';
    if (t === 'slider') return 'slider';
    if (t === 'signature') return 'signature';
    if (t === 'qrcode') return 'qrcode';
    if (t === 'progress') return 'number';
    
    // Calculated
    if (t === 'formula' || t === 'summary' || t === 'autonumber') return 'text';
    
    // Vector
    if (t === 'vector') return 'json';
  }

  // 3. Infer from JSON Schema
  if (schema) {
    const type = schema.type;

    // Rows that declare no properties have no columns: they are edited as JSON.
    if (isOpenRowList(schema)) return 'json';

    // Array of enum → multi-select of the allowed values (picker, not free
    // text). Checked before the generic string-array case because a Zod
    // `z.enum` serialises as `items: { type: 'string', enum: [...] }`.
    if (type === 'array' && Array.isArray(schema.items?.enum)) return 'multiselect';

    // Array of strings → string-tags
    if (type === 'array' && schema.items?.type === 'string') return 'string-tags';
    
    // Array of objects → master-detail, a table whose cells hold one scalar
    // each. A row that holds a list has no such cell: it takes the per-row
    // inputs of the `object-rows` face, where every column resolves its own
    // widget as it would outside a row.
    if (type === 'array' && schema.items?.type === 'object') {
      return hasListColumn(schema.items) ? undefined : 'master-detail';
    }
    
    // Object → object-fields
    if (type === 'object') return INFERRED_OBJECT_WIDGET;
    
    // Boolean → switch
    if (type === 'boolean') return 'switch';
    
    // Number → number
    if (type === 'number' || type === 'integer') return 'number';
    
    // Enum → select
    if (Array.isArray(schema.enum)) return 'select';
    
    // String with format
    if (type === 'string') {
      if (schema.format === 'date' || schema.format === 'date-time') return 'date-picker';
      if (schema.format === 'email' || schema.format === 'uri' || schema.format === 'uri-reference') return 'text';
      if (schema.format === 'multiline') return 'textarea';
    }
  }

  // 4. Default fallback
  return undefined;
}

/**
 * The served declaration's mark on an arm whose authoring type a transform
 * erased (objectui#9830), as `@objectstack/metadata-protocol` emits it — and the
 * one version of its value this reader was written against. `@objectstack/spec`
 * exports neither, so this is the reader's single spelling of the keyword.
 */
const ERASED_AUTHORING_INPUT_KEYWORD = 'x-objectstack-erased-authoring-input';
const ERASED_AUTHORING_INPUT_VERSION = 1;

/**
 * The authoring type(s) the declaration says a transform erased from THIS
 * node, or `undefined` when it carries no mark this reader understands — an
 * absent mark, a malformed one, and one of another version all decline the same
 * way, back to the unmarked husk. {@link admitsString} documents what the mark
 * disambiguates and why it is the only signal read for it.
 */
function erasedAuthoringType(node: JsonSchema): string[] | undefined {
  const mark = node[ERASED_AUTHORING_INPUT_KEYWORD];
  if (!mark || typeof mark !== 'object' || Array.isArray(mark)) return undefined;
  if (mark.version !== ERASED_AUTHORING_INPUT_VERSION) return undefined;
  const type: unknown = mark.type;
  if (typeof type === 'string') return [type];
  if (Array.isArray(type) && type.every((t) => typeof t === 'string')) return type as string[];
  return undefined;
}

/**
 * Does this schema admit a STRING value — looking THROUGH nested unions?
 *
 * ## Why this is not `schema.anyOf.some(b => b.type === 'string')`
 *
 * Five NAME-CONVENTION detectors below share one gate: the name says which
 * widget a property WANTS, and this shape test says whether the property can
 * actually hold what that widget writes. Each of them used to spell the gate
 * inline as a ONE-LEVEL scan of `anyOf`, and a one-level scan is blind to a
 * union nested inside a union — which is exactly the shape the platform serves
 * for a predicate that also accepts a boolean literal. Derived from the
 * installed `@objectstack/spec` through the same `z.toJSONSchema` call
 * `/meta/types` is served with, an `action`'s own `visible` reads:
 *
 * ```
 * anyOf: [ { type: 'boolean' },
 *          { anyOf: [ { type: 'string', minLength: 1 },
 *                     { type: 'object', properties: { dialect, source, … } } ] } ]
 * ```
 *
 * The string arm IS there, one `anyOf` deeper, and the one-level scan returned
 * false for it — so `detectConditionWidget` declined a key it was written to
 * claim and the author got a plain text box for a CEL predicate, on a runtime
 * that fails CLOSE on an unevaluable one (objectui#9830). The same `action`
 * type's `params[].visible` carries its string arm at the TOP level and was
 * routed all along: one property, two nesting depths, two different faces.
 *
 * `oneOf` is walked with `anyOf` because {@link pickBranch} and the scalar
 * chain already read `schema.oneOf ?? schema.anyOf` as one union — a detector
 * that disagreed with the branch picker about what a union is would reopen this
 * same split one combinator over. `allOf` is deliberately NOT walked: it is an
 * intersection, so an arm typed string does not mean the value may be one.
 *
 * ## ⛔ An EMPTY schema is not a string arm — unless the declaration marks it
 *
 * JSON Schema says `{}` admits everything, strings included, and the
 * platform's output-mode derivation emits exactly `anyOf: [ {}, { …envelope } ]`
 * for `hook.condition`, `sharing_rule.condition` and `field.visibleWhen` /
 * `readonlyWhen` / `requiredWhen` — the transform on those keys erases its own
 * input type. `{}` is what "we could not derive this" and "anything goes" BOTH
 * look like on the wire, so a BARE `{}` is still not read as a string arm:
 * doing so would mount the condition builder on any predicate-named key whose
 * schema derived to nothing, including one that is genuinely boolean-only.
 *
 * Telling the two apart needed a signal only the DECLARATION side can send, and
 * it now sends one (objectui#9830, maintainer ruling B): the served projection
 * annotates an erased arm IN PLACE with
 * `"x-objectstack-erased-authoring-input": { "version": 1, "type": "string" }`,
 * where `type` names the authoring type the transform erased. The mark sits on
 * the erased arm itself — inside the member's `anyOf`, not on the member's own
 * schema and not on the envelope — so this walk reads it on every node it
 * visits, the same place it already reads `type`. {@link erasedAuthoringType}
 * is that read, and it answers "string" only when the mark says so:
 *
 *  - a mark whose `type` names `string` IS a string arm: the arm accepted a
 *    string before the transform ran, which is what an author writes there;
 *  - a mark naming any other type says nothing about strings — the emitter
 *    names whatever authoring type was erased, not only `string`;
 *  - a mark of a version this reader was not written for is not evidence of
 *    anything, so it declines exactly as an unmarked husk does;
 *  - an UNMARKED `{}` keeps the veto — a genuinely open member is served that
 *    way, and so is the envelope's own `ast` key one level below a marked arm.
 *
 * ⛔ Never a key-name rule instead (`condition` / `*When` ⇒ "must be a
 * string"): the ruling refused that as an inference copied into every consumer
 * and wrong in a direction nothing reports. The mark is SHAPE information, so it
 * is read here, in the one shape test all five detectors share — a detector
 * that saw it and a detector that did not would answer "does this admit a
 * string?" two ways for one schema, the split this helper exists to close.
 *
 * ## The precedence this gate is one third of
 *
 * 1. an explicit `fieldSpec.widget` wins outright — {@link resolveFieldWidget}
 *    runs no detector at all when the form spec pinned one;
 * 2. then THIS shape test VETOES: a name convention never mounts a widget on a
 *    schema that cannot hold what the widget writes;
 * 3. then the name convention SELECTS among the widgets whose shape fits.
 *
 * So neither side "wins" globally: the declaration decides, the shape holds a
 * veto, the name chooses. Written down here because it was readable only by
 * reading five copies of one expression.
 *
 * Iterative with a visited set rather than plain recursion: the schemas reaching
 * this engine include hand-written objects from registries and tests, not only
 * parsed JSON, so a self-referential one must terminate rather than blow the
 * stack.
 */
function admitsString(schema: JsonSchema | undefined): boolean {
  const seen = new Set<object>();
  const pending: unknown[] = [schema];
  while (pending.length > 0) {
    const node = pending.pop();
    if (!node || typeof node !== 'object') continue;
    if (seen.has(node as object)) continue;
    seen.add(node as object);
    const branch = node as JsonSchema;
    if (branch.type === 'string') return true;
    if (erasedAuthoringType(branch)?.includes('string')) return true;
    for (const key of ['anyOf', 'oneOf'] as const) {
      const arms = branch[key];
      if (Array.isArray(arms)) pending.push(...(arms as unknown[]));
    }
  }
  return false;
}

/**
 * Detect a field-reference widget by NAME CONVENTION, gated on having an
 * object field catalog in `widgetContext`. This is what makes every view
 * type's field-reference config (titleField, groupByField, startDateField,
 * xAxisField, visibleFields, yAxisFields, …) render as an object-field
 * picker instead of free text — without hardcoding per-type knowledge.
 *
 * Convention (spec props carry no `format:'field'` marker, so name + shape
 * is the pragmatic signal):
 *   • SINGLE (`field-ref`): a string prop named `*Field` (or bare `field`),
 *     excluding enum props (those are real selects).
 *   • MULTI  (`field-multi`): an array-of-strings prop named `*Fields`
 *     (or `columns` / `fieldOrder`).
 */
function detectFieldRefWidget(
  name: string,
  schema: JsonSchema | undefined,
  widgetContext?: WidgetContext,
): string | undefined {
  // Tests WIRING, not contents: is a field catalog plumbed to this form at all?
  // Deliberately NOT a read of the catalog — under objectui#5228's union every
  // arm (`idle` / `loading` / `loaded` / `error`) answers yes, and it must, or a
  // FAILED catalog would silently demote the picker back to the free-text input
  // whose typos the picker exists to prevent. The picker itself renders the
  // failure. (Before the union this line read the same way for a different
  // reason: the array was `[]` on failure, and `[]` is truthy.)
  if (!widgetContext?.objectFields) return undefined;
  if (Array.isArray(schema?.enum)) return undefined;

  const isStringArray =
    schema?.type === 'array' &&
    (schema.items as JsonSchema | undefined)?.type === 'string';
  if (isStringArray && (/Fields$/.test(name) || name === 'columns' || name === 'fieldOrder')) {
    return 'field-multi';
  }

  if (admitsString(schema) && (/.Field$/.test(name) || name === 'field')) {
    return 'field-ref';
  }
  return undefined;
}

/**
 * Detect the icon picker by NAME CONVENTION: a string prop named `icon` (or
 * `*Icon`) with no enum. Mirrors {@link detectFieldRefWidget} so every metadata
 * type's icon field renders the searchable Lucide picker instead of a free-text
 * input, without each spec `*.metadata-form.ts` having to pin `widget: 'icon'`.
 */
function detectIconWidget(name: string, schema: JsonSchema | undefined): string | undefined {
  if (Array.isArray(schema?.enum)) return undefined;
  if (!admitsString(schema)) return undefined;
  if (name === 'icon' || /Icon$/.test(name)) return 'icon';
  return undefined;
}

/**
 * Detect the color swatch picker by NAME CONVENTION: a string field named
 * `color`, `colorVariant`, or `*Color`. An enum gets the semantic swatch row;
 * a free string gets the native hex picker. Mirrors the icon/field-ref
 * conventions so color fields are consistent across every metadata type.
 */
function detectColorWidget(name: string, schema: JsonSchema | undefined): string | undefined {
  if (!admitsString(schema) && !Array.isArray(schema?.enum)) return undefined;
  if (name === 'color' || name === 'colorVariant' || /Color$/.test(name)) return 'color-picker';
  return undefined;
}

/**
 * Resolve a CONDITIONAL widget name to the concrete registration that will
 * render (objectui#4871, maintainer ruling point 4).
 *
 * `color-picker` used to be one registry entry that chose between a swatch
 * `radiogroup` and a labelable `input[type="color"]` at RUNTIME, from
 * `schema`/`fieldSpec` — i.e. AFTER `FieldRow` had already written
 * `<Label htmlFor>`, which is exactly why the host could not know which naming
 * channel to emit. The two surfaces are two registrations now, and this
 * function is where the host picks between them: from the schema, BEFORE the
 * label. `resolveColorWidgetKey` lives beside the widgets and is what both of
 * them read their palette through, so host and widget cannot disagree.
 *
 * Runs on the AUTHORED name too, not only the inferred one: a spec that pins
 * `widget: 'color-picker'` on a free-colour field must still land on the
 * registration that actually renders, or the declaration would describe a
 * different surface than the one on screen.
 */
function resolveRegisteredWidget(
  widget: string | undefined,
  schema: JsonSchema | undefined,
  fieldSpec: FormFieldSpec | undefined,
): string | undefined {
  if (widget === 'color-picker' || widget === 'color-input') {
    return resolveColorWidgetKey(schema, fieldSpec);
  }
  return widget;
}

/* ----- which face renders, resolved BEFORE the label (objectui#5039) ------- */

/**
 * The face {@link FieldControl} will render for a field — a closed set, so the
 * host can name it without rendering it first.
 */
export type FieldFace =
  /** `fieldSpec.type: 'composite'` → {@link CompositeField}. */
  | { kind: 'composite' }
  /** `fieldSpec.type: 'repeater'` → {@link RepeaterField}. */
  | { kind: 'repeater'; itemSchema: JsonSchema }
  /** `fieldSpec.type: 'record'` → {@link RecordField}. */
  | { kind: 'record'; itemSchema: JsonSchema }
  /** A key of {@link WIDGETS} — the face objectui#4871's declaration covers. */
  | { kind: 'registered'; widget: RegisteredWidgetKey }
  /** Object-with-properties → a recursive {@link SchemaForm} in a bordered box. */
  | { kind: 'nested-form'; effective: JsonSchema }
  /** Array-of-object → {@link RepeaterField} with per-row inputs. */
  | { kind: 'object-rows'; effective: JsonSchema; itemSchema: JsonSchema }
  /**
   * {@link RawJsonEditor}. `hint` is the unregistered widget name whose
   * fallback we are announcing; absent for the last-resort (`small`) editor.
   */
  | { kind: 'raw-json'; hint?: string }
  /**
   * Every builtin branch: select / switch / number / input / tag input.
   * `numberLiteral` is set on a text-or-number key ({@link textOrNumberType}):
   * its text box then writes a number literal as that number, and any other
   * text as the string it is.
   */
  | { kind: 'scalar'; effective: JsonSchema; numberLiteral?: 'number' | 'integer'; expressionText?: boolean };

/**
 * The numeric member of a TEXT-OR-NUMBER key, or `undefined` when the schema is
 * not one.
 *
 * `z.toJSONSchema` collapses a union of bare primitives into ONE node with a
 * type LIST — `z.union([z.string(), z.number()])` is served as
 * `type: ['string', 'number']`, not as `anyOf` — so the union never reaches
 * {@link resolveUnionBranch}, and every `effectiveType === …` test of the scalar
 * chain missed it. The key fell through to the last-resort JSON editor, which
 * showed a stored `NEW` as `"NEW"` and refused plain text an author typed into
 * it, because `HOT` is not a JSON literal: an app menu entry's `badge` read as
 * unsaved however it was edited (objectstack#41949).
 *
 * Only a list of a string and number / integer members is claimed: a text box
 * holds every value such a key accepts. A list with any other member (a
 * boolean, an array) keeps its face.
 */
function textOrNumberType(schema: JsonSchema | undefined): 'number' | 'integer' | undefined {
  const list: unknown = schema?.type;
  if (!Array.isArray(list) || !list.includes('string')) return undefined;
  const numeric = list.filter((t) => t !== 'string');
  if (numeric.length === 0 || !numeric.every((t) => t === 'number' || t === 'integer')) return undefined;
  return numeric.includes('number') ? 'number' : 'integer';
}

/**
 * What a text-or-number box writes for the text in it: nothing for an empty
 * box, the number for text that IS a number literal in its canonical spelling
 * (`3`, `-2.5`; an `integer` member only takes whole numbers), and the text
 * itself for anything else — `007`, `3.0` and `1e3` are kept as typed, since
 * reading them as numbers would change what the author wrote.
 */
function textOrNumberValue(text: string, numeric: 'number' | 'integer'): string | number | undefined {
  if (text === '') return undefined;
  const n = Number(text);
  if (Number.isFinite(n) && String(n) === text && (numeric === 'number' || Number.isInteger(n))) return n;
  return text;
}

/**
 * True for a slot that takes an expression as text and stores it as the
 * `{ dialect, source }` envelope (a job's cron expression). A form row that
 * declares a text box over one edits the envelope's `source`.
 */
function isExpressionTextSlot(fieldSpec: FormFieldSpec | undefined, schema: JsonSchema | undefined): boolean {
  if (!schema || inferWidget(fieldSpec, undefined) !== 'text' || !admitsString(schema)) return false;
  return Boolean(
    unionMembers(schema)?.some((arm) => {
      const props = arm.properties as Record<string, unknown> | undefined;
      return Boolean(props && 'dialect' in props && 'source' in props);
    }),
  );
}

/**
 * Resolve which face a field renders, from exactly the inputs `FieldControl`
 * renders from — no DOM, no render (objectui#5039).
 *
 * `FieldRow` must decide how its visible label reaches the control BEFORE it
 * writes that label. For the twenty REGISTERED widgets objectui#4871 answered
 * that from the registry's `labelling` declaration. Six paths never reach the
 * registry, so they had no declaration and took the default `control` channel:
 * `composite` / `repeater` / `record` come from `fieldSpec.type`, and the three
 * structural fallbacks (recursive `SchemaForm` / `RepeaterField` /
 * `RawJsonEditor`) were picked INSIDE `FieldControl` from the union-resolved
 * `effective` schema — i.e. after the label had already been written. None of the
 * six consumed the id, so all six emitted a `<label for>` aimed at an id no
 * element in the document carried (`for=DANGLING hostIdEl=NONE`, both states).
 *
 * This function is that late decision lifted out whole. `FieldRow` calls it
 * before the label; `FieldControl` calls it instead of deciding again — one
 * resolution, so the naming channel and the rendered DOM cannot drift apart.
 * Same shape as `resolveRegisteredWidget()`, applied to the paths that have no
 * registry entry to declare anything.
 *
 * Branch order mirrors `FieldControl` exactly, asymmetry included: with a widget
 * hint present the structural checks run BEFORE the scalar chain, and an
 * unregistered non-passthrough hint short-circuits to the JSON editor; with no
 * hint (or a passthrough one that matched no structure) the scalar chain runs
 * first.
 */
export function resolveFieldFace({
  fieldSpec,
  widget,
  schema,
  value,
}: {
  fieldSpec?: FormFieldSpec;
  widget?: string;
  schema?: JsonSchema;
  value?: unknown;
}): FieldFace {
  // 1. Spec-declared structured types — known from `fieldSpec.type` alone, and
  // short-circuited in `FieldControl` ahead of the registry lookup.
  if (fieldSpec?.type === 'composite') return { kind: 'composite' };
  if (fieldSpec?.type === 'repeater') {
    return { kind: 'repeater', itemSchema: repeaterItemSchema(schema, value) };
  }
  if (fieldSpec?.type === 'record') {
    return {
      kind: 'record',
      itemSchema: (schema?.additionalProperties as JsonSchema | undefined) ?? {},
    };
  }

  if (isExpressionTextSlot(fieldSpec, schema)) {
    const { anyOf: _anyOf, oneOf: _oneOf, ...rest } = schema as JsonSchema;
    return { kind: 'scalar', effective: { ...rest, type: 'string' }, expressionText: true };
  }

  const effective = resolveUnionBranch(schema, value) ?? schema ?? {};
  const isObjectForm = (s: JsonSchema | undefined) =>
    s?.type === 'object' && !!s.properties && typeof s.properties === 'object';
  /** The row schema of an array-of-object face, or undefined if it isn't one. */
  const objectRowSchema = (s: JsonSchema | undefined): JsonSchema | undefined => {
    if (s?.type !== 'array' || !s.items || typeof s.items !== 'object') return undefined;
    // A list mixing names and objects has no row face for its names: editing
    // one would spread the string into an object.
    if (Array.isArray(value) && value.some((entry) => entry != null && typeof entry !== 'object')) return undefined;
    const itemSchema = resolveUnionBranch(
      s.items as JsonSchema,
      Array.isArray(value) && value.length ? value[0] : undefined,
    );
    return isObjectForm(itemSchema) ? itemSchema : undefined;
  };

  // 2. A widget hint: the registry first, then the structural fallbacks, then
  // the announced JSON editor — the order of `FieldControl`'s `if (widget)` block.
  // A tag shows a name only, so a list holding an object (a book page's
  // `{ doc, label }`) takes the face its value has without the hint.
  const holdsObject = Array.isArray(value) && value.some((entry) => entry !== null && typeof entry === 'object');
  if (widget && !(widget === 'string-tags' && holdsObject)) {
    if (WIDGETS[widget as RegisteredWidgetKey]) {
      return { kind: 'registered', widget: widget as RegisteredWidgetKey };
    }
    if (isObjectForm(effective)) return { kind: 'nested-form', effective };
    const rows = objectRowSchema(effective);
    if (rows) return { kind: 'object-rows', effective, itemSchema: rows };
    if (!KNOWN_PASSTHROUGH_WIDGETS.has(widget) && widget !== INFERRED_OBJECT_WIDGET) {
      return { kind: 'raw-json', hint: widget };
    }
  }

  // 3. The builtin scalar chain. Each of these branches spreads the host id onto
  // its own labelable control, so they are all one face as far as naming goes.
  // A text-or-number key is a text box that also writes number literals. A
  // value of neither kind (malformed metadata) keeps the JSON editor, which
  // shows it rather than a text box that would overwrite it.
  const numberLiteral = textOrNumberType(effective);
  if (numberLiteral && (value == null || typeof value === 'string' || typeof value === 'number')) {
    return { kind: 'scalar', effective: { ...effective, type: 'string' }, numberLiteral };
  }
  const effectiveType = effective?.type as string | undefined;
  // Declared options name scalar values. On a union whose stored value is the
  // OBJECT arm (`ListColumn.summary`: a function name or `{ type, field }`),
  // they do not apply: that value keeps its nested form (step 4), never a
  // picker that cannot show it and would overwrite it with a bare string.
  const objectArmValue =
    value != null && typeof value === 'object' && !Array.isArray(value) && isObjectForm(effective);
  const hasOptions = Array.isArray(fieldSpec?.options) && fieldSpec.options.length > 0 && !objectArmValue;
  const hasEnum = Array.isArray(effective?.enum) && (effective.enum as unknown[]).length > 0;
  if (
    hasOptions ||
    hasEnum ||
    effectiveType === 'boolean' ||
    widget === 'switch' ||
    fieldSpec?.type === 'boolean' ||
    fieldSpec?.type === 'toggle' ||
    effectiveType === 'number' ||
    effectiveType === 'integer' ||
    effectiveType === 'string'
  ) {
    return { kind: 'scalar', effective };
  }
  if (effectiveType === 'array') {
    const itemsSchema = (effective?.items as JsonSchema | undefined) ?? {};
    // A text box would write such a list's object back as `[object Object]`.
    if (
      !holdsObject &&
      (itemsSchema.type === 'string' || itemsSchema.type === 'number' || itemsSchema.type === 'integer')
    ) {
      return { kind: 'scalar', effective };
    }
  }

  // 4. Structured fallback, then the last-resort JSON editor.
  if (isObjectForm(effective)) return { kind: 'nested-form', effective };
  const rows = objectRowSchema(effective);
  if (rows) return { kind: 'object-rows', effective, itemSchema: rows };
  return { kind: 'raw-json' };
}

/**
 * The naming channel each face needs — what `WIDGET_LABELLING` does for the
 * registry, for the paths that have no registry entry. Decided on the same
 * MEASURED basis (objectui#5039's ledger: real `SchemaForm` renders, both
 * states, does the `for` resolve and to a labelable element / what does the face
 * actually own).
 *
 * `'group'` — five of the six. `composite` and the recursive `nested-form` are
 * containers of independently labelled sub-rows: every labelable element inside
 * them is addressed by a SUB-field's own label, so the outer `for` had nothing of
 * its own to point at. `repeater` / `object-rows` / `record` own nothing but
 * auxiliary buttons — collapse, add, remove — in the editable state, and just the
 * collapse toggles when read-only. All five take the objectui#4788 container
 * shape: the label publishes its id, the container answers `aria-labelledby` on
 * a `role="group"`, and the `for` is dropped rather than left pointing at a
 * container it can neither activate nor name (objectui#3978/#4010).
 *
 * `'control'` — `raw-json`, MEASURED rather than assumed (objectui#5039 named
 * this the reading to confirm). `RawJsonEditor`'s face is exactly ONE labelable
 * element, a `<textarea>` no other label addresses, in every branch and both
 * states — `readOnly` only sets the attribute. Its `hostIdEl=NONE` reading was
 * the id never being PLUMBED to it, not a face that cannot hold one. Naming a
 * wrapper `role="group"` around a lone textarea instead would name the container
 * and leave the control the user actually types in anonymous, which is
 * objectui#4010's ruling in reverse. So the id reaches the textarea and the plain
 * `<label for>` channel is what this face gets.
 *
 * `'registered'` defers to the widget's own declaration — this function must not
 * second-guess objectui#4871's reviewed table. `'scalar'` is every builtin
 * branch, each of which already spreads the host id onto its own control.
 */
export function faceLabelling(face: FieldFace): WidgetLabelling {
  switch (face.kind) {
    case 'registered':
      return widgetLabelling(face.widget);
    case 'composite':
    case 'repeater':
    case 'record':
    case 'nested-form':
    case 'object-rows':
      return 'group';
    case 'raw-json':
    case 'scalar':
      return 'control';
  }
}

const CONDITION_FIELD_NAMES = new Set(['visible', 'hidden', 'disabled', 'condition', 'predicate']);
/**
 * Detect a CEL predicate field by NAME CONVENTION (`visible` / `hidden` /
 * `disabled` / `condition` / `*When`) so it renders the no-code
 * condition builder instead of a raw expression text box. No enum, and the
 * schema must admit a string — {@link admitsString} holds that veto and
 * documents why it looks through nested unions, why an empty schema is not
 * one, and why an empty schema the declaration MARKS as an erased string arm is
 * (objectui#9830).
 */
function detectConditionWidget(name: string, schema: JsonSchema | undefined): string | undefined {
  if (Array.isArray(schema?.enum)) return undefined;
  if (!admitsString(schema)) return undefined;
  if (CONDITION_FIELD_NAMES.has(name) || /When$/.test(name)) return 'condition';
  return undefined;
}

const SECRET_FIELD_NAME_RE = /(^|_)(secret|token|api[_-]?key|access[_-]?key|client[_-]?secret|credential|private[_-]?key|passphrase)$/i;
/**
 * Detect a write-only credential field → the masked `secret` widget. The
 * reliable signals are `format: 'password'` (driver configSchemas use this) and
 * JSON-Schema `writeOnly: true`; a conservative NAME CONVENTION (secret / token
 * / apiKey / accessKey / clientSecret / credential / privateKey / passphrase)
 * is the secondary cue. So credential fields render masked + write-only on every
 * metadata type, without each spec pinning `widget: 'secret'`. Bare `password`
 * is intentionally NOT matched here (auth owns that field, one-way hashed).
 */
function detectSecretWidget(name: string, schema: JsonSchema | undefined): string | undefined {
  if (schema?.format === 'password' || (schema as { writeOnly?: boolean } | undefined)?.writeOnly === true) return 'secret';
  if (Array.isArray(schema?.enum)) return undefined;
  if (!admitsString(schema)) return undefined;
  if (SECRET_FIELD_NAME_RE.test(name)) return 'secret';
  return undefined;
}

/**
 * The widget a field renders with — ONE decision, reached by every layout
 * (objectui#9859).
 *
 * The five NAME-CONVENTION detectors above used to be spelled out inline in
 * `FieldRow`, which made the chain a property of THAT row component rather than
 * of the form engine. `RepeaterField`'s grid/table layout deliberately does not
 * go through `FieldRow` — a grid row has no `<label>`, so it names its cells
 * from the column header by IDREF instead (objectui#5063) — and it therefore
 * reached `FieldControl` with `inferWidget` alone. All five detectors were
 * skipped for every grid cell, `detectSecretWidget` included: the same property
 * in the same repeater rendered masked in the card layout and in the clear in
 * the grid one, with no warning and nothing an author could see.
 *
 * Adding a `detectSecretWidget` call to the grid branch would have closed that
 * one hole and left the next detector to be forgotten again, so the chain is
 * lifted out whole instead and both layouts call THIS. Same shape, and for the
 * same reason, as {@link resolveFieldFace}: one set of predicates, not two that
 * have to be kept in step.
 *
 * `resolveRegisteredWidget` is part of the lift, not an extra: it is what turns
 * a conditional widget name into the registration that actually renders
 * (objectui#4871), and `inferWidget` alone already yields `color-picker` for a
 * `type: 'color'` field — so a grid cell that skipped it landed on the swatch
 * `radiogroup` even where the free-colour input was the right face.
 */
function resolveFieldWidget({
  name,
  schema,
  fieldSpec,
  widgetContext,
}: {
  name: string;
  schema: JsonSchema | undefined;
  fieldSpec: FormFieldSpec | undefined;
  widgetContext?: WidgetContext;
}): string | undefined {
  let widget = inferWidget(fieldSpec, schema);
  // Field-reference props become object-field pickers when a field catalog
  // is available and the spec didn't pin an explicit widget.
  if (!fieldSpec?.widget) {
    const refWidget = detectFieldRefWidget(name, schema, widgetContext);
    if (refWidget) widget = refWidget;
    else {
      const secretWidget = detectSecretWidget(name, schema);
      if (secretWidget) widget = secretWidget;
      else {
        const iconWidget = detectIconWidget(name, schema);
        if (iconWidget) widget = iconWidget;
        else {
          const colorWidget = detectColorWidget(name, schema);
          if (colorWidget) widget = colorWidget;
          else {
            const condWidget = detectConditionWidget(name, schema);
            if (condWidget) widget = condWidget;
          }
        }
      }
    }
  }
  return resolveRegisteredWidget(widget, schema, fieldSpec);
}

/**
 * Read a visibility predicate off a spec node: `visibleWhen`, and only that.
 *
 * ADR-0089 renamed the FormView predicate `visibleOn` → `visibleWhen`, and
 * `@objectstack/spec` 18 retires the old spelling. A parsed `FormView` carries
 * `visibleWhen` and no `visibleOn` at all (`@objectstack/spec`
 * `shared/visibility.ts`). Reading only `visibleOn`, which this admin engine did
 * until `7a197e7c5`, found `undefined` on every spec-served form and
 * short-circuited each predicate to "always visible".
 *
 * The retired key is NOT read as a fallback (objectui#12696). Its last in-app
 * producer, the view anchor's create schema (`anchors.ts`), writes `visibleWhen`
 * now, and every authoring form the bundled spec ships carries `visibleWhen`
 * only. A layout that still spells `visibleOn` is shown unconditionally here,
 * exactly as the runtime form (`@object-ui/plugin-form` `sectionFields.ts`) and
 * the console form page treat it, so the designer preview cannot pass a
 * predicate that nothing else honours. Rename the key to `visibleWhen`.
 */
function readVisibility(
  node: { visibleWhen?: VisibilityPredicate } | undefined | null,
): VisibilityPredicate | undefined {
  return node?.visibleWhen;
}

/**
 * How a row's `visibleWhen` gates it under the draft.
 *
 *  - `shown` — no predicate, or the predicate is true;
 *  - `hidden` — the predicate is false and the row's key holds no value of
 *    the author's: unset, or equal to the row schema's declared `default`;
 *  - `retained` — the predicate is false but the key holds a value. The row
 *    stays drawn, marked as not in effect, with a one-click clear.
 *
 * ⛔ A row that holds a value is never hidden, and its value is never dropped
 * on hide or on save. A value the author entered must not vanish unseen: the
 * author sees it and clears it deliberately (objectui#6499, Option C — the
 * stored-value re-show rule the flow node inspector's `isFieldVisible` keeps).
 * A hidden row that held a value is what made a save refused at a key the
 * form no longer drew (objectstack#38121).
 *
 * "Unset" is {@link isUnsetFieldValue}'s definition, shared with that
 * inspector, so the two editors call a key unset in the same words. A value
 * equal to the declared `default` is the one the parse fills in on every
 * stored item that omits the key (e.g. `FieldSchema.multiple` is `false` on
 * every field of a built object), so it is not the author's and the row is
 * hidden as it would be with the key absent.
 */
type RowGate = 'shown' | 'retained' | 'hidden';

function rowGate(
  visibility: VisibilityPredicate | undefined,
  data: Record<string, unknown>,
  hostScope: ReturnType<typeof usePredicateScope>,
  stored: unknown,
  rowSchema: JsonSchema | undefined,
): RowGate {
  if (!visibility || evaluatePredicate(visibility, buildPredicateCtx(data, hostScope))) return 'shown';
  if (isUnsetFieldValue(stored)) return 'hidden';
  if (rowSchema && 'default' in rowSchema && sameJsonValue(stored, rowSchema.default)) return 'hidden';
  return 'retained';
}

/** Structural equality over JSON values (a stored value against a schema `default`). */
function sameJsonValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bs = b as unknown[];
    return a.length === bs.length && a.every((v, i) => sameJsonValue(v, bs[i]));
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const keys = Object.keys(ao);
  return keys.length === Object.keys(bo).length && keys.every((k) => k in bo && sameJsonValue(ao[k], bo[k]));
}

export interface SchemaFormIssue {
  path: string;
  message: string;
  /**
   * The Zod issue's code and parameters when the issue came from a client
   * schema parse; what `translateSchemaIssue` picks the reader's-locale text
   * by. Absent on server diagnostics and lint findings.
   */
  detail?: SchemaIssueDetail;
  /** A CEL refusal's catalogue rows, by which `translateSchemaIssue` says it in the reader's locale. */
  refusal?: readonly CelRefusalRow[];
}

export interface SchemaFormProps {
  /** JSONSchema for the root object. */
  schema: JsonSchema | undefined;
  /**
   * Ancestor id path this form is nested under. Two kinds of caller set it:
   *
   *  - the recursive render inside {@link FieldControl}, which passes the path
   *    of the field hosting this form (objectui#5062);
   *  - a host that mounts a SECOND form into a document that already has one,
   *    which passes an artificial ancestor SEGMENT to scope the whole instance
   *    (objectui#5092 — see {@link DRAWER_METADATA_ID_SCOPE}). The semantics
   *    are unchanged: it is still just an ancestor path.
   *
   * The PAGE-level form leaves it undefined, which is what keeps top-level ids
   * spelled `mdf-{field}`.
   */
  idPath?: string;
  /**
   * Optional FormView layout (sections, tabs, widget hints, visibleWhen)
   * shipped by the framework alongside `schema`. When present, fields
   * are grouped into sections and visibility predicates are honoured.
   */
  form?: FormViewSpec;
  /** Current form value. */
  value: Record<string, unknown> | undefined;
  /** Called with the next full value on every change. */
  onChange: (next: Record<string, unknown>) => void;
  /** Inline validation errors, keyed by JSON path. */
  issues?: SchemaFormIssue[];
  /** Field keys to hide (still preserved on save). */
  hiddenFields?: string[];
  /** Preferred top-level field order. */
  fieldOrder?: string[];
  /** Disable all inputs (e.g. when env-var write lock is off). */
  readOnly?: boolean;
  /**
   * True when rendering the "new record" form (no existing item).
   * Used by per-field `immutable: true` flag to allow editing on
   * create but lock the value once the record exists.
   */
  createMode?: boolean;
  /** Out-of-band data widgets need (object list, etc). */
  widgetContext?: WidgetContext;
  /**
   * Show every field's issues now, touched or not: the host's Save was
   * attempted, so the deferral below has run its course (objectstack#27865).
   */
  revealIssues?: boolean;
  /**
   * Told which TOP-LEVEL fields of this form currently draw their issues
   * inline: mounted and not deferred. The host's summary banner leaves those
   * out, so one mistake is one message (objectstack#27865).
   */
  onInlineIssueFieldsChange?: (fields: ReadonlySet<string>) => void;
  /**
   * Told which TOP-LEVEL rows this form offers whose served layout row says
   * `required: true`: in a visible section, not hidden, editable. That flag is
   * a layout override the schema need not share, so no `issues` the host gets
   * from the schema carry it; the host judges an unset one itself
   * (objectstack#28179). Only a sectioned layout has rows, so any other face
   * reports none.
   */
  onRequiredRowFieldsChange?: (fields: ReadonlySet<string>) => void;
  /**
   * One line the host shows under a TOP-LEVEL field, keyed by field: a fact
   * about that field's value the host knows and the schema cannot say, such
   * as a create form's Name that could not be filled from the label
   * (objectstack#28232). Shown at once, never deferred like an issue.
   */
  fieldNotes?: Readonly<Record<string, string>>;
  /**
   * `false`: no row of this form, nested rows included, shows its schema
   * `description` as help; only curated help (a declared `helpText`) is drawn.
   * For a host whose schema is the spec's own derivation, whose `.describe()`
   * prose is written for developers (objectstack#42402). Default `true`.
   */
  schemaHelp?: boolean;
}

function SchemaFormBody({
  schema,
  form,
  value,
  onChange,
  issues = [],
  hiddenFields = [],
  fieldOrder = [],
  readOnly = false,
  createMode = false,
  widgetContext,
  idPath,
  onRequiredRowFieldsChange,
  fieldNotes,
}: SchemaFormProps) {
  // Live app locale (follows the i18next language, not just the browser) —
  // hoisted above the no-schema early return so the hook order is stable.
  const locale = useMetadataLocale();
  // The host shell's predicate scope (`ExpressionProvider` → `usePredicateScope`).
  // Hoisted here with `locale` so the hook order is stable across the early
  // returns below. `buildPredicateCtx` selects only the ADR-0068 identity roots
  // out of it and keeps `data` = the draft (objectui#6247).
  const hostScope = usePredicateScope();
  // No schema → synthesize one from the value's top-level keys so the
  // form renderer can still produce a structured, labelled view (with
  // proper read-only semantics) instead of falling back to a raw JSON
  // dump. This handles metadata types the framework hasn't yet shipped
  // a Zod schema for (`hook`, `trigger`, `validation`, etc.).
  //
  // Editable + truly unknown shape → keep the raw JSON editor as a
  // last resort, since we can't safely guess primitive types for
  // fields the user might add.
  // Hoisted above the schema-synthesis guard below so this hook runs on every
  // render (the guard can early-return a <RawJsonEditor/>).
  // objectstack#35499 — grouped by the row their path's HEAD names, not by the
  // whole path: the row draws its exact issues, hands a nested form the ones
  // that form renders a row for, and draws every other deeper issue itself,
  // led by the path's trail. A head no row renders is drawn nowhere here; the
  // host's banner says it (the inline register never names that head).
  const issuesByHead = React.useMemo(() => {
    const map = new Map<string, SchemaFormIssue[]>();
    for (const i of issues) {
      const head = issuePathHead(i.path);
      const row = map.get(head);
      if (row) row.push(i);
      else map.set(head, [i]);
    }
    return map;
  }, [issues]);

  // objectui#9912 — follow the ONE indirection the served derivation uses
  // before any widget decision reads the node. Memoised for cost only: the
  // result is consumed as a VALUE, never as an identity (AGENTS.md #10).
  const derefSchema = React.useMemo(() => inlineSchemaRefs(schema), [schema]);

  let effectiveSchema: JsonSchema | undefined = derefSchema;
  if (!effectiveSchema || typeof effectiveSchema !== 'object') {
    if (value && typeof value === 'object') {
      effectiveSchema = inferSchemaFromValue(value as Record<string, unknown>);
    } else {
      return (
        <RawJsonEditor value={value} onChange={onChange} readOnly={readOnly} />
      );
    }
  }

  // objectui#11251 — a served schema whose TOP level is a union has no
  // `properties` of its own. The `view` type is served that way: the server
  // derives `ViewMetadataSchema`, an `anyOf` over the stored shapes (ViewItem,
  // `defineView` container, list / form overlay). Read as-is it yields zero
  // fields, the sectioned pre-flight below matches none of the served form, and
  // the flat fallback has zero keys: an empty editor for every stored view.
  // Resolve it against the value with the same resolver a union-typed FIELD
  // goes through (`repeaterItemSchema`, `resolveFieldFace`), so the form
  // describes the shape this body actually is. A schema that declares its own
  // `properties` beside a union is left as it is.
  //
  // objectstack#42402 — a top-level union whose members each pin one key to
  // their own value (a validation rule's `type`) is resolved the way a union
  // repeater row is ({@link repeaterRowSchema}): the member that key names, and
  // that key drawn as a select of every member's value, never as free text.
  const topUnion =
    effectiveSchema.properties === undefined &&
    Array.isArray(effectiveSchema.anyOf ?? effectiveSchema.oneOf)
      ? effectiveSchema
      : undefined;
  const topDisc = topUnion ? unionDiscriminator(topUnion) : undefined;
  if (topUnion) {
    effectiveSchema = topDisc
      ? repeaterRowSchema(topUnion, value)
      : resolveUnionBranch(topUnion, value) ?? topUnion;
  }

  // Resolve top-level object properties.
  const props = (effectiveSchema.properties ?? {}) as Record<string, JsonSchema>;
  const required: string[] = Array.isArray(effectiveSchema.required) ? effectiveSchema.required : [];
  // Per-property visibility predicate context — the current draft under
  // `data`, mirroring the sectioned form's field-level filtering. Lets a flat
  // (create) schema gate a field on a sibling value (e.g. show a layout
  // picker only when `data.kind == 'list'`). No predicate → always shown.
  const predicateData = (value ?? {}) as Record<string, unknown>;
  const keys = flatFormRowKeys(props, hiddenFields, fieldOrder, predicateData, hostScope);

  const v = value ?? {};

  function setField(key: string, fieldValue: unknown) {
    const next = { ...v, [key]: fieldValue };
    if (fieldValue === undefined || fieldValue === '') {
      delete (next as Record<string, unknown>)[key];
    }
    // Moving the body to another member of a top-level discriminated union
    // keeps only the keys the NEW member declares, as a union repeater row
    // does (`update` in the repeater): the old member's own keys are no longer
    // drawn, and a closed member refuses them at save.
    if (
      topUnion &&
      topDisc &&
      key === topDisc.key &&
      fieldValue !== (v as Record<string, unknown>)[key] &&
      topDisc.values.includes(fieldValue)
    ) {
      const member = repeaterRowSchema(topUnion, { [key]: fieldValue });
      const declared = (member.properties ?? {}) as Record<string, unknown>;
      onChange(Object.fromEntries(Object.entries(next).filter(([k]) => k in declared)));
      return;
    }
    onChange(next);
  }

  // If the framework provided a FormView layout, render sections (tabbed
  // or simple). Otherwise fall through to the flat property list.
  //
  // Guard: when none of the fields declared by the layout actually exist
  // in the JSON schema (typically because the schema was reshaped under
  // a nested wrapper, e.g. `view` now bundles its props under
  // `list/listViews`), the layout would render a wall of
  // amber "missing from schema" warnings and nothing else. Detect that
  // total mismatch and fall through to the flat schema-driven
  // rendering so the user still gets a usable form.
  if (form?.sections?.length) {
    // Every read below — this pre-flight included, which is the one that threw
    // first — sees RESOLVED sections: a `{ group }` section has been through
    // `resolveSectionGroupReferences` and a section declaring neither member
    // source has been refused (objectui#8725).
    const sections = resolveFormSections(form);
    const declaredFields: string[] = [];
    for (const s of sections) {
      for (const f of s.fields) {
        declaredFields.push(typeof f === 'string' ? f : f.field);
      }
    }
    const matched = declaredFields.filter((f) => props[f]).length;
    const usable = declaredFields.length === 0 || matched > 0;
    if (usable) {
      return (
        <SectionedSchemaForm
          sections={sections}
          formType={form.type}
          props={props}
          idPath={idPath}
          required={required}
          hiddenFields={hiddenFields}
          issuesByHead={issuesByHead}
          value={v as Record<string, unknown>}
          readOnly={readOnly}
          createMode={createMode}
          widgetContext={widgetContext}
          onRequiredRowFieldsChange={onRequiredRowFieldsChange}
          fieldNotes={fieldNotes}
          onChange={setField}
        />
      );
    }
    if (typeof console !== 'undefined') {
      console.warn(
        '[SchemaForm] form layout declares no fields that exist in the schema; ' +
          'falling back to flat schema-driven rendering. Declared:',
        declaredFields,
        'Available:',
        Object.keys(props),
      );
    }
  }

  return (
    <div className="space-y-4">
      {keys.map((key) => (
        <FieldRow
          key={key}
          name={key}
          idPath={idPath}
          schema={props[key]}
          value={(v as Record<string, unknown>)[key]}
          required={authorMustFill(required, props, key)}
          formIssues={issuesByHead.get(key)}
          note={fieldNotes?.[key]}
          readOnly={readOnly}
          widgetContext={widgetContext}
          // Honor an explicit `widget` declared on a raw JSON-schema property
          // (e.g. createSchema's `object: { widget: 'ref:object' }`) so the
          // flat auto-form can use rich pickers, not just type inference, and
          // a create form's localized words (`./flat-row-field-spec.ts`).
          fieldSpec={flatRowFieldSpec(key, props[key])}
          formData={v as Record<string, unknown>}
          inactiveRetained={
            rowGate(
              readVisibility(props[key] as { visibleWhen?: VisibilityPredicate }),
              predicateData,
              hostScope,
              predicateData[key],
              props[key],
            ) === 'retained'
          }
          onChange={(val) => setField(key, val)}
        />
      ))}
    </div>
  );
}

/* ----- instance scoping (objectui#5092) ----------------------------------- */

/**
 * Scope segments for the SECOND `SchemaForm` a metadata-admin document can
 * host (objectui#5092).
 *
 * `MetadataDetailDrawer` is a Radix `Sheet`: when it opens, the page's own
 * form STAYS IN THE DOM behind it. Both forms render top-level fields, and
 * top-level ids are `mdf-{field}` with no instance dimension — so a field
 * name both forms have (`name`, `label`, `description` — nearly always) is
 * one id twice, and a `label[for]` resolves to the FIRST match in document
 * order, i.e. the PAGE form. The drawer's labels then name and focus the
 * controls of the form hidden behind the drawer.
 *
 * The fix is the ancestor path {@link joinIdPath} already threads: each
 * drawer-side mount point passes a scope segment as its form's `idPath`, so
 * its top-level fields become `mdf-{scope}.{field}`. The PAGE form passes
 * nothing and its ids are byte-for-byte what they always were — the selector
 * surface the metadata-admin tests read does not move (the same additive
 * contract objectui#5062 kept for nested rows).
 *
 * Requirements on a segment, and why these two satisfy them:
 *
 *  - **Distinct per mount point** — two scoped forms must not collide with
 *    each other either. Pinned by `SchemaForm.instanceIdScope.test.tsx`.
 *  - **Whitespace-free** — these ids are consumed as `aria-labelledby` IDREFs,
 *    which tokenize on whitespace (objectui#5062, `joinIdPath`).
 *  - **Cannot be spelled by a real field** — a segment equal to some top-level
 *    field name would let `mdf-{scope}.{field}` be reached from two different
 *    paths. Both segments contain `-`, which is outside the metadata
 *    machine-name grammar (`^[a-z][a-z0-9_]*$`) and outside the camelCase
 *    property names the metadata JSON-Schemas use.
 */
export const DRAWER_METADATA_ID_SCOPE = 'drawer-metadata';

/** @see DRAWER_METADATA_ID_SCOPE — the drawer's embedded-item editor. */
export const DRAWER_EMBEDDED_ITEM_ID_SCOPE = 'drawer-embedded-item';

/**
 * True inside any `SchemaForm`, so the OUTERMOST form of a subtree runs the
 * duplicate-id scan and the nested ones (a composite/repeater page mounts
 * dozens) do not repeat it.
 *
 * Per SUBTREE, not per document: the page form and the drawer's form are
 * siblings, so both are outermost and both scan. That is intended — the scan
 * is precisely what tells the two of them apart.
 */
const SchemaFormNestingContext = React.createContext(false);

/**
 * Defer validation DISPLAY until the author has touched the field
 * (`add10d8f9`).
 *
 * A CREATE form opens on an empty draft, so every required field already
 * fails `safeParse` before a single keystroke: `新建软件包` used to open with
 * two red `输入无效` lines the author did not cause, and then jumped a line
 * height per field as each one cleared — enough to make a click land on the
 * wrong control while filling the form top to bottom.
 *
 * What is deferred is the RED LINE, never the rule: `issues` still flows to
 * the host unchanged, so the submit button stays gated on exactly the same
 * validation it was gated on before. This is the mount→blur move the card
 * asks for, not a relaxation.
 *
 * Off for edit/view forms on purpose: there the issues describe values that
 * came out of storage, not something the author is mid-way through typing, so
 * hiding them until touched would hide a real diagnostic. Carried in context
 * rather than as a prop so a nested sub-form inside a create form inherits it
 * without `createMode` (which also drives `immutable` locking) leaking down.
 */
const DeferIssueDisplayContext = React.createContext(false);

/**
 * The outermost form's register of the top-level fields that draw their
 * issues inline (objectstack#27865). A row registers while it is mounted and
 * shows its issue line; a nested form provides `null`, so only the host
 * form's own rows count. The value is held in state, never memoised: rows key
 * their effect on it (AGENTS.md #10).
 */
interface InlineIssueFieldRegister {
  /** The id path of the form's own top-level rows. */
  rootIdPath: string | undefined;
  register: (field: string) => () => void;
}
const InlineIssueFieldsContext = React.createContext<InlineIssueFieldRegister | null>(null);

function useInlineIssueFieldRegister(
  rootIdPath: string | undefined,
  onChange: SchemaFormProps['onInlineIssueFieldsChange'],
): InlineIssueFieldRegister {
  const register = useIssuePrefixRegister(onChange);
  const [value, setValue] = React.useState<InlineIssueFieldRegister>(() => ({ rootIdPath, register }));
  if (value.rootIdPath !== rootIdPath) setValue({ rootIdPath, register });
  return value;
}

const isDevBuild = (): boolean =>
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
    ?.NODE_ENV !== 'production';

/**
 * Dev-only: say out loud that two field host ids collide in this document.
 *
 * Scoping by mount point (above) relies on every host that mounts a SECOND
 * form remembering to pass a segment — a new mount point that forgets brings
 * the cross-wiring back SILENTLY, because a duplicate id is not an error to
 * the DOM and the association still resolves, just to the wrong element.
 * This is the half that makes that failure loud. Production is untouched:
 * the whole body is behind the dev gate, so the effect does no work.
 */
function useDuplicateFieldHostIdCheck(enabled: boolean): void {
  // Report a given collision set once per form instance instead of on every
  // keystroke; a fresh mount reports again, which is what makes it visible.
  const lastReported = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!enabled || !isDevBuild() || typeof document === 'undefined') return;
    const seen = new Set<string>();
    const duplicates: string[] = [];
    for (const el of Array.from(document.querySelectorAll('[id^="mdf-"]'))) {
      const id = el.id;
      if (!seen.has(id)) seen.add(id);
      else if (!duplicates.includes(id)) duplicates.push(id);
    }
    const signature = duplicates.join(',');
    if (signature === lastReported.current) return;
    lastReported.current = signature;
    if (duplicates.length === 0) return;
    console.error(
      `[SchemaForm] duplicate field host id(s) in this document: ${duplicates.join(', ')}. ` +
        'Two SchemaForm instances are mounted at once — the metadata detail drawer sits on ' +
        'top of the page form, which stays in the DOM — and at least one of them renders ' +
        'unscoped top-level ids. A `label[for]` resolves to the FIRST match in the document, ' +
        "so the later form's labels name and focus the earlier form's controls " +
        '(objectui#5092). Give the secondary form a distinct `idPath` scope segment — see ' +
        'DRAWER_METADATA_ID_SCOPE / DRAWER_EMBEDDED_ITEM_ID_SCOPE in SchemaForm.tsx.',
    );
  });
}

/**
 * Renders a metadata form for `schema` (see {@link SchemaFormProps}).
 *
 * The wrapper exists for the two document-level concerns above: it marks the
 * subtree as "inside a SchemaForm" so nested forms know they are not the
 * outermost one, and it runs the dev-only duplicate-host-id check.
 */
export function SchemaForm(props: SchemaFormProps) {
  const nested = React.useContext(SchemaFormNestingContext);
  const inheritedDefer = React.useContext(DeferIssueDisplayContext);
  useDuplicateFieldHostIdCheck(!nested);
  // `add10d8f9` — a create form defers issue DISPLAY to first touch; a
  // nested form inherits whatever the form hosting it decided. A Save attempt
  // ends the deferral (objectstack#27865).
  const deferIssues = !props.revealIssues && (props.createMode === true || inheritedDefer);
  const inlineRegister = useInlineIssueFieldRegister(props.idPath, props.onInlineIssueFieldsChange);
  const body = <SchemaFormBody {...props} />;
  return (
    <SchemaFormNestingContext.Provider value={true}>
      <DeferIssueDisplayContext.Provider value={deferIssues}>
        <InlineIssueFieldsContext.Provider value={nested ? null : inlineRegister}>
          {props.schemaHelp === false ? (
            <NoSchemaHelpContext.Provider value>{body}</NoSchemaHelpContext.Provider>
          ) : (
            body
          )}
        </InlineIssueFieldsContext.Provider>
      </DeferIssueDisplayContext.Provider>
    </SchemaFormNestingContext.Provider>
  );
}

/* ----- sectioned layout (FormView spec) ---------------------------------- */

function normaliseField(f: string | FormFieldSpec): FormFieldSpec {
  return typeof f === 'string' ? { field: f } : f;
}

/**
 * A form section whose members are known: `fields` is present. Every read of a
 * section's `fields` in this module takes this type, never a raw
 * {@link FormSectionSpec}, so a `{ group }` section cannot reach a read without
 * first passing {@link resolveFormSections} (objectui#8725).
 */
type ResolvedFormSection = FormSectionSpec & { fields: Array<string | FormFieldSpec> };

function declaresMembers(s: FormSectionSpec): s is ResolvedFormSection {
  return Array.isArray(s.fields);
}

/**
 * Resolve a form's sections into ones with a member list (objectui#8725).
 *
 * `@objectstack/spec` lets a section declare its members one of two ways:
 * enumerate `fields`, or point `group` at a declared field group. A `{ group }`
 * section reaches this renderer on the `/meta/types` server document, which is
 * not validated on the way in, and before this function the first read of
 * `s.fields` threw `TypeError: s.fields is not iterable` out of the component
 * body, taking every well-formed sibling section with it.
 *
 * ⛔ No assembly rule is decided here. A `{ group }` section is resolved by
 * `@object-ui/plugin-form`'s `resolveSectionGroupReferences`, the one resolver
 * `ObjectForm` and `apps/console`'s `FormPage` already use, so this renderer
 * gives the same answer they give, including for a group that names no
 * declared field group: the section resolves EMPTY and the resolver reports the
 * dangling key on `console.error`.
 *
 * `objectDef` is `null` and `resolvable` is `false`, and that is a measurement,
 * not a default. A group resolves against the BOUND OBJECT's `fieldGroups`, and
 * nothing this component renders has one: its forms are metadata-type editors
 * (`data: { provider: 'schema', schemaId }`), the `/meta/types` entry carries a
 * `schema` and a `form` but no field groups, and no host hands this component an
 * object definition. `resolvable: false` is the resolver's own flag for "this
 * form can never load an object definition", so a `{ group }` section is
 * reported as unresolvable instead of being left to look like a load in flight.
 * If a host ever does hold a real object definition, it is passed here.
 *
 * ⛔ Not `?? []`. A section that declares NEITHER `fields` nor `group` is
 * refused by `FormSectionSchema` at parse ("A section must declare its members
 * exactly one way"), and the resolver leaves it untouched because it is not a
 * group reference. It is refused here too, out loud: rendering it as an empty
 * section would turn a malformed document into a silent drop.
 */
function resolveFormSections(form: FormViewSpec): ResolvedFormSection[] {
  const data = form.data;
  const schemaId = data && 'schemaId' in data ? data.schemaId : undefined;
  const resolved = (resolveSectionGroupReferences(
    // Two packages describing ONE authored document, exactly as in `FormPage`:
    // `FormSectionSpec` is this package's authoring type and `ObjectFormSection`
    // the plugin's. The parameter type is taken FROM the published signature,
    // so a change to it lands here as a compile error.
    form.sections as unknown as Parameters<typeof resolveSectionGroupReferences>[0],
    {
      objectName: schemaId ?? '',
      formType: form.type,
      objectDef: null,
      resolvable: false,
    },
  ) ?? []) as unknown as FormSectionSpec[];
  return resolved.map((s, index) => {
    if (declaresMembers(s)) return s;
    throw new TypeError(
      `[SchemaForm] form section ${index}${s.label ? ` ("${s.label}")` : ''} declares neither ` +
        '`fields` nor `group`. A section must declare its members exactly one way, and ' +
        "`@objectstack/spec`'s FormSectionSchema refuses this shape at parse: enumerate " +
        '`fields`, or point `group` at a declared field group.',
    );
  });
}

function SectionedSchemaForm({
  sections: resolvedSections,
  formType,
  props,
  required,
  hiddenFields,
  issuesByHead,
  value,
  readOnly,
  createMode,
  widgetContext,
  idPath,
  onRequiredRowFieldsChange,
  fieldNotes,
  onChange,
}: {
  /** The form's sections, already through {@link resolveFormSections}. */
  sections: ResolvedFormSection[];
  formType: FormViewSpec['type'];
  props: Record<string, JsonSchema>;
  required: string[];
  hiddenFields: string[];
  issuesByHead: ReadonlyMap<string, SchemaFormIssue[]>;
  value: Record<string, unknown>;
  readOnly?: boolean;
  createMode?: boolean;
  widgetContext?: WidgetContext;
  /** Ancestor id path, forwarded from the hosting `SchemaForm` (#5062). */
  idPath?: string;
  onRequiredRowFieldsChange?: SchemaFormProps['onRequiredRowFieldsChange'];
  fieldNotes?: SchemaFormProps['fieldNotes'];
  onChange: (key: string, val: unknown) => void;
}) {
  const locale = useMetadataLocale();
  // The host shell's predicate scope (`ExpressionProvider` → `usePredicateScope`).
  // Hoisted here with `locale` so the hook order is stable across the early
  // returns below. `buildPredicateCtx` selects only the ADR-0068 identity roots
  // out of it and keeps `data` = the draft (objectui#6247).
  const hostScope = usePredicateScope();
  const sections = resolvedSections.filter((s) => {
    const visibility = readVisibility(s);
    return !visibility || evaluatePredicate(visibility, buildPredicateCtx(value, hostScope));
  });

  // The rows a section offers: the one visibility rule every read below shares.
  const visibleFields = (s: ResolvedFormSection): FormFieldSpec[] =>
    s.fields
      .map(normaliseField)
      .filter((f) => {
        if (f.hidden) return false;
        if (hiddenFields.includes(f.field)) return false;
        return rowGate(readVisibility(f), value, hostScope, value[f.field], props[f.field]) !== 'hidden';
      });
  const rowReadOnly = (f: FormFieldSpec): boolean =>
    Boolean(readOnly || f.readonly || (f.immutable && !createMode));

  // objectstack#28179 — report the offered rows whose layout says
  // `required: true`. A row in a collapsed section or another tab is still
  // offered; a hidden, read-only or schema-less one is not, so the host never
  // holds Save on a row the author cannot fill. Keyed on the joined names, so
  // no array identity re-runs the effect (AGENTS.md #10).
  const requiredRowKey = sections
    .flatMap(visibleFields)
    .filter((f) => f.required === true && props[f.field] !== undefined && !rowReadOnly(f))
    .map((f) => f.field)
    .join('\n');
  const onRequiredRowsRef = React.useRef(onRequiredRowFieldsChange);
  React.useEffect(() => {
    onRequiredRowsRef.current = onRequiredRowFieldsChange;
  });
  React.useEffect(() => {
    onRequiredRowsRef.current?.(new Set(requiredRowKey ? requiredRowKey.split('\n') : []));
  }, [requiredRowKey]);
  React.useEffect(() => () => onRequiredRowsRef.current?.(new Set()), []);

  // Decide whether to render as tabs or stacked sections.
  const isTabbed = formType === 'tabbed' && sections.length > 1;

  const renderSection = (s: ResolvedFormSection, idx: number) => {
    const fields = visibleFields(s);
    if (fields.length === 0) return null;
    const cols = s.columns ?? 1;
    // objectstack#46635 — `colSpan` is clamped to the grid's columns, as the
    // spec says of it. The extra columns would be implicit ones, which squeeze
    // the declared ones to nothing where an inspector draws the rows of a
    // two-column section in one.
    const span = (f: { colSpan?: number }) => `span ${Math.min(f.colSpan ?? 1, Number(cols))}`;
    const fieldsGrid = (
        <div
          className="grid gap-4"
          style={{
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
          }}
        >
          {fields.map((f) => {
            const propSchema = props[f.field];
            if (!propSchema) {
              return (
                <div
                  key={f.field}
                  className="rounded border border-dashed border-amber-500/40 bg-amber-500/5 p-2 text-xs text-amber-700 dark:text-amber-300"
                  style={{ gridColumn: span(f) }}
                >
                  {tFormat('engine.form.missingField', locale, { field: f.field })}
                </div>
              );
            }
            // The row schema's `title` takes the form label's UNTRANSLATED
            // source, never a locale overlay's translation (objectui#8231):
            // the translation reaches every reader through `fieldSpec.label`,
            // which each of them prefers over `title`, while `FieldRow`'s
            // machine-name chip falls back to `title` as the source label when
            // the form authored none — so copying a translation here would
            // hand the chip the very string it must not judge. With no
            // overlay involved the source IS `f.label`: nothing changes.
            const sourceTitle = untranslatedFieldLabel(f);
            return (
              <div
                key={f.field}
                style={{ gridColumn: span(f) }}
              >
                <FieldRow
                  name={f.field}
                  idPath={idPath}
                  schema={{
                    ...propSchema,
                    ...(sourceTitle ? { title: sourceTitle } : {}),
                    ...(f.helpText ? { description: f.helpText } : {}),
                    ...(f.placeholder ? { placeholder: f.placeholder } : {}),
                  }}
                  value={value[f.field]}
                  required={f.required ?? authorMustFill(required, props, f.field)}
                  formIssues={issuesByHead.get(f.field)}
                  note={fieldNotes?.[f.field]}
                  readOnly={rowReadOnly(f)}
                  fieldSpec={f}
                  widgetContext={widgetContext}
                  formData={value}
                  inactiveRetained={rowGate(readVisibility(f), value, hostScope, value[f.field], propSchema) === 'retained'}
                  onChange={(val) => onChange(f.field, val)}
                />
              </div>
            );
          })}
        </div>
    );

    // Collapsible section (FormSectionSpec.collapsible) — the spec marks
    // rarely-used groups (Advanced, type-specific options) collapsible and
    // often `collapsed: true`. Honour both so the panel opens lean and the
    // author expands only what they need. Non-collapsible sections render
    // as a plain bordered block (unchanged).
    if (s.collapsible && s.label) {
      return (
        <Collapsible
          key={idx}
          defaultOpen={!s.collapsed}
          className="rounded-md border border-border/40 bg-card/30"
        >
          <CollapsibleTrigger className="group flex w-full items-center justify-between gap-2 p-4 text-start">
            <span>
              <span className="block text-sm font-semibold text-foreground/90">
                {s.label}
              </span>
              {s.description && (
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {s.description}
                </span>
              )}
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-data-[state=closed]:-rotate-90" />
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-3 px-4 pb-4">
            {fieldsGrid}
          </CollapsibleContent>
        </Collapsible>
      );
    }

    return (
      <section
        key={idx}
        className="space-y-3 rounded-md border border-border/40 bg-card/30 p-4"
      >
        {s.label && (
          <header>
            <h3 className="text-sm font-semibold text-foreground/90">
              {s.label}
            </h3>
            {s.description && (
              <p className="text-xs text-muted-foreground">{s.description}</p>
            )}
          </header>
        )}
        {fieldsGrid}
      </section>
    );
  };

  if (isTabbed) {
    const tabSections = sections.filter((s) => visibleFields(s).length > 0);
    if (tabSections.length === 0) return null;
    const defaultTab = (tabSections[0].label ?? 'section-0').toLowerCase();
    return (
      <Tabs defaultValue={defaultTab} className="w-full">
        <TabsList className="flex flex-wrap gap-1">
          {tabSections.map((s, i) => (
            <TabsTrigger
              key={i}
              value={(s.label ?? `section-${i}`).toLowerCase()}
            >
              {s.label ?? tFormat('engine.form.sectionN', locale, { n: i + 1 })}
            </TabsTrigger>
          ))}
        </TabsList>
        {tabSections.map((s, i) => (
          <TabsContent
            key={i}
            value={(s.label ?? `section-${i}`).toLowerCase()}
            className="mt-4"
          >
            {renderSection(s, i)}
          </TabsContent>
        ))}
      </Tabs>
    );
  }

  return <div className="space-y-4">{sections.map(renderSection)}</div>;
}

/* ----- id scoping (objectui#5062) ----------------------------------------- */

/**
 * Extend an ancestor id path with one more segment.
 *
 * DOM ids in this form are derived from the field's PATH, not from its local
 * name: `FieldRow` is called recursively (composite sub-rows, repeater card
 * rows, record items, the recursive `SchemaForm`), and two same-named
 * sub-fields under different parents used to build the same id
 * (`mdf-field` twice). A duplicate id is not a cosmetic problem here — a
 * `<label for>` resolves to the FIRST match in the document, so the second
 * field's label named and focused the first field's control: an association
 * that is present, closed-looking to tooling, and cross-wired (objectui#5062;
 * same failure class as the fixed-id collision objectui#3343 fixed in
 * `packages/fields`).
 *
 * A TOP-LEVEL field passes no parent and keeps its historical `mdf-{field}`
 * id — the selector surface the metadata-admin tests read stays exactly as it
 * was; only nested rows gain a prefix.
 *
 * Segments are machine names (schema property / form-spec field names) and
 * numeric row indices — the same class of input the flat `mdf-{field}` id
 * already carried, so the ids stay derivable from the data path and
 * whitespace-free for identifier-shaped names. Runtime user input is
 * deliberately NOT a segment: a `record` item contributes its INDEX, never its
 * author-typed key, which may contain spaces that an `aria-labelledby` IDREF
 * would tokenize into two references.
 */
function joinIdPath(parent: string | undefined, segment: string | number): string {
  return parent ? `${parent}.${segment}` : String(segment);
}

/** The host DOM id for a field at `path` — the `mdf-` namespace, path-scoped. */
function fieldHostId(path: string): string {
  return `mdf-${path}`;
}

/* ----- inner field row ---------------------------------------------------- */

/**
 * Set by every repeater row, card or grid, its sub-fields derived from the item
 * schema (objectstack#41504) or enumerated by the form (objectstack#41738):
 * every row drawn beneath it — the nested form of an object sub-field included
 * — shows no schema description as help, only curated help (a declared
 * `helpText`, which the translation bundle localizes). The schema's
 * `.describe()` is developer prose, English in every locale; an enumerated row
 * that turned the rule off for itself showed that prose under every input that
 * declared no help of its own, and under everything those inputs nest.
 */
const NoSchemaHelpContext = React.createContext(false);

function FieldRow({
  name,
  idPath,
  schema,
  value,
  required,
  issues,
  formIssues,
  note,
  readOnly,
  fieldSpec,
  widgetContext,
  formData,
  inactiveRetained,
  onChange,
}: {
  name: string;
  /**
   * The path of this row's ANCESTOR field, or undefined at the top level
   * (objectui#5062). Each recursion point knows its own segment: a composite
   * passes its own path, a repeater card row appends the row index, a record
   * item appends the item index, and the recursive `SchemaForm` forwards the
   * path of the field that hosts it.
   */
  idPath?: string;
  schema: JsonSchema;
  value: unknown;
  required: boolean;
  /** Lines the host already worded for this row (a record key's rename error). */
  issues?: string[];
  /**
   * The form's issues whose path HEAD is this row's `name`, paths relative to
   * the form (`label`, `label.not_a_locale`). The row places them: see
   * {@link splitRowIssues} (objectstack#35499).
   */
  formIssues?: SchemaFormIssue[];
  /** The host's line for this field ({@link SchemaFormProps.fieldNotes}). */
  note?: string;
  readOnly?: boolean;
  fieldSpec?: FormFieldSpec;
  widgetContext?: WidgetContext;
  formData?: Record<string, unknown>;
  /**
   * The row's `visibleWhen` is false but its key holds a value
   * ({@link rowGate} `retained`): the row says the value is not in effect and
   * offers to clear it. The control stays editable — the author must be able
   * to read what is kept before clearing it.
   */
  inactiveRetained?: boolean;
  onChange: (v: unknown) => void;
}) {
  const locale = useMetadataLocale();
  const hostScope = usePredicateScope();
  // A repeater row's sub-fields (and what they nest) take no schema
  // description as help: it is the spec's `.describe()` prose, written for
  // developers and English in every locale.
  const helpFromSchema = !React.useContext(NoSchemaHelpContext);
  // `add10d8f9` — validation-display timing. `touched` flips on the first
  // focusout anywhere in this row (React's onBlur IS focusout, so it bubbles
  // out of every widget, including the composite ones that never emit a DOM
  // change event) and on this field's own first edit. While a create form is
  // still untouched here, the row renders no error line — see
  // {@link DeferIssueDisplayContext} for why edit forms opt out.
  const deferIssues = React.useContext(DeferIssueDisplayContext);
  const [touched, setTouched] = React.useState(false);
  const markTouched = React.useCallback(() => setTouched(true), []);
  // objectstack#27865 — a host-level row that shows its issue line tells the
  // host, whose summary banner then leaves that field out.
  const inlineRegister = React.useContext(InlineIssueFieldsContext);
  const showsIssues = !deferIssues || touched;
  React.useEffect(() => {
    if (!inlineRegister || idPath !== inlineRegister.rootIdPath || !showsIssues) return;
    return inlineRegister.register(name);
  }, [inlineRegister, idPath, name, showsIssues]);
  const handleChange = React.useCallback(
    (v: unknown) => {
      setTouched(true);
      onChange(v);
    },
    [onChange],
  );
  // A curated client `fieldSpec.label` always wins; otherwise localize the raw
  // schema title/description for known generic field names (e.g. the flow
  // edge/node sub-forms), falling back to the schema's own English text.
  const label =
    (fieldSpec?.label as string | undefined) ||
    translateSchemaFieldLabel(name, schema?.title as string | undefined, locale) ||
    prettify(name);
  const description =
    (fieldSpec?.helpText as string | undefined) ||
    translateSchemaFieldHelp(name, helpFromSchema ? (schema?.description as string | undefined) : undefined, locale);
  // This row's own path — its id, and the ancestor path every nested row this
  // field renders builds on (objectui#5062).
  const path = joinIdPath(idPath, name);
  const id = fieldHostId(path);

  // Which widget renders — the shared decision, so a card row and a grid cell
  // holding the same property cannot resolve to different faces (objectui#9859).
  // It ends in `resolveRegisteredWidget`, so the registration is settled BEFORE
  // the label below declares how it will be named (objectui#4871).
  const widget = resolveFieldWidget({ name, schema, fieldSpec, widgetContext });

  // Which face `FieldControl` will render — resolved HERE, before the label, from
  // the same inputs it renders from (objectui#5039). The six paths that never
  // reach the `WIDGETS` registry (`composite` / `repeater` / `record` and the
  // three structural fallbacks) used to be decided inside `FieldControl`, i.e.
  // after this label was written, which is why they all emitted a dangling `for`.
  const face = resolveFieldFace({ fieldSpec, widget, schema, value });

  // objectstack#35499 — where this row's issues are drawn. A nested-form face
  // hands down the issues whose next segment names a row that nested form
  // renders (computed by the very function its body renders by); every other
  // issue is drawn here — exact ones as their message, deeper ones (below a
  // repeater, a record map, a code widget, or a key the nested form does not
  // render) led by the trail of the rest of the path.
  //
  // A composite face descends the same way: its sub-rows are mounted inline,
  // one per {@link compositeSubFields} entry, so an issue whose next segment
  // names one is drawn on that sub-row as its message, never on this row with
  // the sub-field's raw key in a trail. A popover composite mounts its
  // sub-rows only while the popover is open, so it does not descend: this row
  // keeps those issues and draws them with their trail.
  const nestedRows =
    face.kind === 'nested-form'
      ? new Set(
          flatFormRowKeys(
            (inlineSchemaRefs(face.effective)?.properties ?? {}) as Record<string, JsonSchema>,
            [],
            [],
            ((value as Record<string, unknown> | undefined) ?? {}),
            hostScope,
          ),
        )
      : compositeDescends(face, fieldSpec)
        ? new Set(compositeSubFields(fieldSpec, schema).map((f) => normaliseField(f).field))
        : undefined;
  const { handDown, kept } = splitRowIssues(formIssues ?? [], nestedRows);
  const lines = [
    ...(issues ?? []),
    ...kept.map((i) => {
      const message = translateSchemaIssue(i, locale);
      return issuePathRest(i.path)
        ? `${describeIssuePath(label, i.path, { [name]: value })}: ${message}`
        : message;
    }),
  ];
  const visibleIssues = showsIssues && lines.length > 0 ? lines : undefined;

  // How this field's visible label must reach what that face renders — a
  // DECLARATION either way, never an inference from the DOM it happens to
  // produce (objectui#4871, the vocabulary of `ComponentMeta.labelling`): the
  // registry's `labelling` for a registered widget, `faceLabelling` for the
  // structural faces that have no registry entry (objectui#5039).
  //
  //  - `'control'` — the face puts this `id` on a labelable element, so the
  //    label associates the plain way, `<label for>` → id.
  //  - `'group'` — no `<label for>` can reach the surface. The label publishes
  //    its OWN id, the face answers `aria-labelledby`, and the `for` is
  //    DROPPED: aimed at a container it activates nothing and names nothing,
  //    and leaving it beside the working channel is one label with two
  //    associations, one of them broken (the `form.tsx` `labelling: 'group'`
  //    branch, objectui#3961/#3978, and objectui#4010's refusal to relocate
  //    the id onto the radiogroup instead).
  const labelling = faceLabelling(face);
  const groupLabelled = labelling === 'group';
  // Whitespace-free by construction (`mdf-` + a dotted path of field names and
  // row indices — see `joinIdPath`), and consumed as an `aria-labelledby`
  // IDREF: a space in it would silently resolve to two ids.
  const labelId = groupLabelled ? `${id}-label` : undefined;
  // Exactly one of these two reaches the widget, ever.
  const channel = groupLabelled
    ? { id: undefined, ariaLabelledBy: labelId }
    : { id, ariaLabelledBy: undefined };
  const labelAssociation = groupLabelled ? { id: labelId } : { htmlFor: id };

  // Booleans with a schema default are never *missing* — don't show the
  // required asterisk (which would otherwise lie about user obligation).
  const isBoolean = schema?.type === 'boolean' || widget === 'switch';
  const hasDefault = schema?.default !== undefined;
  const showRequiredStar = required && !(isBoolean && hasDefault);
  // The `*` below is visual-only (objectui#3299, objectui#10367): it sits inside
  // the label that names the control, so without `aria-hidden` it is read as
  // part of the name ("Title *"). The requirement reaches the control as a
  // STATE instead — `FieldControl` takes this same flag, puts `aria-required`
  // on every control it renders itself, and hands the flag to a registered
  // widget, so the state and the marker agree.
  // `aria-required`, not native `required`: `SchemaForm` is exported, and a host
  // `<form>` would otherwise gain the browser's own submit-blocking verdict
  // beside this form's own validation.

  // The row shows the LABEL only (objectui#13352). The machine name is a
  // developer identifier: drawn inline beside the label it put `name` next to
  // "Display name" on every Setup form. It is offered on demand instead, as
  // the label's hover tooltip, and only when it materially differs from the
  // prettified label (e.g. `is_active` → "Is Active" matches, nothing to add;
  // `rls` → "Rls" doesn't, offer it).
  //
  // Judged against the UNTRANSLATED source label — the label this row would
  // show in English — never against `label` above (objectui#8231). The visible
  // label is a translation in a localized panel, and `prettify('columns')` can
  // never equal 「列数」, so the old comparison showed the chip beside every
  // field in Chinese and hid it beside the same fields in English. The source
  // label is the one a locale overlay replaced (`untranslatedFieldLabel`, in
  // `./field-source-label.ts`), else the schema's own title, else the
  // prettified name — the same chain as `label`, minus every translation
  // step, so the tooltip answers alike in every locale.
  const sourceLabel =
    untranslatedFieldLabel(fieldSpec) ||
    (schema?.title as string | undefined) ||
    prettify(name);
  const labelMatchesName = prettify(name).toLowerCase() === sourceLabel.toLowerCase();
  const machineNameHint = labelMatchesName
    ? undefined
    : `${t('engine.form.machineName', locale)}: ${name}`;

  const fieldControl = (
    <FieldControl
      id={channel.id}
      ariaLabelledBy={channel.ariaLabelledBy}
      required={showRequiredStar}
      fieldName={name}
      idPath={path}
      schema={schema}
      value={value}
      onChange={handleChange}
      readOnly={readOnly}
      widget={widget}
      fieldSpec={fieldSpec}
      widgetContext={widgetContext}
      formData={formData}
      nestedIssues={handDown}
    />
  );
  // A nested form's rows (or a composite's sub-rows) show their issues exactly
  // when this row does, so an issue handed down is never hidden while the host
  // row counts as drawing its head (the inline register): a nested row's
  // focusout bubbles here, and this row's reveal reaches every nested row
  // (objectstack#35499).
  const control =
    nestedRows ? (
      <DeferIssueDisplayContext.Provider value={!showsIssues}>{fieldControl}</DeferIssueDisplayContext.Provider>
    ) : (
      fieldControl
    );

  // Clearing is an ordinary commit of `undefined`, which removes the key.
  const retainedNotice = inactiveRetained ? (
    <div
      role="note"
      data-testid="schema-form-inactive-retained"
      className="flex items-start gap-2 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1.5"
    >
      <p className="flex-1 text-xs leading-snug text-amber-700 dark:text-amber-400">
        {t('engine.form.inactiveRetained', locale)}
      </p>
      {!readOnly && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-6 shrink-0 px-2 text-xs text-amber-700 dark:text-amber-400"
          onClick={() => handleChange(undefined)}
        >
          {t('engine.form.inactiveRetainedClear', locale)}
        </Button>
      )}
    </div>
  ) : null;

  // Booleans render inline (label · description · switch) on one row to
  // save vertical space and feel like a real settings panel. A boolean drawn by
  // a registered widget (`field-history`, a list of three) is as wide as any
  // other control: beside it the label shrank to one character per line, so it
  // stands under its label (objectstack#45707).
  if (isBoolean && face.kind !== 'registered') {
    return (
      <div className="flex items-start justify-between gap-3 py-1.5" onBlur={markTouched}>
        <div className="min-w-0 flex-1">
          <Label {...labelAssociation} className="text-sm font-medium cursor-pointer">
            {label}
            {showRequiredStar && (
              <span className="text-destructive ms-0.5" aria-hidden="true" data-required-marker="true">*</span>
            )}
          </Label>
          {description && (
            <div className="text-xs text-muted-foreground mt-0.5">{description}</div>
          )}
          {note && (
            <div data-testid="schema-form-field-note" className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">
              {note}
            </div>
          )}
          {visibleIssues?.map((m, i) => (
            <div key={i} data-testid="schema-form-issue" className="text-xs text-destructive mt-0.5">{m}</div>
          ))}
          {retainedNotice}
        </div>
        {control}
      </div>
    );
  }

  return (
    <div className="space-y-1.5" onBlur={markTouched}>
      <div className="flex items-center justify-between gap-2">
        <Label
          {...labelAssociation}
          className="text-sm font-medium"
          title={machineNameHint}
          data-machine-name={machineNameHint ? name : undefined}
        >
          {label}
          {showRequiredStar && (
            <span className="text-destructive ms-0.5" aria-hidden="true" data-required-marker="true">*</span>
          )}
        </Label>
      </div>
      {retainedNotice}
      {control}
      {description && (
        <div className="text-xs text-muted-foreground">{description}</div>
      )}
      {note && (
        <div data-testid="schema-form-field-note" className="text-xs text-amber-700 dark:text-amber-400">
          {note}
        </div>
      )}
      {visibleIssues?.map((m, i) => (
        <div key={i} data-testid="schema-form-issue" className="text-xs text-destructive">
          {m}
        </div>
      ))}
    </div>
  );
}

/**
 * The value of the "— None —" item an optional enum select leads with. Radix
 * `Select.Item` refuses an empty-string value (it reserves `''` for the
 * placeholder state), so the item carries this sentinel and `onValueChange`
 * maps it back to `undefined` — never written to the draft.
 */
const ENUM_UNSET_ITEM = '__schema_form_enum_unset__';

/**
 * Whether `path` is a view's user-filter control style, wherever the form nests
 * the view. The one enum row whose unset trigger names its schema `default`:
 * the list applies that default (`userFilterElement`, `@object-ui/plugin-list`).
 * A `default` alone is no proof of that: an undeclared `user` `deleteBehavior`
 * is not `set_null`, and a view `selection` without a `type` is not `none`
 * (objectstack#43571).
 */
function isUserFilterStylePath(path: string | undefined): boolean {
  return path === 'userFilters.element' || Boolean(path?.endsWith('.userFilters.element'));
}

/** The "— None —" item: `engine.form.none`, the word the metadata-admin pickers use. */
function EnumUnsetItem({ locale }: { locale: SupportedLocale | string }) {
  return (
    <SelectItem value={ENUM_UNSET_ITEM}>
      <span className="text-muted-foreground">{t('engine.form.none', locale)}</span>
    </SelectItem>
  );
}

function FieldControl({
  id,
  ariaLabelledBy,
  required,
  fieldName,
  idPath,
  schema,
  value,
  onChange,
  readOnly,
  widget,
  fieldSpec,
  widgetContext,
  formData,
  listElement,
  nestedIssues,
}: {
  /**
   * The host field id. From `FieldRow` it is present only on the
   * `labelling: 'control'` channel and `undefined` on the `'group'` one
   * (objectui#4871): every builtin branch below renders a labelable element and
   * spreads it unconditionally, as does the JSON editor whose `<textarea>` is
   * exactly such an element (objectui#5039), while the `'group'` faces never
   * read it because `FieldRow` doesn't hand it to them.
   */
  id?: string;
  /**
   * An IDREF naming whatever this control renders.
   *
   * From `FieldRow` this is the host label's id on the `'group'` channel only,
   * and exactly one of `id` / `ariaLabelledBy` is ever defined — that mutual
   * exclusion is `FieldRow`'s rule about a LABEL, not a rule about this
   * component. A grid/table repeater cell has no `<label>` at all: its name is
   * the column header, reached by IDREF, while the id stays on the control as a
   * plain anchor. So a cell passes BOTH, and every branch below emits the IDREF
   * alongside the id rather than treating them as alternatives (objectui#5063).
   */
  ariaLabelledBy?: string;
  /**
   * Whether the host shows a required `*` for this field — `FieldRow`'s
   * `showRequiredStar`, or a grid column header's own marker (objectui#10367).
   * That `*` is `aria-hidden`, so this is the channel that announces the
   * requirement: every control this component renders ITSELF (the builtin
   * scalar chain and the JSON editor) carries `aria-required` from it, and a
   * REGISTERED widget receives it as `WidgetProps.required`, which each
   * `labelling: 'control'` widget except `filter-builder` (a plain `button`)
   * emits through `controlNaming`, and which `color-picker` puts on its
   * `radiogroup`.
   *
   * ⚠️ The structured faces (composite / repeater / record / nested form)
   * render a `role="group"`, where ARIA 1.2 does not support `aria-required`.
   */
  required?: boolean;
  /** Machine field name — keys enum-option localization (e.g. flow `type`). */
  fieldName?: string;
  /**
   * The PATH of the field this control renders (objectui#5062) — the ancestor
   * path for every nested row the structured faces below render. Distinct from
   * `fieldName`, which is the local segment and keys localization only.
   */
  idPath?: string;
  schema: JsonSchema;
  value: unknown;
  onChange: (v: unknown) => void;
  readOnly?: boolean;
  widget?: string;
  fieldSpec?: FormFieldSpec;
  widgetContext?: WidgetContext;
  formData?: Record<string, unknown>;
  /**
   * This control renders ONE ELEMENT of a scalar list (a repeater whose rows
   * are scalars), not the value of an object key. An element has no "absent"
   * state — it is removed with its own row button — so an enum element offers
   * no "— None —" item even though it carries no required marker.
   */
  listElement?: boolean;
  /**
   * The host row's issues a nested-form face (or an inline composite) draws,
   * paths relative to it ({@link splitRowIssues}). Every other face ignores it.
   */
  nestedIssues?: SchemaFormIssue[];
}) {
  const locale = useMetadataLocale();
  // The host shell's predicate scope (`ExpressionProvider` → `usePredicateScope`).
  // Hoisted here with `locale` so the hook order is stable across the early
  // returns below. `buildPredicateCtx` selects only the ADR-0068 identity roots
  // out of it and keeps `data` = the draft (objectui#6247).
  const hostScope = usePredicateScope();
  // WHICH face renders is not decided here — `resolveFieldFace` decides it, and
  // `FieldRow` already called it with these very inputs to pick the naming
  // channel (objectui#5039). Calling the same pure function again here, rather
  // than re-testing `fieldSpec.type` / the union-resolved schema inline, is what
  // makes the declaration and the DOM impossible to drift apart: there is one
  // set of branch predicates, not two that must be kept in step.
  const face = resolveFieldFace({ fieldSpec, widget, schema, value });
  // `undefined` when optional, so the attribute is omitted rather than "false".
  const ariaRequired = required ? true : undefined;
  // An OPTIONAL key's enum select can be returned to "declares nothing": its
  // first item writes the key as ABSENT through this form's clear convention,
  // `onChange(undefined)` (`setField` deletes the key; a repeater row keeps an
  // `undefined` that serialisation drops). Without it, once an author picked a
  // value the form had no way back — on a `user` field's `deleteBehavior`,
  // "declares nothing" is its own enforced outcome, not a cosmetic blank.
  // A required key, and a scalar list element, have no absent state to offer.
  const offerUnset = !required && !listElement;

  // Composite/repeater are first-class structured types — render natively
  // with recursive FieldRow calls so all UI features (widgets, options,
  // visibility, readonly) work uniformly at every nesting level.
  // When `fields` is omitted, fall back to schema-derived sub-fields
  // (all schema.properties / items.properties) so authors don't have to
  // enumerate every sub-property by hand.
  if (face.kind === 'composite') {
    return (
      <CompositeField
        value={value}
        fields={compositeSubFields(fieldSpec, schema)}
        issues={compositeDescends(face, fieldSpec) ? nestedIssues : undefined}
        schema={schema}
        readOnly={readOnly}
        widgetContext={widgetContext}
        fieldSpec={fieldSpec}
        ariaLabelledBy={ariaLabelledBy}
        idPath={idPath}
        onChange={onChange}
      />
    );
  }
  if (face.kind === 'repeater') {
    // The row schema may be nested inside a union (`anyOf` / `oneOf`) — e.g.
    // a View `sort` authored as `anyOf: [ string, {field,order}[] ]`. Reading
    // `schema.items` at the top level misses the array branch and renders a
    // blank row with no sub-fields (objectui#3379). `resolveFieldFace` resolved
    // to the array branch's items; hand RepeaterField a schema whose `items` is
    // that object schema, so both the derived field list and `pickSubSchema`
    // (per-row controls) see real sub-schemas.
    const itemSchema = face.itemSchema;
    const fieldsDeclared = Boolean(fieldSpec?.fields?.length);
    const fields =
      fieldsDeclared
        ? fieldSpec!.fields!
        : derivePropertyNames(itemSchema);
    return (
      <RepeaterField
        value={value}
        fields={fields}
        fieldsDeclared={fieldsDeclared}
        itemUnion={repeaterItemUnion(schema, value)}
        schema={{ ...schema, items: itemSchema }}
        readOnly={readOnly}
        widgetContext={widgetContext}
        widget={fieldSpec?.widget}
        ariaLabelledBy={ariaLabelledBy}
        idPath={idPath}
        onChange={onChange}
      />
    );
  }
  if (face.kind === 'record') {
    // Record<string, item> — name-keyed map. Insertion order is display
    // order. JSON Schema shape: { type:'object', additionalProperties: itemSchema }.
    const itemSchema = face.itemSchema;
    const fields =
      fieldSpec?.fields?.length
        ? fieldSpec.fields
        : derivePropertyNames(itemSchema);
    return (
      <RecordField
        value={value}
        fields={fields}
        schema={schema}
        offerUnset={offerUnset}
        readOnly={readOnly}
        widgetContext={widgetContext}
        widget={fieldSpec?.widget}
        keyField={(fieldSpec as any)?.keyField}
        formData={formData}
        ariaLabelledBy={ariaLabelledBy}
        idPath={idPath}
        onChange={onChange}
      />
    );
  }

  // Widget hint takes precedence: the registry first, then the structural
  // fallbacks, then JSON with an inline hint — all four already resolved.
  if (face.kind === 'registered') {
    const Renderer = WIDGETS[face.widget] as WidgetRenderer;
    return (
      <Renderer
        // Exactly one of these is defined, decided by the widget's own
        // `labelling` declaration in `FieldRow` (objectui#4871).
        id={id}
        ariaLabelledBy={ariaLabelledBy}
        // A `'control'` widget puts it on its control as `aria-required`,
        // through `controlNaming` (objectui#10367).
        required={required}
        schema={schema}
        // The tag input reads only an array, so a bare string stored under a
        // list key would vanish. Shown as one tag it can be read and removed;
        // nothing is written until the author edits.
        value={face.widget === 'string-tags' && typeof value === 'string' && value !== '' ? [value] : value}
        onChange={onChange}
        readOnly={readOnly}
        context={widgetContext}
        fieldSpec={fieldSpec}
        formData={formData}
      />
    );
  }

  // Nested object schema with a `properties` map: recurse into a nested
  // SchemaForm so the user gets real labelled inputs instead of raw JSON.
  // Covers the auto-inferred `object-fields` widget that SchemaForm picks for
  // every `type: 'object'` schema, any custom widget name that wasn't
  // registered but still describes structured data, and the same shape reached
  // with no widget hint at all (a union whose object branch won).
  if (face.kind === 'nested-form') {
    return (
      // A container of independently labelled sub-rows: the host label names it
      // by IDREF and dropped its `for`, because every labelable element in here
      // belongs to a SUB-field's own label (objectui#5039, #4788's shape). The
      // inner `SchemaForm` publishes its own per-field channels, untouched — this
      // name is the outer field's, not theirs.
      <div className="rounded-md border border-border/40 bg-card/30 p-3" role="group" aria-labelledby={ariaLabelledBy}>
        <SchemaForm
          schema={unsetOptionalObject(value, required) ? { ...face.effective, required: undefined } : face.effective}
          value={(value as Record<string, unknown>) ?? {}}
          onChange={(v) => onChange(v)}
          issues={nestedIssues}
          readOnly={readOnly}
          widgetContext={widgetContext}
          idPath={idPath}
        />
      </div>
    );
  }
  // Array-of-object schemas: route through RepeaterField so the user gets
  // per-row inputs rather than a JSON blob. Sub-field names come from the
  // union-resolved `items.properties`.
  if (face.kind === 'object-rows') {
    return (
      <RepeaterField
        value={value}
        fields={derivePropertyNames(face.itemSchema)}
        itemUnion={face.effective.items as JsonSchema | undefined}
        schema={{ ...face.effective, items: face.itemSchema }}
        readOnly={readOnly}
        widgetContext={widgetContext}
        widget={fieldSpec?.widget}
        ariaLabelledBy={ariaLabelledBy}
        idPath={idPath}
        onChange={onChange}
      />
    );
  }
  // Raw JSON — the announced fallback for an unregistered widget name (`hint`),
  // or the last resort for a shape no branch could type. Its `<textarea>` IS a
  // labelable element and takes the host id: this face is `labelling: 'control'`
  // (objectui#5039), so `id` is defined here whenever the host has a label.
  if (face.kind === 'raw-json') {
    if (face.hint) {
      return (
        <div className="space-y-1">
          <RawJsonEditor
            id={id}
            ariaLabelledBy={ariaLabelledBy}
            required={required}
            value={value as any}
            onChange={(v) => onChange(v)}
            readOnly={readOnly}
          />
          <div className="text-[10px] text-muted-foreground">
            {tFormat('engine.form.fallbackJson', locale, { widget: face.hint })}
          </div>
        </div>
      );
    }
    if (isOpenRowList(schema)) {
      return (
        <OpenRowListEditor id={id} ariaLabelledBy={ariaLabelledBy} required={required} value={value} onChange={onChange} readOnly={readOnly} />
      );
    }
    return (
      <RawJsonEditor id={id} ariaLabelledBy={ariaLabelledBy} required={required} value={value} onChange={onChange} readOnly={readOnly} small />
    );
  }

  // The builtin scalar chain. For schemas authored as `anyOf` / `oneOf` (e.g.
  // `width: anyOf[string, number]`, `sort: anyOf[string, array<obj>]`), the
  // outer schema's `type` / `enum` are undefined and every primitive branch
  // below would miss; `resolveFieldFace` already resolved the union against the
  // current value, so these checks run on the concrete branch.
  const effective = face.effective;
  const effectiveType = effective?.type as string | undefined;
  // Enum / Select — fieldSpec.options takes precedence over schema.enum.
  const options = fieldSpec?.options;
  const enumValues = (effective?.enum as unknown[] | undefined) ?? undefined;
  
  // ⚠️ The BRANCH condition reads the RAW list, deliberately (objectui#6247,
  // Fork B → B1). Testing the FILTERED length here is the trap: a field whose
  // every option is withdrawn would fall through this branch, then through
  // `enumValues`, and land on the `string → Input` tail — so "withdraw every
  // option" would render as a FREE-TEXT box, i.e. the exact opposite of the
  // narrowing the author wrote. The face stays a Select; only its CONTENT is
  // filtered, so an emptied set renders an empty picker.
  if (Array.isArray(options) && options.length > 0) {
    // Render from fieldSpec.options (Data.SelectOption[])
    return (
      <Select
        value={value == null ? '' : String(value)}
        onValueChange={(v) => onChange(v === ENUM_UNSET_ITEM ? undefined : v)}
        disabled={readOnly}
      >
        <SelectTrigger id={id} aria-labelledby={ariaLabelledBy} aria-required={ariaRequired}>
          <SelectValue placeholder={<ChoicePrompt locale={locale} />} />
        </SelectTrigger>
        <SelectContent>
          {offerUnset && <EnumUnsetItem locale={locale} />}
          {visibleOptions(options, buildPredicateCtx(formData, hostScope)).map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.label}
              {opt.color && (
                <span
                  className="ms-2 inline-block h-3 w-3 rounded"
                  style={{ backgroundColor: opt.color }}
                />
              )}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  
  if (Array.isArray(enumValues) && enumValues.length > 0) {
    // Fallback to schema.enum. The trigger of an unset key names the declared
    // `default` only on the row where that default takes effect; it is shown,
    // never written.
    const defaultInEffect =
      offerUnset && isUserFilterStylePath(idPath) && enumValues.includes(effective?.default) ? effective?.default : undefined;
    return (
      <Select
        value={value == null ? '' : String(value)}
        onValueChange={(v) => onChange(v === ENUM_UNSET_ITEM ? undefined : v)}
        disabled={readOnly}
      >
        <SelectTrigger id={id} aria-labelledby={ariaLabelledBy} aria-required={ariaRequired}>
          <SelectValue
            placeholder={defaultInEffect == null
              ? <ChoicePrompt locale={locale} />
              : tFormat('engine.form.enumDefault', locale, { value: translateEnumOption(fieldName ?? '', String(defaultInEffect), locale, enumValues) })}
          />
        </SelectTrigger>
        <SelectContent>
          {offerUnset && <EnumUnsetItem locale={locale} />}
          {enumValues.map((opt) => (
            <SelectItem key={String(opt)} value={String(opt)}>
              {translateEnumOption(fieldName ?? '', String(opt), locale, enumValues)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  // Boolean → Switch (no redundant "true/false" text; the toggle state
  // already conveys the value).
  //
  // We must also honor `widget === 'switch'` (resolved by inferWidget from
  // `fieldSpec.type === 'boolean'` / `'toggle'`), because for composite
  // sub-fields the JSON schema fragment is often `{}` — the parent declares
  // `additionalProperties: true` and no per-property `properties`, so
  // `schema?.type` is undefined even though the form spec clearly marks
  // the sub-field as boolean. Without this, capability toggles inside the
  // Object editor's "Capabilities" section fell through to RawJsonEditor
  // and rendered as empty textareas.
  //
  // The switch shows the value IN EFFECT — "show, do not write", the flow
  // node inspector's boolean rule (`FlowNodeConfigField`): an UNSET key draws
  // the schema's declared `default` (a `.default(true)` key is ON), a stored
  // boolean draws itself. Nothing is written until the author toggles, so an
  // untouched item still saves without the key and keeps tracking the default.
  if (effectiveType === 'boolean' || widget === 'switch' || fieldSpec?.type === 'boolean' || fieldSpec?.type === 'toggle') {
    const declaredDefault = effective && 'default' in effective ? effective.default : schema?.default;
    return (
      <Switch
        id={id}
        aria-labelledby={ariaLabelledBy}
        aria-required={ariaRequired}
        checked={isUnsetFieldValue(value) ? declaredDefault === true : !!value}
        onCheckedChange={(c) => onChange(c)}
        disabled={readOnly}
      />
    );
  }

  // Number / integer → numeric input with min/max from fieldSpec, falling back
  // to the JSON Schema's own bounds.
  //
  // objectui#8218 — two halves of the same complaint, both about a box that
  // shows nothing while the help text underneath describes a live value:
  //
  //  • The BOUNDS. Only `fieldSpec.min`/`.max` were read, and a spec-derived
  //    authoring form (`dashboardForm`, …) declares neither — the numbers live
  //    on the JSON Schema the same spec produced (`columns` is `minimum: 1,
  //    maximum: 24`). So the panel accepted a negative column count that the
  //    contract had already ruled out. Read the schema when the form is silent;
  //    the form still wins where it speaks.
  //  • The DEFAULT. An empty box read as "unknown" when it means "using the
  //    default". `schema.default` now greys in behind it, so empty says which
  //    value is in force. It is a PLACEHOLDER, not a value: nothing is written
  //    until the author types, so "leave it alone" stays distinguishable from
  //    "pin it to today's default" in the saved metadata.
  //
  // ⚠️ Scope of the second half at the current spec pin: `columns` / `gap` /
  // `refreshIntervalSeconds` carry NO `default` in `DashboardSchema` — "(default 12)"
  // exists only as prose in the description, and the 12 is applied by the
  // renderer. Those three boxes therefore stay empty until the spec declares
  // the defaults it documents; filed upstream rather than hard-coded here,
  // because a number this file invents is a second source of truth for a value
  // the contract owns.
  if (effectiveType === 'number' || effectiveType === 'integer') {
    const schemaNumber = (key: string): number | undefined => {
      const raw = (effective as Record<string, unknown> | undefined)?.[key];
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
    };
    const min = fieldSpec?.min ?? schemaNumber('minimum');
    const max = fieldSpec?.max ?? schemaNumber('maximum');
    const step = schemaNumber('multipleOf');
    // A default the box itself refuses is no value in force: a job must state
    // `maxRetries` of 1 or more, and the shared policy's default is 0.
    const declaredDefault = schemaNumber('default');
    const defaultValue =
      declaredDefault === undefined || declaredDefault < (min ?? -Infinity) || declaredDefault > (max ?? Infinity)
        ? undefined
        : declaredDefault;
    return (
      <Input
        id={id}
        aria-labelledby={ariaLabelledBy}
        aria-required={ariaRequired}
        type="number"
        value={value == null ? '' : String(value)}
        placeholder={defaultValue == null ? undefined : String(defaultValue)}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === '') return onChange(undefined);
          const n = effectiveType === 'integer' ? parseInt(raw, 10) : Number(raw);
          onChange(Number.isFinite(n) ? n : undefined);
        }}
        readOnly={readOnly}
      />
    );
  }

  // String → Input, or Textarea when the form declares one or the schema or
  // value reads as multi-line; maxLength from fieldSpec. A declared `textarea`
  // (the widget, or a `type` `inferWidget` resolves to it) is honoured whatever
  // the value: an `<input>` strips the line breaks an author types, so a row
  // that starts empty must already be multi-line (objectstack#40936). A row
  // that declares a single-line text input (`widget: 'text'`, or a `type`
  // `inferWidget` resolves to `text`) is never made multi-line by its length
  // (objectstack#41184): only a value that already holds a line break keeps a
  // textarea there, because an `<input>` would drop it on the next edit. A row
  // that declares nothing keeps the value-driven choice.
  if (effectiveType === 'string') {
    const maxLength = fieldSpec?.maxLength;
    // A text-or-number key shows a stored number as its digits, and writes a
    // number literal back as a number (objectstack#41949).
    const numberLiteral = face.numberLiteral;
    // An expression slot shows its envelope's `source`, and an edit keeps the
    // envelope's `dialect` and `meta` (the pair `CodeWidget` reads and writes by).
    const expressionText = face.expressionText;
    const text = expressionText
      ? expressionSource(value)
      : numberLiteral && typeof value === 'number' ? String(value) : ((value as string | undefined) ?? '');
    const writeText = (next: string) =>
      onChange(
        expressionText
          ? writeExpressionSource(value, next)
          : numberLiteral ? textOrNumberValue(next, numberLiteral) : next || undefined,
      );
    // The form row's declared `placeholder` (the spec's `FormField.placeholder`,
    // served localized) greys in behind an empty box. It is never a value:
    // nothing is written until the author types (objectstack#41697).
    const placeholder = typeof fieldSpec?.placeholder === 'string' && fieldSpec.placeholder ? fieldSpec.placeholder : undefined;
    const declaredSingleLine = inferWidget(fieldSpec, undefined) === 'text';
    const valueReadsLong =
      typeof value === 'string' &&
      (declaredSingleLine ? /[\r\n]/.test(value) : value.length > 80);
    const long =
      widget === 'textarea' ||
      effective?.format === 'multiline' ||
      effective?.contentMediaType === 'text/markdown' ||
      valueReadsLong;
    if (long) {
      return (
        <Textarea
          id={id}
          aria-labelledby={ariaLabelledBy}
          aria-required={ariaRequired}
          rows={4}
          value={text}
          placeholder={placeholder}
          maxLength={maxLength}
          onChange={(e) => writeText(e.target.value)}
          readOnly={readOnly}
        />
      );
    }
    return (
      <Input
        id={id}
        aria-labelledby={ariaLabelledBy}
        aria-required={ariaRequired}
        value={text}
        placeholder={placeholder}
        maxLength={maxLength}
        onChange={(e) => writeText(e.target.value)}
        readOnly={readOnly}
      />
    );
  }

  // Array of primitives → comma-separated tag editor (MVP).
  if (effectiveType === 'array') {
    const itemsSchema = (effective?.items as JsonSchema | undefined) ?? {};
    const isPrimitive =
      itemsSchema.type === 'string' ||
      itemsSchema.type === 'number' ||
      itemsSchema.type === 'integer';
    if (isPrimitive) {
      const arr = Array.isArray(value) ? (value as unknown[]) : [];
      return (
        <Input
          id={id}
          aria-labelledby={ariaLabelledBy}
          aria-required={ariaRequired}
          value={arr.map(String).join(', ')}
          placeholder={t('engine.form.arrayPlaceholder', locale)}
          onChange={(e) => {
            const raw = e.target.value;
            const parts = raw
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
            if (itemsSchema.type === 'number' || itemsSchema.type === 'integer') {
              onChange(parts.map((p) => Number(p)).filter((n) => Number.isFinite(n)));
            } else {
              onChange(parts);
            }
          }}
          readOnly={readOnly}
        />
      );
    }
  }

  // The structured fallbacks that used to be re-tested here — object-with-
  // properties → nested SchemaForm, array-of-object → RepeaterField, and the
  // last-resort JSON editor — are the `nested-form` / `object-rows` / `raw-json`
  // faces, returned above. `resolveFieldFace` keeps their precedence relative to
  // this scalar chain (structural checks come after it when there is no widget
  // hint, before it when there is), so the rendering order is unchanged; what is
  // gone is the second copy of the predicates.
  //
  // Unreachable by construction: a `'scalar'` face is returned only when one of
  // the branches above matches, and every one of them returns. The compiler can't
  // prove that correspondence, so this terminal stays — spelled as the same
  // `'control'`-channel JSON editor the `raw-json` face renders, so that if a
  // future edit did make it reachable the label channel would still be right.
  return (
    <RawJsonEditor id={id} ariaLabelledBy={ariaLabelledBy} required={required} value={value} onChange={onChange} readOnly={readOnly} small />
  );
}

/* ----- composite / repeater (embedded structured values) ----------------- */

/**
 * Resolve the JSONSchema fragment for a sub-field of a composite/repeater.
 * Looks under parent `schema.properties[subName]` (composite) or
 * `schema.items.properties[subName]` (repeater). Falls back to `{}`.
 */
function pickSubSchema(parent: JsonSchema | undefined, kind: 'composite' | 'repeater' | 'record', subName: string): JsonSchema {
  if (!parent) return {};
  let props: Record<string, JsonSchema> | undefined;
  if (kind === 'composite') {
    props = parent.properties as Record<string, JsonSchema> | undefined;
  } else if (kind === 'repeater') {
    props = (parent.items as JsonSchema | undefined)?.properties as Record<string, JsonSchema> | undefined;
  } else {
    // record: items live under additionalProperties.properties
    props = (parent.additionalProperties as JsonSchema | undefined)?.properties as Record<string, JsonSchema> | undefined;
  }
  return (props?.[subName] as JsonSchema) ?? {};
}

// Compact, human-readable summary of a composite value for the popover
// disclosure trigger — booleans show their field label when true, arrays show
// their entries, scalars show the value. Keeps the collapsed row informative.
function summariseComposite(obj: Record<string, unknown>, specs: FormFieldSpec[]): string {
  const parts: string[] = [];
  for (const spec of specs) {
    const v = obj[spec.field];
    if (v == null || v === '' || v === false) continue;
    const label = spec.label || spec.field;
    if (v === true) parts.push(label);
    else if (Array.isArray(v)) { if (v.length) parts.push(v.map((x) => (typeof x === 'object' && x ? ((x as any).field ?? (x as any).name ?? '') : String(x))).filter(Boolean).join(', ')); }
    else if (typeof v === 'object') parts.push(label);
    else parts.push(String(v));
  }
  return parts.join(' · ');
}

/**
 * The composite's next value after one sub-field's change (objectstack#37143).
 * A cleared sub-field (`undefined` or `''`) drops its key, as `setField` does at
 * the top level; and a composite left empty while its schema requires a key
 * that has NO default is no value at all, so it is removed rather than written
 * as `{}` or `{ field: '' }` (a context pack's `body` after "None"), which the
 * save door refuses with no way back in the form.
 *
 * ⚠️ Only a required key without a `default` counts. `/meta/types` serves the
 * OUTPUT derivation, where a key with `.default()` is listed as required; `{}`
 * is legal there and the key's presence is read (a view's `pagination: {}` is
 * the pager at its default size, `selection: {}` the default selection), so
 * such a composite keeps `{}`.
 *
 * `rows` are the sub-rows the layout declares. Where one of them says
 * `required: true` and is blank, the composite is no value either once nothing
 * but switches in their default position is left in it: a switch turned on and
 * off again writes `false`, never unset, so a job's `retryPolicy` was left as
 * `{ jitter: false }`, which the save refuses and no control could take back
 * (objectstack#44830). ⚠️ Switches only: a number or a text equal to its
 * default may be half typed.
 */
export function compositeWith(
  obj: Record<string, unknown>,
  key: string,
  v: unknown,
  schema: JsonSchema | undefined,
  rows: readonly FormFieldSpec[] = [],
): Record<string, unknown> | undefined {
  const next: Record<string, unknown> = { ...obj, [key]: v };
  if (v === undefined || v === '') delete next[key];
  if (Object.keys(next).length === 0 && emptyObjectRefused(schema)) return undefined;
  if (rows.some((row) => row.required === true && isUnsetFieldValue(next[row.field]))) {
    const props = (schema?.properties ?? {}) as Record<string, JsonSchema | undefined>;
    const atRest = (k: string) => typeof next[k] === 'boolean' && next[k] === props[k]?.default;
    if (Object.keys(next).every(atRest)) return undefined;
  }
  return next;
}

/**
 * An OPTIONAL object field that holds nothing (objectstack#41504): absent, or
 * an empty object. Its sub-fields are required only once the author fills the
 * block in, so the nested form draws no required marker on them meanwhile — an
 * empty navigation entry's Data Source block marking Provider / Read / Url `*`
 * read as missing input on every row.
 */
function unsetOptionalObject(value: unknown, required: boolean | undefined): boolean {
  if (required) return false;
  if (isUnsetFieldValue(value)) return true;
  return typeof value === 'object' && !Array.isArray(value) && Object.keys(value as object).length === 0;
}

/** True when an object node refuses `{}`: a required key whose property node carries no `default`. */
export function emptyObjectRefused(schema: JsonSchema | undefined): boolean {
  const required = Array.isArray(schema?.required) ? (schema!.required as unknown[]) : [];
  const props = (schema?.properties ?? {}) as Record<string, unknown>;
  return required.some((k) => typeof k === 'string' && authorMustFill(required, props, k));
}

/**
 * Whether the author must fill `key` (objectstack#42400): the object node lists
 * it under `required` AND its property node carries no `default`. `/meta/types`
 * serves the OUTPUT derivation, where every `.default()` key is listed as
 * required although the parse fills it when absent — a validation rule's
 * `events`, `priority` and `severity`, a field's `searchable` / `hidden` — so a
 * schema-derived requirement drawn from `required` alone puts a `*` on keys the
 * author can leave alone. A form layout row's own `required` is a deliberate
 * override and is read as declared, never through this.
 */
function authorMustFill(
  required: readonly unknown[],
  props: Record<string, unknown>,
  key: string,
): boolean {
  if (!required.includes(key)) return false;
  const node = props[key];
  return !(node && typeof node === 'object' && 'default' in (node as object));
}

function CompositeField({
  value,
  fields,
  issues,
  schema,
  readOnly,
  widgetContext,
  fieldSpec,
  ariaLabelledBy,
  idPath,
  onChange,
}: {
  value: unknown;
  fields: Array<string | FormFieldSpec>;
  /**
   * The host row's issues whose next segment names one of these sub-rows, that
   * prefix trimmed ({@link splitRowIssues}); each sub-row draws the ones its
   * key heads (objectstack#35499).
   */
  issues?: SchemaFormIssue[];
  schema: JsonSchema;
  readOnly?: boolean;
  widgetContext?: WidgetContext;
  fieldSpec?: FormFieldSpec;
  /**
   * The host label's id — this face is `labelling: 'group'` (objectui#5039).
   * Answered on the box, not on any inner control: every labelable element in
   * here is addressed by a SUB-field's own label.
   */
  ariaLabelledBy?: string;
  /** This composite's own path — the ancestor path of its sub-rows (#5062). */
  idPath?: string;
  onChange: (v: unknown) => void;
}) {
  const locale = useMetadataLocale();
  // The host shell's predicate scope, for each sub-row's `visibleWhen`.
  const hostScope = usePredicateScope();
  const obj = (value && typeof value === 'object' && !Array.isArray(value))
    ? (value as Record<string, unknown>)
    : {};
  const specs = fields.map(normaliseField);
  const valueSchema = compositeSchema(schema, obj);
  const layoutArm = isActionLayoutArm(idPath);

  // A sub-row's `visibleWhen` reads THIS composite's value as `data`, as a
  // repeater row's reads its row (objectstack#41535: an agent's older
  // `writeBack.field` row is drawn only on an agent that holds it). The gate
  // is the top level's ({@link rowGate}): a row holding a value is never
  // hidden.
  const rows = specs.map((spec) => {
    const subSchema = pickSubSchema(valueSchema, 'composite', spec.field);
    const gate = rowGate(readVisibility(spec), obj, hostScope, obj[spec.field], subSchema);
    if (gate === 'hidden') return null;
    return (
      <FieldRow
        key={spec.field}
        name={spec.field}
        idPath={idPath}
        schema={subSchema}
        value={obj[spec.field]}
        required={Boolean(spec.required)}
        formIssues={issues?.filter((i) => issuePathHead(i.path) === spec.field)}
        readOnly={readOnly || spec.readonly}
        fieldSpec={spec}
        widgetContext={widgetContext}
        formData={obj}
        inactiveRetained={gate === 'retained'}
        onChange={(v) => {
          // An emptied list whose schema has a default goes back to it, as an
          // emptied number box does (a connector's retried status codes).
          const byDefault = Array.isArray(v) && v.length === 0 && !spec.required && Array.isArray(subSchema.default) && subSchema.default.length > 0;
          onChange(actionLayoutAtRest(idPath, compositeWith(obj, spec.field, byDefault ? undefined : v, valueSchema, specs)));
        }}
      />
    );
  });

  // Progressive disclosure (Airtable parity): summary line + gear → popover.
  if (fieldSpec?.disclosure === 'popover') {
    const summary = summariseComposite(obj, specs);
    return (
      <div
        className="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-muted/20 px-3 py-1.5"
        role="group"
        aria-labelledby={ariaLabelledBy}
      >
        <span className="text-sm text-muted-foreground truncate" title={summary}>
          {summary || (
            <span className="italic opacity-70">{t('engine.form.notConfigured', locale)}</span>
          )}
        </span>
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" className="h-7 w-7 p-0 shrink-0" aria-label={t('engine.form.configure', locale)} data-testid={`composite-popover-${fieldSpec.field}`}>
              <Settings2 className="h-4 w-4" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 space-y-3">
            {rows}
          </PopoverContent>
        </Popover>
      </div>
    );
  }

  return (
    <div className="rounded-md border border-border/50 bg-muted/20 p-3 space-y-3" role="group" aria-labelledby={ariaLabelledBy}>
      {layoutArm && (
        <ActionLayoutArmNotice arm={obj} locale={locale} readOnly={readOnly} onReset={() => onChange(undefined)} />
      )}
      {rows}
    </div>
  );
}

function RepeaterField({
  value,
  fields,
  schema,
  readOnly,
  widgetContext,
  widget,
  ariaLabelledBy,
  idPath,
  itemUnion,
  fieldsDeclared,
  onChange,
}: {
  value: unknown;
  fields: Array<string | FormFieldSpec>;
  schema: JsonSchema;
  readOnly?: boolean;
  widgetContext?: WidgetContext;
  widget?: string;
  /**
   * The host label's id — this face is `labelling: 'group'` (objectui#5039).
   * Both layouts own only auxiliary buttons (collapse, add, remove) plus rows
   * that label themselves, so the name belongs on the list, not on a control.
   */
  ariaLabelledBy?: string;
  /**
   * This repeater's own path. Each ROW appends its index to it, so two rows —
   * and two repeaters carrying the same sub-field names — cannot build the same
   * id (objectui#5062).
   */
  idPath?: string;
  /**
   * The item schema as declared, its union unresolved
   * ({@link repeaterItemUnion}). When it is a union each row resolves its own
   * member ({@link repeaterRowSchema}); `schema.items` is only the first row's.
   */
  itemUnion?: JsonSchema;
  /** `fields` was enumerated by the form, not derived from the item schema. */
  fieldsDeclared?: boolean;
  onChange: (v: unknown) => void;
}) {
  const locale = useMetadataLocale();
  // The host shell's predicate scope, for each row's `visibleWhen` (above every
  // early return below, so the hook order is stable).
  const hostScope = usePredicateScope();
  const rows = Array.isArray(value) ? (value as Array<Record<string, unknown>>) : [];
  const specs = fields.map(normaliseField);
  const [openIdx, setOpenIdx] = React.useState<number | null>(null);
  const unionRows = Boolean(itemUnion && unionMembers(itemUnion));
  // The key that picks a union row's member (`type` on a navigation entry).
  const disc = unionRows ? unionDiscriminator(itemUnion) : undefined;

  /**
   * What ONE row renders (objectstack#41504): its own item schema — the union
   * member its own value selects, never the first row's — the sub-fields that
   * member declares, and each sub-field's `visibleWhen` evaluated against THIS
   * row's values. A derived sub-field takes its requirement from the row's
   * schema (a required key with no `default`). A sub-field the form enumerated
   * keeps its own `required` / `helpText`; on a union row, one that declares no
   * `required` takes its member's. Neither draws a schema description
   * as help ({@link NoSchemaHelpContext}): that is the spec's developer prose,
   * not author-facing help.
   */
  const rowView = (row: Record<string, unknown> | undefined) => {
    const rowItems = (unionRows ? repeaterRowSchema(itemUnion, row) : (schema.items as JsonSchema | undefined)) ?? {};
    const rowParent = { ...schema, items: rowItems } as JsonSchema;
    const rowProps = (rowItems.properties ?? {}) as Record<string, JsonSchema>;
    const rowRequired = Array.isArray(rowItems.required) ? (rowItems.required as string[]) : [];
    const rowRequires = (f: string) => authorMustFill(rowRequired, rowProps, f);
    // A declared child of a UNION row that states no `required` of its own
    // takes this row's member's (objectstack#41737): members may disagree on a
    // key (a navigation separator's `id` is optional, every other member's is
    // required), so no single declared value is true of every row.
    const listed: FormFieldSpec[] = fieldsDeclared
      ? specs
          .filter((s) => !unionRows || s.field in rowProps)
          .map((s) => (unionRows && s.required === undefined && rowRequires(s.field) ? { ...s, required: true } : s))
      : derivePropertyNames(rowItems).map((f) => ({
          field: f,
          ...(rowRequires(f) ? { required: true } : {}),
          ...(isNameListColumn(rowProps[f] ?? {}, row?.[f]) ? { widget: 'string-tags' } : {}),
        }));
    // The discriminator decides every other input the row shows, so it is
    // drawn first rather than after the members' shared inputs.
    const own = disc
      ? [...listed.filter((s) => s.field === disc.key), ...listed.filter((s) => s.field !== disc.key)]
      : listed;
    const data = row ?? {};
    const shown = own.flatMap((s) => {
      const sub = pickSubSchema(rowParent, 'repeater', s.field);
      const gate = rowGate(
        fieldsDeclared ? readVisibility(s) : readVisibility(sub as { visibleWhen?: VisibilityPredicate }),
        data,
        hostScope,
        data[s.field],
        sub,
      );
      return gate === 'hidden' ? [] : [{ spec: s, sub, retained: gate === 'retained' }];
    });
    return { shown };
  };

  // Default to card layout (one fieldset per row). `widget: 'grid'` opts
  // into compact inline-table layout for short, atomic sub-fields.
  const useGrid = widget === 'grid' || widget === 'table';

  /**
   * Ids for the grid/table layout, path-scoped exactly like the card layout's
   * rows (objectui#5062), so the same data cell has the same id under either
   * layout and two repeaters carrying the same column names cannot collide.
   *
   * `cellId` replaces the flat `rep-{row}-{field}`, which was duplicated
   * verbatim by every other grid repeater in the form
   * (`DUPLICATES: ["rep-0-field"]`, measured).
   *
   * `columnHeaderId` names the `<th>` so the cells under it can point at it.
   * The `-col` suffix (rather than `FieldRow`'s `-label`) says what it is: one
   * header shared by a whole column, not one field's label — and it cannot be
   * confused with the label id of a row at the same path.
   */
  const cellId = (idx: number, field: string) => fieldHostId(joinIdPath(joinIdPath(idPath, idx), field));
  const columnHeaderId = (field: string) => `${fieldHostId(joinIdPath(idPath, field))}-col`;

  /**
   * Moving a union row to another member (its discriminator changed) keeps only
   * the keys the NEW member declares: the old member's own keys (a page entry's
   * `pageName` / `params`) are no longer drawn, so the row could not clear them,
   * and a closed member refuses them at save. Switching back does not restore
   * them.
   */
  const update = (i: number, patch: Record<string, unknown>) => {
    const next = rows.map((r, idx) => {
      if (idx !== i) return r;
      const merged = { ...r, ...patch };
      const kind = disc && disc.key in patch ? patch[disc.key] : undefined;
      // Only a value that names a member moves the row; anything else is merged.
      if (!disc || kind === r?.[disc.key] || !disc.values.includes(kind)) return merged;
      const member = repeaterRowSchema(itemUnion, { [disc.key]: kind });
      const declared = (member.properties ?? {}) as Record<string, unknown>;
      return Object.fromEntries(Object.entries(merged).filter(([k]) => k in declared));
    });
    onChange(next);
  };
  /**
   * What an edit of one card row writes. An optional name list the form declares
   * leaves the row when it empties, as an emptied text box does: a book group's
   * `pages: []` still replaces the group's name pattern, and lists nothing.
   */
  const written = (s: FormFieldSpec, sub: JsonSchema, v: unknown) =>
    fieldsDeclared && !s.required && Array.isArray(v) && v.length === 0 && isNameListColumn(sub, v) ? undefined : v;
  const remove = (i: number) => onChange(rows.filter((_, idx) => idx !== i));
  const add = () => {
    const blank: Record<string, unknown> = {};
    specs.forEach((s) => { blank[s.field] = undefined; });
    onChange([...rows, blank]);
    setOpenIdx(rows.length);
  };

  // objectui#10239 — the rows are SCALARS. `repeaterItemSchema` resolves a
  // union-typed repeater against its first row, so a `view.columns` stored as
  // `['name', 'status']` lands on the array-of-string arm, and `items` here is
  // `{ type: 'string' }`. The object-row layouts below would still hand every
  // row the form's declared sub-fields: the card summary indexed a string by
  // sub-field name (`'name'.link` is `String.prototype.link`), and editing a
  // sub-field spread the string into `{"0":"n","1":"a",…,"field":"title"}`,
  // which neither arm accepts. So each row is ONE control over the row value
  // itself, and Add appends a scalar, keeping the array one the arm accepts.
  //
  // Only when there IS a row: an empty value resolves to the first arm by
  // declaration order, which is no evidence the author wants scalars, and its
  // first Add keeps giving the object row it always gave.
  const itemSchema = (schema.items as JsonSchema | undefined) ?? {};
  const itemType = itemSchema.type as string | undefined;
  const scalarItems =
    itemType === 'string' || itemType === 'number' || itemType === 'integer' || itemType === 'boolean';
  if (scalarItems && rows.length > 0) {
    const values = rows as unknown[];
    // A cleared text row stays a string: `undefined` would serialise as `null`.
    const replace = (i: number, v: unknown) =>
      onChange(values.map((r, idx) => (idx === i ? (v === undefined && itemType === 'string' ? '' : v) : r)));
    const addScalar = () => onChange([...values, itemType === 'string' ? '' : undefined]);
    return (
      <div className="space-y-2" role="group" aria-labelledby={ariaLabelledBy}>
        {values.map((row, idx) => {
          const rowPath = joinIdPath(idPath, idx);
          const rowId = fieldHostId(rowPath);
          // The row's control is named "HOST LABEL #n": the host label by IDREF,
          // as every other row of this group face is, plus its own ordinal.
          const ordinalId = `${rowId}-ordinal`;
          const isScalar = row === null || typeof row !== 'object';
          return (
            <div key={idx} className="flex items-center gap-2">
              <span id={ordinalId} className="w-8 shrink-0 text-xs text-muted-foreground">
                #{idx + 1}
              </span>
              <div className="min-w-0 flex-1">
                <FieldControl
                  id={rowId}
                  ariaLabelledBy={ariaLabelledBy ? `${ariaLabelledBy} ${ordinalId}` : ordinalId}
                  idPath={rowPath}
                  // A stray non-scalar row in a scalar list is shown as the JSON
                  // it is, never coerced into the scalar control.
                  schema={isScalar ? itemSchema : {}}
                  value={row}
                  readOnly={readOnly}
                  widgetContext={widgetContext}
                  listElement
                  onChange={(v) => replace(idx, v)}
                />
              </div>
              {!readOnly && (
                <Button type="button" variant="ghost" size="sm" onClick={() => remove(idx)}
                  className="h-7 w-7 p-0" aria-label={t('engine.form.remove', locale)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          );
        })}
        {!readOnly && (
          <Button type="button" variant="outline" size="sm" onClick={addScalar}>
            <Plus className="h-3.5 w-3.5 me-1" /> {t('engine.form.addItem', locale)}
          </Button>
        )}
      </div>
    );
  }

  if (useGrid) {
    return (
      // A grid cell draws no help line of its own, but a cell whose value is an
      // object draws a nested form, and that form's rows follow the same rule
      // as a card row's ({@link NoSchemaHelpContext}).
      <NoSchemaHelpContext.Provider value>
      <div className="space-y-2" role="group" aria-labelledby={ariaLabelledBy}>
        <div className="overflow-x-auto rounded-md border border-border/50">
          <table className="w-full text-sm">
            <thead className="bg-muted/40">
              <tr>
                {/*
                  The column name is written ONCE, here, and every cell below
                  points at it by IDREF (objectui#5063). Before, the name existed
                  only as this header's visible text: no `label`, no `id` to
                  reference, no `scope` — so each cell control had `label[for]`,
                  `aria-label` and `aria-labelledby` all absent and read out as an
                  unnamed edit box. Per-cell `aria-label` was the rejected
                  alternative: it copies the column name into every row and drifts
                  the moment a column is renamed.
                */}
                {specs.map((s) => (
                  <th
                    key={s.field}
                    id={columnHeaderId(s.field)}
                    scope="col"
                    className="px-2 py-1.5 text-start text-xs font-medium"
                  >
                    {s.label || prettify(s.field)}
                    {/* Visual-only (objectui#10367): every cell below is NAMED
                        by this header through `aria-labelledby`, so a bare `*`
                        here was read as part of each cell's name. The cells
                        carry the requirement as `aria-required` instead. */}
                    {s.required && (
                      <span className="text-destructive ms-0.5" aria-hidden="true" data-required-marker="true">*</span>
                    )}
                  </th>
                ))}
                {/* Row actions: no name to publish, but still a column header. */}
                {!readOnly && <th scope="col" className="w-8" />}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr><td colSpan={specs.length + 1} className="px-2 py-3 text-center text-xs text-muted-foreground">
                  {t('engine.repeater.empty', locale)}
                </td></tr>
              )}
              {rows.map((row, idx) => {
                const cells = new Map(rowView(row).shown.map((c) => [c.spec.field, c]));
                return (
                <tr key={idx} className="border-t border-border/30 align-top">
                  {specs.map((col) => {
                    // A column this row's member does not declare, or whose
                    // `visibleWhen` is false for this row, is an empty cell.
                    const cell = cells.get(col.field);
                    if (!cell) return <td key={col.field} className="p-1.5" />;
                    const { sub } = cell;
                    const s = { ...col, required: col.required ?? cell.spec.required };
                    return (
                      <td key={s.field} className="p-1.5">
                        <FieldControl
                          id={cellId(idx, s.field)}
                          // This cell's only naming channel — there is no
                          // `<label>` in a grid row (objectui#5063).
                          ariaLabelledBy={columnHeaderId(s.field)}
                          // Mirrors the header's `*` exactly (objectui#10367).
                          required={Boolean(s.required)}
                          fieldName={s.field}
                          idPath={joinIdPath(joinIdPath(idPath, idx), s.field)}
                          schema={sub}
                          value={row?.[s.field]}
                          readOnly={readOnly || s.readonly}
                          // The SAME widget decision the card layout's
                          // `FieldRow` makes — detectors included, so a
                          // credential column is masked here too
                          // (objectui#9859).
                          widget={resolveFieldWidget({ name: s.field, schema: sub, fieldSpec: s, widgetContext })}
                          fieldSpec={s}
                          widgetContext={widgetContext}
                          formData={row}
                          onChange={(v) => update(idx, { [s.field]: v })}
                        />
                      </td>
                    );
                  })}
                  {!readOnly && (
                    <td className="p-1.5 text-end">
                      <Button type="button" variant="ghost" size="sm" onClick={() => remove(idx)}
                        className="h-7 w-7 p-0" aria-label={t('engine.form.remove', locale)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </td>
                  )}
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!readOnly && (
          <Button type="button" variant="outline" size="sm" onClick={add}>
            <Plus className="h-3.5 w-3.5 me-1" /> {t('engine.form.add', locale)}
          </Button>
        )}
      </div>
      </NoSchemaHelpContext.Provider>
    );
  }

  // Card layout — one collapsible fieldset per row.
  return (
    <div className="space-y-2" role="group" aria-labelledby={ariaLabelledBy}>
      {rows.length === 0 && (
        <div className="rounded-md border border-dashed border-border/50 px-3 py-4 text-center text-xs text-muted-foreground">
          {t('engine.list.empty', locale)}
        </div>
      )}
      {rows.map((row, idx) => {
        const isOpen = openIdx === idx;
        const { shown } = rowView(row);
        // The discriminator leads the row but names no entry, so the summary
        // skips it (a navigation row reads by its id, not by "page").
        const summary = shown
          .filter(({ spec }) => spec.field !== disc?.key)
          .map(({ spec }) => row?.[spec.field])
          .find((v) => v != null && v !== '');
        return (
          <div key={idx} className="rounded-md border border-border/50 bg-muted/10">
            <div className="flex items-center justify-between gap-2 px-2 py-1.5 border-b border-border/30">
              <button
                type="button"
                onClick={() => setOpenIdx(isOpen ? null : idx)}
                className="flex items-center gap-1.5 text-sm font-medium text-start flex-1 min-w-0"
              >
                {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5 rtl:rotate-180" />}
                <span className="truncate">#{idx + 1}{summary != null ? ` — ${String(summary)}` : ''}</span>
              </button>
              {!readOnly && (
                <Button type="button" variant="ghost" size="sm" onClick={() => remove(idx)}
                  className="h-7 w-7 p-0" aria-label={t('engine.form.remove', locale)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
            {isOpen && (
              <NoSchemaHelpContext.Provider value>
              <div className="p-3 space-y-3">
                {shown.map(({ spec: s, sub, retained }) => (
                  <FieldRow
                    key={s.field}
                    name={s.field}
                    idPath={joinIdPath(idPath, idx)}
                    schema={sub}
                    value={row?.[s.field]}
                    required={Boolean(s.required)}
                    readOnly={readOnly || s.readonly}
                    fieldSpec={s}
                    widgetContext={widgetContext}
                    formData={row}
                    inactiveRetained={retained}
                    onChange={(v) => update(idx, { [s.field]: written(s, sub, v) })}
                  />
                ))}
              </div>
              </NoSchemaHelpContext.Provider>
            )}
          </div>
        );
      })}
      {!readOnly && (
        <Button type="button" variant="outline" size="sm" onClick={add}>
          <Plus className="h-3.5 w-3.5 me-1" /> {t('engine.form.addItem', locale)}
        </Button>
      )}
    </div>
  );
}

/* ----- RecordField — Record<string, item> editor -------------------------- */

/**
 * The `widget` a `type: 'record'` form row declares to get the KEY-ONLY face
 * of {@link RecordField} (objectstack#26835).
 *
 * The default face mirrors each entry's key into the entry (`keyField.field`,
 * `name` unless declared). That is right for a map of self-describing items
 * (an object's `fields`), and wrong for a map whose entries are closed objects
 * with no member that echoes the key: there the stamped key is an unknown key
 * the schema refuses. A hook's `refusals` catalogue is that shape — the key IS
 * the refusal code, and an entry is `{ message, status? }` and nothing else.
 *
 * The key-only face edits the same `Record<string, entry>`: add, rename and
 * remove keys, edit each entry's fields, reorder by drag — and never writes the
 * key into the value. A key is checked against the record's own served key
 * schema (`propertyNames.pattern`, which the server derives from the spec's key
 * schema), so the rule is the contract's and is never restated here;
 * `keyField.field` / `regex` / `immutable` are not read (there is no stamped
 * member, and a key is always renamable), while its `label` / `placeholder` /
 * `helpText` still name the key column.
 *
 * Opt-in is by declaration on the form row (`widget: 'key-only-record'`), so
 * any record field can take it and no metadata type is named here.
 */
export const KEY_ONLY_RECORD_WIDGET = 'key-only-record';

/**
 * The key rule a record's served schema declares, or `null` when it declares
 * none. Read for the key-only face only — see {@link KEY_ONLY_RECORD_WIDGET}.
 */
function servedRecordKeyPattern(schema: JsonSchema | undefined): RegExp | null {
  const pattern = (schema?.propertyNames as JsonSchema | undefined)?.pattern;
  return typeof pattern === 'string' ? new RegExp(pattern) : null;
}

/**
 * Editor for `type: 'record'` form fields. The value is a name-keyed map
 * (`Record<string, item>`) where insertion order is display order.
 *
 * Layout:
 *  - If `widget` matches a renderer in WIDGETS, delegate to it (e.g.
 *    `widget: 'airtable'` → AirtableTableWidget). The widget receives the
 *    Record value directly and is responsible for emitting a Record back.
 *  - Otherwise, fall back to an inline card list with a key column +
 *    per-row sub-fields, similar to RepeaterField's card layout.
 *
 * The key is mirrored into the item as a property (default name: 'name')
 * so downstream consumers can treat each item as self-describing — except
 * on the key-only face, which never writes it ({@link KEY_ONLY_RECORD_WIDGET}).
 *
 * See ADR-0007.
 */
function RecordField({
  value,
  fields,
  schema,
  offerUnset,
  readOnly,
  widgetContext,
  widget,
  keyField,
  formData,
  ariaLabelledBy,
  idPath,
  onChange,
}: {
  value: unknown;
  fields: Array<string | FormFieldSpec>;
  schema: JsonSchema;
  /**
   * The key is OPTIONAL (`FieldControl`'s `offerUnset`): removing its last
   * entry writes it ABSENT, through the form's clear convention
   * (`onChange(undefined)`), not as `{}`. An empty map and an absent one draw
   * the same empty list, yet a key may read them apart — a hook's
   * `refusals: {}` refuses every code its body throws while an absent one
   * leaves its throws as they were; an entry's `reasons: {}` refuses every
   * thrown reason while an absent one does not read it (objectstack#33657).
   * A required key keeps `{}`: it has no absent state.
   */
  offerUnset?: boolean;
  readOnly?: boolean;
  widgetContext?: WidgetContext;
  widget?: string;
  /**
   * The host label's id — this face is `labelling: 'group'` (objectui#5039).
   * Answered on the card list, and forwarded to a delegated widget so the
   * declaration holds in BOTH of this face's shapes.
   */
  ariaLabelledBy?: string;
  /**
   * This record field's own path. Each item appends its INDEX in display order
   * — never its author-typed key, which is runtime user input and may contain
   * whitespace an IDREF would tokenize (objectui#5062, `joinIdPath`).
   */
  idPath?: string;
  keyField?: {
    field?: string;
    label?: string;
    placeholder?: string;
    helpText?: string;
    regex?: string;
    immutable?: boolean;
  };
  formData?: Record<string, unknown>;
  onChange: (v: unknown) => void;
}) {
  const locale = useMetadataLocale();
  // The host shell's predicate scope (`ExpressionProvider` → `usePredicateScope`).
  // Hoisted here with `locale` so the hook order is stable across the early
  // returns below. `buildPredicateCtx` selects only the ADR-0068 identity roots
  // out of it and keeps `data` = the draft (objectui#6247).
  const hostScope = usePredicateScope();
  // State hoisted above every early return below (the widget delegation and the
  // specialized-editor branches) so hook order stays stable across renders.
  const [openKey, setOpenKey] = React.useState<string | null>(null);
  const [pendingKey, setPendingKey] = React.useState('');
  const [keyError, setKeyError] = React.useState<string | null>(null);
  const [dragKey, setDragKey] = React.useState<string | null>(null);
  const [dropTarget, setDropTarget] = React.useState<string | null>(null);
  // Key-only face: the key being renamed and its typed text. A rename moves the
  // entry only once the text is a valid key, so an invalid intermediate
  // spelling (`CLEAN_` on the way to `CLEAN_VERSION`) stays typeable.
  const [keyDraft, setKeyDraft] = React.useState<{ key: string; text: string } | null>(null);
  const [renameError, setRenameError] = React.useState<string | null>(null);
  // Delegate to a registered widget if the form spec asked for one
  // explicitly (e.g. `widget: 'airtable'`). The widget owns the entire UI.
  if (widget) {
    const Renderer = WIDGETS[widget as RegisteredWidgetKey] as WidgetRenderer | undefined;
    if (Renderer) {
      return (
        // The `id` channel is deliberately NOT handed down: a `record` field is
        // declared `labelling: 'group'`, so the host published its label's id and
        // dropped the `for` (objectui#5039). The IDREF is forwarded, because this
        // delegated widget IS what the record field renders — leaving it out is
        // what left this shape unnamed while objectui#4871 measured it and left
        // it alone.
        <Renderer
          ariaLabelledBy={ariaLabelledBy}
          schema={schema}
          value={value}
          onChange={onChange}
          readOnly={readOnly}
          context={widgetContext}
          fieldSpec={{ field: '', type: 'record', fields, widget } as any}
          formData={formData}
        />
      );
    }
  }

  // Inline fallback — card list with a key column + sub-fields.
  const keyOnly = widget === KEY_ONLY_RECORD_WIDGET;
  // The member the key is mirrored into; none on the key-only face.
  const keyProp = keyOnly ? undefined : keyField?.field ?? 'name';
  const keyLabel = keyField?.label ?? (keyProp ? prettify(keyProp) : t('engine.form.key', locale));
  const keyRegex = keyOnly
    ? servedRecordKeyPattern(schema)
    : keyField?.regex ? new RegExp(keyField.regex) : null;
  const keyImmutable = !keyOnly && keyField?.immutable !== false; // default true
  const record =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, Record<string, unknown>>)
      : {};
  const entries = Object.entries(record);
  const specs = fields.map(normaliseField).filter((s) => s.field !== keyProp);

  const emit = (next: Record<string, Record<string, unknown>>) =>
    onChange(offerUnset && Object.keys(next).length === 0 ? undefined : next);

  const updateItem = (key: string, patch: Record<string, unknown>) => {
    const next: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of entries) {
      next[k] = k === key ? { ...v, ...patch } : v;
    }
    emit(next);
  };
  const removeItem = (key: string) => {
    const next: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of entries) {
      if (k !== key) next[k] = v;
    }
    emit(next);
  };
  const renameItem = (oldKey: string, newKey: string): boolean => {
    if (newKey === oldKey) return true;
    const setError = keyOnly ? setRenameError : setKeyError;
    if (keyOnly && !newKey) {
      setError(t('engine.form.keyRequired', locale));
      return false;
    }
    if (record[newKey]) {
      setError(tFormat('engine.form.keyExists', locale, { key: newKey }));
      return false;
    }
    if (keyRegex && !keyRegex.test(newKey)) {
      setError(tFormat('engine.form.keyPattern', locale, { pattern: String(keyRegex) }));
      return false;
    }
    const next: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of entries) {
      if (k === oldKey) {
        next[newKey] = keyProp ? { ...v, [keyProp]: newKey } : v;
      } else {
        next[k] = v;
      }
    }
    setError(null);
    emit(next);
    return true;
  };
  // Key-only face: hold the typed text, move the entry once it is a valid key.
  const editKey = (key: string, text: string) => {
    const trimmed = text.trim();
    if (renameItem(key, trimmed)) {
      setKeyDraft(null);
      if (trimmed !== key && openKey === key) setOpenKey(trimmed);
    } else {
      setKeyDraft({ key, text });
    }
  };
  const addItem = () => {
    const trimmed = pendingKey.trim();
    if (!trimmed) {
      setKeyError(t('engine.form.keyRequired', locale));
      return;
    }
    if (record[trimmed]) {
      setKeyError(tFormat('engine.form.keyExists', locale, { key: trimmed }));
      return;
    }
    if (keyRegex && !keyRegex.test(trimmed)) {
      setKeyError(tFormat('engine.form.keyPattern', locale, { pattern: String(keyRegex) }));
      return;
    }
    const blank: Record<string, unknown> = {};
    if (keyProp) {
      blank[keyProp] = trimmed;
      specs.forEach((s) => { blank[s.field] = undefined; });
    }
    emit({ ...record, [trimmed]: blank });
    setPendingKey('');
    setKeyError(null);
    setOpenKey(trimmed);
  };

  // Drag-to-reorder. We rebuild the Record with the new key order, since
  // insertion order = display order for `type: 'record'`. (dragKey/dropTarget
  // state is declared at the top of the component with the other hooks.)
  const reorder = (sourceKey: string, targetKey: string) => {
    if (sourceKey === targetKey) return;
    const keys = entries.map(([k]) => k);
    const from = keys.indexOf(sourceKey);
    const to = keys.indexOf(targetKey);
    if (from < 0 || to < 0) return;
    keys.splice(from, 1);
    keys.splice(to, 0, sourceKey);
    const next: Record<string, Record<string, unknown>> = {};
    for (const k of keys) next[k] = record[k];
    emit(next);
  };

  return (
    <div className="space-y-2" role="group" aria-labelledby={ariaLabelledBy}>
      {entries.length === 0 && (
        <div className="rounded-md border border-dashed border-border/50 px-3 py-4 text-center text-xs text-muted-foreground">
          {t('engine.list.empty', locale)}
        </div>
      )}
      {entries.map(([key, row], idx) => {
        const isOpen = openKey === key;
        const summary = specs
          .map((s) => row?.[s.field])
          .find((v) => v != null && v !== '');
        const isDropTarget = dropTarget === key && dragKey && dragKey !== key;
        return (
          <div
            key={key}
            className={`rounded-md border bg-muted/10 ${isDropTarget ? 'border-primary border-2' : 'border-border/50'}`}
            onDragOver={(e) => {
              if (!dragKey || readOnly) return;
              e.preventDefault();
              if (dropTarget !== key) setDropTarget(key);
            }}
            onDragLeave={() => {
              if (dropTarget === key) setDropTarget(null);
            }}
            onDrop={(e) => {
              if (!dragKey || readOnly) return;
              e.preventDefault();
              reorder(dragKey, key);
              setDragKey(null);
              setDropTarget(null);
            }}
          >
            <div className="flex items-center justify-between gap-2 px-2 py-1.5 border-b border-border/30">
              {!readOnly && (
                <span
                  draggable
                  onDragStart={(e) => {
                    setDragKey(key);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', key);
                  }}
                  onDragEnd={() => { setDragKey(null); setDropTarget(null); }}
                  className="cursor-grab active:cursor-grabbing text-muted-foreground hover:text-foreground"
                  aria-label={t('engine.form.dragToReorder', locale)}
                  title={t('engine.form.dragToReorder', locale)}
                >
                  <GripVertical className="h-3.5 w-3.5" />
                </span>
              )}
              <button
                type="button"
                onClick={() => setOpenKey(isOpen ? null : key)}
                className="flex items-center gap-1.5 text-sm font-medium text-start flex-1 min-w-0"
              >
                {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5 rtl:rotate-180" />}
                <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-muted/60">{key}</span>
                {summary != null && <span className="truncate text-muted-foreground">— {String(summary)}</span>}
              </button>
              {!readOnly && (
                <Button type="button" variant="ghost" size="sm" onClick={() => removeItem(key)}
                  className="h-7 w-7 p-0" aria-label={t('engine.form.remove', locale)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
            {isOpen && (
              <div className="p-3 space-y-3">
                {keyProp ? (
                  <FieldRow
                    name={keyProp}
                    idPath={joinIdPath(idPath, idx)}
                    schema={{ type: 'string' }}
                    value={key}
                    required
                    readOnly={readOnly || keyImmutable}
                    fieldSpec={{ field: keyProp, type: 'text', label: keyLabel, helpText: keyField?.helpText }}
                    widgetContext={widgetContext}
                    formData={row}
                    onChange={(v) => renameItem(key, String(v ?? '').trim())}
                  />
                ) : (
                  // The key-only face's key row: `key` is the row's name only —
                  // it is never a member of the entry, so it never reaches `row`.
                  <FieldRow
                    name="key"
                    idPath={joinIdPath(idPath, idx)}
                    schema={{ type: 'string' }}
                    value={keyDraft?.key === key ? keyDraft.text : key}
                    required
                    issues={keyDraft?.key === key && renameError ? [renameError] : undefined}
                    readOnly={readOnly}
                    fieldSpec={{ field: 'key', type: 'text', label: keyLabel, helpText: keyField?.helpText }}
                    widgetContext={widgetContext}
                    formData={row}
                    onChange={(v) => editKey(key, String(v ?? ''))}
                  />
                )}
                {specs.map((s) => {
                  const sub = pickSubSchema(schema, 'record', s.field);
                  const gate = rowGate(readVisibility(s), row, hostScope, row?.[s.field], sub);
                  if (gate === 'hidden') return null;
                  return (
                    <FieldRow
                      key={s.field}
                      name={s.field}
                      idPath={joinIdPath(idPath, idx)}
                      schema={sub}
                      value={row?.[s.field]}
                      required={Boolean(s.required)}
                      readOnly={readOnly || s.readonly}
                      fieldSpec={s}
                      widgetContext={widgetContext}
                      formData={row}
                      inactiveRetained={gate === 'retained'}
                      onChange={(v) => updateItem(key, { [s.field]: v })}
                    />
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
      {!readOnly && (
        <div className="flex items-center gap-2">
          <Input
            value={pendingKey}
            onChange={(e) => { setPendingKey(e.target.value); if (keyError) setKeyError(null); }}
            placeholder={keyField?.placeholder ?? keyLabel}
            className="h-8 text-xs font-mono max-w-[220px]"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addItem(); } }}
          />
          <Button type="button" variant="outline" size="sm" onClick={addItem}>
            <Plus className="h-3.5 w-3.5 me-1" /> {t('engine.form.add', locale)}
          </Button>
          {keyError && <span className="text-xs text-destructive">{keyError}</span>}
        </div>
      )}
    </div>
  );
}


/* ----- raw JSON fallback -------------------------------------------------- */

function RawJsonEditor({
  id,
  ariaLabelledBy,
  required,
  value,
  onChange,
  readOnly,
  small,
}: {
  /**
   * The host field id, when this editor is a field's control. It goes on the
   * `<textarea>` — the one labelable element this face renders, in every branch
   * and both states — which is why the face is declared `labelling: 'control'`
   * rather than wrapped in a named group (objectui#5039). Absent when
   * `SchemaForm` renders this as the whole-form fallback, where there is no host
   * label to associate.
   */
  id?: string;
  /**
   * An IDREF that names the `<textarea>` when the host has no `<label for>` to
   * give it — a grid/table repeater cell, named by its column header
   * (objectui#5063).
   */
  ariaLabelledBy?: string;
  /** The host's required flag, announced as `aria-required` (objectui#10367). */
  required?: boolean;
  value: unknown;
  onChange: (v: any) => void;
  readOnly?: boolean;
  small?: boolean;
}) {
  const locale = useMetadataLocale();
  const [text, setText] = React.useState<string>(() =>
    safeStringify(value),
  );
  const [error, setError] = React.useState<string | null>(null);

  // Re-sync when external value changes (e.g. Reset Overlay).
  React.useEffect(() => {
    setText(safeStringify(value));
    setError(null);
  }, [JSON.stringify(value)]); // intentional: stringify-deep-equal

  return (
    <div className="space-y-1">
      <Textarea
        id={id}
        aria-labelledby={ariaLabelledBy}
        aria-required={required ? true : undefined}
        rows={small ? 4 : 12}
        className="font-mono text-xs"
        value={text}
        readOnly={readOnly}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          if (!next.trim()) {
            setError(null);
            onChange(undefined);
            return;
          }
          try {
            const parsed = JSON.parse(next);
            setError(null);
            onChange(parsed);
          } catch (err: any) {
            setError(err?.message ?? t('engine.form.invalidJson', locale));
          }
        }}
      />
      {error && <div className="text-xs text-destructive">{error}</div>}
    </div>
  );
}

/**
 * Synthesize a minimal JSON Schema by introspecting a runtime value.
 *
 * Used as the fallback when the framework hasn't shipped a Zod schema
 * for a metadata type (e.g. `hook`, `trigger`, `validation`). The
 * resulting schema lets `SchemaForm` render a real labelled form
 * (respecting `readOnly`) instead of bailing out to a raw JSON dump.
 *
 * Types are guessed conservatively from the value: scalars become
 * `string` / `number` / `boolean`; arrays of strings become string
 * tags; arrays of objects become master-detail tables; objects become
 * nested JSON regions. Anything indeterminate falls back to `string`
 * so the field still renders.
 */
function inferSchemaFromValue(value: Record<string, unknown>): JsonSchema {
  const properties: Record<string, JsonSchema> = {};
  for (const [k, v] of Object.entries(value)) {
    if (k.startsWith('_')) continue;
    if (v === null || v === undefined) {
      properties[k] = { type: 'string' };
    } else if (typeof v === 'string') {
      properties[k] = v.length > 80 || v.includes('\n')
        ? { type: 'string', format: 'multiline' }
        : { type: 'string' };
    } else if (typeof v === 'number') {
      properties[k] = { type: Number.isInteger(v) ? 'integer' : 'number' };
    } else if (typeof v === 'boolean') {
      properties[k] = { type: 'boolean' };
    } else if (Array.isArray(v)) {
      if (v.length > 0 && typeof v[0] === 'string') {
        properties[k] = { type: 'array', items: { type: 'string' } };
      } else if (v.length > 0 && typeof v[0] === 'object' && v[0] !== null) {
        const sample = v[0] as Record<string, unknown>;
        const itemProps: Record<string, JsonSchema> = {};
        for (const key of Object.keys(sample)) {
          itemProps[key] = { type: 'string' };
        }
        properties[k] = {
          type: 'array',
          items: { type: 'object', properties: itemProps },
        };
      } else {
        properties[k] = { type: 'array', items: { type: 'string' } };
      }
    } else if (typeof v === 'object') {
      properties[k] = { type: 'object', additionalProperties: true };
    } else {
      properties[k] = { type: 'string' };
    }
  }
  return { type: 'object', properties, additionalProperties: true };
}

/* ----- helpers ------------------------------------------------------------ */

function safeStringify(v: unknown): string {
  if (v === undefined) return '';
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

function orderKeys(keys: string[], preferred: string[]): string[] {
  if (!preferred.length) return keys;
  const set = new Set(keys);
  const head = preferred.filter((k) => set.has(k));
  const tail = keys.filter((k) => !preferred.includes(k));
  return [...head, ...tail];
}

/**
 * The keys a FLAT form body renders a row for, in order: ordered, not hidden,
 * and not hidden by its predicate under the draft ({@link rowGate}: a key that
 * holds a value stays). One function for the body that renders the rows
 * and for a nested-form host row that must know which of its issues those rows
 * will draw (objectstack#35499), so the two can never disagree.
 */
function flatFormRowKeys(
  props: Record<string, JsonSchema>,
  hiddenFields: readonly string[],
  fieldOrder: string[],
  predicateData: Record<string, unknown>,
  hostScope: ReturnType<typeof usePredicateScope>,
): string[] {
  return orderKeys(Object.keys(props), fieldOrder)
    .filter((k) => !hiddenFields.includes(k))
    .filter(
      (k) =>
        rowGate(readVisibility(props[k] as { visibleWhen?: VisibilityPredicate }), predicateData, hostScope, predicateData[k], props[k]) !==
        'hidden',
    );
}

/**
 * The sub-fields a composite face renders a row for: the spec's declared
 * `fields`, else every property of its schema. One function for the face that
 * renders the sub-rows and for the host row that hands them their issues
 * (objectstack#35499), so the two can never disagree.
 */
function compositeSubFields(
  fieldSpec: FormFieldSpec | undefined,
  schema: JsonSchema | undefined,
): Array<string | FormFieldSpec> {
  return fieldSpec?.fields?.length ? fieldSpec.fields : derivePropertyNames(schema);
}

/**
 * Whether a composite face draws its sub-rows' issues on those sub-rows: it
 * does when the sub-rows are mounted inline, and not behind a popover, which
 * mounts them only while open (objectstack#35499).
 */
function compositeDescends(face: FieldFace, fieldSpec: FormFieldSpec | undefined): boolean {
  return face.kind === 'composite' && fieldSpec?.disclosure !== 'popover';
}

/**
 * Derive a fields[] list for `composite` / `repeater` from a JSON schema.
 * Used when the form author hasn't explicitly enumerated sub-fields.
 */
function derivePropertyNames(schema: JsonSchema | undefined): string[] {
  const props = (schema?.properties ?? {}) as Record<string, unknown>;
  return Object.keys(props);
}
