// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * useObjectFields — loads an Object's field catalog for the View column
 * configurator's "Available fields" pane.
 *
 * Reads `object.fields` (record OR array shape) via the shared
 * MetadataClient and normalizes it into a flat, ordered list the picker
 * can render. Hidden fields are kept (admins legitimately surface them)
 * but flagged so the picker can de-emphasize them.
 *
 * The hook is defensive: a missing object name, a 404, or a transport
 * error all resolve to an empty list with `error` set, so the configurator
 * can gracefully fall back to manual column entry.
 *
 * It reads the draft-overlaid object (`?preview=draft`, objectui#11895), so a
 * pending draft's fields are offered before the object's first publish and a
 * published object with no draft reads as it always did.
 */

import * as React from 'react';
import { useMetadataClient } from '../useMetadata.js';
import { t, useMetadataLocale } from '../i18n.js';
import { readFields } from './object-fields-io.js';

export interface ObjectFieldInfo {
  /** snake_case API name. */
  name: string;
  /** Human label (falls back to the name). */
  label: string;
  /** Raw field type id (e.g. 'text', 'lookup'). */
  type: string;
  hidden: boolean;
  /**
   * `true` when the served definition marks the field `system` — a column the
   * platform injects. Absent otherwise.
   *
   * Carried so a Studio field picker can tell the platform's own bookkeeping
   * columns (`system` AND `hidden` together: the `__search` companion,
   * `owning_business_unit_id`, `organization_id`) from an author's own hidden
   * field, with the one predicate the Data rail uses
   * (`isStudioHiddenSystemField`, objectui#11780). The list-view inspector's
   * field pickers and the flow reference picker's `object-field` suggestions
   * drop such a field (objectui#13152). It is the same served payload read
   * once more; this hook still returns every field, and a
   * caller that does not read the flag sees the list it always did.
   */
  system?: boolean;
  /**
   * The field's declared choices (`FieldSchema.options`, the spec's
   * `SelectOption` — `{ value, label }`), in declared order. Absent when the
   * field declares none.
   *
   * Carried for the list-view inspector's filter (objectstack#27515): the
   * runtime `FilterBuilder` it mounts draws an option picker for a picklist
   * column and stores the option's `value`, but only when the column it is
   * handed carries `options`. Without them the builder fell back to a plain
   * text box, an author typed the label they see (`New Request`), and the view
   * saved a filter no record matches (`new` is what is stored).
   */
  options?: Array<{ value: string; label: string }>;
  /**
   * `true` when the object declares the field `multiple: true` — a
   * multi-capable type (`select`, `lookup`, `user`, …) whose stored value is a
   * list. Absent otherwise.
   *
   * With the type it decides which filter operators a condition row offers
   * (`jsonColumnFilterOperators` in `@object-ui/components`) and which row of
   * the spec's 「is empty」 table the field takes (`expandEmptyOperator`). The
   * same served payload read once more; a caller that does not read the flag
   * sees the list it always did.
   */
  multiple?: boolean;
}

/**
 * The declared choices of a served field definition, in the spec's own
 * `SelectOption` shape and only in it — an entry that is not `{ value, label }`
 * with string members is not a choice the builder can offer.
 *
 * The one reading of a served field's choices: every host that builds a
 * filter-builder field list from a raw field definition (the generic editor's
 * `objectCatalogOf`, the runtime view panel's `mapObjectFields`) reads them
 * here, so the option picker is offered the same choices on every surface.
 */
export function declaredFieldOptions(def: Record<string, unknown>): Array<{ value: string; label: string }> | undefined {
  if (!Array.isArray(def.options)) return undefined;
  const options = (def.options as unknown[]).flatMap((o) => {
    if (!o || typeof o !== 'object') return [];
    const { value, label } = o as { value?: unknown; label?: unknown };
    return typeof value === 'string' && typeof label === 'string' ? [{ value, label }] : [];
  });
  return options.length > 0 ? options : undefined;
}

export interface UseObjectFieldsResult {
  fields: ObjectFieldInfo[];
  loading: boolean;
  error: string | null;
  /**
   * The served definitions the list was made from, by field name: what a
   * caller needs that {@link ObjectFieldInfo} does not carry (a lookup's
   * `reference`), without a second read of the object. Absent until
   * `objectName` itself has been read, and whenever the read answered nothing
   * or was not made (`override`).
   */
  definitions?: Record<string, unknown>;
}

export function useObjectFields(
  objectName: string | undefined,
  /**
   * Pre-resolved field catalog. When supplied the hook skips the network
   * fetch entirely and returns this list verbatim — used by hosts that
   * already hold the object definition (e.g. the runtime ViewConfigPanel,
   * which reads `objectDef.fields`) so the inspector has zero network
   * dependency.
   */
  override?: ObjectFieldInfo[],
): UseObjectFieldsResult {
  const client = useMetadataClient();
  // The designer locale the hook's own not-found sentence reads in
  // (objectui#10862). The fetch records THAT the object was not found, and the
  // row is read here, where the hook returns, so a language switch re-reads it
  // without a refetch. A transport error is the transport's message and
  // passes through as it came.
  const locale = useMetadataLocale();
  const [state, setState] = React.useState<{
    result: UseObjectFieldsResult;
    notFound: boolean;
    /** The object `result.definitions` belongs to: the list of a switched object stays up while the next one loads. */
    definitionsOf?: string;
  }>({
    result: {
      fields: [],
      loading: !override && !!objectName,
      error: null,
    },
    notFound: false,
  });

  React.useEffect(() => {
    // Override short-circuits the fetch: trust the caller-supplied catalog.
    if (override) {
      setState({ result: { fields: override, loading: false, error: null }, notFound: false });
      return;
    }
    if (!objectName) {
      setState({ result: { fields: [], loading: false, error: null }, notFound: false });
      return;
    }
    let cancelled = false;
    setState((s) => ({ result: { ...s.result, loading: true, error: null }, notFound: false }));
    // objectui#11895 — read the DRAFT-OVERLAID object (`?preview=draft`), the
    // read objectui#11783's object picker already makes for the list. Every
    // caller that reaches this fetch is an authoring surface (Studio and the
    // metadata-admin designers; the runtime `ViewConfigPanel` passes
    // `override` and stops above), and an author builds automations, views
    // and pages before the object's first publish. The published read answers
    // 404 for a draft-only object, so every field picker reading this hook
    // offered no fields for it — the flow entry-condition builder only
    // `previous`.
    //
    // One request answers both cases, so there is no second, published read:
    // the framework's `getMetaItem({ previewDrafts: true })` serves the
    // pending draft when there is one and falls back to the active object
    // otherwise (never `no_draft`), and a caller the server does not admit to
    // drafts is answered the published object as if it had not asked. A 404
    // here therefore means neither a draft nor a published object exists.
    //
    // Derived here rather than memoised: the effect keys on `client`
    // (AGENTS.md #10), and the derived client shares `client`'s transport, so
    // a read already in flight for the same URL is still shared
    // (objectui#11797).
    client
      .withPreviewDrafts(true)
      .get<Record<string, unknown>>('object', objectName)
      .then((obj) => {
        if (cancelled) return;
        if (!obj) {
          setState({ result: { fields: [], loading: false, error: null }, notFound: true });
          return;
        }
        const view = readFields((obj as any).fields);
        const fields: ObjectFieldInfo[] = view.entries.map((e) => {
          const options = declaredFieldOptions(e.def);
          return {
            name: e.name,
            label:
              typeof e.def.label === 'string' && e.def.label
                ? (e.def.label as string)
                : e.name,
            type: typeof e.def.type === 'string' ? (e.def.type as string) : 'text',
            hidden: e.def.hidden === true,
            ...(e.def.system === true ? { system: true } : {}),
            ...(e.def.multiple === true ? { multiple: true } : {}),
            ...(options ? { options } : {}),
          };
        });
        const definitions = Object.fromEntries(view.entries.map((e) => [e.name, e.def]));
        setState({
          result: { fields, loading: false, error: null, definitions },
          notFound: false,
          definitionsOf: objectName,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setState({
          result: {
            fields: [],
            loading: false,
            error: err?.message ?? String(err),
          },
          notFound: false,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [client, objectName, override]);

  if (state.notFound) return { ...state.result, error: t('engine.form.objectNotFound', locale) };
  return state.result.definitions && state.definitionsOf !== objectName
    ? { ...state.result, definitions: undefined }
    : state.result;
}
