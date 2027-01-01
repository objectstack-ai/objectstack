// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { NotAnOption } from '@objectstack/spec/ai';
import { classifyFilterToken, isMultiValueField, MULTI_OPTION_TYPES, SINGLE_OPTION_TYPES } from '@objectstack/spec/data';
import { pickSentenceLocale } from './sentence-locale.js';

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
 * Reads nothing itself. Each caller hands in the definition of a field as ITS
 * caller is served it, so a field that caller is not served is not judged, and
 * neither it nor its options are named.
 *
 * [#47764] A reference field is in the same case: the filter compares a
 * record's id, and the caller sees its name. {@link referenceValuesCompared}
 * answers which values to look for; the caller looks, as ITS caller, and hands
 * the entries to {@link notAnOptionMembers}.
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
    const values = [...new Set([...(found.get(key) ?? []), ...comparedValues(comparand, TEXT_PIECE)])];
    if (values.length > 0) found.set(key, values);
  });
  return found;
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

/** The scalars one condition compares a stored value with ({@link WHOLE_VALUE} and `also`), less those that name no value. */
function comparedValues(comparand: unknown, also?: ReadonlySet<string>): SentValue[] {
  const compared = isRecord(comparand)
    ? Object.entries(comparand).flatMap(([op, value]) => (
      WHOLE_VALUE.has(op) || also?.has(op) ? value : []
    ))
    : [comparand].flat();
  return compared.filter((value): value is SentValue => (
    typeof value === 'number' || typeof value === 'boolean'
    || (typeof value === 'string' && value.trim() !== '' && classifyFilterToken(value) === null)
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
