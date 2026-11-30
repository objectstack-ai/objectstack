// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#37909, ruling P3, parameters 5–6] What a validation rule message's
 * `{{ }}` holes may show on one write, and what they format with —
 * `ValidationMessageContext.rendering`, which `rule-message-render.ts` reads.
 *
 * Computed once per write, beside the message context it rides
 * (`ObjectQL#validationMessageContext`), on the insert, update and dry-run
 * (`validate()`) paths, and only for an object whose rule messages — a nested
 * `conditional` branch's included — or whose translations of them carry a
 * `{{`: every other write asks the security service nothing more than it did.
 *
 * ## The showable fields (parameter 6, the human floor)
 *
 * A hole shows a field's value only when the caller may read that field
 * UNMASKED. The answer is the registered security service's
 * (`ISecurityService`, through the engine's security-service source slot,
 * `SECURITY_SERVICE_SOURCE_SLOT`):
 *
 * - `getReadableFields` — the fields the caller may read. A masked field is
 *   in it: it is served, its value replaced by the mask.
 * - `getQueryableFields` — the readable fields less the ones masked for this
 *   caller (the security contract: "the difference between the two is
 *   exactly the fields this caller sees masked"). Where the service does not
 *   implement it, or answers `undefined`, every field that declares a
 *   `maskingRule` counts as masked, whoever the caller is: the fallback the
 *   contract prescribes for it, and never wider than the read.
 *
 * Every credential field the engine masks on a read (`secret`, and `password`
 * off a `better-auth` object) and every `internal` field it omits is never
 * showable, whatever the service answers.
 *
 * A service that is registered but cannot be asked (the source throws, or it
 * has no `getReadableFields`), that answers nothing, or that throws: no field
 * is showable, so every hole renders empty. With no security service
 * registered at all there is no field-level security to apply: every
 * declared field the engine serves on a read is showable, less every field
 * that declares a `maskingRule`.
 *
 * ## The currency and the zone
 *
 * The tenant default currency is the write's `ExecutionContext.currency` (the
 * organization's `localization.currency`, resolved with the request's context)
 * and the reference timezone its `timezone`: the channels a currency field and
 * a `datetime` hole already read. ⛔ Neither is guessed.
 */

import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SECURITY_SERVICE_SOURCE_SLOT } from './engine-top-level.js';
import { collectInternalReadFields, collectMaskedReadFields } from './secret-fields.js';
import type { ValidationMessageContext } from './validation/record-validator.js';
import { carriesTemplateHole, type RuleMessageRendering } from './validation/rule-message-render.js';

type AnyRec = Record<string, unknown>;

const isRec = (v: unknown): v is AnyRec => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The members of a security service this module asks. */
interface RuleMessageFieldSecurity {
  getReadableFields?: (object: string, context?: unknown) => Promise<string[] | undefined>;
  getQueryableFields?: (object: string, context?: unknown) => Promise<string[] | undefined>;
}

/** Whether a rule — or a `conditional` branch under it, at any depth — carries a hole in its message. */
function ruleCarriesHole(rule: unknown): boolean {
  if (!isRec(rule)) return false;
  if (carriesTemplateHole(rule.message)) return true;
  return ruleCarriesHole(rule.then) || ruleCarriesHole(rule.otherwise);
}

/** Whether any translation the write's refusal may pick of a rule message of `objectName` carries a hole. */
function translationCarriesHole(objectName: string, messages: ValidationMessageContext): boolean {
  let bundle: unknown;
  try {
    bundle = messages.labelTranslation?.()?.bundle;
  } catch {
    return false;
  }
  if (!isRec(bundle)) return false;
  for (const data of Object.values(bundle)) {
    const node = isRec(data) && isRec(data.objects) ? data.objects[objectName] : undefined;
    if (!isRec(node) || !isRec(node._validations)) continue;
    for (const entry of Object.values(node._validations)) {
      if (isRec(entry) && carriesTemplateHole(entry.message)) return true;
    }
  }
  return false;
}

/** Whether a write on `schema` may render a rule message carrying a hole. */
export function rendersRuleMessageHoles(schema: unknown, messages: ValidationMessageContext): boolean {
  const validations = isRec(schema) && Array.isArray(schema.validations) ? schema.validations : [];
  if (validations.length === 0) return false;
  if (validations.some(ruleCarriesHole)) return true;
  return typeof messages.objectName === 'string' && translationCarriesHole(messages.objectName, messages);
}

/** The security service in the engine's source slot: the service, `null` when none is registered, or `'unusable'`. */
function fieldSecurityOf(facade: unknown): RuleMessageFieldSecurity | null | 'unusable' {
  const source = facade !== null && typeof facade === 'object'
    ? (facade as Record<symbol, unknown>)[SECURITY_SERVICE_SOURCE_SLOT]
    : undefined;
  if (source === undefined || source === null) return null;
  if (typeof source !== 'function') return 'unusable';
  let svc: unknown;
  try {
    svc = source();
  } catch {
    return 'unusable';
  }
  if (svc === undefined || svc === null) return null;
  const candidate = svc as RuleMessageFieldSecurity;
  return typeof candidate.getReadableFields === 'function' ? candidate : 'unusable';
}

/** The fields declaring a `maskingRule` — masked for a caller the service cannot say otherwise of. */
function maskingRuleFields(fields: AnyRec): Set<string> {
  const out = new Set<string>();
  for (const [name, def] of Object.entries(fields)) {
    if (isRec(def) && def.maskingRule !== undefined && def.maskingRule !== null) out.add(name);
  }
  return out;
}

/** The fields a hole may show on this write (see the module header). */
async function showableFields(
  facade: unknown,
  objectName: string,
  schema: unknown,
  context: ExecutionContext | undefined,
): Promise<Set<string>> {
  const fields = isRec(schema) && isRec(schema.fields) ? schema.fields : {};
  const never = new Set([
    ...collectMaskedReadFields(schema as never),
    ...collectInternalReadFields(schema as never),
  ]);
  const masked = maskingRuleFields(fields);
  const declared = Object.keys(fields).filter((name) => !never.has(name));
  const security = fieldSecurityOf(facade);
  if (security === null) return new Set(declared.filter((name) => !masked.has(name)));
  if (security === 'unusable') return new Set();
  let readable: string[] | undefined;
  try {
    readable = await security.getReadableFields!(objectName, context);
  } catch {
    return new Set();
  }
  if (!Array.isArray(readable)) return new Set();
  let unmasked: Set<string> | undefined;
  if (typeof security.getQueryableFields === 'function') {
    try {
      const queryable = await security.getQueryableFields(objectName, context);
      if (Array.isArray(queryable)) unmasked = new Set(queryable);
    } catch {
      return new Set();
    }
  }
  const read = new Set(readable);
  return new Set(declared.filter((name) => read.has(name) && (unmasked ? unmasked.has(name) : !masked.has(name))));
}

/** An ISO 4217 code in three capitals, or `undefined`. */
function currencyCode(value: unknown): string | undefined {
  return typeof value === 'string' && /^[A-Z]{3}$/.test(value) ? value : undefined;
}

/**
 * Hand `messages` what this write's rule messages render with —
 * {@link RuleMessageRendering} on `messages.rendering` — when the object's rule
 * messages or their translations carry a hole; otherwise leave it as it is.
 */
export async function attachRuleMessageRendering(
  messages: ValidationMessageContext,
  facade: unknown,
  logger: { warn?: (message: string, meta?: Record<string, unknown>) => void } | undefined,
  objectName: string,
  schema: unknown,
  context: ExecutionContext | undefined,
): Promise<void> {
  if (!rendersRuleMessageHoles(schema, messages)) return;
  const showable = await showableFields(facade, objectName, schema, context);
  const currency = currencyCode((context as { currency?: unknown } | undefined)?.currency);
  const timezone = (context as { timezone?: unknown } | undefined)?.timezone;
  messages.rendering = {
    showable,
    ...(currency !== undefined ? { currency } : {}),
    ...(typeof timezone === 'string' && timezone !== '' ? { timezone } : {}),
    warn: (message) => logger?.warn?.(`[validation] ${message}`, { object: objectName }),
  } satisfies RuleMessageRendering;
}
