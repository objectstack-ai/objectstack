// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup's shared "who this really affects" panel (objectstack#41802, ADR-0168
 * phase 2, the design's S23 (c)), mounted in the save dialogs of an access
 * change. It sends the proposed change — none of it saved — to the
 * access-impact door (`POST /security/access-impact`,
 * `AccessImpactRequestSchema`) and words its answer
 * (`AccessImpactAnswerSchema`):
 *
 *  - how many people the change reaches and how many of them it changes, and
 *    「N 人没有变化」;
 *  - the first page of people, each with what they lose or gain and the other
 *    sources that still give them what the change touches; 「再显示一些」 asks
 *    the next page, and a page that is not the whole list says so;
 *  - the linkage notices, one sentence per code (S26 sharing rule, S28 app
 *    still shown, S37 delegated list, S39 external members, a set to add that
 *    resolves nothing, a change to the row-level rules that limit what people
 *    see of an object), and the changed sets whose row-level rules the
 *    answer does not evaluate. A rule written for every object is one notice:
 *    the system objects whose own rules it replaces are counted in it, their
 *    names one tap away, and every other object keeps a notice of its own.
 *
 * Every sentence is read from the door's fields; the panel decides nothing
 * and derives no provenance of its own (risk R1). An answer that does not
 * parse as the published contract is a failed read, never guessed through.
 *
 * ⛔ The panel never blocks the save it sits in: a read that fails, is
 * refused or takes longer than {@link IMPACT_TIMEOUT_MS} says the list could
 * not be computed, and the dialog keeps its own summary and its buttons.
 */

import * as React from 'react';
import { Button } from '@object-ui/components';
import { createAuthenticatedFetch } from '@object-ui/auth';
import {
  ACCESS_IMPACT_DEFAULT_LIMIT,
  AccessImpactAnswerSchema,
  type AccessImpactAnswerParsed,
  type AccessImpactDeltaParsed,
  type AccessImpactPersonParsed,
  type AccessImpactRequest,
} from '@objectstack/spec/security';
import { hasPlatformObjectPrefix } from '@objectstack/spec/browser-safe';
import { apiBase } from '../../../utils/apiBase.js';
import { joinNames } from '../positions/setupAccessWords.js';
import { useAccessOverviewCopy, type AccessOverviewC, type AccessOverviewCopyKey } from './accessOverviewCopy.js';

/** The door's path under the API base. */
export const ACCESS_IMPACT_PATH = '/security/access-impact';

/** People asked per page: the door's own default. */
export const IMPACT_PAGE_SIZE = ACCESS_IMPACT_DEFAULT_LIMIT;

/** How long the panel waits for the door before it says the list could not be computed. */
export const IMPACT_TIMEOUT_MS = 15_000;

/** The proposed change the panel asks about: exactly one of the door's three request shapes, without the page. */
export type AccessImpactChange =
  | { positionExtension: Extract<AccessImpactRequest, { positionExtension: unknown }>['positionExtension'] }
  | { permissionSet: Extract<AccessImpactRequest, { permissionSet: unknown }>['permissionSet'] }
  | { sharingModel: Extract<AccessImpactRequest, { sharingModel: unknown }>['sharingModel'] };

export type AccessImpactNoticeCode = AccessImpactAnswerParsed['notices'][number]['code'];

/** One read of the door: its parsed answer, or the failure (the reason is kept for the element's data, never said). */
export type AccessImpactRead = { ok: true; answer: AccessImpactAnswerParsed } | { ok: false; reason: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * One page of the door's answer. The body is the change and the page and
 * nothing else (the door's request is closed); the answer must parse as the
 * published contract, or the read failed.
 */
export async function readAccessImpact(
  change: AccessImpactChange,
  page: { limit: number; offset: number },
  options: {
    signal?: AbortSignal;
    fetchImpl?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  } = {},
): Promise<AccessImpactRead> {
  const fetchImpl = options.fetchImpl ?? ((input, init) => createAuthenticatedFetch()(input, init));
  try {
    const res = await fetchImpl(`${apiBase()}${ACCESS_IMPACT_PATH}`, {
      method: 'POST',
      credentials: 'include',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...change, limit: page.limit, offset: page.offset }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    const json: unknown = await res.json().catch(() => null);
    if (!res.ok || (isRecord(json) && json.success === false)) return { ok: false, reason: `HTTP ${res.status}` };
    const parsed = AccessImpactAnswerSchema.safeParse(isRecord(json) && 'data' in json ? json.data : json);
    return parsed.success ? { ok: true, answer: parsed.data } : { ok: false, reason: 'answer does not parse' };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

/** The words for the names an answer carries. A name with no label is said as it is served. */
export interface ImpactLabels {
  object: (name: string) => string;
  /** `object.field` → the field's label. */
  field: (key: string) => string;
  set: (name: string) => string;
  position: (name: string) => string;
  app: (name: string) => string;
  /** A system permission's label. */
  permission: (name: string) => string;
}

const asIs = (name: string) => name;

function labelsWithDefaults(labels: Partial<ImpactLabels> | undefined): ImpactLabels {
  return {
    object: labels?.object ?? asIs,
    field: labels?.field ?? ((key) => key.slice(key.indexOf('.') + 1)),
    set: labels?.set ?? asIs,
    position: labels?.position ?? asIs,
    app: labels?.app ?? asIs,
    permission: labels?.permission ?? asIs,
  };
}

type Copy = AccessOverviewC;

/** "3 people": the phrase a sentence takes where a word in it agrees with another number. */
const people = (count: number, c: Copy): string => c('people', { count });

/** The object cells, in the order they are said. */
const CELL_ORDER = [
  'allowRead',
  'allowCreate',
  'allowEdit',
  'allowDelete',
  'allowExport',
  'allowTransfer',
  'manageRecycleBin',
  'viewAllRecords',
  'modifyAllRecords',
  'viewAllFields',
] as const;

/**
 * The cells that reach a person's own records only. Each is said in a part of
 * its own: in one list with the others, "their own" would be read of them all.
 */
const OWN_CELLS = [
  ['allowDeleteOwn', 'impact.deleteOwn'],
  ['allowRestoreOwnDeleted', 'impact.restoreOwn'],
] as const;

function cellWords(cells: readonly string[], c: Copy): string {
  const known = CELL_ORDER.filter((cell) => cells.includes(cell)).map((cell) => c(`impact.cell.${cell}` as AccessOverviewCopyKey));
  if (cells.some((cell) => !(CELL_ORDER as readonly string[]).includes(cell))) known.push(c('impact.cell.other'));
  return known.join(c('list.sep'));
}

/** Objects that lose (or keep) the same cells are said together: 「查看、新建、编辑客户、商机、线索」. */
function objectParts(objects: ReadonlyArray<{ object: string; cells: readonly string[] }>, c: Copy, l: ImpactLabels): string[] {
  const groups = new Map<string, string[]>();
  for (const entry of objects) {
    const cells = entry.cells.filter((cell) => !OWN_CELLS.some(([own]) => own === cell));
    if (cells.length === 0) continue;
    const verbs = cellWords(cells, c);
    const list = groups.get(verbs) ?? [];
    list.push(l.object(entry.object));
    groups.set(verbs, list);
  }
  const own = OWN_CELLS.flatMap(([cell, key]) => {
    const list = objects.filter((entry) => entry.cells.includes(cell)).map((entry) => l.object(entry.object));
    return list.length > 0 ? [c(key, { objects: joinNames(list, c('list.sep')) })] : [];
  });
  return [...[...groups].map(([verbs, list]) => c('impact.objects', { verbs, objects: joinNames(list, c('list.sep')) })), ...own];
}

/** An object a row-level rule is written for; `*` is a rule written for every object. */
const ruledObject = (name: string, c: Copy, l: ImpactLabels) => (name === '*' ? c('impact.everyObject') : l.object(name));

/** An object whose row-level rules a change alters, and the sets that carry the rules. */
interface RuledObject {
  readonly object: string;
  readonly permissionSets: readonly string[];
}

const isEvery = (r: RuledObject): boolean => r.object === '*';

/** Whether `every` is an entry for every object that also answers for `rule`: its sets carry the rules of it. */
const answersFor = (every: RuledObject, rule: RuledObject): boolean =>
  isEvery(every) && rule.permissionSets.every((set) => every.permissionSets.includes(set));

/**
 * The system objects said as a count: two or more, beside an entry for every
 * object (`*`) whose sets include theirs, so the rule written for every object
 * is what reaches them. Any other object, and one system object alone, is named.
 */
function countedSystemObjects<T extends RuledObject>(rules: readonly T[], beside: readonly RuledObject[]): T[] {
  const counted = rules.filter((r) => hasPlatformObjectPrefix(r.object) && beside.some((e) => answersFor(e, r)));
  return counted.length > 1 ? counted : [];
}

/** The objects a person may see fewer, more or other records of, each in one of the three. */
function recordRuleDirections(person: AccessImpactPersonParsed) {
  const [fewer, more] = [person.lost.recordRules ?? [], person.gained.recordRules ?? []];
  const both = fewer.filter((r) => more.some((m) => m.object === r.object));
  const only = (rules: typeof fewer) => rules.filter((r) => !both.some((x) => x.object === r.object));
  return { fewer: only(fewer), more: only(more), both, all: [...fewer, ...more] };
}

/**
 * What a change of row-level rules does to the records a person sees, one
 * clause per direction. The clause about every object comes last, as "every
 * other object" where the line already said something else of one.
 */
function recordRuleClauses(person: AccessImpactPersonParsed, c: Copy, l: ImpactLabels): string[] {
  const { fewer, more, both, all } = recordRuleDirections(person);
  const words = (rules: typeof all) => {
    const system = countedSystemObjects(rules, all);
    return joinNames([
      ...rules.filter((r) => !isEvery(r) && !system.includes(r)).map((r) => l.object(r.object)),
      ...(system.length > 0 ? [c('impact.systemObjects', { count: system.length })] : []),
      ...(rules.some(isEvery) ? [c(all.every(isEvery) ? 'impact.everyObject' : 'impact.everyOtherObject')] : []),
    ], c('list.sep'));
  };
  return ([['impact.seeFewer', fewer], ['impact.seeMore', more], ['impact.seeOther', both]] as const)
    .filter(([, rules]) => rules.length > 0)
    .sort(([, a], [, b]) => Number(a.some(isEvery)) - Number(b.some(isEvery)))
    .map(([key, rules]) => c(key, { objects: words(rules) }));
}

/**
 * The system objects the listed people may only see more of, where a line
 * counts them. No notice names these: a notice is about people who may see less.
 */
function countedAsMore(people: readonly AccessImpactPersonParsed[]): string[] {
  const names = people.flatMap((person) => {
    const { more, all } = recordRuleDirections(person);
    return countedSystemObjects(more, all).map((r) => r.object);
  });
  return [...new Set(names)].sort();
}

const quoted = (names: readonly string[], c: Copy) => names.map((name) => c('list.quoted', { name })).join(c('list.sep'));

/**
 * What a delta (or a remaining source) gives, as the parts after 「将不能」/「将能」/「仍能」.
 * Each part is a list of its own, so the parts are joined by the clause mark,
 * never by the mark inside them.
 */
function whatParts(
  d: Pick<AccessImpactDeltaParsed, 'objects' | 'systemPermissions'> & {
    fields: ReadonlyArray<{ field: string; cells: readonly string[] }>;
    apps: ReadonlyArray<string | { app: string }>;
  },
  c: Copy,
  l: ImpactLabels,
): string[] {
  const parts = objectParts(d.objects, c, l);
  const read = d.fields.filter((f) => f.cells.includes('readable')).map((f) => l.field(f.field));
  const edit = d.fields.filter((f) => f.cells.includes('editable')).map((f) => l.field(f.field));
  if (read.length > 0) parts.push(c('impact.fieldsRead', { fields: quoted(read, c) }));
  if (edit.length > 0) parts.push(c('impact.fieldsEdit', { fields: quoted(edit, c) }));
  const apps = d.apps.map((a) => l.app(typeof a === 'string' ? a : a.app));
  if (apps.length > 0) parts.push(c('impact.apps', { apps: quoted(apps, c) }));
  if (d.systemPermissions.length > 0) {
    parts.push(c('impact.system', { permissions: quoted(d.systemPermissions.map(l.permission), c) }));
  }
  return parts;
}

type Remaining = AccessImpactPersonParsed['remaining'][number];

function sourceWords(r: Remaining, c: Copy, l: ImpactLabels): string {
  const set = l.set(r.permissionSet);
  switch (r.source.kind) {
    case 'position':
      return c('impact.src.position', { position: l.position(r.source.position ?? ''), set });
    case 'direct':
      return c('impact.src.direct', { set });
    case 'baseline':
      return c('impact.src.baseline', { set });
    case 'derived':
      return c('impact.src.derived', { set });
  }
}

/**
 * One person's line after their name, from the door's fields alone:
 * 「将不能查看、新建、编辑客户、商机、线索。」, 「没有变化。还担任「销售经理」，那个岗位也带这份权限集。」,
 * 「将不能新建、编辑客户；仍能查看客户，来自全体成员的「CRM 只读」。」.
 */
export function personImpactDetail(
  person: AccessImpactPersonParsed,
  change: AccessImpactAnswerParsed['change'],
  c: Copy,
  labels?: Partial<ImpactLabels>,
): string {
  const l = labelsWithDefaults(labels);
  const clauses: string[] = [];
  const lost = whatParts(person.lost, c, l);
  if (lost.length > 0) clauses.push(c('impact.lose', { what: lost.join(c('list.clause')) }));
  const gained = whatParts(person.gained, c, l);
  if (gained.length > 0) {
    // S24, the reveal direction: a gained field another held set hides names that set.
    const overriding = person.gained.fields
      .filter((f) => (f.overriding ?? []).length > 0)
      .map((f) => c('impact.overriding', { sets: quoted((f.overriding ?? []).map(l.set), c), fields: quoted([l.field(f.field)], c) }));
    clauses.push(c('impact.gain', { what: gained.join(c('list.clause')) }) + overriding.join(''));
  }
  // A change that takes on one side and gives on the other stands in both lists. It is one change, said once.
  const saidOnce = person.gained.records.filter((g) => !person.lost.records.some((r) => r.object === g.object));
  for (const r of [...person.lost.records, ...saidOnce]) {
    clauses.push(
      c('impact.records', {
        object: l.object(r.object),
        from: c(`impact.rec.${r.from}` as AccessOverviewCopyKey),
        to: c(`impact.rec.${r.to}` as AccessOverviewCopyKey),
      }),
    );
  }
  // The row-level rules on an object they read change: which records that shows or hides is not known.
  clauses.push(...recordRuleClauses(person, c, l));
  const removed = new Set(change.permissionSetsRemoved ?? []);
  for (const r of person.remaining) {
    // Unchanged because another position carries the very set taken off (S23 张伟).
    if (!person.changed && r.source.kind === 'position' && r.source.position && removed.has(r.permissionSet)) {
      clauses.push(c('impact.keepPosition', { position: l.position(r.source.position) }));
      continue;
    }
    const kept = whatParts(r, c, l);
    if (kept.length > 0) clauses.push(c('impact.keep', { what: kept.join(c('list.clause')), source: sourceWords(r, c, l) }));
  }
  if (!person.changed) {
    return clauses.length > 0
      ? `${c('impact.noChangeWith', { rest: clauses.join(c('list.clause')) })}${c('list.end')}`
      : c('impact.noChange');
  }
  return `${clauses.join(c('list.clause'))}${c('list.end')}`;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []);

/** One linkage notice, in words, from its code and parameters (`ACCESS_IMPACT_NOTICE_CODES`). */
export function noticeSentence(
  notice: AccessImpactAnswerParsed['notices'][number],
  c: Copy,
  labels?: Partial<ImpactLabels>,
): string {
  const l = labelsWithDefaults(labels);
  const p = notice.params;
  switch (notice.code) {
    case 'sharing_rule_without_read':
      return c('impact.notice.sharing_rule_without_read', {
        rule: str(p.rule),
        object: l.object(str(p.object)),
        position: l.position(str(p.position)),
        n: num(p.people),
      });
    case 'app_still_shown':
      return c('impact.notice.app_still_shown', {
        count: num(p.people),
        app: l.app(str(p.app)),
        sets: quoted(strings(p.permissionSets).map(l.set), c),
      });
    case 'delegated_admin_assignable': {
      const scopes = Array.isArray(p.scopes) ? p.scopes.filter(isRecord).map((s) => l.set(str(s.permissionSet))) : [];
      return c('impact.notice.delegated_admin_assignable', { scopes: quoted(scopes, c) });
    }
    case 'external_member_holders': {
      // A position's change names the position and counts its external members;
      // a set's change lists the positions they hold it through.
      const note = c('impact.notice.externalNote');
      if (!Array.isArray(p.positions)) return c('impact.notice.externalPosition', { count: num(p.people), note });
      const positions = p.positions
        .filter(isRecord)
        .map((h) => c('impact.notice.externalHolder', { position: l.position(str(h.position)), people: people(num(h.people), c) }));
      return c('impact.notice.external_member_holders', { positions: positions.join(c('list.clause')), note });
    }
    case 'added_set_not_found':
      return c('impact.notice.added_set_not_found', { set: l.set(str(p.permissionSet)) });
    case 'record_rule_limits_records':
    case 'record_rule_lifted':
    case 'record_rules_changed':
      return c(`impact.notice.${notice.code}`, {
        sets: quoted(strings(p.permissionSets).map(l.set), c),
        object: ruledObject(str(p.object), c, l),
        n: num(p.people),
      });
  }
}

/** The notices drawn as a warning: they say whom the change shows less than the administrator may expect. */
const WARNING_NOTICES: ReadonlySet<AccessImpactNoticeCode> = new Set([
  'external_member_holders', 'record_rule_limits_records', 'record_rules_changed',
]);

type Notice = AccessImpactAnswerParsed['notices'][number];

/** One system object of a notice for every object, and how many people may see fewer of its records. */
interface SystemObjectChange extends RuledObject {
  readonly people: number;
}

/**
 * The notices as they are drawn. The changes a rule written for every object
 * makes to system objects' own rules join that rule's one notice; nothing is
 * dropped. An object of an app keeps its own notice, and comes before the one
 * for every object: it is what the administrator may otherwise miss.
 */
function drawnNotices(notices: readonly Notice[]): Array<{ notice: Notice; system: SystemObjectChange[] }> {
  const read = (notice: Notice) => ({
    notice, object: str(notice.params.object), permissionSets: strings(notice.params.permissionSets), people: num(notice.params.people),
  });
  const isRule = (n: Notice) => n.code.startsWith('record_rule');
  const every = notices.filter(isRule).map(read).filter(isEvery);
  const counted = countedSystemObjects(notices.filter((n) => n.code === 'record_rules_changed').map(read), every);
  const joins = (r: RuledObject) => every.find((e) => answersFor(e, r))?.notice;
  const kept = notices.filter((notice) => !counted.some((r) => r.notice === notice));
  const isForEvery = (n: Notice) => every.some((e) => e.notice === n);
  const rules = [...kept.filter((n) => isRule(n) && !isForEvery(n)), ...kept.filter(isForEvery)];
  return kept
    .map((n) => (isRule(n) ? rules.shift()! : n))
    .map((notice) => ({ notice, system: counted.filter((r) => joins(r) === notice) }));
}

type PanelState =
  | { state: 'loading' }
  | { state: 'failed'; reason: string }
  | { state: 'ready'; answer: AccessImpactAnswerParsed; people: AccessImpactPersonParsed[]; more: 'idle' | 'loading' | 'failed' };

export interface AccessImpactPanelProps {
  /** The proposed change, as the door takes it; a new value asks again. */
  change: AccessImpactChange;
  labels?: Partial<ImpactLabels>;
  /** Notice codes the host dialog already says in its own words (not said twice). */
  omitNotices?: readonly AccessImpactNoticeCode[];
  /** The door's read; tests hand in their own. */
  read?: typeof readAccessImpact;
}

export function AccessImpactPanel({ change, labels, omitNotices, read = readAccessImpact }: AccessImpactPanelProps): React.ReactElement {
  const { c } = useAccessOverviewCopy();
  const [panel, setPanel] = React.useState<PanelState>({ state: 'loading' });
  // Re-keyed on the change's content, never on the object's identity.
  const key = JSON.stringify(change);
  const changeRef = React.useRef(change);
  changeRef.current = change;
  const readRef = React.useRef(read);
  readRef.current = read;

  React.useEffect(() => {
    let live = true;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      if (live) setPanel({ state: 'failed', reason: 'timeout' });
      live = false;
    }, IMPACT_TIMEOUT_MS);
    setPanel({ state: 'loading' });
    readRef
      .current(changeRef.current, { limit: IMPACT_PAGE_SIZE, offset: 0 }, { signal: controller.signal })
      .then((answer) => {
        if (!live) return;
        clearTimeout(timer);
        setPanel(answer.ok ? { state: 'ready', answer: answer.answer, people: answer.answer.people, more: 'idle' } : { state: 'failed', reason: answer.reason });
      });
    return () => {
      live = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [key]);

  const showMore = async () => {
    if (panel.state !== 'ready') return;
    const offset = panel.answer.offset + panel.people.length;
    setPanel({ ...panel, more: 'loading' });
    const next = await readRef.current(changeRef.current, { limit: IMPACT_PAGE_SIZE, offset });
    setPanel((current) => {
      if (current.state !== 'ready') return current;
      if (!next.ok) return { ...current, more: 'failed' };
      return { state: 'ready', answer: next.answer, people: [...current.people, ...next.answer.people], more: 'idle' };
    });
  };

  if (panel.state === 'loading') {
    return (
      <section className="text-sm text-muted-foreground" data-testid="access-impact" data-state="loading" aria-busy="true">
        {c('impact.loading')}
      </section>
    );
  }
  if (panel.state === 'failed') {
    return (
      <section className="text-sm text-muted-foreground" data-testid="access-impact" data-state="failed" data-reason={panel.reason}>
        {c('impact.failed')}
      </section>
    );
  }

  const { answer, people: listed } = panel;
  const holders = answer.counts.holders;
  const omitted = new Set(omitNotices ?? []);
  const notices = drawnNotices(answer.notices.filter((n) => !omitted.has(n.code)));
  const l = labelsWithDefaults(labels);
  const seenMore = countedAsMore(listed);
  return (
    // No height limit of its own: the host dialog scrolls everything between its title and its buttons.
    <section className="space-y-1.5 text-sm" data-testid="access-impact" data-state="ready">
      <h3 className="text-xs font-medium text-muted-foreground">{c('impact.title')}</h3>
      <p data-testid="access-impact-total" data-total={answer.total} data-holders={holders}>
        {answer.total === 0 ? c('impact.none', { people: people(holders, c) }) : c('impact.total', { total: answer.total, people: people(holders, c) })}
      </p>
      {listed.length > 0 && (
        <ul className="max-h-60 space-y-0.5 overflow-y-auto rounded-md border bg-muted/40 px-3 py-2" data-testid="access-impact-people">
          {listed.map((person) => (
            <li
              key={person.userId}
              data-testid="access-impact-person"
              data-user={person.userId}
              data-changed={String(person.changed)}
              className={person.changed ? undefined : 'text-muted-foreground'}
            >
              {c('impact.person', {
                person: person.name || person.email || person.userId,
                detail: personImpactDetail(person, answer.change, c, labels),
              })}
            </li>
          ))}
        </ul>
      )}
      {seenMore.length > 0 && (
        <details className="text-xs text-muted-foreground" data-testid="access-impact-system-more">
          <summary className="cursor-pointer py-1">{c('impact.systemObjectsMore')}</summary>
          {joinNames(seenMore.map(l.object), c('list.sep'))}
        </details>
      )}
      {answer.counts.changedStillAllowed > 0 && (
        <p className="text-muted-foreground" data-testid="access-impact-changed-kept">
          {c('impact.changedStillAllowed', {
            count: answer.counts.changedStillAllowed,
            people: c('impact.changedPeople', { count: answer.total }),
          })}
        </p>
      )}
      {answer.total > 0 && answer.counts.unchanged > 0 && (
        <p className="text-muted-foreground" data-testid="access-impact-unchanged">
          {c('impact.unchanged', { count: answer.counts.unchanged })}
        </p>
      )}
      {/* A default visibility takes no permission from anyone, so nobody holds "what this takes away". */}
      {answer.change.kind !== 'sharing_model' && answer.counts.unchangedStillAllowed > 0 && (
        <p className="text-muted-foreground" data-testid="access-impact-unchanged-kept">
          {c('impact.unchangedStillAllowed', { count: answer.counts.unchangedStillAllowed, people: people(answer.counts.unchanged, c) })}
        </p>
      )}
      {answer.truncated && (
        <p className="flex flex-wrap items-center gap-2 text-muted-foreground" data-testid="access-impact-truncated">
          <span>{c('impact.truncated', { shown: listed.length, people: people(holders, c) })}</span>
          {listed.length < holders && (
            <Button
              size="sm"
              variant="outline"
              className="h-6 px-2 text-xs"
              disabled={panel.more === 'loading'}
              onClick={() => void showMore()}
              data-testid="access-impact-more"
            >
              {c('impact.more')}
            </Button>
          )}
        </p>
      )}
      {!answer.holdersComplete && (
        <p className="text-muted-foreground" data-testid="access-impact-floor">
          {c('impact.floor')}
        </p>
      )}
      {notices.map(({ notice, system }, i) => (
        <div
          key={`${notice.code}:${i}`}
          className={
            WARNING_NOTICES.has(notice.code) || system.length > 0
              ? 'rounded-md border border-warning/30 bg-warning-subtle px-3 py-2 font-medium text-warning-subtle-foreground'
              : undefined
          }
          data-testid="access-impact-notice"
          data-code={notice.code}
        >
          <p>{noticeSentence(notice, c, labels)}</p>
          {system.length > 0 && (
            <>
              <p className="mt-1" data-testid="access-impact-system-objects">
                {c('impact.notice.systemObjects', {
                  count: system.length,
                  sets: quoted([...new Set(system.flatMap((r) => r.permissionSets))].sort().map(l.set), c),
                  note: c('impact.notice.systemObjectsNote', { n: Math.max(...system.map((r) => r.people)) }),
                })}
              </p>
              <details className="mt-1 text-xs font-normal" data-testid="access-impact-system-names">
                <summary className="cursor-pointer py-1">{c('impact.systemObjectNames')}</summary>
                {system.map((r) => c('impact.systemObjectPeople', { object: l.object(r.object), n: r.people })).join(c('list.sep'))}
              </details>
            </>
          )}
        </div>
      ))}
      {answer.rowLevelRules.permissionSets.length > 0 && (
        <p className="text-muted-foreground" data-testid="access-impact-row-level">
          {c('impact.rowLevel', { sets: quoted(answer.rowLevelRules.permissionSets.map(l.set), c) })}
        </p>
      )}
    </section>
  );
}
