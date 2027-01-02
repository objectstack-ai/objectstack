// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#23050 slice 11] The public (anonymous) form routes of `RestServer` —
 * `GET {basePath}/forms/:slug`, which resolves a form its author opened to
 * anonymous intake, and `POST {basePath}/forms/:slug/submit`, which inserts a
 * record through it — moved out of `rest-server.ts` whole. `registerRoutes`
 * calls the registrar once for each base it mounts, under no switch of its
 * own, and before the greedy `/data/:object` matcher.
 *
 * The slice itself was a MOVE, not a redesign: the body of
 * `RestServer#registerFormEndpoints` as it stood, re-indented one level, the
 * same two routes registered in the same order by the same handlers, with the
 * one form resolution (`resolveFormBySlug`) shared by both doors. Which forms
 * are open is still the one rule `@objectstack/metadata-core` owns, imported
 * here under the same names. The body has changed since the move: both doors
 * now carry the server's per-form, per-address limit
 * (`public-form-rate-limit.ts`), reached through the host's
 * `takePublicFormBudget`, so the doors no longer answer only what they
 * answered at the move.
 *
 * ## How the moved body reaches the class
 *
 * The shape slice 1 set (`data-action-routes.ts`' header carries the full
 * reasoning), with slice 2's refinement. The class keeps the private method —
 * the published `dist/*.d.ts` lists its name, docblock and position — and the
 * body is one host literal ({@link FormRouteHost}) plus `.call(host, basePath)`.
 * A method is handed over as a closure that calls it on the server at call
 * time, so a test double or spy set on the server is still the one the body
 * reaches.
 *
 * Each member was checked on its own, not inherited from an earlier slice:
 *
 * - `routeManager` goes BY VALUE. The body reads it only for its two
 *   `register` calls, which run while registration runs, and the class's one
 *   `routeManager` reassignment wraps `registerMetadataEndpointsInner`, never
 *   this registrar.
 * - No member goes as a getter, because the body reads no FIELD at request
 *   time. The protocol, the tenancy service, the object definitions, the i18n
 *   service, its bundle and locale, and the packaged base are each resolved
 *   per request by a METHOD of the class, and every method goes as a closure.
 *   No provider field is read either, so the provider ruling has nothing to
 *   apply to here.
 *
 * ## The two tokens that are not byte-identical
 *
 * The resolve door translates the served object schema and the form's section
 * headings with options from the class's PRIVATE STATIC `translateOptionsFor`,
 * which it used to call as `RestServer.translateOptionsFor(…)`, twice. A
 * private static is reachable by name only inside the class, so that spelling
 * does not compile here, and making the member public, or moving it, changes
 * the published declaration the move must keep byte-identical. So both calls
 * reach it the way every other class member this body reads is reached:
 * through the host, as `this.translateOptionsFor(…)`, a closure on
 * {@link FormRouteHost} that calls `RestServer.translateOptionsFor` with the
 * same arguments. The static reads nothing but its arguments, so the
 * receiver is the whole difference, as it was for slice 7's
 * `overlayDocumentationInfo`. Those two receivers are the only tokens of the
 * body that changed.
 *
 * Module-level names stay where they are declared. The meta doors' request
 * envelope `TransportScopedMetaRequest` is imported from
 * `meta-collection-routes.ts`, where slice 13a moved it on from `ui-routes.ts`
 * (slice 10's home for it), and the data doors' `ServerScopedDataRequest` from
 * `data-action-routes.ts`, where slice 1 moved it.
 * `PUBLIC_FORM_SERVER_MANAGED_FIELDS` and `isExpectedRouteError`, which only
 * this body read, are imported here instead of there (and so was
 * `anonymousFormIntakeWithdrawnIn`, until ADR-0159 card ② judged withdrawal
 * through `formIntakeLayer`). No export was added
 * anywhere, and the published surface does not move.
 */

import {
    anonymousFormIntakePosture,
    anonymousFormIntakeUnavailability,
} from '@objectstack/metadata-core';
import { isEmptyForRequired, isMissing } from '@objectstack/core';
import type { CreateDataRequest, GetMetaItemsRequest, PublicFormSubmitResponse } from '@objectstack/spec/api';
import { isPublicFormServedField, PUBLIC_FORM_SERVER_MANAGED_FIELDS } from '@objectstack/spec/security';
import { renderValidationMessage, translateMetadataDocument } from '@objectstack/spec/system';
import {
    formIntakeLayer,
    openFormAt,
    thankYouRecordFieldNames,
    type FormIntakeLayer,
    type UnreadableFormBody,
} from '@objectstack/spec/ui';
import { answerVariesByLanguage, applyRetryAfter, LOCALIZED_ANSWER_VARY, readerLocaleAmong, readerText, sendError as sendEnvelopeError, validationFailure } from '@objectstack/types';
import { FILE_REFERENCE_TYPES, RUNTIME_OWNED_FIELD_TYPES } from '@objectstack/spec/data';
import type { ServerScopedDataRequest } from './data-action-routes.js';
import { isExpectedRouteError, mapDataError } from './error-response.js';
import { logError } from './log.js';
import { warnDoorLocalesUnreadable } from './door-locales-fault.js';
import { publicFormRateLimitRefusal, type PublicFormDoor } from './public-form-rate-limit.js';
import { packagedObjectBaseOf, pairTranslationBundleOf, patchTranslationBundlesOf } from './meta-item-read-gate.js';
import type { TransportScopedMetaRequest } from './meta-collection-routes.js';
import type { RestServer } from './rest-server.js';
import { publicFormServedBody, publicFormSharingClosed } from './public-form-sharing.js';
import { earnedAnswerLogged } from './stale-summary-answer.js';
import { answerNotReady } from './not-ready-route-answer.js';

/**
 * The `RestServer` members {@link registerFormEndpoints} reads — every one of
 * them, and no other, in the order the body first reads them. Each is typed AS
 * the class member (an indexed access on the class), so a change to a member's
 * signature on the class is a change here too, and naming a member the class
 * does not have is a compile error. `translateOptionsFor` is the class's
 * private STATIC, typed as the static it is. The module header says why the
 * body reaches it through the host, and why none of the members is a getter.
 */
export interface FormRouteHost {
    resolveProtocol: RestServer['resolveProtocol'];
    resolveAnonymousFormTenancy: RestServer['resolveAnonymousFormTenancy'];
    readFormObjectDefinitions: RestServer['readFormObjectDefinitions'];
    readonly routeManager: RestServer['routeManager'];
    resolveI18nService: RestServer['resolveI18nService'];
    buildTranslationBundle: RestServer['buildTranslationBundle'];
    extractLocale: RestServer['extractLocale'];
    translateOptionsFor: (typeof RestServer)['translateOptionsFor'];
    packagedObjectBase: RestServer['packagedObjectBase'];
    /** The server's one per-form, per-address budget (`public-form-rate-limit.ts`). */
    takePublicFormBudget: RestServer['takePublicFormBudget'];
}

/**
 * [#28005, ruling B] The `fields` of the public submit answer: the stored value
 * of each name the form's `thank-you` panel interpolates
 * (`thankYouRecordFieldNames`), keyed by name, or `undefined` when none
 * survives (the answer is then `{ id }` alone).
 *
 * A name survives only when, at answer time, its field is declared on the
 * object with a type in `RUNTIME_OWNED_FIELD_TYPES` (today `autonumber`): a
 * value the ENGINE generated on insert. Any other stored value may have been
 * set by a `beforeInsert` / `afterInsert` hook, an elevated one included, from
 * records the anonymous form grant cannot read. The authoring rule
 * `thank-you-record-field` refuses such a name at publish; this re-check covers
 * an object retyped after the form was published, and a name that is no field
 * at all (a system column, an undeclared name, a prototype key).
 *
 * The value is read off the row `createData` answered — already stripped of
 * `internal: true` fields and masked for the grant — never by a second read. A
 * name the row does not carry, or carries as anything but a string or a number,
 * is dropped, never answered as `null`.
 */
function thankYouAnswerFields(
    names: readonly string[],
    objectDef: any,
    record: unknown,
): Record<string, string | number> | undefined {
    const declared = objectDef?.fields;
    if (!declared || typeof declared !== 'object' || !record || typeof record !== 'object') return undefined;
    const fields: Record<string, string | number> = {};
    let kept = 0;
    for (const name of names) {
        // A name that is no declared field (a system column, a prototype key
        // such as `constructor`) has no string `type` here: dropped.
        const type = declared[name]?.type;
        if (typeof type !== 'string' || !RUNTIME_OWNED_FIELD_TYPES.has(type)) continue;
        // Absent (masked, stripped, never generated), `null`, or any other
        // shape: dropped.
        const value = (record as Record<string, unknown>)[name];
        if (typeof value !== 'string' && typeof value !== 'number') continue;
        fields[name] = value;
        kept += 1;
    }
    return kept > 0 ? fields : undefined;
}

/**
 * [ADR-0159 D2] The body of a `form` item the doors serve as the form: the
 * item without its envelope (its identity, its label — served beside the form
 * — its override declaration and protection, and every `_` envelope key), so
 * an authored `form` is answered in the shape an old-shape form is.
 */
function formBodyOf(item: unknown): any {
    if (!item || typeof item !== 'object') return item;
    const body: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(item as Record<string, unknown>)) {
        if (key.startsWith('_') || key === 'name' || key === 'object' || key === 'label'
            || key === 'overrides' || key === 'protection') continue;
        body[key] = value;
    }
    return body;
}

/**
 * The shape a visitor locale must have to be used by the submit door: a 2- or
 * 3-letter primary language subtag, then subtags of 1 to 8 letters or digits,
 * so a singleton (an extension's `u`, a private use `x`) and the sequence it
 * opens keep the tag: `en-US-u-ca-gregory` and `de-DE-x-foo` are kept.
 */
const VISITOR_LOCALE_SHAPE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/;
const VISITOR_LOCALE_MAX_LENGTH = 35;

/**
 * Normalise the visitor locale: `requested` (the first `Accept-Language` tag
 * or `?locale=`) is kept only when it is BCP-47 shaped and at most 35
 * characters long; otherwise the deployment's default locale
 * (`getDefaultLocale()`, feature-detected) answers, else no locale at all.
 */
function normalisedVisitorLocale(requested: string | undefined, i18n: any): string | undefined {
    if (typeof requested === 'string' && requested.length <= VISITOR_LOCALE_MAX_LENGTH
        && VISITOR_LOCALE_SHAPE.test(requested)) return requested;
    try {
        const def = typeof i18n?.getDefaultLocale === 'function' ? i18n.getDefaultLocale() : undefined;
        return typeof def === 'string' && def.length > 0 ? def : undefined;
    } catch {
        return undefined;
    }
}

/**
 * The locale the door's own refusals are rendered in: `locale` negotiated
 * against what the i18n service's `getLocales()` reports it holds
 * (`readerLocaleAmong`, `@objectstack/types`), the question the engine's
 * `negotiatedMessageLocale` (`engine-validation-messages.ts`) asks for the
 * write's refusals. A served adapter's `t()` resolves a locale exactly and
 * then falls to its declared fallback, so an un-negotiated `es-MX` would read
 * an `en` override where the engine reads the `es` one. `locale` passes
 * through untouched when there is nothing to negotiate against (no service,
 * no `getLocales`, an empty, non-array or throwing answer) or no match. A
 * throwing answer is logged ({@link warnDoorLocalesUnreadable}).
 */
function negotiatedDoorLocale(locale: string | undefined, i18n: any): string | undefined {
    if (!locale || typeof i18n?.getLocales !== 'function') return locale;
    let available: unknown;
    try {
        available = i18n.getLocales();
    } catch (error) {
        warnDoorLocalesUnreadable(i18n, error);
        return locale;
    }
    return readerLocaleAmong(available, locale);
}

/** A form the anonymous doors serve: the body they serve as the form, its object, and the item itself. */
type ServedPublicForm = { form: any; object: string; formItem: any };

/**
 * The public forms the anonymous doors serve, out of ONE reading of `p`, made
 * at the first question: `at` answers the form served at a slug, or `null` for
 * a slug the doors answer as no public form; `list` answers the forms it chose
 * from.
 *
 * Both doors resolve a slug here, and an app's install asks here which of the
 * app's forms are open (`@objectstack/cloud-connection`), so an install lists
 * what the doors serve. `p` is the protocol the doors read, `tenancy` the
 * `tenancy` service (`undefined`: the supported no-tenancy composition). A read
 * that fails rejects.
 */
export function publicFormsOf(p: any, tenancy: unknown, environmentId?: string): {
    list(): Promise<any[]>;
    at(slug: string): Promise<ServedPublicForm | null>;
} {
    // Which form candidates are open to anonymous intake is ONE rule,
    // shared with the write-time judgement in `@objectstack/metadata-protocol`
    // (`anonymousFormIntakeCandidates`): `sharing.enabled === true`,
    // `sharing.allowAnonymous === true` and a `publicLink` naming the slug.
    //
    // A withdrawal is a kill switch: layering may only narrow anonymous
    // intake, never re-open it. [#28409, ADR-0146 D8] The doors offer the
    // forms of the ONE effective read — the environment's list
    // (environment → code) as every door that serves a view name serves it:
    // one item per name a code package ships, that package's declared
    // override where one is stored. They judge every candidate's withdrawal
    // against a layer never narrower than the one they judged before: that
    // same list beside the per-package layer
    // (`ObjectStackProtocolImplementation.getMetaItemsPerPackage`), which
    // still holds one item per package of a view name and the base's own
    // document under its override (the hard requirement ruled on #28238,
    // option 3). A candidate is served only when no body of its view name
    // in that layer explicitly withdraws the same form
    // (then `anonymousFormIntakeWithdrawnIn`: matched by slot or by slug, the
    // link kept with a switch set to `false`), so a withdrawal in one
    // package closes the name's form in every package (a known limit that
    // fails closed). Another view publishing the same slug is a different
    // form and closes nothing.
    //
    // A form only a body the effective read no longer serves offered — a
    // dependent package's same-named row, the base's form the override
    // removed — is not offered: that narrows intake, the direction a layer
    // may take.
    // [ADR-0159 D6, D7] Over BOTH types. The candidates are the open forms of
    // the effective `form` read, resolved over both types, so a stored row
    // that closes an address by replacing its base's body keeps closing it
    // (rule 11). The withdrawal layer is the effective lists AND the
    // per-package layers of both `form` and `view`, the old shapes passed
    // through the projection first (`formIntakeLayer`): narrowing only, in
    // both directions. Identity is the served name and, inside one name, the
    // whole item (rule 6), so a same-name withdrawal closes the form whatever
    // slug either side declares; a definition under another name is a
    // different form. A stored body the projection cannot read closes the
    // links it names (rule 7, `getUnreadableFormBodies`).
    //
    // [ADR-0159 D7] Since protocol 19 the candidates are `form` items only:
    // the projection serves no content, so no candidate is answered through a
    // `view` item. The stored old-shape bodies are read for the withdrawal
    // layer alone (rule 10, the kept reader).
    const findPublicForm = (
        forms: any[],
        layer: FormIntakeLayer,
        slug: string,
    ): ServedPublicForm | null => {
        const open = openFormAt(forms ?? [], layer, slug);
        if (!open) return null;
        const item = open.form;
        return { form: formBodyOf(item), object: open.object, formItem: item };
    };

    // [ADR-0131 D6, C7] WHICH metadata an anonymous form request reads:
    // the environment's, like every other metadata read. Until v18 the
    // `view` read also kept the Default Organization's legacy layer, so an
    // organization's withdrawal still closed the form. The v18 ceremony
    // (`os migrate organization-ownership --apply`, its metadata-promotion
    // step) carries every organization-layer withdrawal onto the
    // environment, fail-closed (rulings A on #22008 and #22011), and that
    // read is deleted with it.
    //
    // The tenancy service is still read: it answers the posture the
    // intake-availability rule judges (#21476).
    //
    // Asked ONCE per request, in `resolveFormBySlug`. Every door below
    // reads the form through that one resolution, so no door keeps its
    // own copy of "is this form public" — nor, since #21476, of "can it
    // take intake on this posture", which the same tenancy read answers.
    //
    // Fails CLOSED. A tenancy service that is registered but cannot be
    // reached raises `AuthzStoreUnavailableError`, the classification
    // `classifyAdmissionTenancyPosture` applies to the same seam. The
    // door then refuses instead of judging intake without a posture.
    // Only the registry's own "never registered" brand reads as the
    // supported no-tenancy composition. The wiring mirrors
    // `resolveProtocol`, so the tenancy service and the protocol always
    // come from the same kernel.
    const read = async () => {
        const viewsRequest: TransportScopedMetaRequest<GetMetaItemsRequest> = {
            type: 'view',
            ...(environmentId ? { environmentId } : {}),
        };
        const listOf = (result: any): any[] => (Array.isArray(result?.items)
            ? result.items
            : Array.isArray(result)
                ? result
                : []);
        const formsRequest: TransportScopedMetaRequest<GetMetaItemsRequest> = { ...viewsRequest, type: 'form' };
        // [ADR-0159 D5, D6] The five readings below are ONE request's reading
        // where the protocol serves one (`readFormRequest`, a server-only
        // extension, feature-detected): the request reads the `view` list
        // once and each type's stored rows once, and each call answers what it
        // answers on its own. Without it, the five calls read as they always did.
        const inOneReading = <T>(read: () => Promise<T>): Promise<T> => (typeof (p as any).readFormRequest === 'function'
            ? (p as any).readFormRequest(read)
            : read());
        return inOneReading(async () => {
            // [ADR-0159 D7, D6 rule 10] The withdrawal layer reads every
            // stored body the doors honoured, the form items of a stored
            // old-shape row included, which the served `view` list leaves out
            // since protocol 19 (`getViewItemsWithStoredForms`, a server-only
            // extension, feature-detected). A protocol without it serves the
            // whole `view` list on its own read.
            const views = listOf(typeof (p as any).getViewItemsWithStoredForms === 'function'
                ? await (p as any).getViewItemsWithStoredForms(viewsRequest)
                : await p.getMetaItems(viewsRequest));
            // [ADR-0159 D5, D6 rules 1 and 3] The candidates are the effective
            // `form` read, which projects the old shapes itself: ONE read, and no
            // second candidate source inside the door. A protocol that serves no
            // `form` item serves no candidate.
            const forms = listOf(await p.getMetaItems(formsRequest));
            // [#28409] The per-package layers, where the protocol serves them: a
            // server-only extension, feature-detected like the other extensions
            // the doors read. A protocol without it serves no narrower list than
            // the one it lists, which is then the whole layer.
            const perPackage = async (request: TransportScopedMetaRequest<GetMetaItemsRequest>): Promise<any[]> =>
                (typeof (p as any).getMetaItemsPerPackage === 'function'
                    ? listOf(await (p as any).getMetaItemsPerPackage(request))
                    : []);
            // [ADR-0159 D6 rule 7] …and the stored bodies the projection cannot read.
            const unreadable: UnreadableFormBody[] = typeof (p as any).getUnreadableFormBodies === 'function'
                ? await (p as any).getUnreadableFormBodies()
                : [];
            // [ADR-0146 D8, ADR-0159 D7] The base's own document of each
            // candidate name, from the code layer: a declared override is
            // served in its place, and the `form` per-package layer holds
            // stored rows only, so without it a base whose own form is
            // switched off (or not anonymous) would be judged by its
            // override alone. Added to the layer, never a candidate: it can
            // only close (a withdrawal layer only narrows).
            const packagedBases = [...new Set(forms.map((f: any) => f?.name).filter((n: unknown) => typeof n === 'string'))]
                .map((name) => packagedObjectBaseOf(p, 'form', name))
                .filter((base: unknown) => base !== null && typeof base === 'object');
            const layer = formIntakeLayer({
                forms: [...forms, ...(await perPackage(formsRequest)), ...packagedBases],
                views: [...views, ...(await perPackage(viewsRequest))],
                unreadable,
            });
            const objects = async () => listOf(await p.getMetaItems({ ...viewsRequest, type: 'object' }));
            return { forms, layer, objects };
        });
    };
    let reading: ReturnType<typeof read> | undefined;
    const at = async (slug: string): Promise<ServedPublicForm | null> => {
        const { forms, layer, objects } = await (reading ??= read());
        const match = findPublicForm(forms, layer, slug);
        if (!match) return null;
        // The form's declared sharing restrictions the doors judge
        // (`public-form-sharing.ts`): a closed form is answered as no public
        // form, on both doors.
        if (publicFormSharingClosed(match.form?.sharing, Date.now())) return null;
        // [#21476] A form that cannot take intake on this posture is not
        // offered: `null` here IS the withdrawn form's answer on both
        // doors, so an anonymous caller learns nothing about the tenancy.
        const unavailable = await anonymousFormIntakeUnavailability(
            match.object,
            anonymousFormIntakePosture(tenancy),
            async () => (await objects())
                .find((o: any) => o?.name === match.object),
        );
        return unavailable ? null : match;
    };
    return { list: async () => (await (reading ??= read())).forms, at };
}

/**
 * Register the public (anonymous) form endpoints —
 * `RestServer#registerFormEndpoints`' body, called by that method with the
 * server as `this`. The method's own docblock, which the published declaration
 * carries, names the two routes and what authorizes them.
 *
 * Both routes carry a built-in, always-on limit per form and per client
 * address — 20 requests per door per 60-second window
 * (`PUBLIC_FORM_RATE_LIMIT`) — counted against the server's one budget for
 * every base this is called for, and answered `429` with `Retry-After` past
 * it, in the platform's error envelope with `details.retryAfterSeconds`
 * (`public-form-rate-limit.ts`).
 */
export function registerFormEndpoints(this: FormRouteHost, basePath: string): void {
    const isScoped = basePath.includes('/environments/:environmentId');

    // The per-form, per-client-address limit both doors carry, built in and
    // always on (`public-form-rate-limit.ts` holds the rule and the numbers).
    // The budget is the SERVER's, one for every base this registrar is called
    // for, counted under the environment the server resolves for the
    // request. A door counts a request once the slug has resolved to an open
    // form and before it reads, validates or writes anything the caller sent,
    // so a refused submission spends the budget an accepted one does; a slug
    // that names no open form spends nothing.
    const refusedOverLimit = async (
        door: PublicFormDoor,
        environmentId: string | undefined,
        slug: string,
        req: any,
        res: any,
    ): Promise<boolean> => {
        const verdict = await this.takePublicFormBudget(door, environmentId, slug, req);
        if (verdict.admitted) return false;
        const refusal = publicFormRateLimitRefusal(verdict.retryAfterSeconds);
        for (const [name, value] of Object.entries(refusal.headers)) res.header(name, value);
        // The platform's one 429: the nested envelope every other limiter
        // answers, through the shared writer, not these doors' flat dialect.
        sendEnvelopeError(res, refusal.status, refusal.code, refusal.message, {
            httpStatus: refusal.status,
            details: refusal.details,
        });
        return true;
    };

    const resolveFormBySlug = async (
        environmentId: string | undefined,
        req: any,
        slug: string,
    ): Promise<ServedPublicForm | null> => {
        const p = await this.resolveProtocol(environmentId, req);
        if (typeof (p as any).getMetaItems !== 'function') return null;
        const tenancy = await this.resolveAnonymousFormTenancy(environmentId, req);
        return publicFormsOf(p, tenancy, environmentId).at(slug);
    };

    // GET /forms/:slug — resolve and return the public form spec
    this.routeManager.register({
        method: 'GET',
        path: `${basePath}/forms/:slug`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const slug = String(req.params?.slug ?? '').trim();
                if (!slug) {
                    res.status(400).json({ code: 'INVALID_REQUEST', error: 'slug is required' });
                    return;
                }
                const match = await resolveFormBySlug(environmentId, req, slug);
                if (!match) {
                    res.status(404).json({
                        code: 'FORM_NOT_FOUND',
                        error: `No public form configured at /forms/${slug}`,
                    });
                    return;
                }
                if (await refusedOverLimit('resolve', environmentId, slug, req, res)) return;
                // Embed the target object's schema — limited to exactly the
                // fields the form's sections DECLARE — so anonymous
                // front-ends can render the form without a separate,
                // auth-protected meta lookup.
                //
                // [#6601] "Exactly" is load-bearing and used not to be. The
                // narrowing read `allowed.size === 0 || allowed.has(name)`,
                // so a form with no sections (or sections declaring no
                // fields) fell through to EVERY non-server-managed field of
                // the object — published to an ANONYMOUS caller, with
                // labels, types, picklist option values and formula
                // expressions. A form created before its sections are wired
                // is an ordinary authoring mid-state, so that was reachable
                // without an exotic configuration, and this comment claimed
                // the opposite. Publication is a DECLARATION now: declare no
                // fields and nothing is published (AGENTS.md "Explicit
                // composition over default magic").
                //
                // Do NOT reach for the submit handler as the backstop here.
                // It enforces a field whitelist on WRITES, which cannot
                // bound a READ disclosure — and when #6601 landed, its own
                // accepted set still degenerated identically for a
                // section-less form (`allowedFields.size === 0 ||`), so
                // narrowing this schema to "what submit would accept" would
                // have republished precisely the set being removed. #6920
                // has since closed that write-side twin, so the two planes
                // now agree — but they agree by each enforcing the
                // declaration itself, NOT by one deferring to the other.
                let objectSchema: any = null;
                // [#23497] The form served below: the matched form, with its
                // sections' `label` / `description` localized beside the
                // schema's field labels (see the translation block).
                let servedForm: any = match.form;
                // The top-level `label`, served from the TRANSLATED form
                // when the form authors one (see the translation block). A
                // form that authors none keeps the route's own reading, so
                // the console's `label ?? form.title ?? objectSchema.label`
                // still reaches the form's (translated) title.
                let servedLabel: any = match.formItem?.label;
                try {
                    const p = await this.resolveProtocol(environmentId, req);
                    if (typeof (p as any).getMetaItems === 'function') {
                        // [#21331] The environment's object schema, as
                        // every object read is (ADR-0131 D6).
                        const objectsRequest: TransportScopedMetaRequest<GetMetaItemsRequest> = {
                            type: 'object',
                            ...(environmentId ? { environmentId } : {}),
                        };
                        const r: any = await p.getMetaItems(objectsRequest);
                        const items: any[] = Array.isArray(r?.items) ? r.items : Array.isArray(r) ? r : [];
                        const obj = items.find((o: any) => o?.name === match.object);
                        if (obj && obj.fields && typeof obj.fields === 'object') {
                            const allowed = new Set<string>();
                            for (const sec of match.form?.sections ?? []) {
                                for (const f of sec?.fields ?? []) {
                                    if (typeof f === 'string') allowed.add(f);
                                    else if (f?.field) allowed.add(f.field);
                                }
                            }
                            const fields: Record<string, any> = {};
                            for (const [name, def] of Object.entries(obj.fields)) {
                                // [#3022] Server-managed anchors are never
                                // renderable/writable on the anonymous form
                                // surface — the submit route refuses them, so
                                // don't advertise them here even when a form
                                // (mis)declares one in a section.
                                if (PUBLIC_FORM_SERVER_MANAGED_FIELDS.has(name)) continue;
                                // [#6601] Declared or not published. An empty
                                // `allowed` yields an empty `fields`.
                                if (!allowed.has(name)) continue;
                                fields[name] = def;
                            }
                            objectSchema = { name: obj.name, label: obj.label, fields };
                            // Localize labels / help text / option labels so anonymous
                            // clients render in the visitor's preferred language.
                            // `resolveFormBySlug` returns the raw view spec, so both
                            // halves of the payload are hydrated here: the schema, and
                            // the form's section headings ([#23497], below).
                            try {
                                const i18n = await this.resolveI18nService(environmentId, req);
                                const bundle = this.buildTranslationBundle(i18n);
                                const locale = this.extractLocale(req, i18n);
                                if (bundle && locale) {
                                    const { translateMetadataDocument } = await import('@objectstack/spec/system');
                                    // [#8284] Same rule as the two `/meta/object`
                                    // reads: the catalog yields to a scalar the
                                    // package's own extension or the tenant
                                    // authored. The public form must not be the
                                    // one surface still serving the packaged
                                    // string back at a tenant who renamed it.
                                    // [#33952] …and a field slot a code package's
                                    // `fieldPatches` wrote reads that package's own
                                    // translations, then its text. No pair `.custom`
                                    // rank sits above it: an object is extended,
                                    // never replaced (ADR-0146 D10), so it never
                                    // answers `servedOverrideBaseOf` and this call
                                    // passes no `pairBundle` (the form call below does).
                                    // [#46993] A translation the tenant stored does
                                    // stand above it: the options below carry it.
                                    const patchBundles = await patchTranslationBundlesOf(p, 'object', objectSchema?.name);
                                    const packagedObject = this.packagedObjectBase(p, 'object', objectSchema?.name);
                                    objectSchema = translateMetadataDocument('object', objectSchema, bundle, {
                                        // `obj`: the cut-down schema above carries no owner.
                                        ...this.translateOptionsFor(i18n, locale, packagedObject, obj),
                                        packagedBase: packagedObject,
                                        ...(patchBundles !== undefined ? { patchBundles: patchBundles as any } : {}),
                                    });
                                    // [#23497] The section headings. An anonymous
                                    // visitor cannot load the bundle client-side (the
                                    // `/i18n` domain answers it 401), so the form's copy
                                    // reaches it here or not at all. ONE call into the
                                    // spec's form translator, which owns every rule:
                                    // `forms.NAME` first, `objects.OBJECT._sections` as
                                    // a section's object-level default, a missing key
                                    // keeps the authored text, and an explicit override
                                    // beats the catalog against the packaged form. It
                                    // runs BEFORE the strip below and returns each
                                    // section's `fields` untouched, so it cannot
                                    // re-introduce a stripped field.
                                    //
                                    // [ADR-0159 D8] A `form` item, translated from `forms.NAME`;
                                    // the `.custom` pair's own strings rank first (ADR-0146 D2).
                                    const pairBundle = await pairTranslationBundleOf(p, 'form', match.formItem);
                                    const packagedForm = this.packagedObjectBase(p, 'form', match.formItem?.name);
                                    const form = translateMetadataDocument('form', match.formItem, bundle, {
                                        ...this.translateOptionsFor(i18n, locale, packagedForm, match.formItem),
                                        packagedBase: packagedForm,
                                        ...(pairBundle !== undefined ? { pairBundle: pairBundle as any } : {}),
                                    });
                                    servedForm = formBodyOf(form);
                                    if (match.formItem?.label !== undefined && form?.label !== undefined) {
                                        servedLabel = form.label;
                                    }
                                }
                            } catch (e: any) {
                                logError('[REST] Public form schema translation failed:', e);
                            }
                        }
                    }
                } catch (e: any) {
                    logError('[REST] Public form schema load failed:', e);
                }
                // Anonymous public forms NEVER include a lookup, master-detail
                // or user field. [#21180] This used to be an opt-in — a
                // per-field picker block on the section entry kept the field
                // and opened an anonymous record-search route for it. Ruling
                // E on #21079 (comment 5933054144) retired the picker and
                // deleted that route, so the strip below is now
                // unconditional: no declaration can put record search on the
                // internet through a public form.
                const safeForm = (() => {
                    if (!servedForm || !Array.isArray(servedForm.sections)) return servedForm;
                    // [#3022] A declared server-managed anchor (e.g. a FormView
                    // listing `owner_id`) is a spec mistake, and a `lookup`,
                    // `master_detail` or `user` field would expose record (or
                    // user-directory) search to the internet: both are dropped
                    // from the rendered sections. The rule is the spec's
                    // `isPublicFormServedField`, which Studio's form editor
                    // reads too (#39422).
                    const allow = (name: string): boolean => isPublicFormServedField(name, objectSchema?.fields?.[name]);
                    // [#47752] A section this strip leaves without a field goes
                    // with it: the page would draw an empty tab or step. One
                    // its author left empty is served as authored.
                    const sections = servedForm.sections.flatMap((sec: any) => {
                        const declared = sec?.fields ?? [];
                        const fields = declared.filter((f: any) => {
                            const name = typeof f === 'string' ? f : f?.field;
                            if (!name) return false;
                            return allow(name);
                        });
                        return declared.length > 0 && fields.length === 0 ? [] : [{ ...sec, fields }];
                    });
                    return { ...servedForm, sections };
                })();
                res.header('Vary', 'Accept-Language');
                res.json({
                    slug,
                    object: match.object,
                    label: servedLabel,
                    // Allow-listed body keys only (`public-form-sharing.ts`).
                    form: publicFormServedBody(safeForm),
                    objectSchema,
                });
            } catch (error: any) {
                if (answerNotReady(res, error)) return;
                logError('[REST] Public form resolve error:', error);
                res.status(500).json({
                    code: 'FORM_RESOLVE_FAILED',
                    error: String(error?.message ?? error ?? 'resolve failed').slice(0, 500),
                });
            }
        },
        metadata: {
            summary: 'Resolve a public form spec by slug (anonymous)',
            tags: ['forms', 'public'],
        },
    });

    // POST /forms/:slug/submit — INSERT a record on the target object,
    // authorized by the form's own declaration (`publicFormGrant`, below).
    this.routeManager.register({
        method: 'POST',
        path: `${basePath}/forms/:slug/submit`,
        handler: async (req: any, res: any) => {
            try {
                const environmentId = isScoped ? req.params?.environmentId : undefined;
                const slug = String(req.params?.slug ?? '').trim();
                if (!slug) {
                    res.status(400).json({ code: 'INVALID_REQUEST', error: 'slug is required' });
                    return;
                }
                const match = await resolveFormBySlug(environmentId, req, slug);
                if (!match) {
                    res.status(404).json({
                        code: 'FORM_NOT_FOUND',
                        error: `No public form configured at /forms/${slug}`,
                    });
                    return;
                }
                if (await refusedOverLimit('submit', environmentId, slug, req, res)) return;

                // Only allow the fields declared on the matched FormView.
                // This prevents a public visitor from stuffing privileged
                // columns (owner_id, status, internal_notes, …) into the
                // row. What the form does not collect, the object fills: a
                // field's `defaultValue` (`crm_lead.status` in
                // `examples/app-crm`) or, on a select that declares none, its
                // `default: true` option; or a `beforeInsert` hook where the
                // value needs logic (`StampInquiryDefaultsHook` in
                // `examples/app-showcase/src/data/hooks/index.ts`).
                const allowedFields = new Set<string>();
                // [#24131] …and, off the SAME entries, the fields the form
                // requires the visitor to fill: an entry declaring
                // `required: true` that the form shows unconditionally. See
                // the refusal below for why a hidden or conditionally visible
                // entry is not judged here.
                const requiredFields: string[] = [];
                // [#27606] …and the `options` subset each field's entries offer:
                // the union of every entry that lists `options`. An entry that
                // lists none (or a bare-string entry) offers the object's full
                // set, so it marks the field `null`, not narrowed, whatever
                // another entry lists. See the refusal below.
                const optionSubsets = new Map<string, Set<string> | null>();
                for (const section of match.form?.sections ?? []) {
                    const sectionConditional = section?.visibleWhen != null;
                    for (const f of section?.fields ?? []) {
                        if (typeof f === 'string') {
                            allowedFields.add(f);
                            optionSubsets.set(f, null);
                        } else if (f?.field) {
                            allowedFields.add(f.field);
                            const offered = Array.isArray(f.options) && f.options.length > 0 ? f.options : null;
                            const sofar = optionSubsets.get(f.field);
                            if (offered === null || sofar === null) {
                                optionSubsets.set(f.field, null);
                            } else {
                                const subset = sofar ?? new Set<string>();
                                for (const o of offered) {
                                    // A bare-string option is its own value, as the engine's
                                    // and the console's option readers take it.
                                    const v = typeof o === 'string' ? o : o?.value;
                                    if (v !== undefined && v !== null) subset.add(String(v));
                                }
                                optionSubsets.set(f.field, subset);
                            }
                            if (
                                f.required === true
                                && f.hidden !== true
                                && f.visibleWhen == null
                                && !sectionConditional
                                && !requiredFields.includes(f.field)
                            ) requiredFields.push(f.field);
                        }
                    }
                }
                // [#6920] A form that declares NO fields collects nothing, so
                // it has nothing to accept — refuse instead of inserting.
                //
                // The filter below used to read
                // `allowedFields.size === 0 || allowedFields.has(k)`, and that
                // fall-through was not "accept every field of the object": it
                // accepted every KEY THE CALLER SENT, minus the anchors and the
                // three prototype keys — measured as
                // `["email","internal_margin","internal_tier","not_even_a_field",
                // "status","subject"]` on a `sections: []` form, `not_even_a_field`
                // not being a field of the object at all. On an ANONYMOUS surface
                // that is unbounded mass assignment across the target object, and
                // the form created-before-its-sections-are-wired mid-state reaches
                // it without anything exotic.
                //
                // Symmetric with #6601 on the read side of the same pair: declare
                // it or it is not published / not accepted, one rule on both planes
                // (AGENTS.md "Explicit composition over default magic"). Post-#6601
                // such a form publishes `fields: {}`, so no legitimate client can
                // even learn what to send here.
                //
                // REFUSAL, not a silent discard: dropping the keys would leave the
                // `201` intact while swallowing data the caller believes it wrote —
                // exactly the silence AGENTS.md's warn-vs-error rule forbids. The
                // author's fix is to wire the sections, so the message says that;
                // the code is the standard ADR-0112 catalog's generic 400
                // (`HttpStatusErrorCodeMap[400]`), not a minted synonym, and the
                // message names no object, field or slug — this reply is readable
                // by anyone on the internet.
                //
                // NOTE the #3022 pin ('zero declared sections: business fields fall
                // through, anchors do NOT') asserted this fall-through as intended.
                // Re-judged by maintainer ruling 5229989845 (2026-08-09): the
                // anchor half is preserved and still pinned; the fall-through half
                // was the wrong invariant.
                if (allowedFields.size === 0) {
                    res.status(400).json({
                        code: 'VALIDATION_ERROR',
                        error: 'This form declares no fields, so it cannot accept a submission. '
                            + "Wire the fields it collects into the form's sections and publish it again.",
                    });
                    return;
                }
                // [#3022] System-managed anchors (owner_id, organization_id,
                // audit columns, id, …) are NEVER client-suppliable on this
                // anonymous surface, even when a FormView explicitly declares
                // one in a section (the insert-forge of #3004, with no
                // credentials at all). The SecurityPlugin's publicFormGrant
                // branch strips the same set at the data layer, so this filter
                // and the engine boundary cannot drift.
                const rawBody = (req.body && typeof req.body === 'object') ? req.body : {};
                const filteredData: Record<string, unknown> = {};
                for (const [k, v] of Object.entries(rawBody)) {
                    if (PUBLIC_FORM_SERVER_MANAGED_FIELDS.has(k)) continue;
                    // JSON.parse yields `__proto__` as an OWN key; assigning it
                    // here would REPLACE filteredData's prototype and smuggle
                    // inherited anchors past every own-property check downstream.
                    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
                    if (allowedFields.has(k)) filteredData[k] = v;
                }

                // ADR-0056 (Option A): authorization DERIVED from the declared
                // form — a narrow create grant scoped to exactly this form's target
                // object. The SecurityPlugin honors `publicFormGrant` (create + the
                // immediate read-back, that object ONLY) before it resolves any
                // permission set, so public forms work under secure-by-default
                // (anonymous-deny) whether or not the deployment registers a
                // `guest_portal` set, and no set's object bits widen or narrow
                // this insert.
                //
                // `permissions: ['guest_portal']` admits nothing. It names the set
                // the SecurityPlugin resolves for this caller: where a deployment
                // registers one under that name, the grant's result masker reads
                // that set's field permissions (and the capabilities it holds
                // against a field's `requiredPermissions`) over what the grant
                // hands back; where none is registered, it resolves to no set and
                // the masker reads the zero-set posture. ADR-0138 records the name
                // (fate: keep). The answer below is the created id only (#22437),
                // so the masked record never reaches the visitor through this door.
                //
                // Neither `permissions` nor `anonymous` reaches an object hook:
                // the engine builds `ctx.session` and `ctx.user` without either
                // key. With no `userId` here, `ctx.user` is unset, so a hook sees
                // this submission as a write with no user, like any other.
                //
                // `principalKind: 'guest'` names the submitter as the guest
                // principal it is (ADR-0138). The submission's own write has
                // no hook session (above); the kind rides the execution
                // context, so it reaches every context an app-authored hook
                // or action body elevates from this one, and the organization
                // wall judges such an elevated body as the guest entry.
                //
                // `locale` is the visitor's: `extractLocale` over the request,
                // then the deployment's default, as the form's GET reads it,
                // then normalised (`normalisedVisitorLocale`): a tag that is
                // malformed or over 35 characters is replaced by the
                // deployment's default locale, where the GET keeps the raw
                // tag. A well-formed tag is kept as the GET reads it, so a
                // validation rule's refusal is rendered from the bundle in the
                // language the form's labels were served in, as the record
                // door renders it for a signed-in caller. It says how to
                // speak, not who is speaking: the engine builds no hook
                // session from a locale alone. A service that cannot be
                // resolved leaves the request's own parse, normalised the same
                // way with no default to fall to.
                //
                // [#41375] The door's own refusals below (`required`, the file
                // field's `public_form_file_refused`, `invalid_option`) speak
                // the same locale: rendered from the catalog
                // (`renderValidationMessage`) with the service's `t` as the
                // deployment's override hook, both asked in `messageLocale`,
                // the visitor locale negotiated against the service's
                // `getLocales()` (`negotiatedDoorLocale`) as the engine
                // negotiates before it renders the object-level refusal of the
                // same code. The write's `context.locale` stays the
                // un-negotiated tag: the engine negotiates that itself.
                let visitorLocale: string | undefined;
                let messageI18n: any;
                try {
                    messageI18n = await this.resolveI18nService(environmentId, req);
                    visitorLocale = normalisedVisitorLocale(this.extractLocale(req, messageI18n), messageI18n);
                } catch {
                    messageI18n = undefined;
                    visitorLocale = normalisedVisitorLocale(this.extractLocale(req), undefined);
                }
                const messageLocale = negotiatedDoorLocale(visitorLocale, messageI18n);
                const doorMessageOptions = {
                    ...(messageLocale ? { locale: messageLocale } : {}),
                    ...(typeof messageI18n?.t === 'function'
                        ? { translate: (key: string, locale: string) => readerText(messageI18n, key, locale) }
                        : {}),
                };
                const context: any = {
                    publicFormGrant: { object: match.object },
                    permissions: ['guest_portal'],
                    anonymous: true,
                    principalKind: 'guest',
                    ...(visitorLocale ? { locale: visitorLocale } : {}),
                };

                const p = await this.resolveProtocol(environmentId, req);

                // [#24131] The form's own `required`, enforced BEFORE the write.
                // The engine judges only the fields the OBJECT requires, so a
                // field the form requires and the object does not used to be
                // stored empty with a `201` — while the rendered form refused
                // the same submission. This door is exactly the one a script or
                // bot uses without the rendered form.
                //
                // - ONE emptiness rule: `isEmptyForRequired` from
                //   `@objectstack/core`, the rule the engine's object-level check
                //   runs (absent, `null`, a blank string, and `[]` where the
                //   declared value is a set). Judged on what this door WRITES
                //   (`filteredData`), so an object default or a hook stamp does
                //   not satisfy a field the visitor omitted.
                // - ONE envelope: thrown as `validationFailure`, so the catch's
                //   `mapDataError` arm answers the flat `400 VALIDATION_FAILED`
                //   with `fields[]` the object-level refusal answers on this
                //   route, worded by the same catalog (`renderValidationMessage`,
                //   `required`) and naming the field by the object's label.
                // - Judged only where the form ASKS: an entry that is
                //   `hidden: true`, or carries a `visibleWhen` on itself or its
                //   section, is not judged — nothing server-side evaluates a
                //   form-view `visibleWhen`, and judging it unconditionally would
                //   refuse a submission whose visitor was never shown the field.
                //   A server-managed anchor is never written by this door, so it
                //   is never judged either.
                const judged = requiredFields.filter((name) =>
                    !PUBLIC_FORM_SERVER_MANAGED_FIELDS.has(name)
                    && name !== '__proto__' && name !== 'constructor' && name !== 'prototype');
                // [#25572, ruling C (record 6384525042)] An anonymous public-form
                // submission carries no file. A value in a field whose declared
                // type is a file type (`FILE_REFERENCE_TYPES`) is refused, naming
                // the field, before anything is written; an empty or absent file
                // field submits as before. A file is provided by a signed-in
                // caller, through the authenticated upload doors; this door has
                // none, by that ruling, and a guest-facing form that declares a
                // file field is refused at publish (the protocol half, #25650).
                // Forms published before that refusal existed are why the door
                // judges it too.
                //
                // - Judged on what this door WRITES (`filteredData`): only the
                //   fields the form declares, which `GET /forms/:slug` already
                //   publishes, so the refusal names nothing the form does not.
                // - The same emptiness rule as `required` (`isEmptyForRequired`).
                // - ONE envelope with the `required` judgement above: both are
                //   collected into one `validationFailure`, the flat
                //   `400 VALIDATION_FAILED` with `fields[]`, so a submission with
                //   both problems is told both at once. The field code is the
                //   closed ADR-0114 catalog's `invalid_value`.
                // [#27606] A value outside the `options` subset a form entry
                // offers is refused, naming the field, before anything is
                // written. `GET /forms/:slug` serves that subset; the engine
                // judges a value against the OBJECT's options only, so this door
                // stored a member the form never offered (a guest filing a
                // `critical` case through a form that offers up to `high`).
                //
                // - Judged on what this door WRITES, with the same emptiness
                //   rule as `required`: an empty or absent value is not judged.
                // - A multi-valued value is judged element by element, the first
                //   outside element named, as the engine judges the object's set.
                // - The same envelope again, with the closed catalog's
                //   `invalid_option`, worded by the catalog (`invalid_option`,
                //   or `invalid_option_value` for an element). The allowed values
                //   it names are the subset's only, which the form publishes.
                // - A field no entry narrows keeps the object's full set, judged
                //   by the engine as before.
                // The declared fields this submission carries a value in: the
                // only ones the file and subset judgements can refuse, so a
                // submission that carries none reads no object declarations for
                // them.
                const valued = [...allowedFields].filter((name) =>
                    Object.prototype.hasOwnProperty.call(filteredData, name)
                    && !isMissing(filteredData[name]));
                // The target object's declaration, read at most once per
                // submission: by the judgements below, and by the answer's
                // thank-you fields after the write.
                let objectDefRead: Promise<any> | undefined;
                const readObjectDef = (): Promise<any> => (objectDefRead ??= this
                    .readFormObjectDefinitions(p, environmentId)
                    .then((defs) => defs.find((o: any) => o?.name === match.object)));
                // [#41444] The display label of each named field for this
                // visitor: translated for `visitorLocale` by the ONE call the
                // form's GET translates its schema with
                // (`translateMetadataDocument('object', …)` over the service's
                // bundle, with the same options, packaged base and patch
                // bundles), so a refusal names the field as the form shows it.
                // A label the bundle does not translate keeps the authored
                // label, and a field with none its API name. A translation
                // fault words the refusal with the authored labels: the
                // visitor is still told what was refused.
                const fieldLabelsForVisitor = async (target: any, names: string[]): Promise<Map<string, string>> => {
                    const labels = new Map<string, string>();
                    const fields: Record<string, any> = {};
                    for (const name of names) {
                        const def = target?.fields?.[name];
                        const declared = typeof def?.label === 'string' ? def.label.trim() : '';
                        labels.set(name, declared.length > 0 ? declared : name);
                        if (def && typeof def === 'object') fields[name] = def;
                    }
                    if (!visitorLocale || !target?.name || Object.keys(fields).length === 0) return labels;
                    try {
                        const bundle = this.buildTranslationBundle(messageI18n);
                        if (!bundle) return labels;
                        const patchBundles = await patchTranslationBundlesOf(p, 'object', target.name);
                        const packagedObject = this.packagedObjectBase(p, 'object', target.name);
                        const translated: any = translateMetadataDocument('object', { name: target.name, label: target.label, fields }, bundle, {
                            ...this.translateOptionsFor(messageI18n, visitorLocale, packagedObject, target),
                            packagedBase: packagedObject,
                            ...(patchBundles !== undefined ? { patchBundles: patchBundles as any } : {}),
                        });
                        for (const name of Object.keys(fields)) {
                            const label = translated?.fields?.[name]?.label;
                            if (typeof label === 'string' && label.trim().length > 0) labels.set(name, label.trim());
                        }
                    } catch (e: any) {
                        logError('[REST] Public form refusal label translation failed:', e);
                    }
                    return labels;
                };
                if (judged.length > 0 || valued.length > 0) {
                    const objectDef = await readObjectDef();
                    // [#41444] A refusal names its field by the label the
                    // visitor's form shows: the field's label translated for
                    // the visitor locale by the lookup the form's GET serves
                    // its schema with (`fieldLabelsForVisitor`), else the
                    // authored label, else the API name. The judgements below
                    // collect what they refuse first and word it after, so a
                    // submission that refuses nothing translates nothing.
                    const pending: Array<{
                        field: string;
                        code: 'required' | 'invalid_value' | 'invalid_option';
                        messageKey: string;
                        params: Record<string, unknown>;
                        constraint?: Record<string, unknown>;
                        value?: string;
                    }> = [];
                    for (const name of judged) {
                        const def = objectDef?.fields?.[name];
                        const value = Object.prototype.hasOwnProperty.call(filteredData, name)
                            ? filteredData[name]
                            : undefined;
                        const empty = def && typeof def.type === 'string'
                            ? isEmptyForRequired(def, value)
                            : isMissing(value);
                        if (!empty) continue;
                        pending.push({ field: name, code: 'required', messageKey: 'required', params: {} });
                    }
                    for (const name of valued) {
                        const def = objectDef?.fields?.[name];
                        if (!def || typeof def.type !== 'string' || !FILE_REFERENCE_TYPES.has(def.type)) continue;
                        if (isEmptyForRequired(def, filteredData[name])) continue;
                        pending.push({ field: name, code: 'invalid_value', messageKey: 'public_form_file_refused', params: {} });
                    }
                    for (const name of valued) {
                        const subset = optionSubsets.get(name);
                        // A subset that collected no values narrows nothing (fail
                        // open to the engine's judgement, never refuse every value).
                        if (!subset || subset.size === 0) continue;
                        const def = objectDef?.fields?.[name];
                        const value = filteredData[name];
                        const empty = def && typeof def.type === 'string'
                            ? isEmptyForRequired(def, value)
                            : isMissing(value);
                        if (empty) continue;
                        const elements = Array.isArray(value) ? value : [value];
                        const outside = elements.findIndex((v) => !subset.has(String(v)));
                        if (outside < 0) continue;
                        const allowed = [...subset].join(', ');
                        pending.push({
                            field: name,
                            code: 'invalid_option',
                            ...(Array.isArray(value)
                                ? { messageKey: 'invalid_option_value', params: { allowed, value: String(elements[outside]) } }
                                : { messageKey: 'invalid_option', params: { allowed } }),
                            constraint: { allowed },
                            // The offending element, as the engine's multi-valued
                            // `invalid_option` ships it; its single-value arm ships none.
                            ...(Array.isArray(value) ? { value: String(elements[outside]) } : {}),
                        });
                    }
                    const labels = pending.length > 0
                        ? await fieldLabelsForVisitor(objectDef, [...new Set(pending.map((f) => f.field))])
                        : new Map<string, string>();
                    const refused = pending.map(({ messageKey, params, ...entry }) => {
                        const label = labels.get(entry.field) ?? entry.field;
                        return {
                            field: entry.field,
                            code: entry.code,
                            message: renderValidationMessage({ messageKey, label, field: entry.field, params }, doorMessageOptions),
                            label,
                            ...(entry.constraint ? { constraint: entry.constraint } : {}),
                            ...(entry.value !== undefined ? { value: entry.value } : {}),
                        };
                    });
                    if (refused.length > 0) {
                        throw validationFailure(refused.map((f) => f.message).join('; '), refused);
                    }
                }

                const formCreateRequest: ServerScopedDataRequest<CreateDataRequest> = {
                    object: match.object,
                    data: filteredData,
                    ...(environmentId ? { environmentId } : {}),
                    context,
                };
                // [#28782] A row stored under a parent roll-up the engine
                // could not recompute is answered as the created row it is
                // (#28781's carrier), never the refusal's 500 — an anonymous
                // visitor who retried would file a second case.
                const result = await p.createData(formCreateRequest).catch((e: unknown) => {
                    const earned = earnedAnswerLogged(e, match.object);
                    if (earned === undefined) throw e;
                    return earned as Awaited<ReturnType<typeof p.createData>>;
                });
                // [#22437] The answer is the created record's id, and
                // nothing else the insert stored. `createData` answers
                // `{ object, id, record, droppedFields? }`, and its `record`
                // is the row as stored AFTER the insert pipeline: defaults,
                // and whatever a `beforeInsert` / `afterInsert` hook stamped
                // — including a value an elevated (`runAs: 'system'`) hook
                // derived from existing records this anonymous caller's
                // grant may never read. The whitelist above filters what the
                // caller WRITES; this answer is what filters what it is SHOWN.
                // The caller already knows what it submitted, so the one
                // fact it lacks is the id. Projecting the row to the form's
                // declared fields would not do: a hook may rewrite a
                // declared field too. The key stays the top-level `id` of a
                // bare body — where the console's public form page reads
                // the created id — and no second read builds this answer.
                //
                // [#28005, ruling B] The one widening: the values the form's
                // `thank-you` panel names as `{{record.field_name}}`, under
                // `fields` (`PublicFormSubmitResponseSchema`) — a web-to-case
                // visitor's case number. See `thankYouAnswerFields` for which
                // names survive to the answer.
                const answer: PublicFormSubmitResponse = { id: result.id };
                const named = thankYouRecordFieldNames(match.form?.submitBehavior);
                if (named.length > 0) {
                    const fields = thankYouAnswerFields(named, await readObjectDef(), result.record);
                    if (fields) answer.fields = fields;
                }
                res.status(201).json(answer);
            } catch (error: any) {
                const mapped = mapDataError(error);
                // Distinct message (this is not the "unhandled" channel),
                // same shared verdict — see `isExpectedRouteError`.
                if (!isExpectedRouteError(mapped.status, mapped.body)) {
                    logError('[REST] Public form submit error:', error);
                }
                // [#38507] A hook refusal's own `userMessage` reaches the visitor
                // in their language, so the answer says it varies by
                // `Accept-Language` (`answerVariesByLanguage`, `@objectstack/types`).
                if (answerVariesByLanguage(mapped.body)) res.header('Vary', [LOCALIZED_ANSWER_VARY]);
                applyRetryAfter(res, mapped.body);
                res.status(mapped.status).json(mapped.body);
            }
        },
        metadata: {
            summary: 'Submit an anonymous public form',
            tags: ['forms', 'public'],
        },
    });
}
