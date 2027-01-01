// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44090] A webhook and the company of a record (`owning_company_id`, ADR-0117).
 *
 * Two halves: the body names the company ({@link OwningCompanyNames}), and a
 * webhook can be limited to one, `sys_webhook.record_company_id`. The limit means
 * exactly that company, not the ones below it. It chooses which messages a
 * webhook sends and permits nothing: a webhook without one sends what it always
 * sent.
 */

import {
    OWNING_COMPANY_UNIT_FIELDS,
    carriesCompanyColumn,
    judgeOwningCompanies,
    type OwningCompanyReader,
    type OwningCompanyUnit,
} from '@objectstack/core';
import { ValidationError } from '@objectstack/objectql';
import type { IDataEngine } from '@objectstack/spec/contracts';
import { renderValidationMessage, resolveBundleLocale } from '@objectstack/spec/system';
import { resolveThrownHttpError } from '@objectstack/types';
import { WebhooksTranslations } from './translations/index.js';
import { WEBHOOK_OBJECT } from './webhook-secret.js';
import { WEBHOOK_TARGET_FIELD } from './webhook-target-gate.js';

/** The object a company is a record of: a business unit of kind `company` (ADR-0117). */
export const COMPANY_OBJECT = 'sys_business_unit';

/** The column a `sys_webhook` row names the one company it is limited to in. */
export const WEBHOOK_COMPANY_FIELD = 'record_company_id';

/**
 * Read units as the system, in one organization. The query names the
 * organization itself: the driver's own scope stands down for a system read and
 * on a deployment without a wall.
 */
async function findUnits(
    engine: Pick<IDataEngine, 'find'>,
    organizationId: string | null,
    where: Record<string, unknown>,
    fields: readonly string[],
): Promise<any[]> {
    const rows = await engine.find(
        COMPANY_OBJECT,
        { where: { ...where, organization_id: organizationId }, fields: [...fields] },
        { context: { isSystem: true, ...(organizationId === null ? {} : { tenantId: organizationId }) } },
    );
    return Array.isArray(rows) ? rows : [];
}

/** The company an event names (`DataEvent.owningCompanyId`), or `undefined` for a record of no company. */
export function eventOwningCompanyId(payload: Record<string, unknown>): string | undefined {
    const id = payload.owningCompanyId;
    return typeof id === 'string' && id !== '' ? id : undefined;
}

/**
 * [#44090] The names of the companies a webhook body carries beside their ids.
 *
 * A name is read once and held, so a write costs no read of its own; it is read
 * again after {@link forget}, which the enqueuer calls when a unit changes and
 * at each periodic refresh (another node's rename arrives with the latter).
 *
 * Read as the system, pinned to the organization the event names, so no unit of
 * another organization is ever read. A record of no organization therefore gets
 * no name. A name is a convenience of the message: where it cannot be read, or
 * the unit is gone, the answer is `undefined` and the id is sent alone.
 */
export class OwningCompanyNames {
    private readonly held = new Map<string, string | undefined | Promise<string | undefined>>();
    private unreadable = false;

    constructor(
        private readonly engine: IDataEngine,
        private readonly warn: (message: string, meta: unknown) => void,
    ) {}

    /** The name where it is held already, else the read that answers it. That read never rejects. */
    nameOf(companyId: string, organizationId: string | undefined): string | undefined | Promise<string | undefined> {
        if (organizationId === undefined) return undefined;
        const key = JSON.stringify([organizationId, companyId]);
        if (this.held.has(key)) return this.held.get(key);
        const read = this.read(companyId, organizationId).then(
            (name) => {
                this.unreadable = false;
                if (this.held.get(key) === read) this.held.set(key, name);
                return name;
            },
            (err) => {
                if (this.held.get(key) === read) this.held.delete(key);
                this.reportUnreadable(companyId, err);
                return undefined;
            },
        );
        this.held.set(key, read);
        return read;
    }

    /** Read every name again on its next use. A read under way still answers who waits for it. */
    forget(): void {
        this.held.clear();
    }

    private async read(companyId: string, organizationId: string): Promise<string | undefined> {
        const [unit] = await findUnits(this.engine, organizationId, { id: companyId }, ['id', 'name']);
        const name = unit?.name;
        return typeof name === 'string' && name !== '' ? name : undefined;
    }

    /** Said once, until a name can be read again. */
    private reportUnreadable(companyId: string, err: unknown): void {
        if (this.unreadable) return;
        this.unreadable = true;
        this.warn(
            `[webhook-auto-enqueuer] the name of company '${companyId}' could not be read from ${COMPANY_OBJECT}: `
                + 'webhooks are delivered without the company name (`owningCompanyName`) and still carry its id '
                + '(`owningCompanyId`). Said once until a name can be read again.',
            { companyId, err: (err as Error)?.message ?? err },
        );
    }
}

/** The Company field's name in the writer's language, as this package translates it. */
function companyLabel(locale: string | undefined): string {
    const matched = locale === undefined ? undefined : resolveBundleLocale(WebhooksTranslations, locale);
    const data = matched === undefined ? undefined : WebhooksTranslations[matched];
    return data?.objects?.[WEBHOOK_OBJECT]?.fields?.[WEBHOOK_COMPANY_FIELD]?.label ?? 'Company';
}

/** A refusal on the Company field. `sentence` gives its words, from the field's name. */
function refusal(ctx: any, unit: string, sentence: (label: string, locale: string | undefined) => string): ValidationError {
    const locale = ctx?.session?.locale;
    const label = companyLabel(locale);
    return new ValidationError([
        { field: WEBHOOK_COMPANY_FIELD, code: 'invalid_value', message: sentence(label, locale), label, value: unit },
    ]);
}

/** Refusal of a unit no record can belong to, named as the writer reads it. */
function refusedUnit(ctx: any, unit: string, name: string | undefined): ValidationError {
    return refusal(ctx, unit, (label, locale) => renderValidationMessage(
        { messageKey: 'owning_company_invalid', label, field: WEBHOOK_COMPANY_FIELD, params: { value: name ?? unit } },
        { locale },
    ));
}

/**
 * Why a webhook limited to a company is refused on an object whose records have
 * none, by language. `label` is the Company field's name in that language.
 */
const NO_COMPANY_ON_RECORDS: Record<string, (label: string, object: string) => string> = {
    en: (label, object) => `${label}: records of '${object}' belong to no company, so this webhook would never send anything. Leave ${label} empty, or choose another object.`,
    'zh-CN': (label, object) => `${label}:“${object}”的记录不属于任何公司,因此这个 Webhook 永远不会发送内容。请将“${label}”留空,或选择其他对象。`,
    'zh-Hant': (label, object) => `${label}：「${object}」的記錄不屬於任何公司，因此這個 Webhook 永遠不會傳送內容。請將「${label}」留空，或選擇其他物件。`,
    'ja-JP': (label, object) => `${label}:「${object}」のレコードはどの会社にも属さないため、この Webhook は何も送信しません。「${label}」を空欄にするか、別のオブジェクトを選択してください。`,
    'es-ES': (label, object) => `${label}: los registros de «${object}» no pertenecen a ninguna empresa, por lo que este webhook nunca enviaría nada. Deje «${label}» vacío o elija otro objeto.`,
    ar: (label, object) => `${label}: سجلات «${object}» لا تنتمي إلى أي شركة، لذلك لن يرسل هذا الـ Webhook أي شيء أبدًا. اترك «${label}» فارغًا أو اختر كائنًا آخر.`,
    fr: (label, object) => `${label} : les enregistrements de « ${object} » n’appartiennent à aucune entreprise, ce webhook n’enverrait donc jamais rien. Laissez « ${label} » vide ou choisissez un autre objet.`,
    'pt-BR': (label, object) => `${label}: os registros de “${object}” não pertencem a nenhuma empresa, portanto este webhook nunca enviaria nada. Deixe “${label}” em branco ou escolha outro objeto.`,
    ru: (label, object) => `${label}: записи «${object}» не принадлежат ни одной компании, поэтому этот вебхук никогда ничего не отправит. Оставьте поле «${label}» пустым или выберите другой объект.`,
    de: (label, object) => `${label}: Datensätze von „${object}“ gehören zu keinem Unternehmen, daher würde dieser Webhook nie etwas senden. Lassen Sie „${label}“ leer oder wählen Sie ein anderes Objekt.`,
    ko: (label, object) => `${label}: “${object}”의 레코드는 어떤 회사에도 속하지 않으므로 이 웹훅은 아무것도 보내지 않습니다. “${label}”을(를) 비워 두거나 다른 개체를 선택하세요.`,
};

/** Refusal of an object whose records have no company, in the writer's language. */
function refusedObject(ctx: any, unit: string, object: string): ValidationError {
    return refusal(ctx, unit, (label, locale) => {
        const matched = locale === undefined ? undefined : resolveBundleLocale(NO_COMPANY_ON_RECORDS, locale);
        return NO_COMPANY_ON_RECORDS[matched ?? 'en'](label, object);
    });
}

/**
 * Does the platform write a company on this object's records? The question the
 * insert's stamp asks, and so what an event can name a company of. `true` for an
 * object no package registers here: nothing is known about it.
 */
function recordsNameACompany(engine: GateEngine, objectName: string): boolean {
    const schema = engine.getSchema?.(objectName);
    return !schema || carriesCompanyColumn(schema);
}

interface GateEngine extends Pick<IDataEngine, 'find'> {
    getSchema?(objectName: string): unknown;
    registerHook(event: string, handler: (ctx: any) => any, options?: Record<string, any>): void;
    unregisterHooksByPackage(packageId: string): number;
}

export const WEBHOOK_COMPANY_GATE_PACKAGE = 'plugin-webhooks:company-gate';

/**
 * The unit as the writer reads it: through the hook's `api`, which carries the
 * write's own context, a system one included. `undefined` = that read returns no
 * such unit, a refused read included. A read that failed throws, so it refuses
 * the write instead of passing for an answer.
 */
async function unitTheWriterReads(ctx: any, unit: string): Promise<any> {
    try {
        return (await ctx.api.object(COMPANY_OBJECT).findOne({ where: { id: unit } })) ?? undefined;
    } catch (err) {
        if (resolveThrownHttpError(err).status < 500) return undefined;
        throw err;
    }
}

/** The one organization a write is judged in, or `undefined` where its caller and its row name two. */
function organizationOf(ctx: any): string | null | undefined {
    const caller = ctx?.session?.organizationId || undefined;
    const row = ctx?.previous?.organization_id || ctx?.input?.data?.organization_id || undefined;
    if (caller !== undefined && row !== undefined && String(caller) !== String(row)) return undefined;
    return caller ?? row ?? null;
}

/**
 * Refuse a webhook that would read active in Setup and never send anything:
 *
 *  - limited to a unit no record can belong to, where the writer's own read
 *    returns that unit: a department, the top unit of a group, a unit of another
 *    organization. Judged by the rule that judges a record's own company
 *    (`judgeOwningCompanies`);
 *  - limited to a company on an object whose records name none
 *    ({@link recordsNameACompany}).
 *
 * ⛔ This runs ahead of the engine's reference check, so it judges a unit only
 * once the writer's own read returned it. One it does not return is left to that
 * check, which answers a unit the writer cannot read as one that exists nowhere.
 *
 * What a system write (a seed, an import, a flow run as the system) may store:
 * that check leaves a system write's missing unit alone, as for any lookup, so
 * the id of a unit that exists nowhere is stored. Where a wall stands between
 * organizations, so is the id of another organization's unit, because the
 * write's own read does not return it; without a wall that unit is read and
 * refused. Such a webhook sends nothing: no record belongs to the unit.
 *
 * Only a new choice is judged, so a webhook whose company became a department
 * later can still be edited and switched off. A system write is judged too, as
 * in the sibling gates.
 */
export function bindWebhookCompanyGate(engine: GateEngine): void {
    if (typeof engine?.registerHook !== 'function') return;

    const handler = async (ctx: any) => {
        const data = ctx?.input?.data;
        if (!data || typeof data !== 'object') return;
        const stored = (field: string) => String(ctx?.previous?.[field] ?? '');
        const chosen = (field: string) => (data[field] === undefined ? stored(field) : String(data[field] ?? ''));
        const unit = chosen(WEBHOOK_COMPANY_FIELD);
        if (unit === '') return;
        const object = chosen(WEBHOOK_TARGET_FIELD);
        const newUnit = unit !== stored(WEBHOOK_COMPANY_FIELD);

        if ((newUnit || object !== stored(WEBHOOK_TARGET_FIELD)) && object !== '' && !recordsNameACompany(engine, object)) {
            throw refusedObject(ctx, unit, object);
        }
        if (!newUnit) return;

        const read = await unitTheWriterReads(ctx, unit);
        if (read === undefined) return;
        const organizationId = organizationOf(ctx);
        if (organizationId === undefined) throw refusedUnit(ctx, unit, undefined);
        const units = (where: Record<string, unknown>) =>
            findUnits(engine, organizationId, where, OWNING_COMPANY_UNIT_FIELDS) as Promise<OwningCompanyUnit[]>;
        const reader: OwningCompanyReader = {
            companies: () => units({ kind: 'company' }),
            units: (ids) => units({ id: { $in: [...ids] } }),
        };
        if ((await judgeOwningCompanies([unit], reader)).get(unit) === true) return;
        // A system read may return a unit of another organization, which is not named.
        const ours = (read.organization_id ?? null) === organizationId;
        throw refusedUnit(ctx, unit, ours && typeof read.name === 'string' && read.name !== '' ? read.name : undefined);
    };

    for (const event of ['beforeInsert', 'beforeUpdate'] as const) {
        engine.registerHook(event, handler, {
            object: WEBHOOK_OBJECT,
            packageId: WEBHOOK_COMPANY_GATE_PACKAGE,
            priority: 60,
        });
    }
}

/** Remove the gate, for the plugin's `destroy()`. */
export function unbindWebhookCompanyGate(engine: Pick<GateEngine, 'unregisterHooksByPackage'>): void {
    if (typeof engine?.unregisterHooksByPackage === 'function') {
        engine.unregisterHooksByPackage(WEBHOOK_COMPANY_GATE_PACKAGE);
    }
}
