// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The two inputs of the AI tool form that a composite row could not draw
 * (objectstack#40519, ADR-0109 M2): `binding`, the action or flow a tool record
 * runs, and `parameters`, the JSON Schema of what the model supplies.
 *
 * Both rows used to be `type: 'composite'` with no declared sub-fields, and the
 * served schema gives a composite nothing to derive them from (`binding` is a
 * discriminated union, `parameters` a record), so each rendered as an empty
 * box. A tool record is refused without a binding (ADR-0109 amendment A4), so
 * Studio could not create one at all.
 *
 * ## What each widget writes
 *
 * - `tool-binding` writes a whole binding or nothing: `{ type: 'action',
 *   objectName?, name, input? }` or `{ type: 'flow', name, input? }`. Until a
 *   target is picked the value stays `undefined`, so the form's required-row
 *   hold refuses the save; no placeholder reference is ever written. The
 *   targets offered are the actions and flows of the package the editor is
 *   scoped to (`?package=`), the package a binding must name (A8), and, for
 *   a record in an app's customization pair, those of every package the pair
 *   customizes: the base app and its member packages (A9). The reach is the
 *   binding gate's, asked of the same relation (`bindingReachOf`).
 * - `binding.input` maps each target input to exactly one of the three sources
 *   the schema accepts: a scalar constant, `{ param: NAME }` naming one of the
 *   record's own parameters, or `{ context: 'current_user' }`.
 * - `tool-parameters` edits `parameters` as `{ type: 'object', properties,
 *   required? }`, one row per property (type, description, required). Keys of a
 *   property it draws no control for (`enum`, `items`, …) are kept as written.
 *
 * Nothing here judges the record: the save door parses it with `ToolSchema`,
 * which refuses a `{ param }` naming an undeclared parameter, and the widgets
 * only flag such a value so the author sees it before saving.
 */

import * as React from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Input,
  Button,
  Switch,
} from '@object-ui/components';
import {
  customizationBasePackageId,
  isCustomizationPackage,
  stripReadDecorations,
} from '@objectstack/spec/browser-safe';
import { AlertTriangle, Plus, Trash2 } from 'lucide-react';
import { useMetadataLocale, t, tFormat } from './i18n.js';
import type { SupportedLocale } from './i18n.js';
import { isLoading, usePickerLoad, type LoadState } from './loadState.js';
import { useMetadataClient } from './useMetadata.js';
import type { MetadataClient } from '@object-ui/data-objectstack';
import { fetchListedPackageManifests, type ListedPackageManifest } from '../studio-design/packages-io.js';
import type { WidgetProps } from './widgets.js';

/** The props the widget registry hands every widget; a type-only import, so no module cycle. */
export type ToolFieldProps = WidgetProps;

/* -------------------------------------------------------------------------- */
/* binding.input values                                                       */
/* -------------------------------------------------------------------------- */

/** The source kinds an input value is drawn as: the schema's three, the constant split by scalar type. */
export type InputSourceKind = 'param' | 'current_user' | 'text' | 'number' | 'boolean' | 'null';

export const INPUT_SOURCE_KINDS: readonly InputSourceKind[] = ['param', 'current_user', 'text', 'number', 'boolean', 'null'];

/** Which source kind a stored `binding.input` value is. */
export function inputSourceKindOf(value: unknown): InputSourceKind {
  if (value === null) return 'null';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'object' && !Array.isArray(value)) {
    if ('param' in (value as object)) return 'param';
    if ('context' in (value as object)) return 'current_user';
  }
  return 'text';
}

/**
 * The value a source kind starts at when the author switches to it. A param
 * starts at the first declared parameter; with none declared it starts empty,
 * `{ param: '' }`, which the save door refuses (a parameter name is non-empty),
 * so the author is told to declare one rather than a guess being saved.
 */
export function inputValueForKind(kind: InputSourceKind, declaredParams: readonly string[], previous: unknown): unknown {
  switch (kind) {
    case 'param':
      return { param: declaredParams[0] ?? '' };
    case 'current_user':
      return { context: 'current_user' };
    case 'number':
      return typeof previous === 'number' ? previous : 0;
    case 'boolean':
      return typeof previous === 'boolean' ? previous : true;
    case 'null':
      return null;
    case 'text':
    default:
      return typeof previous === 'string' ? previous : '';
  }
}

/** The parameter names `parameters.properties` declares, in authored order. */
export function declaredParameterNames(parameters: unknown): string[] {
  const properties = isPlainObject(parameters) ? parameters.properties : undefined;
  return isPlainObject(properties) ? Object.keys(properties) : [];
}

/* -------------------------------------------------------------------------- */
/* binding targets                                                            */
/* -------------------------------------------------------------------------- */

/** One action or flow a binding may name, read off the package's registry list. */
export interface BindingTarget {
  type: 'action' | 'flow';
  name: string;
  /** Actions only: the object the action belongs to; absent for a top-level action. */
  objectName?: string;
  label?: string;
  /** The target's declared input names, offered as `binding.input` keys. */
  inputs: string[];
  /**
   * The package that declares the target, set when it is not the record's own:
   * the base app or one of its member packages, offered to a record in the
   * app's customization pair (A9).
   */
  fromPackage?: string;
}

/** The key a target is selected by: the binding's identity, `type`, `objectName` and `name`. */
export function bindingTargetKey(target: { type: string; objectName?: string; name: string }): string {
  return `${target.type}:${target.objectName ?? ''}:${target.name}`;
}

/** The action targets of a registry `action` list. Rows without a usable name are skipped. */
export function actionTargetsOf(rows: unknown[]): BindingTarget[] {
  const out: BindingTarget[] = [];
  for (const raw of rows) {
    const body = ownBody(raw);
    if (typeof body.name !== 'string' || !body.name) continue;
    const objectName = typeof body.objectName === 'string' && body.objectName ? body.objectName : undefined;
    const inputs = Array.isArray(body.params)
      ? body.params
          .map((p) => (isPlainObject(p) ? (typeof p.name === 'string' && p.name ? p.name : typeof p.field === 'string' ? p.field : '') : ''))
          .filter((n): n is string => !!n)
      : [];
    out.push({ type: 'action', name: body.name, ...(objectName ? { objectName } : {}), ...(typeof body.label === 'string' ? { label: body.label } : {}), inputs });
  }
  return out.sort((a, b) => (a.objectName ?? '').localeCompare(b.objectName ?? '') || a.name.localeCompare(b.name));
}

/** The flow targets of a registry `flow` list, with each flow's input variables. */
export function flowTargetsOf(rows: unknown[]): BindingTarget[] {
  const out: BindingTarget[] = [];
  for (const raw of rows) {
    const body = ownBody(raw);
    if (typeof body.name !== 'string' || !body.name) continue;
    const inputs = Array.isArray(body.variables)
      ? body.variables
          .filter((v) => isPlainObject(v) && v.isInput === true && typeof v.name === 'string' && !!v.name)
          .map((v) => (v as { name: string }).name)
      : [];
    out.push({ type: 'flow', name: body.name, ...(typeof body.label === 'string' ? { label: body.label } : {}), inputs });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** The binding a picked target writes, keeping the input map already authored. */
export function bindingFor(target: Pick<BindingTarget, 'type' | 'name' | 'objectName'>, input: unknown): Record<string, unknown> {
  const keptInput = isPlainObject(input) && Object.keys(input).length > 0 ? { input } : {};
  return target.type === 'action'
    ? { type: 'action', ...(target.objectName ? { objectName: target.objectName } : {}), name: target.name, ...keptInput }
    : { type: 'flow', name: target.name, ...keptInput };
}

/** The binding with `input` replaced; an empty map removes the key. */
export function bindingWithInput(binding: Record<string, unknown>, input: Record<string, unknown>): Record<string, unknown> {
  const { input: _old, ...rest } = binding;
  return Object.keys(input).length > 0 ? { ...rest, input } : rest;
}

/**
 * The package the editor is scoped to (`?package=`), read when the catalog is
 * asked for. `all` is the list's "every package" scope, not a package, so it
 * scopes nothing — the same fold `ResourceEditPage`'s writes apply.
 */
function editorPackageScope(): string | undefined {
  try {
    const p = new URLSearchParams(window.location.search).get('package');
    return p && p !== 'all' ? p : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The pair relation the reach asks, `isPairOf` of `@objectstack/metadata-core`:
 * the function the tool-record door (`@objectstack/runtime`) and the publish
 * rule (`validateAiToolRecords`, `@objectstack/lint`) call, so the picker and
 * the gate cannot answer "is this package in reach" differently. ⛔ Never a
 * second spelling of the relation here (a `.custom` suffix slice was one: it
 * missed every member package of the base app, ADR-0146 D3 merge question 11).
 */
export type PairRelation = Pick<typeof import('@objectstack/metadata-core'), 'isPairOf'>;

/**
 * The manifest scopes of a platform package (G-g): the door's
 * `READ_ONLY_PACKAGE_SCOPES` and the publish rule's `PLATFORM_PACKAGE_SCOPES`,
 * the same two values `parsePackages` reads to hide a kernel package.
 */
const PLATFORM_PACKAGE_SCOPES: readonly string[] = ['system', 'cloud'];

/**
 * The packages whose actions and flows a tool record of `packageId` may bind,
 * the record's own first: the reach the binding gate decides (ADR-0109
 * amendment A9 and G-g), asked of the installed manifests `GET
 * /api/v1/packages` lists (the registry the door reads).
 *
 * - A package the list cannot read, or a platform package (scope `system` /
 *   `cloud`), reaches nothing: the door opens nothing of its records.
 * - Any other package reaches itself.
 * - A record in a customization pair also reaches every listed package the
 *   pair customizes ({@link PairRelation}): for an app's pair, the app and its
 *   member packages; for a member's legacy per-package pair, that member. The
 *   base package comes first, then the rest by id. A platform package is never
 *   one of them.
 */
export function bindingReachOf(
  packageId: string,
  listed: ReadonlyMap<string, Pick<ListedPackageManifest, 'manifest'>>,
  relation: PairRelation,
): string[] {
  const installed = (id: string) => listed.get(id)?.manifest;
  const platformOrUnknown = (id: string): boolean => {
    const manifest = installed(id);
    return manifest === undefined || (typeof manifest.scope === 'string' && PLATFORM_PACKAGE_SCOPES.includes(manifest.scope));
  };
  if (platformOrUnknown(packageId)) return [];
  if (!isCustomizationPackage(packageId)) return [packageId];
  const base = customizationBasePackageId(packageId);
  const customized = [...listed.keys()]
    .filter((id) => id !== packageId && !platformOrUnknown(id) && relation.isPairOf(packageId, id, installed))
    .sort((a, b) => (a === base ? -1 : b === base ? 1 : a.localeCompare(b)));
  return [packageId, ...customized];
}

/** What {@link loadBindingTargets} reads besides the catalog; the defaults are the server's list and the gate's module. */
export interface BindingReachDeps {
  fetchManifests?: () => Promise<ReadonlyMap<string, Pick<ListedPackageManifest, 'manifest'>>>;
  loadRelation?: () => Promise<PairRelation>;
}

/**
 * The targets the picker offers. Scoped to a package (`?package=`), they are
 * the actions and flows of every package in {@link bindingReachOf}; a package
 * list that cannot be read fails the load, so the picker shows the failure
 * instead of a reach it could not work out. With no package scope, every
 * listed action and flow, as the catalog serves them.
 *
 * The relation's module is imported when a scoped picker loads, the way
 * `objectPickerClosure` imports the linter.
 */
export async function loadBindingTargets(
  client: Pick<MetadataClient, 'list'>,
  packageId: string | undefined,
  deps: BindingReachDeps = {},
): Promise<{ actions: BindingTarget[]; flows: BindingTarget[] }> {
  let holders: (string | undefined)[] = [undefined];
  if (packageId) {
    const fetchManifests = deps.fetchManifests ?? fetchListedPackageManifests;
    const loadRelation = deps.loadRelation ?? (() => import('@objectstack/metadata-core'));
    const [listed, relation] = await Promise.all([fetchManifests(), loadRelation()]);
    holders = bindingReachOf(packageId, listed, relation);
  }
  const lists = await Promise.all(
    holders.map(async (holder) => {
      const scope = holder ? { packageId: holder } : {};
      const [actions, flows] = await Promise.all([client.list('action', scope), client.list('flow', scope)]);
      const from = holder && holder !== packageId ? { fromPackage: holder } : {};
      return {
        actions: actionTargetsOf(actions ?? []).map((tg) => ({ ...tg, ...from })),
        flows: flowTargetsOf(flows ?? []).map((tg) => ({ ...tg, ...from })),
      };
    }),
  );
  return { actions: mergeTargets(lists.map((l) => l.actions)), flows: mergeTargets(lists.map((l) => l.flows)) };
}

/** The targets of every package, the first package's entry winning a shared key (the record's own over the base app's). */
function mergeTargets(lists: BindingTarget[][]): BindingTarget[] {
  const byKey = new Map<string, BindingTarget>();
  for (const list of lists) for (const tg of list) if (!byKey.has(bindingTargetKey(tg))) byKey.set(bindingTargetKey(tg), tg);
  return [...byKey.values()];
}

/* -------------------------------------------------------------------------- */
/* tool-binding                                                               */
/* -------------------------------------------------------------------------- */

const NO_TARGETS: { actions: BindingTarget[]; flows: BindingTarget[] } = { actions: [], flows: [] };

export function ToolBindingWidget({ ariaLabelledBy, value, onChange, readOnly, formData }: ToolFieldProps) {
  const locale = useMetadataLocale();
  const binding = isPlainObject(value) ? value : undefined;
  const storedType = binding?.type === 'action' || binding?.type === 'flow' ? binding.type : undefined;
  // The kind picked before any target is: local, because nothing is written until a target is.
  const [pickedType, setPickedType] = React.useState<'action' | 'flow'>(storedType ?? 'action');
  const type = storedType ?? pickedType;

  // The client is read through a ref when the load runs (ui/AGENTS.md #10):
  // the catalog is asked for once per mount.
  const client = useMetadataClient();
  const clientRef = React.useRef(client);
  React.useLayoutEffect(() => {
    clientRef.current = client;
  }, [client]);
  const load = React.useMemo(() => () => loadBindingTargets(clientRef.current, editorPackageScope()), []);
  const state: LoadState<{ actions: BindingTarget[]; flows: BindingTarget[] }> = usePickerLoad(load);
  const catalog = state.status === 'loaded' ? state.data : NO_TARGETS;
  const targets = type === 'action' ? catalog.actions : catalog.flows;

  const storedName = typeof binding?.name === 'string' && binding.name ? binding.name : undefined;
  const storedObject = typeof binding?.objectName === 'string' && binding.objectName ? binding.objectName : undefined;
  const storedKey = storedType && storedName ? bindingTargetKey({ type: storedType, objectName: storedObject, name: storedName }) : undefined;
  const storedTarget = targets.find((tg) => bindingTargetKey(tg) === storedKey);
  // A stored target the package does not declare stays on screen, flagged, so it is never silently re-picked.
  const undeclaredStored = storedKey !== undefined && state.status === 'loaded' && !storedTarget;

  const declaredParams = declaredParameterNames(formData?.parameters);
  const input = isPlainObject(binding?.input) ? binding.input : {};

  const targetLabel = (tg: Pick<BindingTarget, 'type' | 'objectName' | 'name' | 'label' | 'fromPackage'>) => {
    const id = tg.type === 'action' && tg.objectName ? `${tg.objectName}.${tg.name}` : tg.name;
    const scope = tg.type === 'action' && !tg.objectName ? ` ${t('engine.form.toolBinding.topLevel', locale)}` : '';
    const from = tg.fromPackage ? ` ${tFormat('engine.form.toolBinding.fromBase', locale, { pkg: tg.fromPackage })}` : '';
    return `${tg.label ? `${tg.label} (${id})` : id}${scope}${from}`;
  };

  return (
    <div role="group" aria-labelledby={ariaLabelledBy} className="@container space-y-3" data-testid="tool-binding">
      <div className="grid gap-2 @md:grid-cols-[10rem_minmax(0,1fr)]">
        <Select
          value={type}
          onValueChange={(next) => {
            if (next === type) return;
            setPickedType(next as 'action' | 'flow');
            // Another kind names another target: the old reference is dropped, never carried over.
            onChange(undefined);
          }}
          disabled={readOnly}
        >
          <SelectTrigger aria-label={t('engine.form.toolBinding.kind', locale)} data-testid="tool-binding-kind">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="action">{t('engine.form.toolBinding.kindAction', locale)}</SelectItem>
            <SelectItem value="flow">{t('engine.form.toolBinding.kindFlow', locale)}</SelectItem>
          </SelectContent>
        </Select>
        {state.status === 'error' ? (
          <CatalogFailure message={state.message} locale={locale} />
        ) : (
          <Select
            value={storedKey ?? ''}
            onValueChange={(key) => {
              const picked = targets.find((tg) => bindingTargetKey(tg) === key);
              if (picked) onChange(bindingFor(picked, binding?.input));
            }}
            disabled={readOnly || isLoading(state)}
          >
            <SelectTrigger
              aria-label={t(type === 'action' ? 'engine.form.toolBinding.pickAction' : 'engine.form.toolBinding.pickFlow', locale)}
              data-testid="tool-binding-target"
              className="min-w-0 [&>span]:truncate"
            >
              <SelectValue
                placeholder={
                  isLoading(state)
                    ? t('engine.form.loadingOptions', locale)
                    : t(type === 'action' ? 'engine.form.toolBinding.pickAction' : 'engine.form.toolBinding.pickFlow', locale)
                }
              />
            </SelectTrigger>
            <SelectContent>
              {undeclaredStored && storedName && (
                <SelectItem value={storedKey!}>
                  {tFormat('engine.form.flaggedValue', locale, {
                    value: targetLabel({ type, objectName: storedObject, name: storedName }),
                    flag: t('engine.form.toolBinding.notInPackage', locale),
                  })}
                </SelectItem>
              )}
              {targets.map((tg) => (
                <SelectItem key={bindingTargetKey(tg)} value={bindingTargetKey(tg)}>
                  {targetLabel(tg)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      {state.status === 'loaded' && targets.length === 0 && (
        <p className="text-xs text-muted-foreground" data-testid="tool-binding-empty">
          {t(type === 'action' ? 'engine.form.toolBinding.noActions' : 'engine.form.toolBinding.noFlows', locale)}
        </p>
      )}
      {binding && storedName && (
        <BindingInputEditor
          input={input}
          suggestions={storedTarget?.inputs ?? []}
          declaredParams={declaredParams}
          readOnly={readOnly}
          locale={locale}
          onChange={(next) => onChange(bindingWithInput(binding, next))}
        />
      )}
    </div>
  );
}

function BindingInputEditor({
  input,
  suggestions,
  declaredParams,
  readOnly,
  locale,
  onChange,
}: {
  input: Record<string, unknown>;
  suggestions: string[];
  declaredParams: string[];
  readOnly?: boolean;
  locale: SupportedLocale;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const [newKey, setNewKey] = React.useState('');
  const listId = React.useId();
  const entries = Object.entries(input);
  const trimmed = newKey.trim();
  const canAdd = !!trimmed && !(trimmed in input);
  const add = () => {
    if (!canAdd) return;
    // An input named like a declared parameter is most likely that parameter.
    const start = declaredParams.includes(trimmed) ? { param: trimmed } : '';
    onChange({ ...input, [trimmed]: start });
    setNewKey('');
  };
  const offered = suggestions.filter((s) => !(s in input));

  return (
    <div className="space-y-2 rounded-md border border-border/60 p-3" data-testid="tool-binding-input">
      <div className="text-xs font-medium text-muted-foreground">{t('engine.form.toolBinding.inputTitle', locale)}</div>
      {entries.length === 0 && (
        <p className="text-xs text-muted-foreground">{t('engine.form.toolBinding.inputEmpty', locale)}</p>
      )}
      {entries.map(([key, v]) => (
        <InputMappingRow
          key={key}
          inputKey={key}
          value={v}
          declaredParams={declaredParams}
          readOnly={readOnly}
          locale={locale}
          onChange={(next) => onChange({ ...input, [key]: next })}
          onRemove={() => {
            const { [key]: _gone, ...rest } = input;
            onChange(rest);
          }}
        />
      ))}
      {!readOnly && (
        <div className="flex gap-2">
          <Input
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add();
              }
            }}
            list={offered.length ? listId : undefined}
            placeholder={t('engine.form.toolBinding.inputKeyPlaceholder', locale)}
            aria-label={t('engine.form.toolBinding.inputKeyPlaceholder', locale)}
            className="h-8 font-mono text-xs"
            data-testid="tool-binding-input-new-key"
          />
          {offered.length > 0 && (
            <datalist id={listId}>
              {offered.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          )}
          <Button type="button" variant="outline" size="sm" className="h-8" onClick={add} disabled={!canAdd} data-testid="tool-binding-input-add">
            <Plus className="mr-1 h-3.5 w-3.5" />
            {t('engine.form.toolBinding.inputAdd', locale)}
          </Button>
        </div>
      )}
    </div>
  );
}

function InputMappingRow({
  inputKey,
  value,
  declaredParams,
  readOnly,
  locale,
  onChange,
  onRemove,
}: {
  inputKey: string;
  value: unknown;
  declaredParams: string[];
  readOnly?: boolean;
  locale: SupportedLocale;
  onChange: (next: unknown) => void;
  onRemove: () => void;
}) {
  const kind = inputSourceKindOf(value);
  const param = kind === 'param' ? String((value as { param?: unknown }).param ?? '') : '';
  const paramUndeclared = kind === 'param' && !declaredParams.includes(param);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 @xl:grid-cols-[minmax(6rem,10rem)_10rem_minmax(0,1fr)_auto]" data-testid={`tool-binding-input-row-${inputKey}`}>
      <code className="col-start-1 row-start-1 truncate pt-1.5 font-mono text-xs @xl:col-auto @xl:row-auto @xl:col-span-1" title={inputKey}>
        {inputKey}
      </code>
      <Select value={kind} onValueChange={(k) => onChange(inputValueForKind(k as InputSourceKind, declaredParams, value))} disabled={readOnly}>
        <SelectTrigger
          className="col-span-2 h-8 text-xs @xl:col-span-1"
          aria-label={tFormat('engine.form.toolBinding.sourceOf', locale, { input: inputKey })}
          data-testid={`tool-binding-input-kind-${inputKey}`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {INPUT_SOURCE_KINDS.map((k) => (
            <SelectItem key={k} value={k}>
              {t(`engine.form.toolBinding.source.${k}`, locale)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="col-span-2 min-w-0 @xl:col-span-1">
        {kind === 'param' &&
          (declaredParams.length === 0 && !param ? (
            <p className="pt-1.5 text-xs text-amber-700 dark:text-amber-300">{t('engine.form.toolBinding.noParams', locale)}</p>
          ) : (
            <Select value={param || undefined} onValueChange={(p) => onChange({ param: p })} disabled={readOnly}>
              <SelectTrigger
                className="h-8 font-mono text-xs"
                aria-label={tFormat('engine.form.toolBinding.valueOf', locale, { input: inputKey })}
                data-testid={`tool-binding-input-param-${inputKey}`}
              >
                <SelectValue placeholder={t('engine.form.toolBinding.pickParam', locale)} />
              </SelectTrigger>
              <SelectContent>
                {paramUndeclared && param && (
                  <SelectItem value={param}>
                    {tFormat('engine.form.flaggedValue', locale, { value: param, flag: t('engine.form.toolBinding.paramUndeclared', locale) })}
                  </SelectItem>
                )}
                {declaredParams.map((p) => (
                  <SelectItem key={p} value={p}>
                    {p}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ))}
        {kind === 'text' && (
          <Input
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => onChange(e.target.value)}
            disabled={readOnly}
            className="h-8 text-xs"
            aria-label={tFormat('engine.form.toolBinding.valueOf', locale, { input: inputKey })}
            data-testid={`tool-binding-input-text-${inputKey}`}
          />
        )}
        {kind === 'number' && (
          <Input
            type="number"
            defaultValue={typeof value === 'number' ? String(value) : ''}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (e.target.value.trim() !== '' && Number.isFinite(n)) onChange(n);
            }}
            disabled={readOnly}
            className="h-8 text-xs"
            aria-label={tFormat('engine.form.toolBinding.valueOf', locale, { input: inputKey })}
            data-testid={`tool-binding-input-number-${inputKey}`}
          />
        )}
        {kind === 'boolean' && (
          <Select value={value === false ? 'false' : 'true'} onValueChange={(b) => onChange(b === 'true')} disabled={readOnly}>
            <SelectTrigger className="h-8 text-xs" aria-label={tFormat('engine.form.toolBinding.valueOf', locale, { input: inputKey })}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="true">{t('engine.form.toolBinding.true', locale)}</SelectItem>
              <SelectItem value="false">{t('engine.form.toolBinding.false', locale)}</SelectItem>
            </SelectContent>
          </Select>
        )}
        {(kind === 'current_user' || kind === 'null') && (
          <p className="pt-1.5 text-xs text-muted-foreground">
            {t(kind === 'current_user' ? 'engine.form.toolBinding.currentUserHint' : 'engine.form.toolBinding.nullHint', locale)}
          </p>
        )}
      </div>
      {!readOnly && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="col-start-2 row-start-1 h-8 w-8 p-0 @xl:col-auto @xl:row-auto @xl:col-span-1"
          onClick={onRemove}
          aria-label={tFormat('engine.form.toolBinding.removeInput', locale, { input: inputKey })}
          data-testid={`tool-binding-input-remove-${inputKey}`}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      )}
    </div>
  );
}

function CatalogFailure({ message, locale }: { message: string; locale: SupportedLocale }) {
  return (
    <div data-testid="tool-binding-load-failed" role="status" className="rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
      <div className="flex items-center gap-1.5 font-medium">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        {t('engine.form.optionsLoadFailedTitle', locale)}
      </div>
      <p className="mt-1">{t('engine.form.optionsLoadFailedDesc', locale)}</p>
      {message ? <p className="mt-1 break-words font-mono text-[10px]">{message}</p> : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* tool-parameters                                                            */
/* -------------------------------------------------------------------------- */

/** The JSON Schema types a parameter row offers. */
export const PARAMETER_TYPES = ['string', 'number', 'integer', 'boolean', 'array', 'object'] as const;

/** `parameters` with one property added as `{ type: 'string' }`; an absent value starts the object schema. */
export function parametersWithAdded(parameters: unknown, name: string): Record<string, unknown> {
  const base = isPlainObject(parameters) ? parameters : {};
  const properties = isPlainObject(base.properties) ? base.properties : {};
  return { ...base, type: 'object', properties: { ...properties, [name]: { type: 'string' } } };
}

/** `parameters` with one property's keys patched; keys the rows draw no control for are kept. */
export function parametersWithPatched(parameters: Record<string, unknown>, name: string, patch: Record<string, unknown>): Record<string, unknown> {
  const properties = isPlainObject(parameters.properties) ? parameters.properties : {};
  const current = isPlainObject(properties[name]) ? properties[name] : {};
  const next: Record<string, unknown> = { ...current, ...patch };
  for (const [k, v] of Object.entries(patch)) if (v === undefined || v === '') delete next[k];
  return { ...parameters, properties: { ...properties, [name]: next } };
}

/** `parameters` with `name` in or out of `required`; an empty list removes the key. */
export function parametersWithRequired(parameters: Record<string, unknown>, name: string, on: boolean): Record<string, unknown> {
  const current = Array.isArray(parameters.required) ? (parameters.required as unknown[]).filter((r): r is string => typeof r === 'string') : [];
  const required = on ? (current.includes(name) ? current : [...current, name]) : current.filter((r) => r !== name);
  const { required: _old, ...rest } = parameters;
  return required.length > 0 ? { ...rest, required } : rest;
}

/** `parameters` with one property removed, from `required` too. */
export function parametersWithRemoved(parameters: Record<string, unknown>, name: string): Record<string, unknown> {
  const properties = isPlainObject(parameters.properties) ? parameters.properties : {};
  const { [name]: _gone, ...rest } = properties;
  return parametersWithRequired({ ...parameters, properties: rest }, name, false);
}

export function ToolParametersWidget({ ariaLabelledBy, value, onChange, readOnly }: ToolFieldProps) {
  const locale = useMetadataLocale();
  const [newName, setNewName] = React.useState('');
  const parameters = isPlainObject(value) ? value : undefined;
  const properties = isPlainObject(parameters?.properties) ? parameters.properties : {};
  const required = new Set(Array.isArray(parameters?.required) ? (parameters.required as unknown[]).filter((r): r is string => typeof r === 'string') : []);
  const names = Object.keys(properties);
  const trimmed = newName.trim();
  const canAdd = !!trimmed && !(trimmed in properties);
  const add = () => {
    if (!canAdd) return;
    onChange(parametersWithAdded(parameters, trimmed));
    setNewName('');
  };

  return (
    <div role="group" aria-labelledby={ariaLabelledBy} className="@container space-y-2" data-testid="tool-parameters">
      {names.length === 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-testid="tool-parameters-empty">
          <span>{t(parameters ? 'engine.form.toolParameters.none' : 'engine.form.toolParameters.unset', locale)}</span>
          {!parameters && !readOnly && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={() => onChange({ type: 'object', properties: {} })}
              data-testid="tool-parameters-take-none"
            >
              {t('engine.form.toolParameters.takeNone', locale)}
            </Button>
          )}
        </div>
      )}
      {names.map((name) => {
        const prop = isPlainObject(properties[name]) ? properties[name] : {};
        const propType = typeof prop.type === 'string' ? prop.type : '';
        return (
          <div key={name} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 @xl:grid-cols-[minmax(6rem,10rem)_8rem_minmax(0,1fr)_auto_auto]" data-testid={`tool-parameter-row-${name}`}>
            <code className="col-start-1 row-start-1 truncate font-mono text-xs @xl:col-auto @xl:row-auto @xl:col-span-1" title={name}>
              {name}
            </code>
            <Select
              value={propType || undefined}
              onValueChange={(next) => onChange(parametersWithPatched(parameters!, name, { type: next }))}
              disabled={readOnly}
            >
              <SelectTrigger className="col-start-1 row-start-2 h-8 text-xs @xl:col-auto @xl:row-auto @xl:col-span-1" aria-label={tFormat('engine.form.toolParameters.typeOf', locale, { name })} data-testid={`tool-parameter-type-${name}`}>
                <SelectValue placeholder={t('engine.form.toolParameters.type', locale)} />
              </SelectTrigger>
              <SelectContent>
                {propType && !(PARAMETER_TYPES as readonly string[]).includes(propType) && <SelectItem value={propType}>{propType}</SelectItem>}
                {PARAMETER_TYPES.map((pt) => (
                  <SelectItem key={pt} value={pt}>
                    {t(`engine.form.toolParameters.types.${pt}`, locale)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              value={typeof prop.description === 'string' ? prop.description : ''}
              onChange={(e) => onChange(parametersWithPatched(parameters!, name, { description: e.target.value }))}
              disabled={readOnly}
              placeholder={t('engine.form.toolParameters.description', locale)}
              aria-label={tFormat('engine.form.toolParameters.descriptionOf', locale, { name })}
              className="col-span-2 h-8 text-xs @xl:col-span-1"
              data-testid={`tool-parameter-description-${name}`}
            />
            <label className="col-start-2 row-start-2 flex items-center gap-1.5 text-xs text-muted-foreground @xl:col-auto @xl:row-auto @xl:col-span-1">
              <Switch
                checked={required.has(name)}
                onCheckedChange={(on) => onChange(parametersWithRequired(parameters!, name, on))}
                disabled={readOnly}
                aria-label={tFormat('engine.form.toolParameters.requiredOf', locale, { name })}
                data-testid={`tool-parameter-required-${name}`}
              />
              {t('engine.form.toolParameters.required', locale)}
            </label>
            {!readOnly ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="col-start-2 row-start-1 h-8 w-8 p-0 @xl:col-auto @xl:row-auto @xl:col-span-1"
                onClick={() => onChange(parametersWithRemoved(parameters!, name))}
                aria-label={tFormat('engine.form.toolParameters.remove', locale, { name })}
                data-testid={`tool-parameter-remove-${name}`}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            ) : (
              <span />
            )}
          </div>
        );
      })}
      {!readOnly && (
        <div className="flex gap-2">
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add();
              }
            }}
            placeholder={t('engine.form.toolParameters.newName', locale)}
            aria-label={t('engine.form.toolParameters.newName', locale)}
            className="h-8 font-mono text-xs"
            data-testid="tool-parameters-new-name"
          />
          <Button type="button" variant="outline" size="sm" className="h-8" onClick={add} disabled={!canAdd} data-testid="tool-parameters-add">
            <Plus className="mr-1 h-3.5 w-3.5" />
            {t('engine.form.toolParameters.add', locale)}
          </Button>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** A list row's own keys: read decorations and `_`-prefixed bookkeeping removed. */
function ownBody(raw: unknown): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries((stripReadDecorations(raw) ?? {}) as Record<string, unknown>)) {
    if (!key.startsWith('_')) body[key] = value;
  }
  return body;
}
