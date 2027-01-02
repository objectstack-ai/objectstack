// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { NotAnOption } from '@objectstack/spec/ai';
import {
  classifyFilterToken,
  isMultiValueField,
  MULTI_OPTION_TYPES,
  NUMERIC_STRING_PATTERN,
  NUMERIC_VALUE_TYPES,
  SINGLE_OPTION_TYPES,
} from '@objectstack/spec/data';
import { pickSentenceLocale } from './sentence-locale.js';
import { presentRecordKey } from './utils/exact-number.js';

/**
 * [#45413] The values a filter compares a choice field with that are none of
 * its options: the one reading behind the `notAnOption` member of the dataset
 * tool (`@objectstack/service-analytics`) and of the object tools
 * (`@objectstack/mcp`), which cannot import each other.
 *
 * A filter compares the STORED value. An AI caller mostly sees the LABEL, so
 * it can send `stage = "Closed Won"` where the rows hold `closed_won`: equals
 * then answers 0 and not-equals answers every row, each a plausible figure
 * with nothing beside it to doubt it by.
 *
 * ⛔ A note on the answer, never a refusal, and never a claim that the figure
 * is wrong: a row may still hold a value its field no longer offers, and a
 * select can be an open vocabulary (`sys_activity.type`), so a filter on such a
 * value can be exactly right.
 *
 * Holds no store and no permission of its own. Each caller hands in the
 * definition of a field as ITS caller is served it, so a field that caller is
 * not served is not judged, and neither it nor its options are named.
 *
 * [#47764] A reference field is in the same case: the filter compares a
 * record's id, and the caller sees its name. {@link referenceValuesNotRecords}
 * judges those values, [#47902] for both tool families, over the one read each
 * hands in ({@link ReferenceTargetReads}): that read runs as ITS caller, through
 * its own door.
 */

/** The slice of a served field definition the comparison reads. */
export interface FilterFieldDefinition {
  type?: unknown;
  multiple?: unknown;
  /** The options as served to the caller: a label in the caller's language. */
  options?: unknown;
}

/** How many options one entry lists, at most; more are stated by `truncated`. */
export const NOT_AN_OPTION_MAX_OPTIONS = 20;

type SentValue = NotAnOption['values'][number]['value'];
type Option = NonNullable<NotAnOption['options']>[number];

const LOGICAL: ReadonlySet<string> = new Set(['$and', '$or', '$not']);
/** The operators whose comparand is a whole stored value, or a list of them. */
const WHOLE_VALUE: ReadonlySet<string> = new Set(['$eq', '$ne', '$in', '$nin']);
/** The operators that ask whether a stored LIST holds a value; on a single value they look for text. */
const LIST_MEMBER: ReadonlySet<string> = new Set(['$contains', '$notContains']);
/** The operators a reference field is judged for besides {@link WHOLE_VALUE}: on an id, each looks for a piece of one. */
const TEXT_PIECE: ReadonlySet<string> = new Set([...LIST_MEMBER, '$icontains', '$startsWith', '$endsWith']);
/**
 * [#48317] The placeholder that stands for an id a reference field is judged
 * by: the caller's own login. ⛔ Resolved here by nobody: the read is handed it
 * as sent, and the engine resolves it there as it did for the query
 * (`resolveFilterTokens`). `{current_org_id}` stands for an id too and is not
 * judged: it is compared with the organization, an object the object tools
 * serve to nobody, so a right filter would be answered with a doubt. Every
 * other token is a day, an instant or a week key.
 */
const isCallerIdToken = (value: unknown): boolean => {
  const token = classifyFilterToken(value);
  return token?.kind === 'context' && token.token === 'current_user_id';
};

/**
 * The entries for `filters`, one per field in the order first named, or `[]`.
 *
 * Judged: a bare value and the {@link WHOLE_VALUE} operators on any choice
 * field, and {@link LIST_MEMBER} on one that stores a list, through `$and` /
 * `$or` / `$not`. Not judged: null and a blank string (they ask for "no
 * value"), a `{token}` the server resolves, a reference to another column, and
 * a condition nested on a related record, whose fields are not this object's.
 * `fieldOf` is asked for a condition's own key, as the filter spells it.
 */
export function filterValuesNotAnOption(
  filters: readonly unknown[],
  fieldOf: (name: string) => FilterFieldDefinition | null | undefined,
): NotAnOption[] {
  const found = new Map<string, { options: readonly Option[]; values: Map<SentValue, string | undefined> }>();
  forEachCondition(filters, (key, comparand) => {
    const field = fieldOf(key);
    const options = optionsOf(field);
    if (options.length === 0) return;
    const storesList = isMultiValueField({ type: String(field?.type), multiple: field?.multiple === true });
    for (const value of comparedValues(comparand, storesList ? LIST_MEMBER : undefined)) {
      if (options.some((o) => o.value === String(value))) continue;
      const entry = found.get(key) ?? { options, values: new Map() };
      found.set(key, entry);
      entry.values.set(value, optionNamedBy(String(value), options));
    }
  });

  return [...found].map(([field, { options, values }]) => ({
    field,
    values: [...values].map(([value, storedValue]) => (storedValue === undefined ? { value } : { value, storedValue })),
    // Listed only for a value that names no one option: beside a `storedValue` they add nothing.
    ...([...values.values()].includes(undefined)
      ? {
        options: options.slice(0, NOT_AN_OPTION_MAX_OPTIONS),
        ...(options.length > NOT_AN_OPTION_MAX_OPTIONS ? { truncated: true as const } : {}),
      }
      : {}),
  }));
}

/**
 * [#47764] The values `filters` compare each reference field with, by the key
 * the filter spells, in the order first named. Judged as
 * {@link filterValuesNotAnOption} judges, and {@link TEXT_PIECE} on every
 * reference field: a piece of a name looked for in an id finds nothing either.
 * [#48317] The one token judged is the caller's own id ({@link isCallerIdToken}).
 * A condition nested on the related record (`{ owner: { name: … } }`) compares
 * that record's own field, so it is not read.
 */
export function referenceValuesCompared(
  filters: readonly unknown[],
  isReference: (name: string) => boolean,
): Map<string, SentValue[]> {
  const found = new Map<string, SentValue[]>();
  forEachCondition(filters, (key, comparand) => {
    if (!isReference(key)) return;
    const values = [...new Set([...(found.get(key) ?? []), ...comparedValues(comparand, TEXT_PIECE, isCallerIdToken)])];
    if (values.length > 0) found.set(key, values);
  });
  return found;
}

/**
 * How many values are read per target object, at most, in the order the filter
 * names them: one `$in` that stays under every driver's parameter limit. The
 * values past it are not judged.
 */
export const REFERENCE_VALUES_MAX = 500;

/** What a read of one target object, as the caller, says of the values asked about. */
export interface ReferenceValueReading {
  /** The caller may not read the object at all, or the door does not serve it: so none of its records. */
  refused?: true;
  /** The values that are the id of a record the caller can read. */
  ids: ReadonlySet<string>;
  /** The id by each value that is the exact name of ONE record the caller can read. */
  idByName: ReadonlyMap<string, string>;
}

/** One target object, as {@link readReferenceValues} reads it: every read AS THE CALLER. */
export interface ReferenceTargetReads {
  /**
   * The records matching `condition`, one row per combination of `groupBy`, each row with its count in `_c`,
   * and in `_m` the count of those that match `mark` too, when there is one. Either may hold a placeholder,
   * which the read resolves for the caller.
   */
  rowsBy(groupBy: string[], condition: Record<string, unknown>, mark?: Record<string, unknown>): Promise<Record<string, unknown>[]>;
  /** The declared type of the object's `id`. */
  idType?: unknown;
  /** The field whose value names a record. Unset: no record is looked for by name, and no id is offered. */
  nameField?: string;
  /** Whether a failed read says that this caller may not read, rather than that the read broke. */
  isRefusal(error: unknown): boolean;
  /** A by-name read that broke: no id is offered, and the judgement stands. */
  nameReadFailed(error: unknown): void;
}

/**
 * Judge `values` against the records of one object, in at most three reads.
 * The first asks which values are ids. Only when a value is none, the records
 * NAMED by the rest are counted per name, and the id of a name that one record
 * has is read: so a name that many records share costs one row, not one row a
 * record (with `_m`, on a driver that counts with a filter itself). The name is
 * an offer, never the judgement: a caller who may not read it is refused that
 * read and gets no offer.
 *
 * [#48317] `{current_user_id}` among the values is asked about as sent, and
 * `_m` marks the row it matched: so it is judged as its id written out is, in
 * the same reads, and that id is known here only as a row's own value. Its two
 * spellings (`${current_user_id}`) stand for one id, so one mark judges both.
 */
export async function readReferenceValues(
  values: readonly string[],
  { rowsBy, idType, nameField, isRefusal, nameReadFailed }: ReferenceTargetReads,
): Promise<ReferenceValueReading> {
  // A numeric key (an external table's) is no name's, and a database refuses
  // the comparison, so a value that reads as no number is not asked about.
  const askable = NUMERIC_VALUE_TYPES.has(String(idType)) ? values.filter((value) => NUMERIC_STRING_PATTERN.test(value.trim())) : values;
  const tokens = values.filter(isCallerIdToken);
  const readMatching = (groupBy: string[], field: string, among: readonly string[]) => {
    const token = among.find(isCallerIdToken);
    return rowsBy(groupBy, { [field]: { $in: [...among] } }, token === undefined ? undefined : { [field]: token });
  };
  const marked = (row: Record<string, unknown>) => Number(row._m ?? 0) > 0;
  let found: Set<unknown>;
  try {
    const rows = askable.length > 0 ? await readMatching(['id'], 'id', askable) : [];
    found = new Set(rows.map((row) => row.id));
    if (rows.some(marked)) for (const token of tokens) found.add(token);
  } catch (e) {
    if (isRefusal(e)) return { refused: true, ids: new Set(), idByName: new Map() };
    throw e;
  }
  // The value as given first and its number second, so `"0010"` is not the number 10.
  const ids = new Set(values.filter((value) => found.has(value) || found.has(presentRecordKey(value))));

  const idByName = new Map<string, string>();
  const names = values.filter((value) => !ids.has(value));
  if (names.length === 0 || nameField === undefined) return { ids, idByName };
  try {
    const named = (await readMatching([nameField], nameField, names)).filter((row) => Number(row._c) === 1);
    const once = named
      .filter((row) => typeof row[nameField] === 'string' && (marked(row) || names.includes(row[nameField])))
      .map((row) => String(row[nameField]));
    const ofToken = named.find(marked)?.[nameField];
    for (const row of once.length > 0 ? await rowsBy(['id', nameField], { [nameField]: { $in: once } }) : []) {
      if (row.id == null) continue;
      idByName.set(String(row[nameField]), String(row.id));
      if (row[nameField] === ofToken) for (const token of tokens) idByName.set(token, String(row.id));
    }
  } catch (e) {
    if (!isRefusal(e)) nameReadFailed(e);
  }
  return { ids, idByName };
}

/** What {@link referenceValuesNotRecords} asks of the door it answers for. */
export interface ReferenceValueJudge {
  /** The object the reference field behind a filter key points at; `undefined` for a key that is no such field. */
  targetOf(key: string): string | undefined;
  /** Whether this caller may be told of the field behind `key`. Every key, when unset. */
  mayTell?(key: string): Promise<boolean>;
  /** {@link readReferenceValues} over `target`, as the caller. Its throw is a read that broke. */
  read(target: string, values: readonly string[]): Promise<ReferenceValueReading>;
  /** The read of `target` broke: its fields go without an entry, since a made-up "no record" would be false. */
  readFailed(target: string, error: unknown): void;
}

/**
 * [#47764] An entry for each reference field `filters` compare with a value
 * that is the id of no record the caller can read, in the order first named.
 * Nothing is read for filters that compare none, and each target object is read
 * once for all the fields that point at it.
 *
 * ⛔ An entry never says that a record exists which the caller cannot read: an
 * id hidden from them, the name of a hidden record and a made-up value are one
 * case here, a value with no record in that read.
 */
export async function referenceValuesNotRecords(
  filters: readonly unknown[],
  { targetOf, mayTell, read, readFailed }: ReferenceValueJudge,
): Promise<NotAnOption[]> {
  const byTarget = new Map<string, Set<string>>();
  const judged: Array<{ key: string; target: string; values: SentValue[] }> = [];
  for (const [key, values] of referenceValuesCompared(filters, (name) => targetOf(name) !== undefined)) {
    if (mayTell && !(await mayTell(key))) continue;
    const target = targetOf(key)!;
    const asked = byTarget.get(target) ?? new Set<string>();
    byTarget.set(target, asked);
    judged.push({
      key,
      target,
      values: values.filter((value) => asked.has(String(value)) || (asked.size < REFERENCE_VALUES_MAX && asked.add(String(value)))),
    });
  }

  const readings = new Map<string, ReferenceValueReading>();
  for (const [target, values] of byTarget) {
    try {
      readings.set(target, await read(target, [...values]));
    } catch (e) {
      readFailed(target, e);
    }
  }

  return judged.flatMap(({ key, target, values }) => {
    const reading = readings.get(target);
    const unknown = reading ? values.filter((value) => !reading.ids.has(String(value))) : [];
    if (!reading || unknown.length === 0) return [];
    return [{
      field: key,
      values: unknown.map((value) => {
        const storedValue = reading.idByName.get(String(value));
        return storedValue === undefined ? { value } : { value, storedValue };
      }),
      ...(reading.refused ? {} : { reference: target }),
    }];
  });
}

/** The two members an answer carries, or none of them: with nothing to say the answer is what it was. */
export interface NotAnOptionMembers {
  notAnOption?: NotAnOption[];
  ifNotAnOption?: string;
}

/**
 * `entries` as an answer carries them: `notAnOption`, and `ifNotAnOption`, what
 * to do about it in the first language of `locales` it is written in: a
 * sentence for the choice fields among them, one for the reference fields, or
 * both. `{}` for no entries, so a spread adds nothing.
 */
export function notAnOptionMembers(
  entries: readonly NotAnOption[] | undefined,
  locales: readonly (string | undefined)[],
): NotAnOptionMembers {
  if (entries === undefined || entries.length === 0) return {};
  const locale = pickSentenceLocale(locales, SENTENCE_LOCALES);
  const sentences = [
    ...(entries.some((entry) => !isReferenceEntry(entry)) ? [SENTENCE[locale]] : []),
    ...(entries.some(isReferenceEntry) ? [REFERENCE_SENTENCE[locale]] : []),
  ];
  return { notAnOption: [...entries], ifNotAnOption: sentences.join(locale === 'en' ? ' ' : '') };
}

/**
 * Whether `entry` is a reference field's. It names its target (`reference`)
 * wherever the caller may read that object and the door serves it; where not, no
 * value of it carries a `storedValue`, and a choice field's entry then lists
 * `options`.
 */
function isReferenceEntry(entry: NotAnOption): boolean {
  return entry.reference !== undefined
    || (entry.options === undefined && entry.values.some(({ storedValue }) => storedValue === undefined));
}

/** The languages {@link SENTENCE} is written in; `en` is the floor. */
const SENTENCE_LOCALES = ['en', 'zh-Hans', 'zh-Hant', 'ja'] as const;

/**
 * [ADR-0149 M1] One sentence for every case, naming no field and no value: the
 * member beside it does. True of a retired value too, so it says when the
 * answer stands and never that the figure is wrong.
 */
const SENTENCE: Readonly<Record<(typeof SENTENCE_LOCALES)[number], string>> = {
  en:
    'The values in notAnOption are not options of their field. A filter compares stored values, never labels. '
    + 'Where storedValue is given, the value sent names that option: call again with storedValue before you answer or act. '
    + 'Otherwise choose from options, or ask the user. Stored rows may still hold a value the field no longer offers: '
    + 'if that is the value you meant, this answer stands.',
  'zh-Hans':
    'notAnOption 中的值不是对应字段的选项。筛选比较的是存储值，不是显示名称。给出 storedValue 时，所发的值指的就是该选项：'
    + '请先改用 storedValue 重新调用，再回答或操作。否则请从 options 中选择，或询问用户。已有记录可能仍保存着字段不再提供的值：'
    + '如果要查的正是这个值，本次结果有效。',
  'zh-Hant':
    'notAnOption 中的值不是對應欄位的選項。篩選比較的是儲存值，不是顯示名稱。給出 storedValue 時，所送的值指的就是該選項：'
    + '請先改用 storedValue 重新呼叫，再回答或操作。否則請從 options 中選擇，或詢問使用者。既有記錄可能仍保存著欄位不再提供的值：'
    + '如果要查的正是這個值，本次結果有效。',
  ja:
    'notAnOption の値は、そのフィールドの選択肢ではありません。フィルターが比較するのは保存値で、表示名ではありません。'
    + 'storedValue がある場合、送信した値はその選択肢を指しています：回答や操作の前に、storedValue を使って呼び出し直してください。'
    + 'ない場合は options から選ぶか、ユーザーに確認してください。フィールドが提供しなくなった値が既存のレコードに残っていることがあります：'
    + 'その値を意図していたのであれば、この結果は有効です。',
};

/**
 * [#47764] The same for a reference field. It says what the caller can read,
 * never what exists: a record hidden from them and no record at all read alike,
 * and a row may hold the id of either.
 */
const REFERENCE_SENTENCE: Readonly<Record<(typeof SENTENCE_LOCALES)[number], string>> = {
  en:
    'A field in notAnOption that refers to a record stores the id of that record, and you can read no record with the value sent as its id. '
    + 'A filter compares the id, never the name. Where storedValue is given, the value sent is the name of the one record with that id: '
    + 'call again with storedValue before you answer or act. Otherwise find the record by its name in the object that reference names and '
    + 'filter by its id, or ask the user. Stored rows may hold the id of a record you cannot read: if that id is the value you meant, this answer stands.',
  'zh-Hans':
    'notAnOption 中引用记录的字段存储的是该记录的 id，而您可读取的记录中没有以所发的值为 id 的记录。筛选比较的是 id，不是名称。'
    + '给出 storedValue 时，所发的值是该 id 对应的唯一一条记录的名称：请先改用 storedValue 重新调用，再回答或操作。'
    + '否则请在 reference 所指的对象中按名称查找该记录，再用它的 id 筛选，或询问用户。已有记录可能保存着您无权读取的记录的 id：'
    + '如果要查的正是这个 id，本次结果有效。',
  'zh-Hant':
    'notAnOption 中參照記錄的欄位儲存的是該記錄的 id，而您可讀取的記錄中沒有以所送的值為 id 的記錄。篩選比較的是 id，不是名稱。'
    + '給出 storedValue 時，所送的值是該 id 對應的唯一一筆記錄的名稱：請先改用 storedValue 重新呼叫，再回答或操作。'
    + '否則請在 reference 所指的物件中按名稱尋找該記錄，再用它的 id 篩選，或詢問使用者。既有記錄可能保存著您無權讀取的記錄的 id：'
    + '如果要查的正是這個 id，本次結果有效。',
  ja:
    'notAnOption のうちレコードを参照するフィールドが保存しているのは、そのレコードの id です。送信した値を id とするレコードは、あなたが読み取れる範囲にありません。'
    + 'フィルターが比較するのは id で、名前ではありません。storedValue がある場合、送信した値はその id を持つただ 1 件のレコードの名前です：'
    + '回答や操作の前に、storedValue を使って呼び出し直してください。ない場合は reference が示すオブジェクトでレコードを名前で探し、その id で絞り込むか、'
    + 'ユーザーに確認してください。既存のレコードには、あなたが読み取れないレコードの id が残っていることがあります：その id を意図していたのであれば、この結果は有効です。',
};

/** Calls `visit` for each field condition in `filters`, through `$and` / `$or` / `$not`. */
function forEachCondition(filters: readonly unknown[], visit: (key: string, comparand: unknown) => void): void {
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!isRecord(node)) return;
    for (const [key, comparand] of Object.entries(node)) {
      if (LOGICAL.has(key)) walk(comparand);
      if (!key.startsWith('$')) visit(key, comparand);
    }
  };
  filters.forEach(walk);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);
}

/**
 * The scalars one condition compares a stored value with ({@link WHOLE_VALUE} and `also`), less those that name no
 * value: a `{token}` among them, unless `judged` takes it.
 */
function comparedValues(comparand: unknown, also?: ReadonlySet<string>, judged?: (token: string) => boolean): SentValue[] {
  const compared = isRecord(comparand)
    ? Object.entries(comparand).flatMap(([op, value]) => (
      WHOLE_VALUE.has(op) || also?.has(op) ? value : []
    ))
    : [comparand].flat();
  return compared.filter((value): value is SentValue => (
    typeof value === 'number' || typeof value === 'boolean'
    || (typeof value === 'string' && value.trim() !== '' && (classifyFilterToken(value) === null || judged?.(value) === true))
  ));
}

/** The options a choice field offers, each by its stored value and its label; `[]` for any other field. */
function optionsOf(field: FilterFieldDefinition | null | undefined): Option[] {
  const type = String(field?.type);
  if (!(SINGLE_OPTION_TYPES.has(type) || MULTI_OPTION_TYPES.has(type)) || !Array.isArray(field?.options)) return [];
  return field.options.flatMap((option: unknown) => {
    const { value, label } = (isRecord(option) ? option : { value: option }) as { value?: unknown; label?: unknown };
    if (typeof value !== 'string' && typeof value !== 'number') return [];
    return [{ value: String(value), label: typeof label === 'string' && label.trim() !== '' ? label : String(value) }];
  });
}

/**
 * The stored value of the ONE option `sent` names: by its exact label, else by
 * its label or stored value with letter case, character width, spaces, `_`
 * and `-` aside.
 * `undefined` when none does, and when two do, since choosing one is a guess.
 */
function optionNamedBy(sent: string, options: readonly Option[]): string | undefined {
  const only = (named: readonly Option[]) => (named.length === 1 ? named[0].value : undefined);
  const exact = options.filter((o) => o.label === sent);
  if (exact.length > 0) return only(exact);
  const key = folded(sent);
  return key === '' ? undefined : only(options.filter((o) => folded(o.label) === key || folded(o.value) === key));
}

function folded(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[\s_-]+/g, '');
}
