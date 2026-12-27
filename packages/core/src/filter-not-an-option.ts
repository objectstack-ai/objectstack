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
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!isRecord(node)) return;
    for (const [key, comparand] of Object.entries(node)) {
      if (LOGICAL.has(key)) walk(comparand);
      if (key.startsWith('$')) continue;
      const field = fieldOf(key);
      const options = optionsOf(field);
      if (options.length === 0) continue;
      const storesList = isMultiValueField({ type: String(field?.type), multiple: field?.multiple === true });
      for (const value of comparedValues(comparand, storesList)) {
        if (options.some((o) => o.value === String(value))) continue;
        const entry = found.get(key) ?? { options, values: new Map() };
        found.set(key, entry);
        entry.values.set(value, optionNamedBy(String(value), options));
      }
    }
  };
  filters.forEach(walk);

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

/** The two members an answer carries, or none of them: with nothing to say the answer is what it was. */
export interface NotAnOptionMembers {
  notAnOption?: NotAnOption[];
  ifNotAnOption?: string;
}

/**
 * `entries` as an answer carries them: `notAnOption`, and `ifNotAnOption`, what
 * to do about it in the first language of `locales` it is written in. `{}` for
 * no entries, so a spread adds nothing.
 */
export function notAnOptionMembers(
  entries: readonly NotAnOption[] | undefined,
  locales: readonly (string | undefined)[],
): NotAnOptionMembers {
  if (entries === undefined || entries.length === 0) return {};
  return { notAnOption: [...entries], ifNotAnOption: SENTENCE[pickSentenceLocale(locales, SENTENCE_LOCALES)] };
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);
}

/** The scalars one condition compares a stored value with, less those that name no value. */
function comparedValues(comparand: unknown, storesList: boolean): SentValue[] {
  const compared = isRecord(comparand)
    ? Object.entries(comparand).flatMap(([op, value]) => (
      WHOLE_VALUE.has(op) || (storesList && LIST_MEMBER.has(op)) ? value : []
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
