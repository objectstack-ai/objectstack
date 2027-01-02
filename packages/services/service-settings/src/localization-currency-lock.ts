// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The home-currency lock (ADR-0144 D4 with its note of 2026-12-28,
 * multi-currency M1-3).
 *
 * The organization's home currency is `localization.currency`. An
 * administrator chooses it, and it is fixed from the first exchange rate or
 * the first stored row of an object that declares a home amount (ruling
 * record 8142681234 on objectstack#46460, 「管理员确认，首笔金额后锁定」).
 * Changing it after that relabels every amount already converted into it: a
 * stored home amount and its rate were computed against the old code, and
 * nothing would recompute them. A declaration alone holds nothing: no amount
 * has been converted while no row is stored.
 *
 *  - **The write is refused.** {@link localizationCurrencyWritePredicate} is the
 *    key's settings write predicate. With no record in the database, a change
 *    to a set value (another code, or a clear) is refused while the
 *    organization holds data in the currency ({@link readCurrencyHold}): a
 *    `sys_exchange_rate` row, a row of an object that declares
 *    `currencyConfig.homeAmount` on a field, or such a row in the recycle bin.
 *    The refusal names the objects and the rates, and no row.
 *  - **A row holds the lock whatever its amount.** A row whose amount is empty
 *    counts: the ruling says "a stored row", the first-use record is written at
 *    any row, and asking for a filled amount would read a large table through.
 *  - **A read that fails is not "no rows".** A table that does not exist yet
 *    holds no row. Any other failure refuses the change and names the object
 *    that could not be read.
 *  - **A recorded currency is refused as before.** Once the currency is recorded
 *    in the database (`localization-currency-record.ts`), a change is refused
 *    while the record stands, whether or not anything registered still uses
 *    it, with the sentences and on the judgement it had before the lock
 *    followed the data: rows an uninstall kept hold amounts converted into it
 *    (ruling record 7957706910 on objectstack#42881, 「记录过币种就永远不许改」).
 *  - **The page says so.** {@link localizationCurrencyLiveStatus} heads the
 *    Localization page with what holds the currency, in the caller's language,
 *    and with what lifts the lock, in the refusal's own sentence.
 *
 * Setting the currency while it is UNSET is not a change of home currency:
 * nothing has been converted into a currency that does not exist, so that
 * write passes, and the page asks for it (ADR-0144 Open item 4: the lock never
 * invents a default, and never blocks choosing one).
 *
 * The data is read at each ask, never a flag recorded at boot, and never on a
 * record save: one `limit 1` read for each declaring object, no count of its
 * table. Each organization is judged by the rows that carry its id, and by
 * the rows of no organization: such a row is converted into the currency a
 * caller that names no organization is answered, which can be this
 * organization's. The reads are the system's, so a row the administrator may
 * not read still holds the lock.
 *
 * A change that passes here can still meet the first amount: a writer whose
 * unit is open while the save reads sees no row of it. The record closes that
 * (`localization-currency-record.ts`, "First use"): the writer records the
 * currency in its own unit before it converts, and the record then decides
 * over the saved value.
 */

import { resolveLocale } from '@objectstack/core';
import { isMissingTableError } from '@objectstack/types';
import { arabicCount, russianCount, type SettingsCopyLocale } from './settings-copy-locale.js';
import type { CurrencyLockObjectLabel } from './currency-lock-object-labels.js';
import type {
  SettingsLiveStatus,
  SettingsLiveStatusProvider,
  SettingsWritePredicate,
} from './settings-service.types.js';

/** The rate table of multi-currency M1-1, owned by `@objectstack/platform-objects`. */
export const EXCHANGE_RATE_OBJECT = 'sys_exchange_rate';

/** The recycle bin's table (ADR-0148): an entry keeps the rows of one delete until it is purged. */
export const RECYCLE_BIN_OBJECT = 'sys_recycle_bin';

/** The engine surface the lock reads: a count, a row read, and the object registry. */
export interface CurrencyUsageEngine {
  count(
    objectName: string,
    query?: { where?: Record<string, unknown>; context?: Record<string, unknown> },
  ): Promise<number>;
  /** The row read behind {@link readCurrencyHold}; an engine without it holds every declaring object unread. */
  find?(
    objectName: string,
    query?: { where?: Record<string, unknown>; fields?: string[]; limit?: number; context?: Record<string, unknown> },
  ): Promise<unknown[]>;
  registry?: {
    getAllObjects?(): ReadonlyArray<unknown>;
    getObject?(name: string): unknown;
    /** Be told that a package body was registered (`SchemaRegistry#onPackageInstalled`); answers the unsubscribe. */
    onPackageInstalled?(listener: (packageId: string) => void): () => void;
  };
}

/** What uses the home currency of one organization. */
export interface CurrencyUsage {
  /** Objects declaring `currencyConfig.homeAmount` on a field, in registry order. */
  objects: Array<{ name: string; label: string }>;
  /** The organization's `sys_exchange_rate` rows. */
  exchangeRates: number;
}

const SYSTEM_CONTEXT = Object.freeze({ isSystem: true as const });

type AnyRecord = Record<string, unknown>;
const isRecord = (v: unknown): v is AnyRecord => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Does any field of this object declare a home amount? */
export function declaresHomeAmount(schema: AnyRecord): boolean {
  const fields = isRecord(schema.fields) ? schema.fields : {};
  return Object.values(fields).some(
    (def) => isRecord(def) && isRecord(def.currencyConfig) && isRecord(def.currencyConfig.homeAmount),
  );
}

/**
 * Read what uses the home currency. `organizationId` is the organization whose
 * rate rows count: an id, or `null` in a composition with no organization
 * object, whose rows carry none. Objects are deployment metadata, so every
 * organization sees the same ones.
 *
 * A composition that does not register `sys_exchange_rate` holds no rate rows.
 * Any other failure of the count propagates: the lock does not guess.
 */
export async function readCurrencyUsage(
  engine: CurrencyUsageEngine,
  organizationId: string | null,
): Promise<CurrencyUsage> {
  const objects: CurrencyUsage['objects'] = [];
  for (const schema of engine.registry?.getAllObjects?.() ?? []) {
    if (!isRecord(schema) || typeof schema.name !== 'string' || !declaresHomeAmount(schema)) continue;
    objects.push({ name: schema.name, label: typeof schema.label === 'string' ? schema.label : schema.name });
  }
  const registered = typeof engine.registry?.getObject === 'function'
    ? Boolean(engine.registry.getObject(EXCHANGE_RATE_OBJECT))
    : true;
  const exchangeRates = registered
    ? await engine.count(EXCHANGE_RATE_OBJECT, {
      // The organization filter is explicit: a system read carries no
      // organization, so nothing else scopes it.
      ...(organizationId !== null ? { where: { organization_id: organizationId } } : {}),
      context: SYSTEM_CONTEXT,
    })
    : 0;
  return { objects, exchangeRates };
}

/** Is the home currency used: an object declares a home amount, or a rate row exists? */
export const isCurrencyUsed = (usage: CurrencyUsage): boolean => usage.objects.length > 0 || usage.exchangeRates > 0;

/** What holds the home currency of one organization: stored data, never a declaration. */
export interface CurrencyHold {
  /** Objects declaring a home amount that hold a row, live or in the recycle bin, in registry order. */
  objects: Array<{ name: string; label: string }>;
  /** The organization's `sys_exchange_rate` rows. */
  exchangeRates: number;
  /** Objects declaring a home amount whose rows could not be read: not "no rows". */
  unread: Array<{ name: string; label: string }>;
}

/** Does stored data hold the currency? Asked once nothing is {@link CurrencyHold.unread}. */
export const holdsCurrency = (hold: CurrencyHold): boolean => hold.objects.length > 0 || hold.exchangeRates > 0;

/** The relation targets of `names`, transitively: the objects a delete can take a row of one of them into the bin under. */
export function binAncestorsOf(schemaOf: (name: string) => unknown, names: readonly string[]): string[] {
  const seen = new Set<string>(names);
  const queue = [...names];
  while (queue.length > 0) {
    const schema = schemaOf(queue.shift()!);
    for (const def of Object.values(isRecord(schema) && isRecord(schema.fields) ? schema.fields : {})) {
      if (!isRecord(def) || (def.type !== 'master_detail' && def.type !== 'lookup')) continue;
      if (typeof def.reference !== 'string' || seen.has(def.reference)) continue;
      seen.add(def.reference);
      queue.push(def.reference);
    }
  }
  return [...seen].filter((name) => !names.includes(name));
}

/**
 * Read what holds the home currency of one organization (see the header): the
 * rate rows as {@link readCurrencyUsage} counts them, and, for each object
 * declaring a home amount, whether one row is stored. `organizationId` is an
 * id, or `null` in a composition with no organization object, where every row
 * counts.
 *
 * A row in the recycle bin is restored with the amounts it was deleted with
 * (ADR-0148 D2), so it holds the lock until it is purged: an entry of a
 * declaring object, or an entry of more than one row under an object a delete
 * can take a declaring row with (a superset: the entry's other rows are not
 * opened).
 *
 * A table not created yet holds no row. Any other failed read of an object
 * names it in `unread`; a failed read of the rates or of the bin propagates,
 * as the rate count always did.
 */
export async function readCurrencyHold(
  engine: CurrencyUsageEngine,
  organizationId: string | null,
): Promise<CurrencyHold> {
  const { exchangeRates } = await readCurrencyUsage(engine, organizationId);
  const hold: CurrencyHold = { objects: [], exchangeRates, unread: [] };
  const schemas = new Map<string, AnyRecord>();
  for (const schema of engine.registry?.getAllObjects?.() ?? []) {
    if (isRecord(schema) && typeof schema.name === 'string') schemas.set(schema.name, schema);
  }
  const declaring = [...schemas.values()].filter(declaresHomeAmount);
  if (declaring.length === 0) return hold;
  const labelled = (schema: AnyRecord) =>
    ({ name: String(schema.name), label: typeof schema.label === 'string' ? schema.label : String(schema.name) });
  const find = typeof engine.find === 'function' ? engine.find.bind(engine) : undefined;
  if (!find) {
    hold.unread = declaring.map(labelled);
    return hold;
  }
  const one = async (object: string, where: Record<string, unknown>, scoped: boolean): Promise<boolean> => {
    // The organization filter is explicit: a system read carries no
    // organization, so nothing else scopes it.
    const scopes = scoped && organizationId !== null ? [{ organization_id: organizationId }, { organization_id: null }] : [{}];
    for (const scope of scopes) {
      try {
        const rows = await find(object, { where: { ...where, ...scope }, fields: ['id'], limit: 1, context: SYSTEM_CONTEXT });
        if (Array.isArray(rows) && rows.length > 0) return true;
      } catch (error) {
        if (!isMissingTableError(error, object)) throw error;
      }
    }
    return false;
  };
  const names = declaring.map((schema) => String(schema.name));
  const binned = new Set<string>();
  if (engine.registry?.getObject?.(RECYCLE_BIN_OBJECT) ?? schemas.get(RECYCLE_BIN_OBJECT)) {
    for (const name of names) {
      if (await one(RECYCLE_BIN_OBJECT, { object_name: name }, true)) binned.add(name);
    }
    const ancestors = binned.size < names.length
      ? binAncestorsOf((name) => schemas.get(name) ?? engine.registry?.getObject?.(name), names)
      : [];
    if (ancestors.length > 0 && (await one(RECYCLE_BIN_OBJECT, { object_name: { $in: ancestors }, record_count: { $gt: 1 } }, true))) {
      // The entry's rows are not opened, so every declaring object may be among them.
      for (const name of names) binned.add(name);
    }
  }
  for (const schema of declaring) {
    const name = String(schema.name);
    if (binned.has(name)) {
      hold.objects.push(labelled(schema));
      continue;
    }
    try {
      if (await one(name, {}, isRecord(schema.fields) && 'organization_id' in schema.fields)) hold.objects.push(labelled(schema));
    } catch {
      hold.unread.push(labelled(schema));
    }
  }
  return hold;
}

/** An unset currency: nothing, or the empty string. */
export const isUnset = (value: unknown): boolean => value === null || value === undefined || value === '';

// ── Copy ─────────────────────────────────────────────────────────────────

/** How many object labels a sentence lists before it elides the rest. */
const LISTED_OBJECTS = 5;

interface CurrencyLockCopy {
  objects(count: number, labels: string): string;
  rates(count: number): string;
  and: string;
  listSeparator: string;
  /**
   * What lifts the lock (ADR-0144 D4), one sentence. The refusal and the page
   * both say it, so the two never disagree on whether the lock can lift.
   */
  lifts: string;
  /**
   * What lifts the lock while no record stands and stored data holds it: the
   * data going, the recycle bin included.
   */
  liftsStored: string;
  /** The refusal while an object's rows cannot be read: it is not known whether amounts are stored. */
  unread(current: string, labels: string): string;
  /**
   * How to clear each kind of use, said after `lifts` for the kinds present
   * (see {@link liftsFor}): where the exchange rates are deleted, sample rows
   * included, and that an app whose amounts are stored is uninstalled with
   * its data.
   */
  clearRates: string;
  clearObjects: string;
  /** What joins two sentences: a space, or nothing where sentences end in a full-width stop. */
  sentenceGap: string;
  refusal(current: string, usage: string, lifts: string): string;
  /**
   * A record stands and nothing registered uses the currency: why it is locked,
   * said by the refusal and by the page. It names no usage, for there is none.
   */
  recorded(current: string): string;
  lockedLabel(current: string): string;
  lockedText(usage: string, lifts: string): string;
  /** The value is pinned by the environment: the pin, not the usage, is why it cannot change here. */
  pinnedText(usage: string): string;
  unsetLabel: string;
  unsetText(usage: string): string;
  /**
   * Where the default currency is chosen, as the Setup menu and the page name
   * it in this language: app, group, page, field. One literal on one line, so
   * `setup-paths-in-runtime-text.pin.test.ts` holds it to the live menu.
   */
  settingPath: string;
  /**
   * A record whose amount could not be converted because no default currency
   * is chosen (`ERR_HOME_CURRENCY_UNSET`, objectstack#46460): said to the
   * person who saved it, who is often not the administrator who can choose.
   */
  amountUnset(path: string): string;
  /** The same refusal where the setting holds `held`, which is not a currency code. */
  amountHeldInvalid(path: string, held: string): string;
}

/**
 * The lock's copy, one entry per language on the platform locale table
 * ({@link SettingsCopyLocale}). Kept here and not in that bundle: the
 * sentences are computed per request with counts and names, and the console's
 * banner lookup would replace a computed live-status text with a fixed one
 * (`SETTINGS_LIVE_STATUS_BANNER_ID`).
 */
export const CURRENCY_LOCK_COPY: Record<SettingsCopyLocale, CurrencyLockCopy> = {
  en: {
    objects: (n, labels) => `${n} ${n === 1 ? 'object' : 'objects'} (${labels})`,
    rates: (n) => `${n} ${n === 1 ? 'exchange rate' : 'exchange rates'}`,
    and: ' and ',
    listSeparator: ', ',
    lifts: 'It can change again only once no exchange rate is recorded and no object declares a home-currency amount.',
    liftsStored:
      'It can change again only once no exchange rate is recorded and no record is stored in an object with a home-currency amount, the recycle bin included.',
    unread: (current, labels) =>
      `The default currency stays ${current} for now: ${labels} could not be read, so it cannot be told whether amounts are stored in it. Try again once the data can be read.`,
    clearRates: 'Exchange rates, sample rows included, are deleted under Company Settings → Exchange Rates.',
    clearObjects:
      "An object's home-currency amount is declared by the app that defines the object. Once such amounts are stored, " +
      'uninstall that app together with its data to free the currency.',
    sentenceGap: ' ',
    refusal: (current, usage, lifts) =>
      `The default currency is locked at ${current} because it is in use by ${usage}. ` +
      `Changing it would relabel every amount already converted into it. ${lifts}`,
    recorded: (current) =>
      `The default currency is locked at ${current}: this database has recorded it as the currency its amounts were converted into, and changing it would relabel them.` +
      ' To use another home currency, start with a new database.',
    lockedLabel: (current) => `Default currency locked: ${current}`,
    lockedText: (usage, lifts) => `In use by ${usage}. Converted amounts are stored in this currency. ${lifts}`,
    pinnedText: (usage) =>
      'Pinned by the platform administrator, so it cannot be changed here. ' +
      `In use by ${usage}; converted amounts are stored in this currency.`,
    unsetLabel: 'No default currency set',
    unsetText: (usage) =>
      'Exchange rates and home-currency amounts need a default currency, and none is set. ' +
      `In use: ${usage}. Choose it below; it can be changed until the first exchange rate or the first record with a home-currency amount is stored.`,
    settingPath: 'Setup → Company Settings → Language & Region → Default currency',
    amountUnset: (path) =>
      `This record was not saved: it holds an amount that is converted into the organization's default currency, and no default currency is chosen yet. An administrator chooses it under ${path}. Then save again.`,
    amountHeldInvalid: (path, held) =>
      `This record was not saved: it holds an amount that is converted into the organization's default currency, and that setting holds '${held}', which is not a currency code. An administrator corrects it under ${path}. Then save again.`,
  },
  'zh-CN': {
    objects: (n, labels) => `${n} 个对象（${labels}）`,
    rates: (n) => `${n} 条汇率`,
    and: '和 ',
    listSeparator: '、',
    lifts: '只有在不再有任何汇率记录、也没有任何对象声明本位币金额之后，才能修改。',
    liftsStored:
      '只有在不再有任何汇率记录，且带本位币金额的对象中不再存有任何记录（包括回收站）之后，才能修改。',
    unread: (current, labels) =>
      `默认货币暂时保持为 ${current}：无法读取${labels}，因此无法判断是否已有金额以该币种存储。请在数据可以读取后重试。`,
    clearRates: '汇率记录（包括示例数据）可在「公司设置 → 汇率」中删除。',
    clearObjects:
      '对象的本位币金额由定义该对象的应用声明。一旦存有这类金额，需要将该应用连同其数据一起卸载，才能解除锁定。',
    sentenceGap: '',
    refusal: (current, usage, lifts) =>
      `默认货币已锁定为 ${current}：它已被 ${usage}使用。修改它会给所有已换算成该币种的金额换上错误的币种。${lifts}`,
    recorded: (current) =>
      `默认货币已锁定为 ${current}：此数据库已将它记录为金额换算所用的币种，修改它会给这些金额换上错误的币种。` +
      '如需使用其他本位币，请使用新的数据库。',
    lockedLabel: (current) => `默认货币已锁定：${current}`,
    lockedText: (usage, lifts) => `已被 ${usage}使用。换算后的金额都以该币种存储。${lifts}`,
    pinnedText: (usage) => `此值已由平台管理员固定，无法在这里修改。已被 ${usage}使用，换算后的金额都以该币种存储。`,
    unsetLabel: '尚未设置默认货币',
    unsetText: (usage) =>
      `汇率和本位币金额都需要默认货币，但目前尚未设置。使用情况：${usage}。请在下方选择；在存入第一条汇率或第一条带本位币金额的记录之前，还可以修改。`,
    settingPath: '系统设置 → 公司设置 → 语言与区域 → 默认货币',
    amountUnset: (path) =>
      `此记录未保存：其中的金额需要换算成组织的默认货币，但目前尚未选择默认货币。请管理员在「${path}」中选择，然后重新保存。`,
    amountHeldInvalid: (path, held) =>
      `此记录未保存：其中的金额需要换算成组织的默认货币，但该设置的值“${held}”不是有效的币种代码。请管理员在「${path}」中更正，然后重新保存。`,
  },
  'ja-JP': {
    objects: (n, labels) => `${n} 件のオブジェクト（${labels}）`,
    rates: (n) => `${n} 件の為替レート`,
    and: 'と ',
    listSeparator: '、',
    lifts: '為替レートが 1 件もなく、基準通貨の金額を宣言するオブジェクトもなくなった場合にのみ変更できます。',
    liftsStored:
      '為替レートが 1 件もなく、基準通貨の金額を持つオブジェクトにレコードが 1 件も残っていない（ごみ箱を含む）場合にのみ変更できます。',
    unread: (current, labels) =>
      `既定の通貨は当面 ${current} のままです。${labels}を読み取れなかったため、この通貨で保存された金額があるかどうかを判断できません。データを読み取れるようになってから、もう一度お試しください。`,
    clearRates: '為替レートは、サンプルデータも含めて「会社設定 → 為替レート」で削除できます。',
    clearObjects:
      'オブジェクトの基準通貨の金額は、そのオブジェクトを定義するアプリが宣言しています。この金額が保存された後にロックを解除するには、そのアプリをデータごとアンインストールしてください。',
    sentenceGap: '',
    refusal: (current, usage, lifts) =>
      `既定の通貨は ${current} でロックされています。${usage}で使用されているためです。` +
      `変更すると、この通貨に換算済みのすべての金額に誤った通貨が付きます。${lifts}`,
    recorded: (current) =>
      `既定の通貨は ${current} でロックされています。このデータベースには、金額の換算先の通貨として記録されており、変更するとそれらの金額に誤った通貨が付きます。` +
      '別の基準通貨を使用するには、新しいデータベースで開始してください。',
    lockedLabel: (current) => `既定の通貨はロックされています: ${current}`,
    lockedText: (usage, lifts) => `${usage}で使用中です。換算後の金額はこの通貨で保存されます。${lifts}`,
    pinnedText: (usage) =>
      'プラットフォーム管理者によって固定されているため、ここでは変更できません。' +
      `${usage}で使用中で、換算後の金額はこの通貨で保存されます。`,
    unsetLabel: '既定の通貨が設定されていません',
    unsetText: (usage) =>
      '為替レートと基準通貨の金額には既定の通貨が必要ですが、まだ設定されていません。' +
      `使用状況: ${usage}。下で選択してください。最初の為替レート、または基準通貨の金額を持つ最初のレコードが保存されるまでは変更できます。`,
    settingPath: 'セットアップ → 会社設定 → 言語と地域 → 既定の通貨',
    amountUnset: (path) =>
      `このレコードは保存されませんでした。金額を組織の既定の通貨に換算する必要がありますが、既定の通貨がまだ選択されていません。管理者が「${path}」で選択してから、もう一度保存してください。`,
    amountHeldInvalid: (path, held) =>
      `このレコードは保存されませんでした。金額を組織の既定の通貨に換算する必要がありますが、その設定の値「${held}」は通貨コードではありません。管理者が「${path}」で修正してから、もう一度保存してください。`,
  },
  'es-ES': {
    objects: (n, labels) => `${n} ${n === 1 ? 'objeto' : 'objetos'} (${labels})`,
    rates: (n) => `${n} ${n === 1 ? 'tipo de cambio' : 'tipos de cambio'}`,
    and: ' y ',
    listSeparator: ', ',
    lifts:
      'Solo podrá cambiarse cuando no quede ningún tipo de cambio y ningún objeto declare un importe en la moneda principal.',
    liftsStored:
      'Solo podrá cambiarse cuando no quede ningún tipo de cambio ni ningún registro, tampoco en la papelera, en un objeto con importe en la moneda principal.',
    unread: (current, labels) =>
      `La moneda predeterminada sigue siendo ${current} por ahora: no se pudo leer ${labels}, así que no se sabe si hay importes guardados en ella. Inténtelo de nuevo cuando los datos puedan leerse.`,
    clearRates: 'Los tipos de cambio, incluidos los de ejemplo, se eliminan en Configuración de la empresa → Tipos de cambio.',
    clearObjects:
      'El importe en la moneda principal de un objeto lo declara la aplicación que define el objeto. Una vez guardados esos importes, desinstale esa aplicación junto con sus datos para liberar la moneda.',
    sentenceGap: ' ',
    refusal: (current, usage, lifts) =>
      `La moneda predeterminada está bloqueada en ${current} porque está en uso en ${usage}. ` +
      `Cambiarla volvería a etiquetar todos los importes ya convertidos a ella. ${lifts}`,
    recorded: (current) =>
      `La moneda predeterminada está bloqueada en ${current}: esta base de datos la ha registrado como la moneda a la que se convirtieron sus importes, y cambiarla volvería a etiquetarlos.` +
      ' Para usar otra moneda principal, empiece con una base de datos nueva.',
    lockedLabel: (current) => `Moneda predeterminada bloqueada: ${current}`,
    lockedText: (usage, lifts) => `En uso en ${usage}. Los importes convertidos se guardan en esta moneda. ${lifts}`,
    pinnedText: (usage) =>
      'Fijada por el administrador de la plataforma: no se puede cambiar aquí. ' +
      `En uso en ${usage}; los importes convertidos se guardan en esta moneda.`,
    unsetLabel: 'No hay moneda predeterminada',
    unsetText: (usage) =>
      'Los tipos de cambio y los importes en la moneda principal necesitan una moneda predeterminada, ' +
      `y no hay ninguna. En uso: ${usage}. Elíjala abajo; podrá cambiarla hasta que se guarde el primer tipo de cambio o el primer registro con un importe en la moneda principal.`,
    settingPath: 'Configuración → Configuración de la empresa → Idioma y región → Moneda predeterminada',
    amountUnset: (path) =>
      `Este registro no se guardó: contiene un importe que se convierte a la moneda predeterminada de la organización, y aún no se ha elegido ninguna. Un administrador la elige en ${path}. Después, guarde de nuevo.`,
    amountHeldInvalid: (path, held) =>
      `Este registro no se guardó: contiene un importe que se convierte a la moneda predeterminada de la organización, y ese ajuste contiene «${held}», que no es un código de moneda. Un administrador lo corrige en ${path}. Después, guarde de nuevo.`,
  },
  'zh-Hant': {
    objects: (n, labels) => `${n} 個物件（${labels}）`,
    rates: (n) => `${n} 筆匯率`,
    and: '和 ',
    listSeparator: '、',
    lifts: '只有在不再有任何匯率紀錄、也沒有任何物件宣告本位幣金額之後，才能修改。',
    liftsStored:
      '只有在不再有任何匯率紀錄，且帶本位幣金額的物件中不再存有任何紀錄（包括資源回收筒）之後，才能修改。',
    unread: (current, labels) =>
      `預設貨幣暫時維持為 ${current}：無法讀取${labels}，因此無法判斷是否已有金額以該幣別儲存。請在資料可以讀取後重試。`,
    clearRates: '匯率紀錄（包括範例資料）可在「公司設定 → 匯率」中刪除。',
    clearObjects:
      '物件的本位幣金額由定義該物件的應用程式宣告。一旦存有這類金額，需要將該應用程式連同其資料一起解除安裝，才能解除鎖定。',
    sentenceGap: '',
    refusal: (current, usage, lifts) =>
      `預設貨幣已鎖定為 ${current}：它已被 ${usage}使用。修改它會讓所有已換算成該幣別的金額標上錯誤的幣別。${lifts}`,
    recorded: (current) =>
      `預設貨幣已鎖定為 ${current}：此資料庫已將它記錄為金額換算所用的幣別，修改它會讓這些金額標上錯誤的幣別。` +
      '如需使用其他本位幣，請使用新的資料庫。',
    lockedLabel: (current) => `預設貨幣已鎖定：${current}`,
    lockedText: (usage, lifts) => `已被 ${usage}使用。換算後的金額都以該幣別儲存。${lifts}`,
    pinnedText: (usage) => `此值已由平台管理員固定，無法在這裡修改。已被 ${usage}使用，換算後的金額都以該幣別儲存。`,
    unsetLabel: '尚未設定預設貨幣',
    unsetText: (usage) =>
      `匯率和本位幣金額都需要預設貨幣，但目前尚未設定。使用情況：${usage}。請在下方選擇；在存入第一筆匯率或第一筆帶本位幣金額的紀錄之前，還可以修改。`,
    settingPath: '系統設定 → 公司設定 → 語言與地區 → 預設貨幣',
    amountUnset: (path) =>
      `此記錄未儲存：其中的金額需要換算為組織的預設貨幣，但目前尚未選擇預設貨幣。請管理員在「${path}」中選擇，然後重新儲存。`,
    amountHeldInvalid: (path, held) =>
      `此記錄未儲存：其中的金額需要換算為組織的預設貨幣，但該設定的值「${held}」不是有效的貨幣代碼。請管理員在「${path}」中更正，然後重新儲存。`,
  },
  ar: {
    objects: (n, labels) =>
      `${arabicCount(n, { one: 'كائن واحد', two: 'كائنان', few: 'كائنات', many: 'كائنًا', other: 'كائن' })} (${labels})`,
    rates: (n) =>
      arabicCount(n, { one: 'سعر صرف واحد', two: 'سعرا صرف', few: 'أسعار صرف', many: 'سعر صرف', other: 'سعر صرف' }),
    and: ' و',
    listSeparator: '، ',
    lifts:
      'لا يمكن تغييرها مجددًا إلا عندما لا يبقى أي سعر صرف مسجّل ولا يعلن أي كائن عن مبلغ بالعملة الأساسية.',
    liftsStored:
      'لا يمكن تغييرها مجددًا إلا عندما لا يبقى أي سعر صرف مسجّل ولا أي سجل، حتى في سلة المحذوفات، في كائن له مبلغ بالعملة الأساسية.',
    unread: (current, labels) =>
      `تبقى العملة الافتراضية ${current} في الوقت الحالي: تعذّرت قراءة ${labels}، لذا لا يمكن معرفة ما إذا كانت هناك مبالغ مخزّنة بها. أعد المحاولة عندما تصبح البيانات قابلة للقراءة.`,
    clearRates: 'تُحذف أسعار الصرف، بما فيها أسعار الأمثلة، من إعدادات الشركة → أسعار الصرف.',
    clearObjects:
      'يعلن التطبيق الذي يعرّف الكائن عن مبلغه بالعملة الأساسية. وبعد تخزين هذه المبالغ، أزل تثبيت ذلك التطبيق مع بياناته لتحرير العملة.',
    sentenceGap: ' ',
    refusal: (current, usage, lifts) =>
      `العملة الافتراضية مقفلة على ${current} لأنها مستخدمة في ${usage}. تغييرها سيُعيد تسمية كل المبالغ التي ` +
      `حُوّلت إليها بالفعل. ${lifts}`,
    recorded: (current) =>
      `العملة الافتراضية مقفلة على ${current}: سجّلتها قاعدة البيانات هذه بوصفها العملة التي حُوّلت إليها مبالغها، وتغييرها سيُعيد تسمية تلك المبالغ.` +
      ' لاستخدام عملة أساسية أخرى، ابدأ بقاعدة بيانات جديدة.',
    lockedLabel: (current) => `العملة الافتراضية مقفلة: ${current}`,
    lockedText: (usage, lifts) => `مستخدمة في ${usage}. تُخزَّن المبالغ المحوّلة بهذه العملة. ${lifts}`,
    pinnedText: (usage) =>
      'ثبّت مسؤول المنصة هذه القيمة، لذا لا يمكن تغييرها هنا. ' +
      `مستخدمة في ${usage}، وتُخزَّن المبالغ المحوّلة بهذه العملة.`,
    unsetLabel: 'لم تُضبط عملة افتراضية',
    unsetText: (usage) =>
      'تحتاج أسعار الصرف والمبالغ بالعملة الأساسية إلى عملة افتراضية، ولم تُضبط أي عملة. ' +
      `الاستخدام: ${usage}. اخترها أدناه؛ ويمكن تغييرها إلى أن يُخزَّن أول سعر صرف أو أول سجل له مبلغ بالعملة الأساسية.`,
    settingPath: 'الإعداد ← إعدادات الشركة ← اللغة والمنطقة ← العملة الافتراضية',
    amountUnset: (path) =>
      `لم يُحفظ هذا السجل: فيه مبلغ يُحوَّل إلى العملة الافتراضية للمؤسسة، ولم تُختَر عملة افتراضية بعد. يختارها المسؤول من ${path}. ثم احفظ مرة أخرى.`,
    amountHeldInvalid: (path, held) =>
      `لم يُحفظ هذا السجل: فيه مبلغ يُحوَّل إلى العملة الافتراضية للمؤسسة، وقيمة هذا الإعداد «${held}» ليست رمز عملة. يصحّحها المسؤول من ${path}. ثم احفظ مرة أخرى.`,
  },
  fr: {
    objects: (n, labels) => `${n} ${n === 1 ? 'objet' : 'objets'} (${labels})`,
    rates: (n) => `${n} taux de change`,
    and: ' et ',
    listSeparator: ', ',
    lifts:
      'Elle ne pourra changer à nouveau qu’une fois qu’aucun taux de change n’est enregistré et qu’aucun objet ne ' +
      'déclare de montant en devise principale.',
    liftsStored:
      'Elle ne pourra changer à nouveau qu’une fois qu’aucun taux de change n’est enregistré et qu’aucun enregistrement, corbeille comprise, ne subsiste dans un objet comportant un montant en devise principale.',
    unread: (current, labels) =>
      `La devise par défaut reste ${current} pour l’instant : ${labels} n’a pas pu être lu, on ne peut donc pas savoir si des montants y sont stockés. Réessayez lorsque les données seront lisibles.`,
    clearRates: 'Les taux de change, exemples compris, se suppriment dans Paramètres de l’entreprise → Taux de change.',
    clearObjects:
      'Le montant en devise principale d’un objet est déclaré par l’application qui définit cet objet. Une fois de tels montants enregistrés, désinstallez cette application avec ses données pour libérer la devise.',
    sentenceGap: ' ',
    refusal: (current, usage, lifts) =>
      `La devise par défaut est verrouillée sur ${current}, car elle est utilisée par ${usage}. ` +
      `La changer réétiquetterait tous les montants déjà convertis dans cette devise. ${lifts}`,
    recorded: (current) =>
      `La devise par défaut est verrouillée sur ${current} : cette base de données l’a enregistrée comme la devise dans laquelle ses montants ont été convertis, et la changer les réétiquetterait.` +
      ' Pour utiliser une autre devise principale, partez d’une nouvelle base de données.',
    lockedLabel: (current) => `Devise par défaut verrouillée : ${current}`,
    lockedText: (usage, lifts) =>
      `Utilisée par ${usage}. Les montants convertis sont stockés dans cette devise. ${lifts}`,
    pinnedText: (usage) =>
      'Fixée par l’administrateur de la plateforme : modification impossible ici. ' +
      `Utilisée par ${usage} ; les montants convertis sont stockés dans cette devise.`,
    unsetLabel: 'Aucune devise par défaut définie',
    unsetText: (usage) =>
      'Les taux de change et les montants en devise principale nécessitent une devise par défaut, et aucune ' +
      `n’est définie. Utilisation : ${usage}. Choisissez-la ci-dessous ; elle pourra être modifiée jusqu’à ` +
      'l’enregistrement du premier taux de change ou du premier enregistrement comportant un montant en devise principale.',
    settingPath: 'Configuration → Paramètres de l’entreprise → Langue et région → Devise par défaut',
    amountUnset: (path) =>
      `Cet enregistrement n’a pas été enregistré : il contient un montant converti dans la devise par défaut de l’organisation, et aucune devise par défaut n’est encore choisie. Un administrateur la choisit dans ${path}. Enregistrez ensuite à nouveau.`,
    amountHeldInvalid: (path, held) =>
      `Cet enregistrement n’a pas été enregistré : il contient un montant converti dans la devise par défaut de l’organisation, et ce paramètre contient « ${held} », qui n’est pas un code de devise. Un administrateur le corrige dans ${path}. Enregistrez ensuite à nouveau.`,
  },
  'pt-BR': {
    objects: (n, labels) => `${n} ${n === 1 ? 'objeto' : 'objetos'} (${labels})`,
    rates: (n) => `${n} ${n === 1 ? 'taxa de câmbio' : 'taxas de câmbio'}`,
    and: ' e ',
    listSeparator: ', ',
    lifts:
      'Ela só poderá ser alterada novamente quando não houver nenhuma taxa de câmbio registrada e nenhum objeto ' +
      'declarar um valor na moeda principal.',
    liftsStored:
      'Ela só poderá ser alterada novamente quando não houver nenhuma taxa de câmbio registrada nem nenhum registro, inclusive na lixeira, em um objeto com valor na moeda principal.',
    unread: (current, labels) =>
      `A moeda padrão continua sendo ${current} por enquanto: não foi possível ler ${labels}, então não se sabe se há valores armazenados nela. Tente novamente quando os dados puderem ser lidos.`,
    clearRates: 'As taxas de câmbio, inclusive as de exemplo, são excluídas em Configurações da empresa → Taxas de câmbio.',
    clearObjects:
      'O valor na moeda principal de um objeto é declarado pelo aplicativo que define o objeto. Depois que esses valores são armazenados, desinstale esse aplicativo junto com os dados dele para liberar a moeda.',
    sentenceGap: ' ',
    refusal: (current, usage, lifts) =>
      `A moeda padrão está bloqueada em ${current} porque está em uso por ${usage}. ` +
      `Alterá-la trocaria a moeda de todos os valores já convertidos para ela. ${lifts}`,
    recorded: (current) =>
      `A moeda padrão está bloqueada em ${current}: este banco de dados a registrou como a moeda para a qual seus valores foram convertidos, e alterá-la trocaria a moeda desses valores.` +
      ' Para usar outra moeda principal, comece com um novo banco de dados.',
    lockedLabel: (current) => `Moeda padrão bloqueada: ${current}`,
    lockedText: (usage, lifts) =>
      `Em uso por ${usage}. Os valores convertidos são armazenados nesta moeda. ${lifts}`,
    pinnedText: (usage) =>
      'Fixada pelo administrador da plataforma — não pode ser alterada aqui. ' +
      `Em uso por ${usage}; os valores convertidos são armazenados nesta moeda.`,
    unsetLabel: 'Nenhuma moeda padrão definida',
    unsetText: (usage) =>
      'As taxas de câmbio e os valores na moeda principal precisam de uma moeda padrão, e nenhuma está ' +
      `definida. Em uso: ${usage}. Escolha-a abaixo; ela poderá ser alterada até que a primeira taxa de câmbio ou o primeiro registro com valor na moeda principal seja armazenado.`,
    settingPath: 'Configuração → Configurações da empresa → Idioma e região → Moeda padrão',
    amountUnset: (path) =>
      `Este registro não foi salvo: ele contém um valor que é convertido para a moeda padrão da organização, e nenhuma moeda padrão foi escolhida ainda. Um administrador a escolhe em ${path}. Depois, salve novamente.`,
    amountHeldInvalid: (path, held) =>
      `Este registro não foi salvo: ele contém um valor que é convertido para a moeda padrão da organização, e essa configuração contém “${held}”, que não é um código de moeda. Um administrador a corrige em ${path}. Depois, salve novamente.`,
  },
  ru: {
    objects: (n, labels) =>
      `${russianCount(n, { one: 'объект', few: 'объекта', many: 'объектов' })} (${labels})`,
    rates: (n) => russianCount(n, { one: 'обменный курс', few: 'обменных курса', many: 'обменных курсов' }),
    and: ' и ',
    listSeparator: ', ',
    lifts:
      'Изменить её снова можно будет только тогда, когда не останется ни одного записанного обменного курса и ни ' +
      'один объект не будет объявлять сумму в базовой валюте.',
    liftsStored:
      'Изменить её снова можно будет только тогда, когда не останется ни одного записанного обменного курса и ни одной записи, включая корзину, в объектах с суммой в базовой валюте.',
    unread: (current, labels) =>
      `Валюта по умолчанию пока остаётся ${current}: не удалось прочитать ${labels}, поэтому нельзя определить, хранятся ли в ней суммы. Повторите попытку, когда данные станут доступны для чтения.`,
    clearRates: 'Обменные курсы, включая примеры, удаляются в разделе «Настройки компании → Курсы валют».',
    clearObjects:
      'Сумму в базовой валюте объявляет приложение, которое определяет объект. Если такие суммы уже сохранены, удалите это приложение вместе с его данными, чтобы снять блокировку.',
    sentenceGap: ' ',
    refusal: (current, usage, lifts) =>
      `Валюта по умолчанию зафиксирована как ${current}, потому что она используется: ${usage}. ` +
      `Её смена переименовала бы валюту всех сумм, уже пересчитанных в неё. ${lifts}`,
    recorded: (current) =>
      `Валюта по умолчанию зафиксирована как ${current}: эта база данных записала её как валюту, в которую пересчитаны её суммы, и смена переименовала бы их валюту.` +
      ' Чтобы использовать другую базовую валюту, начните с новой базы данных.',
    lockedLabel: (current) => `Валюта по умолчанию зафиксирована: ${current}`,
    lockedText: (usage, lifts) => `Используется: ${usage}. Пересчитанные суммы хранятся в этой валюте. ${lifts}`,
    pinnedText: (usage) =>
      'Закреплено администратором платформы — изменить здесь нельзя. ' +
      `Используется: ${usage}; пересчитанные суммы хранятся в этой валюте.`,
    unsetLabel: 'Валюта по умолчанию не задана',
    unsetText: (usage) =>
      'Обменным курсам и суммам в базовой валюте нужна валюта по умолчанию, а она не задана. ' +
      `Используется: ${usage}. Выберите её ниже; её можно будет изменить, пока не сохранён первый обменный курс или первая запись с суммой в базовой валюте.`,
    settingPath: 'Настройка → Настройки компании → Язык и регион → Валюта по умолчанию',
    amountUnset: (path) =>
      `Запись не сохранена: в ней есть сумма, которая пересчитывается в валюту организации по умолчанию, а валюта по умолчанию ещё не выбрана. Администратор выбирает её в разделе ${path}. Затем сохраните ещё раз.`,
    amountHeldInvalid: (path, held) =>
      `Запись не сохранена: в ней есть сумма, которая пересчитывается в валюту организации по умолчанию, а эта настройка содержит «${held}», что не является кодом валюты. Администратор исправляет её в разделе ${path}. Затем сохраните ещё раз.`,
  },
  de: {
    objects: (n, labels) => `${n} ${n === 1 ? 'Objekt' : 'Objekte'} (${labels})`,
    rates: (n) => `${n} ${n === 1 ? 'Wechselkurs' : 'Wechselkurse'}`,
    and: ' und ',
    listSeparator: ', ',
    lifts:
      'Sie kann erst wieder geändert werden, wenn kein Wechselkurs mehr erfasst ist und kein Objekt einen Betrag in ' +
      'der Hauswährung deklariert.',
    liftsStored:
      'Sie kann erst wieder geändert werden, wenn kein Wechselkurs mehr erfasst ist und in keinem Objekt mit einem Betrag in der Hauswährung mehr ein Datensatz liegt, auch nicht im Papierkorb.',
    unread: (current, labels) =>
      `Die Standardwährung bleibt vorerst ${current}: ${labels} konnte nicht gelesen werden, daher lässt sich nicht feststellen, ob Beträge in ihr gespeichert sind. Versuchen Sie es erneut, sobald die Daten lesbar sind.`,
    clearRates: 'Wechselkurse, auch Beispieldaten, löschen Sie unter Unternehmenseinstellungen → Wechselkurse.',
    clearObjects:
      'Den Betrag in der Hauswährung deklariert die App, die das Objekt definiert. Sind solche Beträge gespeichert, deinstallieren Sie diese App mitsamt ihren Daten, um die Währung freizugeben.',
    sentenceGap: ' ',
    refusal: (current, usage, lifts) =>
      `Die Standardwährung ist auf ${current} festgelegt, weil sie in Gebrauch ist: ${usage}. ` +
      `Eine Änderung würde jedem bereits in sie umgerechneten Betrag eine andere Währung zuschreiben. ${lifts}`,
    recorded: (current) =>
      `Die Standardwährung ist auf ${current} festgelegt: Diese Datenbank hat sie als die Währung erfasst, in die ihre Beträge umgerechnet wurden, und eine Änderung würde diesen Beträgen eine andere Währung zuschreiben.` +
      ' Um eine andere Hauswährung zu verwenden, beginnen Sie mit einer neuen Datenbank.',
    lockedLabel: (current) => `Standardwährung gesperrt: ${current}`,
    lockedText: (usage, lifts) =>
      `In Gebrauch: ${usage}. Umgerechnete Beträge werden in dieser Währung gespeichert. ${lifts}`,
    pinnedText: (usage) =>
      'Vom Plattformadministrator festgelegt — kann hier nicht geändert werden. ' +
      `In Gebrauch: ${usage}; umgerechnete Beträge werden in dieser Währung gespeichert.`,
    unsetLabel: 'Keine Standardwährung festgelegt',
    unsetText: (usage) =>
      'Wechselkurse und Beträge in der Hauswährung benötigen eine Standardwährung, und es ist keine festgelegt. ' +
      `In Gebrauch: ${usage}. Wählen Sie sie unten aus; sie kann geändert werden, bis der erste Wechselkurs oder der erste Datensatz mit einem Betrag in der Hauswährung gespeichert ist.`,
    settingPath: 'Setup → Unternehmenseinstellungen → Sprache und Region → Standardwährung',
    amountUnset: (path) =>
      `Dieser Datensatz wurde nicht gespeichert: Er enthält einen Betrag, der in die Standardwährung der Organisation umgerechnet wird, und es ist noch keine Standardwährung gewählt. Ein Administrator wählt sie unter ${path}. Speichern Sie danach erneut.`,
    amountHeldInvalid: (path, held) =>
      `Dieser Datensatz wurde nicht gespeichert: Er enthält einen Betrag, der in die Standardwährung der Organisation umgerechnet wird, und diese Einstellung enthält „${held}“, was kein Währungscode ist. Ein Administrator korrigiert sie unter ${path}. Speichern Sie danach erneut.`,
  },
  ko: {
    objects: (n, labels) => `오브젝트 ${n}개(${labels})`,
    rates: (n) => `환율 ${n}개`,
    and: ' 및 ',
    listSeparator: ', ',
    lifts: '기록된 환율이 하나도 없고 기본 통화 금액을 선언하는 오브젝트도 없어야 다시 변경할 수 있습니다.',
    liftsStored:
      '기록된 환율이 하나도 없고 기본 통화 금액이 있는 오브젝트에 레코드가 휴지통을 포함해 하나도 남아 있지 않아야 다시 변경할 수 있습니다.',
    unread: (current, labels) =>
      `기본 통화는 당분간 ${current}(으)로 유지됩니다. ${labels}을(를) 읽을 수 없어 이 통화로 저장된 금액이 있는지 알 수 없습니다. 데이터를 읽을 수 있게 되면 다시 시도하세요.`,
    clearRates: '예시 데이터를 포함한 환율은 "회사 설정 → 환율"에서 삭제할 수 있습니다.',
    clearObjects:
      '오브젝트의 기본 통화 금액은 그 오브젝트를 정의하는 앱이 선언합니다. 이러한 금액이 저장된 뒤에는 해당 앱을 데이터와 함께 제거해야 잠금이 해제됩니다.',
    sentenceGap: ' ',
    refusal: (current, usage, lifts) =>
      `기본 통화가 ${current}(으)로 잠겨 있습니다. ${usage}에서 사용 중이기 때문입니다. ` +
      `변경하면 이미 이 통화로 환산된 모든 금액의 통화 표시가 바뀝니다. ${lifts}`,
    recorded: (current) =>
      `기본 통화가 ${current}(으)로 잠겨 있습니다. 이 데이터베이스는 금액이 환산된 통화로 이 통화를 기록했으며, 변경하면 해당 금액의 통화 표시가 바뀝니다.` +
      ' 다른 기본 통화를 사용하려면 새 데이터베이스로 시작하세요.',
    lockedLabel: (current) => `기본 통화 잠김: ${current}`,
    lockedText: (usage, lifts) => `${usage}에서 사용 중입니다. 환산된 금액이 이 통화로 저장됩니다. ${lifts}`,
    pinnedText: (usage) =>
      `플랫폼 관리자가 고정한 값이므로 여기에서 변경할 수 없습니다. ${usage}에서 사용 중이며, 환산된 금액이 이 통화로 저장됩니다.`,
    unsetLabel: '기본 통화가 설정되지 않았습니다',
    unsetText: (usage) =>
      `환율과 기본 통화 금액에는 기본 통화가 필요하지만 설정되어 있지 않습니다. 사용 현황: ${usage}. ` +
      '아래에서 선택하세요. 첫 환율이나 기본 통화 금액이 있는 첫 레코드가 저장되기 전까지는 변경할 수 있습니다.',
    settingPath: '설정 → 회사 설정 → 언어 및 지역 → 기본 통화',
    amountUnset: (path) =>
      `이 레코드는 저장되지 않았습니다. 조직의 기본 통화로 환산되는 금액이 들어 있는데, 기본 통화가 아직 선택되지 않았습니다. 관리자가 ${path}에서 선택한 다음 다시 저장하세요.`,
    amountHeldInvalid: (path, held) =>
      `이 레코드는 저장되지 않았습니다. 조직의 기본 통화로 환산되는 금액이 들어 있는데, 해당 설정의 값 ‘${held}’은(는) 통화 코드가 아닙니다. 관리자가 ${path}에서 수정한 다음 다시 저장하세요.`,
  },
};

const COPY_LOCALES = Object.keys(CURRENCY_LOCK_COPY);

/** The copy for a caller's locale: exact, then by language, else English. */
export function currencyLockCopy(locale: string | undefined): CurrencyLockCopy {
  const picked = locale ? resolveLocale(locale, COPY_LOCALES) : undefined;
  return CURRENCY_LOCK_COPY[(picked ?? 'en') as keyof typeof CURRENCY_LOCK_COPY];
}

/**
 * The sentence of an `ERR_HOME_CURRENCY_UNSET` refusal in `locale`
 * (objectstack#46460): the record was not saved, why, and where the default
 * currency is chosen, by the menu's and the page's own labels. `held` is what
 * the setting holds when that is not a currency code.
 */
export function homeCurrencyUnsetSentence(locale: string | undefined, held: string | undefined): string {
  const copy = currencyLockCopy(locale);
  return held === undefined ? copy.amountUnset(copy.settingPath) : copy.amountHeldInvalid(copy.settingPath, held);
}

/**
 * `usage` with each object named in `locale` by `objectLabel`
 * (objectstack#39710); unchanged without a reader.
 */
function inLocale(usage: CurrencyUsage, objectLabel: CurrencyLockObjectLabel | undefined, locale: string | undefined): CurrencyUsage {
  if (!objectLabel) return usage;
  return { ...usage, objects: usage.objects.map((o) => ({ name: o.name, label: objectLabel(o, locale) })) };
}

/** "2 objects (Invoice, Order) and 14 exchange rates", in the copy's language. */
export function describeCurrencyUsage(copy: CurrencyLockCopy, usage: CurrencyUsage): string {
  const parts: string[] = [];
  if (usage.objects.length > 0) {
    const listed = usage.objects.slice(0, LISTED_OBJECTS).map((o) => o.label);
    const labels = listed.join(copy.listSeparator) + (usage.objects.length > LISTED_OBJECTS ? '…' : '');
    parts.push(copy.objects(usage.objects.length, labels));
  }
  if (usage.exchangeRates > 0) parts.push(copy.rates(usage.exchangeRates));
  return parts.join(copy.and);
}

/**
 * What lifts the lock, then how to clear each kind of use present: the rate
 * rows (sample rows count like any other) and the objects' declarations. The
 * refusal and the page both say it, so the two never disagree.
 */
function liftsFor(copy: CurrencyLockCopy, usage: CurrencyUsage): string {
  const parts = [copy.lifts];
  if (usage.exchangeRates > 0) parts.push(copy.clearRates);
  if (usage.objects.length > 0) parts.push(copy.clearObjects);
  return parts.join(copy.sentenceGap);
}

/** What lifts the lock that stored data holds while no record stands, then where the rates are deleted. */
function liftsStoredFor(copy: CurrencyLockCopy, hold: CurrencyHold): string {
  return hold.exchangeRates > 0 ? [copy.liftsStored, copy.clearRates].join(copy.sentenceGap) : copy.liftsStored;
}

/** The object labels a sentence lists, eliding as {@link describeCurrencyUsage} does. */
function listedLabels(copy: CurrencyLockCopy, objects: CurrencyUsage['objects']): string {
  return objects.slice(0, LISTED_OBJECTS).map((o) => o.label).join(copy.listSeparator) + (objects.length > LISTED_OBJECTS ? '…' : '');
}

/** The discrete values a refusal carries (`FieldError.constraint`). */
function usageConstraint(usage: CurrencyUsage): Record<string, unknown> {
  return {
    lockedBy: 'in_use',
    objects: usage.objects.map((o) => o.name),
    exchangeRates: usage.exchangeRates,
  };
}

// ── The predicate and the statement ──────────────────────────────────────

/** What else the lock tells its host. */
export interface CurrencyLockOptions {
  /**
   * The currency recorded in the database for one organization (`null`: the
   * rows of none), `undefined` for none (`localization-currency-record.ts`).
   * Asked at each save of a set currency and each page read; a failure to read
   * it fails the write, as a failed count does.
   */
  recorded?(organizationId: string | null): Promise<string | undefined>;
  /**
   * Asked for each change this lock is about to let through, with the
   * caller's language. The record waits here for a first writer whose unit is
   * open, and answers the code that writer recorded: the change is then
   * refused as any recorded currency is, before a key of its batch is
   * written. `undefined` lets it through (`localization-currency-record.ts`).
   */
  admitted?(organizationId: string | null, locale: string | undefined): Promise<string | undefined> | string | undefined | void;
}

/**
 * `localization.currency`'s write predicate. Setting it while unset passes.
 * A change to a SET currency is refused while the database holds a record of
 * it, as it was before the lock followed the data; with no record, while
 * stored data holds it, or while that data cannot be read.
 */
export function localizationCurrencyWritePredicate(
  engine: CurrencyUsageEngine,
  objectLabel?: CurrencyLockObjectLabel,
  options: CurrencyLockOptions = {},
): SettingsWritePredicate {
  return async ({ current, organizationId, locale }) => {
    if (isUnset(current)) return undefined;
    const organization = organizationId ?? null;
    const copy = currencyLockCopy(locale);
    const refusedByRecord = async (recorded: string) => {
      const usage = await readCurrencyUsage(engine, organization);
      if (!isCurrencyUsed(usage)) return { message: copy.recorded(recorded), constraint: { lockedBy: 'recorded' } };
      return {
        message: copy.refusal(String(current), describeCurrencyUsage(copy, inLocale(usage, objectLabel, locale)), liftsFor(copy, usage)),
        constraint: usageConstraint(usage),
      };
    };
    const recorded = await options.recorded?.(organization);
    if (recorded !== undefined) {
      return refusedByRecord(recorded);
    }
    const hold = await readCurrencyHold(engine, organization);
    if (hold.unread.length > 0) {
      const unread = inLocale({ objects: hold.unread, exchangeRates: 0 }, objectLabel, locale).objects;
      return {
        message: copy.unread(String(current), listedLabels(copy, unread)),
        constraint: { lockedBy: 'unread', objects: hold.unread.map((o) => o.name) },
      };
    }
    if (!holdsCurrency(hold)) {
      const since = await options.admitted?.(organization, locale);
      return typeof since === 'string' ? refusedByRecord(since) : undefined;
    }
    return {
      message: copy.refusal(String(current), describeCurrencyUsage(copy, inLocale(hold, objectLabel, locale)), liftsStoredFor(copy, hold)),
      constraint: usageConstraint(hold),
    };
  };
}

/** The currency as the page resolves it: its value, and where the value comes from. */
export interface ResolvedCurrency {
  value: unknown;
  /** `env` when the environment pins it (`ResolvedSettingValue.source`). */
  source?: string;
}

/**
 * The Localization page's statement: what holds the home currency, that it is
 * locked and what lifts the lock; or, while it is unset and an object or a rate
 * needs it, that it is needed. Where only the database's record holds it, it
 * says that instead. Nothing to state while the currency is set and neither a
 * record nor stored data holds it, so the page states a lock exactly while a
 * save of another currency is refused for one.
 *
 * A value pinned by the environment is refused for the pin (`locked-by-env`)
 * before the data is ever read, so there the statement names the pin as the
 * reason, in the settings page's own words for an env-pinned value: the
 * organization's admin cannot lift it, and the lifting condition would mislead.
 *
 * Reads the currency the caller's page resolves through `currentCurrency`, so
 * the statement and the form below it name the same value.
 */
export function localizationCurrencyLiveStatus(
  engine: CurrencyUsageEngine,
  currentCurrency: (ctx: Parameters<SettingsLiveStatusProvider>[0]['ctx']) => Promise<ResolvedCurrency>,
  objectLabel?: CurrencyLockObjectLabel,
  options: CurrencyLockOptions = {},
): SettingsLiveStatusProvider {
  return async ({ ctx, organizationId, locale }): Promise<SettingsLiveStatus | undefined> => {
    const organization = await organizationId();
    if (organization === undefined) return undefined;
    const usage = await readCurrencyUsage(engine, organization);
    const copy = currencyLockCopy(locale);
    const recorded = await options.recorded?.(organization);
    if (!isCurrencyUsed(usage)) {
      if (recorded === undefined) return undefined;
      return { label: copy.lockedLabel(recorded), bannerText: copy.recorded(recorded), bannerSeverity: 'info' };
    }
    const current = await currentCurrency(ctx);
    if (isUnset(current.value)) {
      const described = describeCurrencyUsage(copy, inLocale(usage, objectLabel, locale));
      return { label: copy.unsetLabel, bannerText: copy.unsetText(described), bannerSeverity: 'warning' };
    }
    // A record stands: what is registered uses the currency, as before. No
    // record: only what is stored holds it.
    let held: CurrencyUsage = usage;
    let lifts = liftsFor(copy, usage);
    if (recorded === undefined) {
      const hold = await readCurrencyHold(engine, organization);
      if (hold.unread.length > 0) {
        const unread = inLocale({ objects: hold.unread, exchangeRates: 0 }, objectLabel, locale).objects;
        return {
          label: copy.lockedLabel(String(current.value)),
          bannerText: copy.unread(String(current.value), listedLabels(copy, unread)),
          bannerSeverity: 'warning',
        };
      }
      if (!holdsCurrency(hold)) return undefined;
      held = hold;
      lifts = liftsStoredFor(copy, hold);
    }
    const described = describeCurrencyUsage(copy, inLocale(held, objectLabel, locale));
    const bannerText = current.source === 'env' ? copy.pinnedText(described) : copy.lockedText(described, lifts);
    return { label: copy.lockedLabel(String(current.value)), bannerText, bannerSeverity: 'info' };
  };
}

/** The service surface the lock registers on. */
export interface CurrencyLockHost {
  getManifest(namespace: string): unknown;
  registerWritePredicate(namespace: string, key: string, predicate: SettingsWritePredicate): void;
  registerLiveStatus(namespace: string, provider: SettingsLiveStatusProvider): void;
  get(namespace: string, key: string, ctx?: Parameters<SettingsLiveStatusProvider>[0]['ctx']): Promise<ResolvedCurrency>;
}

/**
 * Register the lock on a settings service bound to `engine`. Returns `false`,
 * registering nothing, when the service carries no `localization` namespace
 * (a host that replaced the built-in manifests).
 *
 * `objectLabel` names the listed objects in the caller's language
 * (`./currency-lock-object-labels.ts`); without it they read as authored.
 * `options.recorded` answers the currency recorded in the database, which
 * locks it too ({@link CurrencyLockOptions}).
 */
export function registerLocalizationCurrencyLock(
  host: CurrencyLockHost,
  engine: CurrencyUsageEngine,
  objectLabel?: CurrencyLockObjectLabel,
  options: CurrencyLockOptions = {},
): boolean {
  try {
    host.getManifest('localization');
  } catch {
    return false;
  }
  host.registerWritePredicate('localization', 'currency', localizationCurrencyWritePredicate(engine, objectLabel, options));
  host.registerLiveStatus(
    'localization',
    localizationCurrencyLiveStatus(
      engine,
      async (ctx) => {
        const { value, source } = await host.get('localization', 'currency', ctx);
        return { value, source };
      },
      objectLabel,
      options,
    ),
  );
  return true;
}
