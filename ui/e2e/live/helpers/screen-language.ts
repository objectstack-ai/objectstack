/**
 * What a Chinese screen may not show, and where on the screen it was found
 * (objectstack#44898). Read by `../language-walk.spec.ts`, which opens the
 * pages; the rules are pinned without a browser in
 * `scripts/__tests__/screen-language.test.ts`.
 *
 * Every other i18n check reads source: key sets, bundles, literals in a
 * component. A server refusal, a title assembled at run time and a raw value
 * printed for want of a label have no key and no literal, so only the rendered
 * page shows them.
 *
 * ## The two rules
 *
 *   english   a text without one Chinese character that holds a word, or three
 *             English words in a row inside a Chinese sentence;
 *   internal  a machine name (`sys_user`), a record id or a UUID.
 *
 * A word has a lower-case letter: `API`, `GET` and `USD` read the same in every
 * language. One English word is enough where no Chinese stands beside it,
 * because most labels are one or two words, so a rule that asks for three would
 * pass a label that lost its translation.
 *
 * ## Whose text it is
 *
 * Told by the PLACE on the page, never by the words: {@link PLACES} is read
 * upward from the text, and the nearest match decides.
 *
 *   value      what a person or an app's author entered: English is theirs.
 *              A value that IS a machine name or an id is still wrong: the page
 *              had no label or no name for it.
 *   code       code and API names shown on purpose: neither rule holds.
 *   interface  the platform's own words. The default, and what a label or a
 *              button INSIDE a record's cell goes back to.
 *
 * ⛔ A page whose user data shows up as findings is answered with a place, not
 * with the words in {@link NAMES}: the next record has other words.
 */

export type Owner = 'interface' | 'value' | 'code';
export type Rule = 'english' | 'internal';

export interface ScreenText {
  readonly text: string;
  readonly owner: Owner;
  /** In the frame every page shares (menu, top bar) rather than in the page. */
  readonly frame: boolean;
}

export interface Finding {
  readonly rule: Rule;
  readonly text: string;
}

export interface Place {
  readonly selector: string;
  readonly owner: Owner;
  readonly reason: string;
}

export const PLACES: readonly Place[] = [
  { selector: 'td, [role="gridcell"], [data-slot="cell-display"]', owner: 'value', reason: 'a cell shows what a record holds' },
  { selector: '[data-record-link], [data-record-pointer], [data-testid="primary-field-link"]', owner: 'value', reason: 'the name of a record' },
  { selector: '[data-record-header-title] h1', owner: 'value', reason: 'the name of the open record' },
  { selector: '[data-detail-field-row], [data-detail-field], [data-submitted-field], [data-obj-type="record:highlights"]', owner: 'value', reason: 'a field of a record: its label is taken back below' },
  { selector: '[data-testid="interface-list-page"] [role="listitem"], [data-testid="timeline-canvas"] li, [data-testid^="gantt-row-"], [data-testid^="gantt-task-bar-"], [data-testid="home-activity-line"]', owner: 'value', reason: 'a record on a card, in a line or on a time scale' },
  { selector: '[data-testid^="lookup-trigger-"]', owner: 'value', reason: 'the record a field points to' },
  { selector: 'svg[role="application"] text', owner: 'value', reason: 'a category of a chart: what the records hold' },
  { selector: '[data-testid="sidebar-account-menu"]', owner: 'value', reason: 'the name of the person signed in' },
  { selector: '[data-testid="studio-detail-title"], [data-testid="studio-overview-title"], [data-testid="studio-overview-description"], [data-testid^="studio-overview-field-"] dd, [data-node-id], [data-branch-label]', owner: 'value', reason: 'what the author of the open app named and wrote' },
  { selector: '[data-detail-field-label], [data-submitted-field] dt', owner: 'interface', reason: 'the label of a field, not its value' },
  { selector: '[data-select-badge], [data-record-stage-face]', owner: 'interface', reason: 'an option is shown by its label, which the app translates' },
  { selector: 'td button, [role="gridcell"] button', owner: 'interface', reason: 'a control in a cell' },
  { selector: 'code, pre, kbd, samp', owner: 'code', reason: 'code to read or copy' },
  { selector: '[data-testid="metadata-row-api-name"], [data-testid="studio-detail-package"], [data-testid="studio-overview-technical"], [data-testid="auto-canvas-caption"]', owner: 'code', reason: 'the line that shows an API name on purpose' },
];

/** Words that are the same in Chinese: each with its reason. */
export const NAMES: ReadonlyMap<string, string> = new Map([
  ['ObjectStack', 'the product name'],
  ['ObjectOS', 'the product name'],
  ...['Slack', 'Google', 'Google Cloud Console', 'Google Generative AI', 'Have I Been Pwned', 'MapLibre', 'OpenAI', 'Anthropic', 'DeepSeek', 'OpenRouter', 'Vercel AI Gateway', 'Cloudflare AI Gateway', 'Claude', 'Claude Code', 'Codex', 'Cursor', 'WorkBuddy']
    .map((name) => [name, 'the name of another product'] as const),
  ['Webhook', 'the word Chinese developers use'],
  ['Webhooks', 'the word Chinese developers use'],
  ['English', 'a language in a list of languages, each in its own words'],
  ['snake_case', 'the name of a way to spell, in the hint of a name field'],
  ...['account', 'manage_billing', 'auth.password_reset'].map((name) => [name, 'the example in the hint of a field that takes a machine name'] as const),
  ['xoxb-', 'how a Slack token begins'],
]);

const HAN = /\p{Script=Han}/u;
const WORD = "[A-Za-z][A-Za-z'’-]*";
const THREE_WORDS = new RegExp(`${WORD}(?:[ ,;:]+${WORD}){2,}`);
const MACHINE_NAME = /(?<![A-Za-z0-9])_?[a-z][a-z0-9]*(?:_[a-z0-9]+)+(?![A-Za-z0-9])/;
const UUID = /(?<![A-Za-z0-9])(?:[a-z]+_)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![A-Za-z0-9])/;
/**
 * A generated id: sixteen or more letters and digits with all three kinds
 * present, or thirty or more in both cases. The second half is for the long id
 * that by chance drew no digit, which would otherwise read as a new text.
 */
const RECORD_ID = /(?<![\w-])(?=[\w-]*[a-z])(?=[\w-]*[A-Z])(?:(?=[\w-]*\d)[\w-]{16,}|[\w-]{30,})(?![\w-])/;
const INTERNAL = [UUID, RECORD_ID, MACHINE_NAME];
/**
 * A value that is one such token and nothing else. One id in fifteen draws no
 * digit, and a row that comes and goes with the draw is a red night, so where a
 * record's value stands the two cases are enough.
 */
const ID_VALUE = /^(?=.*[a-z])(?=.*[A-Z])[\w-]{16,}$/;
/** Addresses, and the formats an input asks for. */
const NOT_LANGUAGE = /\b[a-z][a-z0-9+.-]*:\/\/\S+|\S+@\S+\.\S+|\{\{?[^{}]*\}?\}/gi;

const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The rule a text breaks, or `null`. */
export function judge({ text, owner }: Pick<ScreenText, 'text' | 'owner'>): Rule | null {
  if (owner === 'code') return null;
  let rest = text.replace(NOT_LANGUAGE, ' ');
  for (const name of [...NAMES.keys()].sort((a, b) => b.length - a.length)) {
    rest = rest.replace(new RegExp(`(?<![A-Za-z])${escaped(name)}(?![A-Za-z])`, 'g'), ' ');
  }
  if (owner === 'value') {
    // The whole value is a machine name or an id: a label or a name is missing.
    // One inside a sentence is the sentence of whoever wrote it.
    return !/\s/.test(text) && [...INTERNAL, ID_VALUE].some((shape) => shape.test(text)) ? 'internal' : null;
  }
  if (INTERNAL.some((shape) => shape.test(rest))) return 'internal';
  if (HAN.test(rest)) return THREE_WORDS.test(rest) ? 'english' : null;
  return /[A-Za-z]*[a-z][A-Za-z]+/.test(rest) ? 'english' : null;
}

const LONGEST = 160;

/** A text as a finding keeps it: without what differs from one run to the next (ids and numbers), and cut when long. */
export function steady({ text, owner }: Pick<ScreenText, 'text' | 'owner'>): string {
  if (owner === 'value' && ID_VALUE.test(text)) return '<id>';
  const kept = text.replace(new RegExp(UUID, 'g'), '<id>').replace(new RegExp(RECORD_ID, 'g'), '<id>').replace(/\d+/g, '#');
  return kept.length > LONGEST ? `${kept.slice(0, LONGEST)}…` : kept;
}

/** The findings of one screen, each text once. `people` are the names of the users. */
export function findings(texts: readonly ScreenText[], people: ReadonlySet<string> = new Set()): Finding[] {
  const found = new Map<string, Finding>();
  for (const text of texts) {
    const rule = people.has(text.text) ? null : judge(text);
    const finding = rule && { rule, text: steady(text) };
    if (finding) found.set(`${finding.rule} ${finding.text}`, finding);
  }
  return [...found.values()];
}
