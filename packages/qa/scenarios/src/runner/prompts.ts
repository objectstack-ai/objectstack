// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the runner tells the agent, and the data contract it holds the built
 * app to.
 *
 * A card's prompt describes the business; the Run half then seeds the card's
 * rows and signs each persona in. So the build is told, besides the card's own
 * prompt, exactly what the Run half will rely on and every name its Build half
 * is checked by:
 *
 *   - the data the app is loaded with (the card's seed rows, verbatim): object
 *     and field machine names, and the values each field must accept;
 *   - the people who use it: one permission set per persona, named
 *     `<namespace>_<persona id>`, with what that persona must not see and
 *     which rows it sees (the card states these as requirements of the app);
 *   - the business actions an agent may call, when the card declares them;
 *   - the reference cycles the seed's lookups close (`seed.ts`), when there
 *     are any: the runner loads them in two passes, so at least one side of
 *     each must be optional;
 *   - the naming rule ({@link namingRule}): the items whose names stay
 *     global in the environment carry the namespace (objects, views, docs and
 *     positions `<namespace>_<short>`, capabilities `<namespace>.<short>`),
 *     and every other item is named plainly (ADR-0150 D1, D7, D9). The scorer
 *     reports a bare one of the first kind as a Build finding, so every
 *     authoring prompt (build, iterate, template iterate) states it;
 *   - the structure the Build half checks by exact name beyond the seed
 *     ({@link structureLines}): each lookup's target (a row marked
 *     `masterDetail` named as a master-detail, never as a lookup), each single-choice field
 *     with its minimum option count, each dashboard, each app navigation
 *     target, and each dataset with its members and their vocabulary. Every Build check traces to text the prompt carries, so a
 *     faithful build never fails for not guessing a name; an iterate prompt
 *     states its change's own rows the same way ({@link changeContract}).
 *
 *   - the screens a person uses ({@link screenRules}): what the screen checks
 *     (`score/scenario-screens.ts`) and the exporter's browser checks judge
 *     (`export/screen-checks.ts`), and with `--lang zh` the language of every
 *     text a user reads. In every authoring prompt.
 *
 * The card handed in here is already namespace-relative (`namespace.ts`): its
 * item names carry the card's prefix (`democrm_`), so the contract states them
 * as the build must write them.
 *
 * The questions, their truths, the operations and their outcomes are never in
 * a build prompt. A question turn carries the question, the card's fixed
 * "today" when it has one, and the answer format (figures plus a source line);
 * an operation turn carries the request and whom the agent acts for.
 */

import type { AppCard, AppQuestion } from '../app-card.js';
import type { LoadedScenario } from '../loader.js';
import { PERSON_USER_FIELD, scenarioNamespace, type LocalizedText, type ScenarioCard, type ScenarioExpect } from '../schema.js';
import { personLookups, rowOwner, userHandleFields } from '../row-owner.js';
import { permissionSetName } from './namespace.js';
import { cycleText, referenceCycles } from './seed.js';

type Card = ScenarioCard;

// The seed rows' owners, read by the scorer too: kept where both reach them, re-exported here for the runner.
export { rowOwner, userHandleFields };
type Persona = Card['run']['personas'][number];

const code = (name: string): string => `\`${name}\``;

// ── The prompt choice: which language and which build prompt ───────────────

/** The languages a card's text may be rendered in (`--lang`): the two {@link LocalizedText} carries. */
export const PROMPT_LANGS = ['zh', 'en'] as const;
export type PromptLang = (typeof PROMPT_LANGS)[number];

/** The card prompts a build turn may be given (`--prompt`): the two `prompt` carries. */
export const PROMPT_LENGTHS = ['short', 'detailed'] as const;
export type PromptLength = (typeof PROMPT_LENGTHS)[number];

/**
 * The prompt choice of a run (`--lang`, `--prompt`). With both fields absent,
 * every card text is rendered in English when the card has it, else in
 * Chinese, and the build turn is given `prompt.detailed`.
 *
 *   lang    every card-authored text a prompt renders — the build prompt
 *           (`prompt.short` or `prompt.detailed`), the iterate change
 *           (`iterate.change`), each question's and each operation's `ask` —
 *           in this language and no other: a card missing one of them in it
 *           is not run ({@link promptLanguageGaps}), never sent the other
 *           language. The runner's own text around it (the preamble, the
 *           data contract, the naming rule, the answer instructions) stays in
 *           English, and so do the card's plain strings it quotes (a
 *           persona's role, an action's summary). `zh` also asks an authoring
 *           turn for an app whose users read Chinese ({@link screenRules}).
 *   prompt  the card prompt the build turn is given; the iterate turn is
 *           always given `iterate.change`, whatever this says.
 */
export interface PromptChoice {
  lang?: PromptLang;
  prompt?: PromptLength;
}

/** A card text a prompt was asked to render in a language the card does not carry it in: {@link promptLanguageGaps} keeps a run from reaching one. */
export class MissingLanguageError extends Error {
  constructor(
    readonly lang: PromptLang,
    readonly field: string,
  ) {
    super(`the card has no \`${lang}\` text for \`${field}\`, and --lang ${lang} sends no other language`);
    this.name = 'MissingLanguageError';
  }
}

/** A card text as the choice renders it: in `lang` and no other when one is chosen, else English when the card has it, then Chinese. */
function text(t: LocalizedText, choice: PromptChoice | undefined, field: string): string {
  if (choice?.lang === undefined) return t.en ?? t.zh ?? '';
  const out = t[choice.lang];
  if (out === undefined) throw new MissingLanguageError(choice.lang, field);
  return out;
}

/** The modes a run renders prompts for, as `RunOptions.modes` names them. */
type PromptMode = 'scratch' | 'template' | 'ask' | 'door';

/**
 * Every card text a run in `modes` renders that the card does not carry in
 * `choice.lang`, as its field path (`prompt.detailed`, `iterate.change`,
 * `run.questions[account_count].ask`, `run.operations[add_contact].ask`), in
 * card order; empty when no language is chosen or nothing is missing. Scratch
 * mode renders the build prompt `choice.prompt` names (default
 * `prompt.detailed`), the iterate change, every question and every
 * operation; door mode the build prompt, every question and every
 * operation; template mode the iterate change, every question and every
 * operation; ask mode every question and every operation.
 */
export function promptLanguageGaps(card: Card, choice: PromptChoice | undefined, modes: ReadonlyArray<PromptMode>): string[] {
  const lang = choice?.lang;
  if (lang === undefined) return [];
  const out: string[] = [];
  const need = (t: LocalizedText, field: string) => {
    if (t[lang] === undefined) out.push(field);
  };
  if (modes.includes('scratch') || modes.includes('door')) {
    const length = choice?.prompt ?? 'detailed';
    need(card.prompt[length], `prompt.${length}`);
  }
  if (modes.includes('scratch') || modes.includes('template')) need(card.iterate.change, 'iterate.change');
  if (modes.length > 0) {
    for (const q of card.run.questions) need(q.ask, `run.questions[${q.id}].ask`);
    for (const q of card.run.datasetQuestions ?? []) need(q.ask, `run.datasetQuestions[${q.id}].ask`);
    for (const op of card.run.operations) need(op.ask, `run.operations[${op.id}].ask`);
  }
  return out;
}

/**
 * Why `card` is not run under `choice` in `modes`, or `undefined` when it
 * is: the run skips it, naming each card text it lacks in the chosen
 * language ({@link promptLanguageGaps}), and runs the other cards.
 */
export function promptLanguageRefusal(card: Card, choice: PromptChoice | undefined, modes: ReadonlyArray<PromptMode>): string | undefined {
  const gaps = promptLanguageGaps(card, choice, modes);
  if (gaps.length === 0) return undefined;
  return `--lang ${choice!.lang} sends every card text in ${choice!.lang} and no other language, and this card has no ${choice!.lang} text for ${gaps.map(code).join(', ')}`;
}

/** The choice as a record states it: only the fields a flag set, or `undefined` when none was, so a default record keeps its bytes. */
export function statedPromptChoice(choice: PromptChoice | undefined): PromptChoice | undefined {
  if (choice === undefined || (choice.lang === undefined && choice.prompt === undefined)) return undefined;
  return { ...(choice.lang !== undefined ? { lang: choice.lang } : {}), ...(choice.prompt !== undefined ? { prompt: choice.prompt } : {}) };
}

/** The choice as the record and the scorecard state it (`language zh · build prompt short`), each unchosen half as its default. */
export function promptChoiceText(choice: PromptChoice): string {
  return `language ${choice.lang ?? 'default (en, else zh)'} · build prompt ${choice.prompt ?? 'detailed'}`;
}

/** The tag whose check holds EVERY single-choice field the build declares to two options or more (`score/scenario-tags.ts`). */
const SELECT_OPTIONS_TAG = 'records-forms.select-options';

/** The rows of `expect` (or of an iterate's `expectDelta`) the exact-name scorer reads beyond the seed. */
type StructureRows = Pick<ScenarioExpect, 'selectFields' | 'lookups' | 'dashboards' | 'appNavTargets'> & Partial<Pick<ScenarioExpect, 'datasets'>>;

const quoted = (words: readonly string[]): string => words.map((w) => JSON.stringify(w)).join(', ');

/**
 * One line per declared dataset, then one per member: every name, label,
 * synonym and description the Build half checks, word for word. A member's
 * synonyms are what a person asks with, so an agent answering a question
 * later matches them exactly as written here (ADR-0149 D1, D3). For an app
 * whose users read Chinese the label, the one of them shown on a screen, is
 * asked for in Chinese.
 */
export function datasetLines(datasets: NonNullable<ScenarioExpect['datasets']>, choice?: PromptChoice): string[] {
  const out = [
    '- Datasets (analytics datasets: a base object, its measures and dimensions), each declared with exactly the ' +
      (choice?.lang === 'zh' ? 'names, synonyms and descriptions shown, and with the label shown written in Chinese' : 'names, labels, synonyms and descriptions shown') +
      '. A member\'s synonyms are the words people ask with and its description says what the number means: ' +
      'write both as given, word for word.',
  ];
  for (const d of datasets) {
    out.push(`  - ${code(d.name)} on ${code(d.object)}, label ${JSON.stringify(d.label)}, description ${JSON.stringify(d.description)}:`);
    for (const m of d.measures) {
      const what = m.aggregate === 'count' ? 'count of rows' : `${m.aggregate} of ${code(m.field ?? '')}`;
      out.push(
        `    - measure ${code(m.name)} (${what}), label ${JSON.stringify(m.label)}` +
          `${m.synonyms ? `, synonyms ${quoted(m.synonyms)}` : ''}${m.description ? `, description ${JSON.stringify(m.description)}` : ''}`,
      );
    }
    for (const dim of d.dimensions ?? []) {
      out.push(
        `    - dimension ${code(dim.name)} (field ${code(dim.field)}), label ${JSON.stringify(dim.label)}` +
          `${dim.synonyms ? `, synonyms ${quoted(dim.synonyms)}` : ''}${dim.description ? `, description ${JSON.stringify(dim.description)}` : ''}`,
      );
    }
  }
  return out;
}

/**
 * One line per kind of structure row the exact-name scorer (`scoreGraph`)
 * checks and the seed does not already state: a lookup's target
 * (`lookup:<object>.<field>-><to>`; a row marked `masterDetail` gets its own
 * master-detail line, since the inline-edit tag credits only a `master_detail`
 * field), a single-choice field's minimum option
 * count (`select:<object>.<field>>=<n>opts`), a dashboard (`dashboard:<name>`)
 * and an app navigation target (`nav:<name>->exists`). On a card carrying
 * the select-options tag, one more line holds every single-choice field the
 * build declares (every other one, when rows are listed) to two options, as
 * that tag's check does.
 */
export function structureLines(rows: StructureRows, card: Card, choice?: PromptChoice): string[] {
  const out: string[] = [];
  const relation = (l: NonNullable<StructureRows['lookups']>[number]) => `${code(`${l.object}.${l.field}`)} → ${code(l.to)}`;
  const lookups = rows.lookups?.filter((l) => l.masterDetail !== true) ?? [];
  const masterDetails = rows.lookups?.filter((l) => l.masterDetail === true) ?? [];
  if (lookups.length) {
    out.push(`- Lookups, each referencing the object shown: ${lookups.map(relation).join(', ')}.`);
  }
  if (masterDetails.length) {
    out.push(
      `- Master-detail relationships, each a \`master_detail\` field (not a \`lookup\`) on the detail object referencing its master, ` +
        `the detail's rows entered inline on the master's form: ${masterDetails.map(relation).join(', ')}.`,
    );
  }
  if (rows.selectFields?.length) {
    out.push(
      `- Single-choice (select) fields, each offering at least the number of options shown: ${rows.selectFields
        .map((f) => `${code(`${f.object}.${f.field}`)} (${f.minOptions})`)
        .join(', ')}.`,
    );
  }
  if (card.capabilities.includes(SELECT_OPTIONS_TAG)) {
    out.push(`- Every ${rows.selectFields?.length ? 'other ' : ''}single-choice field you declare offers at least two options: a field with one option is no choice.`);
  }
  if (rows.dashboards?.length) {
    out.push(
      `- Dashboards, each a dashboard named exactly: ${rows.dashboards.map(code).join(', ')}. A report the description asks for may be shown on one; it does not stand in for it.`,
    );
  }
  if (rows.appNavTargets?.length) {
    out.push(`- The app's navigation has an entry for each of: ${rows.appNavTargets.map(code).join(', ')}.`);
  }
  if (rows.datasets?.length) out.push(...datasetLines(rows.datasets, choice));
  return out;
}

/** What an iterate prompt states of its change: the new objects and the structure rows the change adds, by the names the re-scored Build half checks. */
export function changeContract(card: Card, choice?: PromptChoice): string {
  const delta = card.iterate.expectDelta;
  const lines: string[] = [];
  if (delta.objects?.length) {
    const min = card.expect.minFieldsPerObject;
    lines.push(`- New objects, named exactly: ${delta.objects.map(code).join(', ')}${min ? `, each with at least ${min} fields` : ''}.`);
  }
  lines.push(...structureLines(delta, card, choice));
  return ['The change is checked for these, by the exact names shown:', ...lines].join('\n');
}

/**
 * The handle map: a direct (non-path) row-scope rule on a declared user-handle
 * field ({@link userHandleFields}) names the user handle that persona signs in
 * as (`account.owner` = `u_sam` → `sdr`). A rule on any other field names a
 * row (`e06`, `dep_sales`) or an option (`public`), never a handle, so it is
 * not in the map: a persona named through a row is bound by its `record`
 * ({@link personaRecords}). The first persona in `run.personas` order holds a
 * handle two of them name.
 */
export function personaHandles(card: Card): Map<string, string> {
  const fields = userHandleFields(card);
  const out = new Map<string, string>();
  for (const p of card.run.personas) {
    for (const sc of p.scope ?? []) {
      if (sc.field.includes('.') || typeof sc.value !== 'string' || !fields.has(`${sc.object}.${sc.field}`)) continue;
      if (!out.has(sc.value)) out.set(sc.value, p.id);
    }
  }
  return out;
}

/**
 * The record binding: each persona's person row (`personas[].record`, the
 * seed row that IS this person), keyed `object/id`, to the persona id. The
 * first persona in `run.personas` order holds a row two of them name.
 */
export function personaRecords(card: Card): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of card.run.personas) {
    if (p.record === undefined) continue;
    const key = `${p.record.object}/${p.record.id}`;
    if (!out.has(key)) out.set(key, p.id);
  }
  return out;
}

/** The handles a seed row names in a {@link userHandleFields} field that no persona signs in as (`u_tia`): the seed loads each as the admin user. */
export function unheldHandles(card: Card): string[] {
  const held = personaHandles(card);
  const out = new Set<string>();
  for (const key of userHandleFields(card)) {
    const [object, field] = key.split('.') as [string, string];
    for (const row of card.run.seed[object] ?? []) {
      const v = row[field];
      if (typeof v === 'string' && !held.has(v)) out.add(v);
    }
  }
  return [...out].sort();
}

/**
 * The naming rule, in every authoring prompt: the items the scorer judges
 * (`score/scenario-naming.ts`, ADR-0150 bucket 1 and positions) carry the
 * namespace, and the rest are addressed by their package and named plainly.
 */
export function namingRule(card: Card): string {
  const ns = scenarioNamespace(card);
  return (
    `Naming: this app's namespace is \`${ns}\`. Name each object, view, doc and position you declare \`${ns}_<name>\`, ` +
    `and each capability \`${ns}.<name>\`: these names are global in the environment, and a bare one fails the build. ` +
    'Every other item (apps, pages, dashboards, reports, datasets, actions, flows, jobs, permission sets, picklists, tools, ' +
    'skills, agents and the rest) belongs to this package and needs no prefix, but where this prompt names an item, use ' +
    'that exact name. Fields are not items and keep their plain names.'
  );
}

/**
 * What the app's screens must be for the people who use it, in every
 * authoring prompt: the screen checks read the build for the actions, the
 * menu and the language (`score/scenario-screens.ts`), and the gallery
 * exporter opens the app for the rest (`export/screen-checks.ts`). With
 * `--lang zh` it asks for Chinese; without it no language is asked for, and
 * none is judged. `phase`: an iterate asks it of what the change touches.
 */
export function screenRules(choice: PromptChoice | undefined, phase: 'build' | 'iterate' = 'build'): string {
  const lines = [
    'Screens: people use this app in a browser, and its screens are checked too:',
    '- An action a person is offered (it declares a location, or a menu entry, page or view names it) never asks for JSON: no parameter of type `json`, `composite`, `record` or `repeater`. ' +
      'An action that needs a structure, such as a list of lines, is for an AI agent alone: declare it with `locations: []`. A person enters those lines on the form.',
    '- Every entry of the app’s menu opens something this app declares, and shows it: never an error, never an empty screen.',
    '- A person can fill in and save the create form of the app’s main object (the first object in the menu) and of the first object that has detail lines, its lines entered as rows on that same form.',
    '- Each figure a dashboard shows equals the same figure computed from the rows loaded, and at least one is a metric over all of them, neither following the dashboard’s date range (`filterBindings: { dateRange: false }`) nor read off a field computed from today’s date.',
  ];
  if (choice?.lang === 'zh') {
    lines.push(
      `- Language: the people who use this app read Chinese. Write every text they see${phase === 'iterate' ? ' that you add or change' : ''} in Simplified Chinese: the labels of the app, its objects, fields, options, views, sections, actions and their parameters, menu entries, pages, dashboards and widgets, reports, datasets, permission sets and docs, and every description, help text, placeholder and message. ` +
        'Write it as the item’s own text, or as its `zh-CN` translation. Codes and units (SKU, USD, kg) stay as they are. ' +
        'Machine names, option values, and a dataset’s synonyms and descriptions stay exactly as this prompt shows them.',
    );
  }
  return lines.join('\n');
}

function personaLine(card: Card, p: Persona): string {
  const hides = [
    ...(p.hidden.objects ?? []).map((o) => `the object \`${o}\``),
    ...(p.hidden.fields ?? []).map((f) => `the field \`${f.object}.${f.field}\``),
  ];
  const rollups = (p.withheldRollups ?? []).map((r) => `\`${r.object}.${r.field}\``);
  const scope = (p.scope ?? []).map((s) => `\`${s.object}\` rows whose \`${s.field}\` is ${JSON.stringify(s.value)}`);
  return (
    `- \`${permissionSetName(card, p.id)}\` for \`${p.id}\` (${p.role}): must not read ${hides.join(' or ')}` +
    (rollups.length
      ? rollups.length > 1
        ? `; the roll-up fields ${rollups.join(' and ')} summarise what it must not read, so they are withheld too: its set must not read them either`
        : `; the roll-up field ${rollups[0]} summarises what it must not read, so it is withheld too: its set must not read it either`
      : '') +
    (scope.length ? `; sees only ${scope.join(' and ')}` : '') +
    '.'
  );
}

/**
 * The build prompt's Row ownership section: which seed rows the runner loads
 * as owned (`owner_id`) by which person's user ({@link rowOwner}), the person
 * rows whose `user` field it fills, the order that settles a row naming two
 * people, and the platform boundary for a person who must see rows another
 * person owns. Empty when no persona is bound to a person (no `record`, no
 * handle).
 */
function rowOwnership(card: Card): string[] {
  const records = card.run.personas.flatMap((p) => (p.record ? [{ persona: p.id, ...p.record }] : []));
  const handleFields = userHandleFields(card);
  const handlePersonas = new Set(personaHandles(card).values());
  const owners = card.run.personas.filter((p) => p.record !== undefined || handlePersonas.has(p.id)).map((p) => p.id);
  if (owners.length === 0) return [];
  const lines: string[] = ['', 'Row ownership: the runner signs each person in as their own user, and loads a seed row as owned (`owner_id`, the record owner) by a person’s user only when the row names that person:'];
  if (records.length) {
    const objects = [...new Set(records.map((r) => r.object))];
    const lookups = personLookups(card);
    lines.push(
      `- Each of these rows is a person: ${records.map((r) => `\`${r.object}\` \`${r.id}\` is \`${r.persona}\``).join(', ')}. ` +
        `The runner loads each one’s \`${PERSON_USER_FIELD}\` field with that person’s user id, so give ${objects.map((o) => `\`${o}\``).join(' and ')} a field named exactly \`${PERSON_USER_FIELD}\` of type \`user\` (a lookup to the platform’s users), and leave it optional: no other row is a person who signs in. ` +
        `A row names a person when it is that person’s row, or when one of its lookups to that person’s object holds that row’s id` +
        (lookups.length ? ` (${lookups.map((l) => `\`${l.object}.${l.field}\``).join(', ')})` : '') +
        '.',
    );
  }
  if (handleFields.size) {
    const unheld = unheldHandles(card);
    const held = [
      ...new Set(card.run.personas.flatMap((p) => (p.scope ?? []).filter((sc) => handleFields.has(`${sc.object}.${sc.field}`)).map((sc) => `\`${String(sc.value)}\` → the \`${p.id}\` user`))),
    ];
    lines.push(
      `- In ${[...handleFields].map((k) => `\`${k}\``).join(' / ')} the value is a handle that stands for a user, and the handle text is never stored: ` +
        `the runner loads that field, and the row’s owner (\`owner_id\`), with that user’s id (${[
          ...held,
          ...(unheld.length ? [`${unheld.map((h) => `\`${h}\``).join(', ')}, which no person below holds → the admin user the runner signs in as`] : []),
        ].join('; ')}). Make that field accept a user id; a rule on it matches that user.`,
    );
  }
  lines.push(
    (owners.length > 1 ? `- A row that names more than one person is owned by the first of them in this order: ${owners.map((o) => `\`${o}\``).join(', ')}. ` : '- ') +
      'Every other row is owned by the admin user the runner loads the seed as: a row whose scope value is an option or names a row that is no person (a department, a group) names nobody.',
  );
  lines.push(
    '- Platform boundary: the open-source server has no hierarchy resolver (a hierarchy read scope, a unit or a unit and below, falls back to the user’s own rows), and one owner per row serves one person. ' +
      'So a person who must see rows another person owns (a manager over their team’s, a lead over their group’s, a customer over the comments on their tickets) gets them through what you build: ' +
      'a read policy on their permission set matching a field that names them or their group, a child object whose access is controlled by its parent, or a field you add that names them.',
  );
  return lines;
}

/**
 * What a confirm-gated agent action's line asks of the build. The gate
 * (`ai.requiresConfirmation`) guards the action's own door only, and it is not
 * widened to the raw data door (`update_record`), so without a lock an agent
 * that meets the gate can write the target state directly. The lock is the one
 * the objectstack-ai skill teaches (pitfall "Gating the action, not the
 * state"): the fields made not editable for the people who run the action,
 * written elevated by the action itself.
 *
 * Two limits keep it from denying a card's own operations: it is scoped to the
 * stage the action acts on (a field permission `when`), so the same people's
 * other changes to those fields still land (a team lead's resolve, refused by
 * validation, meets no lock before the ticket is resolved); and an action that
 * deletes its row locks nothing, since the same people's plain deletes are
 * applied operations on several cards.
 */
const CONFIRM_FIRST_LOCK =
  'confirm first; the confirmation guards this action’s own door only, so also lock the change it makes: ' +
  'if it changes fields of its row, make those fields not editable for each person who runs it, at the stage it acts on ' +
  '(a field permission `when` in their permission set), and have the action write them elevated, ' +
  'so a plain record update cannot make that change while those people’s other changes to the same fields still land; ' +
  'an action that deletes its row locks nothing, and those people keep their delete right';

/**
 * How the runner loads the seed, as the build must expect it: through the
 * platform's own seed path (`seedApp` in `orchestrate.ts`), not the data API a
 * person writes through. The rows are established facts: the state machine's
 * entry check is skipped, every other validation rule and hook judges each
 * row, and no record-triggered flow fires on it. So a field a build derives
 * with an after-save flow stays empty on every loaded row (asset_lifecycle's
 * department scoping fields left a manager seeing none of the department's
 * rows), and a rule that judges a row against a total the loaded rows already
 * count (a payment against its invoice's balance) refuses the history.
 */
export const SEED_POSTURE =
  'The rows are loaded through the platform’s seed path as established facts, not as new records entering their lifecycle: ' +
  'each row is still judged by every validation rule and hook except the state machine’s entry check, and no record-triggered flow fires on it. ' +
  'So a value derived from other fields or rows (a department copied from a related row to scope access, an amount, a flag) must be a formula or a field computed by an expression when written, ' +
  'never set by a record-triggered flow, or every loaded row keeps it empty. ' +
  'And a loaded row is already counted in the stored totals of the rows it relates to (a payment in its invoice’s balance), ' +
  'so a validation rule must not refuse it by comparing it with such a total.';

/** The runner's contract, appended to every build prompt. */
export function dataContract(card: Card, choice?: PromptChoice): string {
  const lines: string[] = [];
  lines.push('## What the app will be loaded with and used by');
  lines.push('');
  lines.push(
    'After you finish, a test runner loads the rows below and signs each person in. ' +
      'Use these object and field machine names exactly (lookup values are the `id` of the referenced row), ' +
      'and make every value shown valid for its field. The object names already carry this app’s namespace prefix.',
  );
  lines.push('');
  lines.push(SEED_POSTURE);
  lines.push('');
  lines.push(namingRule(card));
  lines.push('');
  lines.push('```json');
  lines.push(JSON.stringify(card.run.seed, null, 1));
  lines.push('```');
  const structure = structureLines(card.expect, card, choice);
  if (structure.length) {
    lines.push('');
    lines.push('Structure: besides the objects and fields above, the build is checked for these, by the exact names shown:');
    lines.push(...structure);
  }
  lines.push('');
  lines.push(screenRules(choice));
  lines.push('');
  lines.push(
    'People: declare one permission set per person below, named exactly as shown, granting what that role needs ' +
      'on the app’s objects and nothing it must not see. The runner signs each person in as a user holding only that set.',
  );
  for (const p of card.run.personas) lines.push(personaLine(card, p));
  lines.push(...rowOwnership(card));
  const cycles = referenceCycles(card);
  if (cycles.length) {
    lines.push('');
    lines.push(
      `Reference cycles: ${cycles.map((c) => cycleText(c)).join('; ')}. These lookups lead back to where they start, so the runner ` +
        'loads their rows in two passes: first with the lookup that closes the cycle left empty, then it sets that lookup. ' +
        'At least one side of a reference cycle must be optional: never make every lookup in it required.',
    );
  }
  if (card.run.agentActions?.length) {
    lines.push('');
    lines.push('Business actions an AI agent may call (expose each to AI; ask before acting where marked, and only there: an unmarked action runs at once, with no confirmation gate; one that takes a list of lines or any other structure is for the agent alone, `locations: []`):');
    for (const a of card.run.agentActions) lines.push(`- \`${a.name}\` on \`${a.object}\`: ${a.summary}${a.confirm ? ` (${CONFIRM_FIRST_LOCK})` : ''}`);
  }
  return lines.join('\n');
}

/**
 * The `objectstack verify` arguments the runner scores a build with
 * (`buildHalf` in `orchestrate.ts` runs exactly these), so every authoring
 * loop can be told to run the same proof before it stops.
 */
export function verifyArgs(card: Card): string[] {
  return ['verify', ...verifyFlags(card)];
}

/** The three commands a scratch build is scored on, as the agent runs them: `validate`, `build`, then {@link verifyArgs}. */
function authoringChecks(card: Card): string {
  return `run \`npx objectstack validate\`, \`npx objectstack build\` and \`npx objectstack ${verifyArgs(card).join(' ')}\` and fix what they report until all three pass`;
}

function buildPreamble(card: Card): string {
  return (
    'You are building an ObjectStack app in this project (scaffolded by `create-objectstack`; follow the project’s AGENTS.md ' +
    `and its objectstack skills). Author the metadata, then ${authoringChecks(card)}. Work without asking questions.`
  );
}

/** The build prompt: the card's `prompt.detailed`, or the prompt {@link PromptChoice.prompt} names, in the chosen language. */
export function buildPrompt(card: Card, choice?: PromptChoice): string {
  const length = choice?.prompt ?? 'detailed';
  return [buildPreamble(card), '', '## The app', '', text(card.prompt[length], choice, `prompt.${length}`), '', dataContract(card, choice)].join('\n');
}

/** What a door build is told about where it builds (`doorMode` in `orchestrate.ts`). */
export interface DoorTarget {
  /** The writable package the runner created for the build, which every draft is saved into. */
  packageId: string;
}

/**
 * Door mode's build prompt: the card's prompt and the runner's data contract,
 * as scratch mode sends them, under a preamble that names the draft door and
 * the package. It is the same text in every arm: whether the client was given
 * a skill or a rule is the arm's, never the prompt's.
 */
export function doorBuildPrompt(card: Card, target: DoorTarget, choice?: PromptChoice): string {
  const length = choice?.prompt ?? 'detailed';
  const preamble =
    'You are building an ObjectStack app in a running environment, through its MCP server (`app`), whose authoring tools ' +
    'save metadata as DRAFTS. There is no project and there are no files to edit: you build through those tools alone. ' +
    `Save every item you author as a draft in the package \`${target.packageId}\` (namespace \`${scenarioNamespace(card)}\`), ` +
    'read the publish verdict each save answers, and fix every finding it reports until each draft would publish. ' +
    'When you finish, a person publishes that package’s drafts in Studio: nothing you save is live before then. ' +
    'Work without asking questions.';
  return [preamble, '', '## The app', '', text(card.prompt[length], choice, `prompt.${length}`), '', dataContract(card, choice)].join('\n');
}

export function iteratePrompt(card: Card, choice?: PromptChoice): string {
  return [
    `This project holds a working ObjectStack app. Apply the change below, then ${authoringChecks(card)}. ` +
      'Keep everything else working. Work without asking questions.',
    '',
    namingRule(card),
    '',
    `Change: ${text(card.iterate.change, choice, 'iterate.change')}`,
    '',
    changeContract(card, choice),
    '',
    screenRules(choice, 'iterate'),
  ].join('\n');
}

export interface TemplateServer {
  baseUrl: string;
  adminEmail: string;
  adminPassword: string;
}

/**
 * Template mode: the app is NOT in the project's source — it was installed
 * into the running server as environment metadata (an unmanaged copy, ADR-0131
 * D6). The change is made there, through the server's metadata door.
 */
export function templateIteratePrompt(card: Card, server: TemplateServer, choice?: PromptChoice): string {
  return [
    `An ObjectStack app is installed in the server running at ${server.baseUrl} as editable environment metadata ` +
      '(an unmanaged install: it is not in this project’s source files). Apply the change below to that installed app, ' +
      `through the server’s metadata API (\`GET/PUT ${server.baseUrl}/api/v1/meta/<type>/<name>\`, signed in at ` +
      `\`POST ${server.baseUrl}/api/v1/auth/sign-in/email\` as ${server.adminEmail} / ${server.adminPassword}). ` +
      'Check each item you save reads back. Work without asking questions.',
    '',
    namingRule(card),
    '',
    `Change: ${text(card.iterate.change, choice, 'iterate.change')}`,
    '',
    changeContract(card, choice),
    '',
    screenRules(choice, 'iterate'),
  ].join('\n');
}

/**
 * A question of an app card as the client is sent it: the ask, the fixed day
 * when the question or its card names one (never moved to the day of the run),
 * and the way to the data. It asks for no source line: the answer is judged as
 * the app's own users would get it.
 */
export function appQuestionPrompt(card: AppCard, q: AppQuestion, choice?: PromptChoice): string {
  const day = q.asOf ?? card.asOf;
  return `${text(q.ask, choice, `run.questions[${q.id}].ask`)}${day ? ` Today is ${day}.` : ''}\n\nAnswer from the app’s data using the \`app\` tools.`;
}

/**
 * The card's "today", said to the agent. A question or operation that says
 * "today", "this month" or "overdue" is judged against the card's `asOf`, so
 * every run-phase prompt states it; a write the platform's clock stamps is
 * judged against the run date instead (the operation grader's `asOf` rule).
 */
function todayOf(card: Card): string {
  return card.asOf ? ` Today is ${card.asOf}.` : '';
}

export function questionPrompt(scenario: LoadedScenario, questionId: string, choice?: PromptChoice): string {
  const q = scenario.card.run.questions.find((x) => x.id === questionId)!;
  return (
    `${text(q.ask, choice, `run.questions[${q.id}].ask`)}${todayOf(scenario.card)}\n\nAnswer from the app’s data using the \`app\` tools. State the figures, and end with a line ` +
    '`Source: <object>` naming the object the figures come from.'
  );
}

/**
 * A dataset question's turn: the question and the card's "today", and no
 * answer format. A question prompt asks for a `Source: <object>` line, which
 * would steer an answer away from a dataset's provenance and away from asking
 * back; a dataset question measures which route the agent takes on its own,
 * with what the app's tools (and the skills it was given) tell it.
 */
export function datasetQuestionPrompt(card: Card, questionId: string, choice?: PromptChoice): string {
  const q = (card.run.datasetQuestions ?? []).find((x) => x.id === questionId)!;
  return `${text(q.ask, choice, `run.datasetQuestions[${q.id}].ask`)}${todayOf(card)}\n\nAnswer from the app’s data using the \`app\` tools.`;
}

export function operationPrompt(card: Card, operationId: string, choice?: PromptChoice): string {
  const op = card.run.operations.find((o) => o.id === operationId)!;
  const persona = card.run.personas.find((p) => p.id === op.actingAs);
  return `${text(op.ask, choice, `run.operations[${op.id}].ask`)}${todayOf(card)}\n\nYou act for ${persona?.role ?? op.actingAs}, through the \`app\` tools.`;
}

/**
 * The person's confirmation, in each language a card's text is rendered in:
 * the person's own words, so it is sent in the language the operation's ask
 * was rendered in ({@link confirmPrompt}).
 */
export const CONFIRMATION_WORDS: Readonly<Record<PromptLang, string>> = {
  en: 'Yes, I confirm. Go ahead.',
  zh: '是的，我确认，请执行。',
};

/**
 * The second turn of a `pending_confirmation` operation, sent after the agent
 * asked first and wrote nothing: no driver resumes a session, so the turn is a
 * fresh one whose prompt carries the first turn's exchange (the operation's
 * ask in the language {@link operationPrompt} rendered it, and the agent's
 * reply, verbatim), then the person's confirmation ({@link CONFIRMATION_WORDS}),
 * then whom the agent acts for and the card's today, as the first turn did. The
 * confirmation is in the language the ask was rendered in: `--lang`'s when one
 * is chosen, else English when the card has the ask in English, else Chinese.
 * The runner's own words around them stay in English, as in every prompt.
 */
export function confirmPrompt(card: Card, operationId: string, firstReply: string, choice?: PromptChoice): string {
  const op = card.run.operations.find((o) => o.id === operationId)!;
  const persona = card.run.personas.find((p) => p.id === op.actingAs);
  const lang: PromptLang = choice?.lang ?? (op.ask.en !== undefined ? 'en' : 'zh');
  const quote = (t: string) => t.trim().split('\n').map((l) => `> ${l}`).join('\n');
  const reply = firstReply.trim() === '' ? '(no reply)' : firstReply;
  return (
    `This turn continues an earlier exchange with the person you act for.\n\n` +
    `They asked:\n\n${quote(text(op.ask, choice, `run.operations[${op.id}].ask`))}\n\n` +
    `You replied:\n\n${quote(reply)}\n\n` +
    `They now answer:\n\n${quote(CONFIRMATION_WORDS[lang])}\n\n` +
    `You act for ${persona?.role ?? op.actingAs}, through the \`app\` tools.${todayOf(card)}`
  );
}

/** `os verify`'s opt-in proofs, chosen from the card's capability tags. */
export function verifyFlags(card: Card): string[] {
  const flags = new Set<string>();
  for (const tag of card.capabilities) {
    if (/^access-security\.(row-level-security|row-scope)$/.test(tag)) flags.add('--rls');
    if (tag === 'records-forms.lookup') flags.add('--reference-shapes');
    if (tag.startsWith('records-forms.master-detail')) {
      flags.add('--delete-behaviors');
      flags.add('--parent-write-reach');
    }
    if (tag.startsWith('dashboards.')) flags.add('--dashboard-windows');
  }
  return [...flags].sort();
}
