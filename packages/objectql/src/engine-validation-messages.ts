// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25522 cut 1] The validation-message localisation helpers of `ObjectQL` —
 * `validationMessageContext` (the locale and translate hooks a rejected write
 * is reported through, #3957), `negotiatedMessageLocale` (the locale the
 * bridged i18n service can actually answer in, #15757) and
 * `objectDisplayLabel` (an object's display name in the caller's locale,
 * #7307) — moved out of `engine.ts` whole.
 *
 * A MOVE, not a redesign. Each function below is the body of the `ObjectQL`
 * method of the same name as it stood, re-indented one level and otherwise
 * unedited: the same negotiation (`readerLocale`, #47514), the same
 * translation-bundle → declared label → API name ladder, the same two
 * `catch` blocks that keep a misbehaving i18n service from turning a write
 * into a 500.
 *
 * [#34030] Since moved off `t()` for LABELS: a field, option or object label
 * a refusal names is resolved by `translateObject` over the bundle and the
 * `ResolveOptions` the metadata route serves it with
 * (`ValidationMessageContext.labelTranslation`, built by `labelTranslationOf`
 * below), so a request in the declared `sourceLocale` reads the authored
 * label. `translate` stays the channel for MESSAGES.
 *
 * ## How the moved bodies reach the class
 *
 * The shape #23050 set for `rest-server.ts` (its `data-action-routes.ts`
 * header carries the full reasoning), applied per method. The class keeps
 * every method — the published `.d.ts` lists each one's name, docblock and
 * position — and each body is one literal of exactly the
 * {@link ValidationMessageHost} members that method reads, plus a `.call`;
 * `objectDisplayLabel` reads no member, takes no host and is called directly.
 * A method is handed over as a closure that calls it on the engine at call
 * time, so a test double or spy set on the instance is still the one the body
 * reaches: `validationMessageContext` reaches `negotiatedMessageLocale`
 * through the engine, exactly as before.
 *
 * The one field the bodies read, `i18nService`, goes as a GETTER, so each read
 * happens when the body makes it — including the read inside the `translate`
 * closure, which runs after `validationMessageContext` has returned and sees
 * whatever service `setI18nService` has installed by then, as it did.
 * `setI18nService` itself stays in the class: it is the field's setter.
 * `registry` (ADR-0029 D9.2a, the packaged rule lookup) goes as a getter too.
 *
 * This module imports the engine only as a TYPE, so there is no module cycle
 * at run time, and nothing re-exports it, so the published surface does not
 * move.
 *
 * [#30053 codemod] A PRIVATE method's docblock has since moved here,
 * onto its function (`--hand-docs`, split by #30415),
 * and the class keeps none for it; a public or protected method's docblock
 * stays on the class, the contract, and its function keeps the placeholder.
 */

import type { ObjectQL } from './engine.js';
import {
  translatedLabels,
  type ValidationLabelTranslation,
  type ValidationMessageContext,
} from './validation/record-validator.js';
import { readerLocale, readerText, readerTranslation } from '@objectstack/types';

/**
 * The `ObjectQL` members the functions below read — every one of them, and no
 * other; each function's `this` is the `Pick` of the members IT reads. Each is
 * typed AS the class member (an indexed access on the class), so a change to a
 * member's signature on the class is a change here too, and naming a member
 * the class does not have is a compile error. See the module header for which
 * member is a getter.
 */
export interface ValidationMessageHost {
  readonly i18nService: ObjectQL['i18nService'];
  readonly registry: ObjectQL['registry'];
  negotiatedMessageLocale: ObjectQL['negotiatedMessageLocale'];
}

/**
 * The body of `ObjectQL#validationMessageContext`; the method's docblock there is its contract.
 *
 * [ADR-0029 D9.2a] It also carries `packagedRule` (`ValidationMessageContext`),
 * the lookup the rule evaluator judges a tenant's rewrite of a rule message by,
 * when the object has a packaged owner — see {@link packagedRuleLookup}.
 */
export function validationMessageContext(
  this: Pick<ValidationMessageHost, 'i18nService' | 'registry' | 'negotiatedMessageLocale'>,
  objectName: string,
  // Only `locale` is read — narrower than `ExecutionContext` so both the
  // resolved and the input-shaped envelope satisfy it.
  context?: { locale?: string },
): ValidationMessageContext & { objectName: string } {
  const packagedRule = packagedRuleLookup(this.registry, objectName);
  const locale = this.negotiatedMessageLocale(context?.locale);
  // [#34030] Built on the first label a refusal names, once per context; the
  // service is read then, through the getter, as `translate` reads it.
  // [#43800] The options are per object: a refusal may name a second one (the
  // child a delete is held by), which another package may own.
  let labels: { value: ReturnType<typeof labelTranslationOf> } | undefined;
  return {
    objectName,
    locale,
    translate: typeof this.i18nService?.t === 'function'
      ? (key, locale, params) => readerText(this.i18nService, key, locale, params)
      : undefined,
    labelTranslation: (named = objectName) => {
      labels ??= { value: labelTranslationOf(this.i18nService, this.registry, locale) };
      return labels.value?.(named);
    },
    ...(packagedRule !== undefined ? { packagedRule } : {}),
  };
}

/**
 * [#34030] What a refusal's metadata labels are translated with, for the
 * object a refusal names: the table and the options the metadata route
 * translates it with (`readerTranslation`, `@objectstack/types`), by the
 * package that owns the object (#43800), with its packaged base, so a label
 * the tenant changed is named as they wrote it (#45687). Built once per object.
 *
 * `undefined` — the declared labels stand — with no locale, or a service that
 * cannot hand its translations over (no `getLocales` / `getTranslations`). A
 * misbehaving service is the caller's to survive ({@link translatedLabels}).
 */
function labelTranslationOf(
  i18n: ValidationMessageHost['i18nService'],
  registry: ValidationMessageHost['registry'],
  locale: string | undefined,
): ((objectName: string) => ValidationLabelTranslation) | undefined {
  const reader = locale ? readerTranslation(i18n, locale) : undefined;
  if (reader === undefined) return undefined;
  const byObject = new Map<string, ValidationLabelTranslation>();
  return (objectName) => {
    let translation = byObject.get(objectName);
    if (translation === undefined) byObject.set(objectName, translation = reader.forObject(registry, objectName));
    return translation;
  };
}

/**
 * How deep {@link packagedRuleLookup} follows `conditional` branches — the
 * bound `/meta`'s `translateObjectValidations` walks to, so both readers judge
 * the same branches.
 */
const MAX_VALIDATION_DEPTH = 10;

/**
 * [ADR-0029 D9.2a] The packaged (code-shipped) rule of a name on `objectName`,
 * for the rule evaluator's divergence test.
 *
 * The rules are the registry's packaged rule set (`getPackagedObjectBase`: the
 * packaged owner's declaration with its code extenders' rules appended, #27559),
 * the same body `/meta` hands `translateObject` as `packagedBase` through the
 * protocol's `getPackagedObjectBase`, so both readers compare a served message
 * against one packaged rule. Rules are keyed by `name`, each `conditional`
 * branch under its own name; the first rule of a name wins, as on `/meta`.
 *
 * `undefined` — nothing inferred, the catalog applies — when no packaged owner
 * is registered for the object, or the registry cannot answer (a partial
 * double; one that predates `getPackagedObjectBase` is read through
 * `getPackagedObjectOwner`, the owner alone). The index is built on the first
 * lookup, which a write that refuses nothing never makes.
 */
function packagedRuleLookup(
  registry: ValidationMessageHost['registry'] | undefined,
  objectName: string,
): ((ruleName: string) => unknown) | undefined {
  let definition: unknown;
  try {
    if (typeof registry?.getPackagedObjectBase === 'function') {
      definition = registry.getPackagedObjectBase(objectName);
    } else if (typeof registry?.getPackagedObjectOwner === 'function') {
      definition = registry.getPackagedObjectOwner(objectName)?.definition;
    } else {
      return undefined;
    }
  } catch {
    // A read over in-memory contributors must not turn a 400 into a 500.
    return undefined;
  }
  if (!definition || typeof definition !== 'object') return undefined;
  const validations = (definition as { validations?: unknown }).validations;
  let byName: Map<string, unknown> | undefined;
  return (ruleName) => {
    if (byName === undefined) {
      const index = new Map<string, unknown>();
      const visit = (raw: unknown, depth: number): void => {
        if (!raw || typeof raw !== 'object' || depth >= MAX_VALIDATION_DEPTH) return;
        const rule = raw as { type?: unknown; name?: unknown; then?: unknown; otherwise?: unknown };
        if (rule.type === 'conditional') {
          visit(rule.then, depth + 1);
          visit(rule.otherwise, depth + 1);
          return;
        }
        if (typeof rule.name === 'string' && rule.name.length > 0 && !index.has(rule.name)) index.set(rule.name, rule);
      };
      if (Array.isArray(validations)) for (const raw of validations) visit(raw, 0);
      byName = index;
    }
    return byName.get(ruleName);
  };
}

/**
 * The locale the bridged i18n service can actually ANSWER in, for the locale
 * the caller asked for (#15757).
 *
 * `ExecutionContext.locale` is the `Accept-Language` header's first tag
 * verbatim — `preferredLocaleFromHeader` reports what was ASKED FOR and
 * expands nothing, deliberately, because every one of its callers negotiates
 * differently. Handing that tag straight to `II18nService.t()` made this the
 * one consumer that never negotiated at all: a served adapter resolves a
 * locale EXACTLY and then falls to its declared fallback
 * (`FileI18nAdapter.t()` is `resolveFromLocale(key, locale)` then
 * `resolveFromLocale(key, fallbackLocale)`), so a bare `zh` missed a `zh-CN`
 * bundle and the caller read an English refusal — on the same response whose
 * dataset, view and object labels were Chinese, because those go through
 * `pickData` and `pickData` negotiates.
 *
 * ⛔ The rule is NOT re-implemented here: it is `readerLocale`
 * (`@objectstack/types`), the one every server-side reader and the metadata
 * route ask, over `resolveLocaleAmong`'s ladder. A second rule living here is
 * the defect, not the fix.
 *
 * [#47514] A related language is not the reader's own: `zh-Hant` in a project
 * that declares `zh-Hans` stays `zh-Hant`, so the platform's names are
 * Traditional, and `readerText` still finds an override the project wrote in
 * Simplified.
 *
 * Passes the requested tag through untouched whenever there is nothing to
 * negotiate against — no service, no `getLocales`, an empty or non-array
 * answer, a throwing one, or no match.
 */
export function negotiatedMessageLocale(
  this: Pick<ValidationMessageHost, 'i18nService'>,
  requested: string | undefined): string | undefined {
  return requested ? readerLocale(this.i18nService, requested) : requested;
}

/**
 * An OBJECT's display name in the caller's locale: translation bundle →
 * declared `label` → API name (#7307).
 *
 * The object-level twin of `resolveFieldLabel` (`record-validator.ts`), and
 * deliberately the same three-step ladder with the same last resort: the API
 * name is what a user must not be shown, so it is where the ladder ENDS, not
 * where it starts. It stays available to clients on the structured fields
 * (`object` / `dependentObject`) and on `developerMessage`. The bundle is read
 * by the metadata route's rule, as the field label is (`translatedLabels`,
 * #34030): a request in the declared `sourceLocale` reads the authored label.
 */
export function objectDisplayLabel(
  objectName: string,
  declaredLabel: unknown,
  ctx: Pick<ValidationMessageContext, 'locale' | 'labelTranslation'>,
): string {
  const declared = typeof declaredLabel === 'string' ? declaredLabel.trim() : '';
  let label: string | undefined = declared;
  if (ctx.locale) {
    // The label as declared, so the translator can tell the package's text from a tenant's.
    label = translatedLabels({ name: objectName, ...(declared.length > 0 ? { label: declaredLabel as string } : {}) }, ctx).label?.trim();
  }
  return typeof label === 'string' && label.length > 0 ? label : objectName;
}
