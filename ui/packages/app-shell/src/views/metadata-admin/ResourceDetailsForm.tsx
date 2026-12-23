// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ResourceDetailsForm — the item page's Details form, drawn over the item's
 * BODY when its type keeps the authored keys one level down.
 *
 * A stored `view` is a ViewItem (ADR-0017): `{ name, object, viewKind, label,
 * config }`, with the list body under `config`. The type's served form names
 * the BODY's keys (`description`, `type`, `data`, `columns`, `filter`, …), while
 * the served schema, resolved against the stored item, is the envelope. Drawn
 * as one flat form, every body row named a key the envelope does not carry and
 * was dropped as "declared in form layout but missing from schema"
 * (objectstack#41761).
 *
 * With a {@link DetailsBodyBinding}, the form is drawn over a FACE of the item:
 * the body schema the served schema declares under the binding's key, plus the
 * envelope's own identity rows (`envelopeFields`). Reads and writes route by
 * key: an envelope row edits the envelope, every other row edits the body. The
 * body's own copy of an envelope key (a list `config.label`) is kept as stored.
 * Issues are routed the same way, so a `config.columns` verdict is drawn on the
 * Columns row and the host hears `config.columns` as drawn inline.
 *
 * A type with no binding, or an item that carries no body object, renders the
 * plain {@link SchemaForm} exactly as before.
 */

import * as React from 'react';
import {
  SchemaForm,
  inlineSchemaRefs,
  resolveUnionBranch,
  type SchemaFormIssue,
  type SchemaFormProps,
} from './SchemaForm.js';
import { issuePathHead, issuesUnderPrefix, useIssuePrefixRegister } from './issuePath.js';
import { writeViewBody } from './view-schema.js';

type JsonSchema = Record<string, any>;

/** Where a type keeps the body its Details form edits (registry `detailsBody`). */
export interface DetailsBodyBinding {
  /** The item key the body lives under — `config` on a ViewItem. */
  key: string;
  /** Envelope keys the Details form edits on the item itself, never in the body. */
  envelopeFields: readonly string[];
  /**
   * The body is a view's: the settings of each view type sit under a key of
   * their own, and a body write keeps the half-filled ones of a type the view
   * left out of it, by the rule the view inspector writes with
   * (`writeViewBody`). The two edit one draft, so they must share it.
   */
  viewBody?: true;
}

/** The face the Details form is drawn over: its schema and its value. */
export interface DetailsBodyFace {
  schema: JsonSchema;
  value: Record<string, unknown>;
  /** The envelope keys the face draws from the item (those its schema declares). */
  envelope: readonly string[];
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function requiredOf(schema: JsonSchema | undefined): string[] {
  return Array.isArray(schema?.required) ? (schema!.required as unknown[]).map(String) : [];
}

/**
 * The face of `item` its Details form is drawn over, or `undefined` when the
 * item carries no body object or the served schema declares no object schema
 * for it (the plain form is drawn then).
 */
export function detailsBodyFace(
  schema: JsonSchema | undefined,
  item: Record<string, unknown>,
  binding: DetailsBodyBinding,
): DetailsBodyFace | undefined {
  const body = item[binding.key];
  if (!isPlainObject(body)) return undefined;
  const root = inlineSchemaRefs(schema);
  if (!root) return undefined;
  const envelopeSchema = root.properties === undefined ? resolveUnionBranch(root, item) : root;
  const envelopeProps = envelopeSchema?.properties as Record<string, JsonSchema> | undefined;
  const bodyNode = envelopeProps?.[binding.key];
  if (!isPlainObject(bodyNode)) return undefined;
  const bodySchema = bodyNode.properties === undefined ? resolveUnionBranch(bodyNode, body) : bodyNode;
  const bodyProps = bodySchema?.properties as Record<string, JsonSchema> | undefined;
  if (!isPlainObject(bodyProps)) return undefined;

  const envelope = binding.envelopeFields.filter((k) => envelopeProps?.[k] !== undefined);
  const properties: Record<string, JsonSchema> = { ...bodyProps };
  for (const k of envelope) properties[k] = envelopeProps![k];
  const required = [
    ...requiredOf(bodySchema).filter((k) => !envelope.includes(k)),
    ...requiredOf(envelopeSchema).filter((k) => envelope.includes(k)),
  ];
  const value: Record<string, unknown> = { ...body };
  for (const k of envelope) {
    if (item[k] === undefined) delete value[k];
    else value[k] = item[k];
  }
  return {
    schema: { ...bodySchema, properties, required, anyOf: undefined, oneOf: undefined },
    value,
    envelope,
  };
}

/**
 * The item after the Details form changed its face to `next`: envelope rows
 * land on the item, every other row in the body, and the body keeps its own
 * copy of an envelope key as stored.
 */
export function writeDetailsBodyFace(
  item: Record<string, unknown>,
  binding: DetailsBodyBinding,
  envelope: readonly string[],
  next: Record<string, unknown>,
): Record<string, unknown> {
  const body = isPlainObject(item[binding.key]) ? (item[binding.key] as Record<string, unknown>) : {};
  const nextBody: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(next)) {
    if (envelope.includes(k) || v === undefined) continue;
    nextBody[k] = v;
  }
  const out: Record<string, unknown> = { ...item };
  for (const k of envelope) {
    if (k in body) nextBody[k] = body[k];
    if (next[k] === undefined) delete out[k];
    else out[k] = next[k];
  }
  out[binding.key] = binding.viewBody ? writeViewBody(body, nextBody) : nextBody;
  return out;
}

/** The item's issues as the face's rows read them: envelope rows by key, body rows with the key trimmed. */
export function detailsBodyIssues(
  issues: readonly SchemaFormIssue[],
  binding: DetailsBodyBinding,
  envelope: readonly string[],
): SchemaFormIssue[] {
  return [
    ...issues.filter((i) => envelope.includes(issuePathHead(i.path))),
    ...issuesUnderPrefix(issues, binding.key).filter((i) => !envelope.includes(issuePathHead(i.path))),
  ];
}

/** A face row's path on the item: an envelope row is its own key, a body row sits under the binding's key. */
export function detailsBodyItemPath(row: string, binding: DetailsBodyBinding, envelope: readonly string[]): string {
  return envelope.includes(row) ? row : `${binding.key}.${row}`;
}

/** Read a dotted path (`config.columns`) off an item; a key holding the whole path wins. */
export function readItemPath(item: Record<string, unknown>, path: string): unknown {
  if (path in item) return item[path];
  let at: unknown = item;
  for (const seg of path.split('.')) {
    if (!isPlainObject(at)) return undefined;
    at = at[seg];
  }
  return at;
}

export interface ResourceDetailsFormProps extends SchemaFormProps {
  /** The type's body binding; absent → the plain form. */
  body?: DetailsBodyBinding;
}

export function ResourceDetailsForm({ body, ...props }: ResourceDetailsFormProps) {
  const item = props.value ?? {};
  const face = body ? detailsBodyFace(props.schema, item, body) : undefined;
  if (!body || !face) return <SchemaForm {...props} />;
  return <BodyFaceForm {...props} body={body} face={face} item={item} />;
}

function BodyFaceForm({
  body,
  face,
  item,
  issues,
  onChange,
  onInlineIssueFieldsChange,
  onRequiredRowFieldsChange,
  ...rest
}: SchemaFormProps & { body: DetailsBodyBinding; face: DetailsBodyFace; item: Record<string, unknown> }) {
  const { envelope } = face;
  const faceIssues = detailsBodyIssues(issues ?? [], body, envelope);

  // The rows the face draws inline, registered under their item paths, so
  // the host's banner leaves exactly those issues out.
  const register = useIssuePrefixRegister(onInlineIssueFieldsChange);
  const [inlineRows, setInlineRows] = React.useState<ReadonlySet<string>>(() => new Set());
  const inlineKey = [...inlineRows].map((row) => detailsBodyItemPath(row, body, envelope)).join('\n');
  React.useEffect(() => {
    const offs = inlineKey ? inlineKey.split('\n').map((path) => register(path)) : [];
    return () => offs.forEach((off) => off());
  }, [inlineKey, register]);

  // The layout-required rows, as item paths. A body row the body schema
  // already requires or defaults is left out: the host judges the rest
  // against the item, where it cannot see the body schema.
  const reportRequired = (rows: ReadonlySet<string>) => {
    const bodyRequired = requiredOf(face.schema);
    const bodyProps = face.schema.properties as Record<string, JsonSchema>;
    const out = new Set<string>();
    for (const row of rows) {
      if (envelope.includes(row)) out.add(row);
      else if (!bodyRequired.includes(row) && bodyProps[row]?.default === undefined) out.add(`${body.key}.${row}`);
    }
    onRequiredRowFieldsChange?.(out);
  };

  return (
    <SchemaForm
      {...rest}
      schema={face.schema}
      value={face.value}
      issues={faceIssues}
      onChange={(next) => onChange(writeDetailsBodyFace(item, body, envelope, next))}
      onInlineIssueFieldsChange={setInlineRows}
      onRequiredRowFieldsChange={onRequiredRowFieldsChange ? reportRequired : undefined}
    />
  );
}
