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
 * A hole shows a field's value only when the person the refusal is worded for
 * may read that field UNMASKED. The answer is the registered security
 * service's (`ISecurityService`, through the engine's security-service source
 * slot, `SECURITY_SERVICE_SOURCE_SLOT`):
 *
 * - `getReadableFields` — the fields that person may read. A masked field is
 *   in it: it is served, its value replaced by the mask.
 * - `getQueryableFields` — the readable fields less the ones masked for that
 *   person (the security contract: "the difference between the two is
 *   exactly the fields this caller sees masked"). Where the service does not
 *   implement it, or answers `undefined`, every field that declares a
 *   `maskingRule` counts as masked, whoever reads: the fallback the contract
 *   prescribes for it, and never wider than the read.
 *
 * Every credential field the engine masks on a read (`secret`, and `password`
 * off a `better-auth` object) and every `internal` field it omits is never
 * showable, whatever the service answers.
 *
 * ## Whose read: the person an elevated write was made for
 *
 * Both projections are asked under the write's own context, except on an
 * ELEVATED write (`isSystem`) that names a person (`userId`): a `runAs:
 * 'system'` flow started by someone, an action body, the approvals mirror.
 * Elevation lifts the write's own gates, and the security contract answers a
 * system context with every field; but the refusal is carried back to that
 * person (a flow's `innerRefusal`, an action's error), so both projections
 * are asked for THEM: the same context with `isSystem` off, carrying the
 * positions and permission sets it carries, or — where it carries none — the
 * person's own grants, resolved through the one resolver the platform seeds a
 * user's grants with (`resolveUserAuthzGrants`, `@objectstack/core`), as a
 * `runAs: 'user'` hook fired by the same write is. Where those grants cannot
 * be read, no field is showable. A user-less system write (a schedule, a
 * platform sweep) has no reader but the server log, and keeps the system's
 * answer.
 *
 * ## When the field security cannot be asked: every hole renders empty
 *
 * ⛔ Fail closed. No security service registered (an engine or a kernel
 * composed without one: the kernel throws on a name nothing registered), one
 * registered that cannot be asked (not a function in the slot, no
 * `getReadableFields`), one that answers nothing or throws, and the grants of
 * the person an elevated write was made for unreadable: no field is showable,
 * every hole renders empty, and the cause is written once to the server log
 * (`RuleMessageRendering.unanswered`) when a hole renders empty for it. The
 * verdict is the same either way.
 *
 * ## The currency and the zone
 *
 * The tenant default currency is the write's `ExecutionContext.currency` (the
 * organization's `localization.currency`, resolved with the request's context)
 * and the reference timezone its `timezone`: the channels a currency field and
 * a `datetime` hole already read. ⛔ Neither is guessed.
 */

import { resolveUserAuthzGrants } from '@objectstack/core';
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

/** The security service in the engine's source slot, or why it cannot be asked. */
function fieldSecurityOf(facade: unknown): { svc: RuleMessageFieldSecurity } | { unanswered: string } {
  const source = facade !== null && typeof facade === 'object'
    ? (facade as Record<symbol, unknown>)[SECURITY_SERVICE_SOURCE_SLOT]
    : undefined;
  if (source === undefined || source === null) return { unanswered: 'no security service is registered' };
  if (typeof source !== 'function') return { unanswered: 'the security-service source slot holds no function' };
  let svc: unknown;
  try {
    svc = source();
  } catch {
    // The in-repo kernels throw on a name nothing registered.
    return { unanswered: 'no security service is registered (resolving "security" threw)' };
  }
  if (svc === undefined || svc === null) return { unanswered: 'no security service is registered' };
  const candidate = svc as RuleMessageFieldSecurity;
  return typeof candidate.getReadableFields === 'function'
    ? { svc: candidate }
    : { unanswered: 'the registered security service has no getReadableFields()' };
}

/** The fields declaring a `maskingRule` — masked for a reader the service cannot say otherwise of. */
function maskingRuleFields(fields: AnyRec): Set<string> {
  const out = new Set<string>();
  for (const [name, def] of Object.entries(fields)) {
    if (isRec(def) && def.maskingRule !== undefined && def.maskingRule !== null) out.add(name);
  }
  return out;
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * The context both projections are asked under (see the module header, "Whose
 * read"): the write's own, or — on an elevated write that names a person —
 * that person's, or why it cannot be had.
 *
 * [ruling 6271152775] Carried grants are kept verbatim, even empty ones, which
 * read as the member baseline; the person's own grants are resolved only when
 * the context carries no `permissions` at all. The `runAs:'user'` hook seed
 * (`engine-scoped-context.ts`, `seedUserGrants`) reads the same way, so the two
 * readers agree. A carried set may be a ceiling (an OAuth-delegated agent's
 * scope, ADR-0090 D10) that resolving would re-broaden, so a producer that
 * names a person for attribution carries no arrays instead.
 */
async function readerContext(
  facade: unknown,
  context: ExecutionContext | undefined,
): Promise<{ reader: ExecutionContext | undefined } | { unanswered: string }> {
  if (context?.isSystem !== true) return { reader: context };
  const userId = context.userId;
  if (typeof userId !== 'string' || userId === '') return { reader: context };
  const person = { ...context, isSystem: false } as ExecutionContext & AnyRec;
  if (Array.isArray(person.permissions)) return { reader: person };
  try {
    const grants = await resolveUserAuthzGrants(facade, userId, context.tenantId ? { tenantId: context.tenantId } : {});
    return {
      reader: {
        ...person,
        positions: grants.positions,
        permissions: grants.permissions,
        ...(grants.permissionSetAddresses ? { permissionSetAddresses: grants.permissionSetAddresses } : {}),
        ...(grants.organization_grants ? { organization_grants: grants.organization_grants } : {}),
        ...(grants.principalKind ? { principalKind: grants.principalKind, systemPermissions: [] } : {}),
        ...(Array.isArray(person.accessible_org_ids) ? {} : { accessible_org_ids: grants.accessible_org_ids }),
      } as ExecutionContext,
    };
  } catch (error) {
    return { unanswered: `the grants of the person this elevated write was made for could not be read (${reasonOf(error)})` };
  }
}

/** The fields a hole may show on this write, or why none is (see the module header). */
async function showableFields(
  facade: unknown,
  objectName: string,
  schema: unknown,
  context: ExecutionContext | undefined,
): Promise<{ showable: Set<string>; unanswered?: string }> {
  const fields = isRec(schema) && isRec(schema.fields) ? schema.fields : {};
  const never = new Set([
    ...collectMaskedReadFields(schema as never),
    ...collectInternalReadFields(schema as never),
  ]);
  const masked = maskingRuleFields(fields);
  const declared = Object.keys(fields).filter((name) => !never.has(name));
  const none = (unanswered: string) => ({ showable: new Set<string>(), unanswered });
  const security = fieldSecurityOf(facade);
  if ('unanswered' in security) return none(security.unanswered);
  const reader = await readerContext(facade, context);
  if ('unanswered' in reader) return none(reader.unanswered);
  let readable: string[] | undefined;
  try {
    readable = await security.svc.getReadableFields!(objectName, reader.reader);
  } catch (error) {
    return none(`the security service's getReadableFields() threw (${reasonOf(error)})`);
  }
  if (!Array.isArray(readable)) return none('the security service\'s getReadableFields() answered no field list');
  let unmasked: Set<string> | undefined;
  if (typeof security.svc.getQueryableFields === 'function') {
    try {
      const queryable = await security.svc.getQueryableFields(objectName, reader.reader);
      if (Array.isArray(queryable)) unmasked = new Set(queryable);
    } catch (error) {
      return none(`the security service's getQueryableFields() threw (${reasonOf(error)})`);
    }
  }
  const read = new Set(readable);
  return { showable: new Set(declared.filter((name) => read.has(name) && (unmasked ? unmasked.has(name) : !masked.has(name)))) };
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
  const { showable, unanswered } = await showableFields(facade, objectName, schema, context);
  const declared = new Set(isRec(schema) && isRec(schema.fields) ? Object.keys(schema.fields) : []);
  const currency = currencyCode((context as { currency?: unknown } | undefined)?.currency);
  const timezone = (context as { timezone?: unknown } | undefined)?.timezone;
  // Each distinct line once per write: a bulk refusal fills the same holes on every row.
  const written = new Set<string>();
  messages.rendering = {
    showable,
    declared,
    ...(unanswered !== undefined ? { unanswered } : {}),
    ...(currency !== undefined ? { currency } : {}),
    ...(typeof timezone === 'string' && timezone !== '' ? { timezone } : {}),
    warn: (message) => {
      if (written.has(message)) return;
      written.add(message);
      logger?.warn?.(`[validation] ${message}`, { object: objectName });
    },
  } satisfies RuleMessageRendering;
}
