// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → Access Overview → "Check if someone can access" (objectstack#41583;
 * mockup screen `ao`, modal `explain`): pick a person, an object by its label,
 * an operation and optionally one record, and read the answer in plain words —
 * whether they can, which position and permission set it comes from, and
 * which records it reaches; or why not.
 *
 * The answer is the SERVER's: the same `explain` the Studio drawer asks
 * (`client.security.explain`), read through its structured fields — `allowed`,
 * each layer's `layer` and `verdict`, a contributor's `source` (with a
 * personal exception's `until`, #41642), the depth
 * layer's `scope`, the record baseline's `owd` and the published `readFilter`.
 * This dialog words them; it never parses the report's English `detail`, and
 * it decides nothing.
 *
 * (objectstack#41802, ADR-0168 phase 2) Where the answer comes from this
 * organization's adjustment of an installed app, the sentence says so and
 * names the app's value — read only from the report's read-only provenance:
 * a contributor's `adjustment` (a cell adjusted, an entry added, a set added
 * to or removed from a position) and the record baseline's `owd.adjusted` /
 * `owd.appDefault`. Risk R1: the dialog derives no provenance of its own;
 * where the report carries none, the sentence is the phase-1 one.
 *
 * (objectstack#44101) About one record, the report also names the record's
 * company and the reason (`companies`), and one sentence says both.
 *
 * (objectstack#47959, objectstack#47971) In every other organization the report
 * names the reason alone (`reason`), and one sentence says it. Only that field
 * is read: the layers do not tell a pending approval from a share by hand. It
 * is said for a record the person reaches; a refused record keeps its answer.
 *
 * (objectstack#47959) The record is picked by its title among the records the
 * administrator can read, or its id is pasted. Whether the chosen PERSON
 * reaches it is the answer's to say, never the list's. A record belongs to one
 * object, so another object drops it; and no answer stands beside an id that
 * has not been asked about.
 */

import * as React from 'react';
import { ChevronsUpDown, X } from 'lucide-react';
import { Button, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, cn } from '@object-ui/components';
import { useAuth } from '@object-ui/auth';
import { useLocalization, useObjectTranslation } from '@object-ui/i18n';
import { useAdapter, useMetadata } from '@object-ui/react';
import type { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { defaultVisibilityReach, isCompanySharingModel, isCustomSharingModel } from '@objectstack/spec/data';
import { BUILTIN_IDENTITY_ORG_EXTERNAL } from '@objectstack/spec/identity';
import type { ExplainDecision } from '@objectstack/spec/security';
import { TitledRecordPicker, type TitledRecordPickerProps } from '../../metadata-admin/TitledRecordPicker.js';
import { DisabledControlReason } from '../../metadata-admin/inspectors/_shared.js';
import { membershipOrganization } from '../../metadata-admin/organization-members.js';
import { readCandidates, type MemberPerson } from '../positions/members/membersReads.js';
import { calendarZone, endDayOf } from '../positions/members/membersModel.js';
import { failureText, httpStatusOf } from '../positions/positionWhat.js';
import { joinNames } from '../positions/setupAccessWords.js';
import { useAccessOverviewCopy, type AccessOverviewC, type AccessOverviewCopyKey } from './accessOverviewCopy.js';
import { isWidening, sharingCopyKey } from './accessOverviewModel.js';

/** The operations the dialog offers, in the mockup's order (导出 last, #41642). */
export const EXPLAIN_OPERATIONS = ['read', 'create', 'update', 'delete', 'export'] as const;
export type ExplainDialogOperation = (typeof EXPLAIN_OPERATIONS)[number];

/** One object the picker offers: its label (told apart by the page when two share one), under its app's name. */
export interface ExplainObjectOption {
  name: string;
  label: string;
  app: string;
}

/** What the answer needs besides the decision: the words for the people and items it names. */
export interface ExplainWording {
  c: AccessOverviewC;
  person: string;
  /** The reader asks about themselves: the record's reason says "you". */
  self?: boolean;
  objectLabel: string;
  operation: ExplainDialogOperation;
  positionLabel: (name: string) => string;
  setLabel: (name: string) => string;
  /**
   * The last day a personal exception holds, from its stored exclusive end
   * (`source.until`, #41642), in the organization's calendar; `null` for an
   * end that does not parse.
   */
  endDay: (until: string) => string | null;
}

/** The answer, as the dialog draws it: a verdict line and the sentences under it. */
export interface ExplainAnswer {
  allowed: boolean;
  headline: string;
  lines: string[];
}

type Layer = ExplainDecision['layers'][number];
type Contributor = NonNullable<Layer['contributors']>[number];
type Owd = NonNullable<Layer['owd']>;

const layerOf = (d: ExplainDecision, id: Layer['layer']): Layer | undefined => d.layers.find((l) => l.layer === id);

/**
 * The mark a granting set's adjustment adds after its source (objectstack#41802):
 * the deciding cell is the organization's value (「本组织已调整；应用默认：不允许」),
 * the entry is one the organization added, or the set reaches the position
 * because the organization added it there. Empty for the app's own answer.
 */
function grantMark(contributor: Contributor, w: ExplainWording): string {
  const adjustment = contributor.adjustment;
  switch (adjustment?.kind) {
    case 'cell_adjusted':
      // A granting cell whose app value grants too is the app's own answer.
      return adjustment.appValue === true ? '' : w.c('explain.adj.cellOn');
    case 'row_added':
      return w.c('explain.adj.rowAdded', { object: w.objectLabel });
    case 'set_added_to_position':
      return w.c('explain.adj.setAdded');
    default:
      return '';
  }
}

/** "岗位「X」 → 权限集「Y」": where one granting set came from, by its structured source, and its adjustment mark. */
function sourceSentence(contributor: Contributor, w: ExplainWording): string {
  return `${bareSourceSentence(contributor, w)}${grantMark(contributor, w)}`;
}

function bareSourceSentence(contributor: Contributor, w: ExplainWording): string {
  const set = w.setLabel(contributor.name);
  const source = contributor.source;
  if (!source) return w.c('explain.src.unknown', { set });
  switch (source.kind) {
    case 'position':
      return w.c('explain.src.position', { position: w.positionLabel(source.position ?? ''), set });
    case 'direct': {
      const own = directSentence(source.until, set, w);
      return source.position
        ? `${own}${w.c('list.clause')}${w.c('explain.src.position', { position: w.positionLabel(source.position), set })}`
        : own;
    }
    case 'baseline':
      return w.c('explain.src.baseline', { set });
    case 'external_baseline':
      return w.c('explain.src.external', { set });
  }
}

/**
 * "个人例外（至 日期） → 权限集「Y」": a personal exception with the day it
 * ends, 「长期」 when it has none (`until: null`), and no day at all when the
 * answer does not say (`until` absent) or says one that does not parse.
 */
function directSentence(until: string | null | undefined, set: string, w: ExplainWording): string {
  if (until === null) return w.c('explain.src.directNoEnd', { set });
  const day = until === undefined ? null : w.endDay(until);
  return day === null ? w.c('explain.src.direct', { set }) : w.c('explain.src.directUntil', { set, date: day });
}

/**
 * The mark on a record baseline the organization adjusted: 「（本组织已调整；应用默认：…）」,
 * 「已放宽」 when the value in force lets more members see records than the app's.
 * Empty when the report carries no adjustment.
 */
function owdMark(owd: Owd | undefined, w: ExplainWording): string {
  if (!owd?.adjusted || !owd.appDefault) return '';
  const app = w.c(sharingCopyKey(owd.appDefault));
  const widened =
    owd.model !== null && isCustomSharingModel(owd.appDefault) && isWidening(owd.appDefault, owd.model);
  return w.c(widened ? 'explain.adj.owdWidenedMark' : 'explain.adj.owdMark', { app });
}

/** "对象「商机」的默认可见范围是「仅负责人」（本组织已调整；应用默认：所有人可编辑）。": an adjusted baseline, said on its own. */
function owdAdjustedSentence(d: ExplainDecision, w: ExplainWording): string | null {
  const owd = layerOf(d, 'owd_baseline')?.owd;
  const mark = owdMark(owd, w);
  if (!mark || !owd?.model) return null;
  return w.c('explain.adj.owd', { object: w.objectLabel, owd: w.c(sharingCopyKey(owd.model)), mark });
}

/**
 * Whether a composed filter holds nothing but the organization wall: every
 * term is on `organization_id`, alone or under `$and`.
 */
function isOrganizationWallOnly(filter: unknown): boolean {
  if (typeof filter !== 'object' || filter === null || Array.isArray(filter)) return false;
  const terms = Object.entries(filter);
  return (
    terms.length > 0 &&
    terms.every(([key, value]) => key === 'organization_id' || (key === '$and' && Array.isArray(value) && value.every(isOrganizationWallOnly)))
  );
}

/**
 * What the answer holds about row rules (objectstack#42846). The `rls` layer
 * reads `narrows` for a row rule, for the organization wall, and on a write for
 * the platform's ownership floor, which the record access can replace. So:
 *
 *  - `limits`: the layer names a set, or the published `readFilter` (read and
 *    export) holds more than the organization wall. A View All bypass does not
 *    change that: it is the filter the read runs under, the bypass included.
 *  - `mayLimit`: the layer narrows an edit or a delete and names no set; their
 *    answer carries no filter to tell what narrowed it.
 *  - `none`: nothing narrows, or the organization wall alone does; and a create
 *    with no set named, since "choose a specific record" cannot be followed for
 *    a record that does not exist yet.
 */
function rowRulesOf(d: ExplainDecision): 'limits' | 'mayLimit' | 'none' {
  const rls = layerOf(d, 'rls');
  if ((rls?.contributors ?? []).some((c) => c.kind === 'permission_set')) return 'limits';
  if (rls?.verdict !== 'narrows' || d.operation === 'create') return 'none';
  // The report publishes the filter for a read and an export only.
  if (d.operation !== 'read' && d.operation !== 'export') return 'mayLimit';
  return d.readFilter == null || isOrganizationWallOnly(d.readFilter) ? 'none' : 'limits';
}

/**
 * Whether "own company" in the declared default opens records to this person for
 * this operation. `effect` is only what is left without it. It opens reading and
 * editing, never a delete, and nothing to an external member. The report says
 * the `posture` only where a record is asked about, and the positions always.
 */
function opensToOwnCompany(d: ExplainDecision, owd: Owd): boolean {
  if (!isCompanySharingModel(owd.model)) return false;
  if (d.principal.posture === 'EXTERNAL' || d.principal.positions?.includes(BUILTIN_IDENTITY_ORG_EXTERNAL)) return false;
  const { read, write } = defaultVisibilityReach(owd.model);
  if (d.operation === 'read' || d.operation === 'export') return read === 1;
  return d.operation === 'update' && write === 1;
}

/** "能编辑哪些记录：…": the records an allowed operation reaches, from the row rules, the bypass, the depth and the baseline. */
function reachSentence(d: ExplainDecision, w: ExplainWording): string | null {
  const verb = w.c(`explain.verb.${w.operation}` as AccessOverviewCopyKey);
  const bypassed = layerOf(d, 'vama_bypass')?.verdict === 'widens';
  const reads = w.operation === 'read' || w.operation === 'export';
  // A row rule narrows the rows beside View All too, so it is said first: whose
  // it is where the answer names a set, never the default (#42596).
  if (rowRulesOf(d) === 'limits') {
    const ruled = (layerOf(d, 'rls')?.contributors ?? []).filter((c) => c.kind === 'permission_set');
    const sets = ruled.map((c) => w.c('list.quoted', { name: w.setLabel(c.name) })).join(w.c('list.sep'));
    const reach = sets ? w.c('explain.reach.rowRule', { sets }) : w.c('explain.reach.anyRowRule');
    return w.c('explain.records', { op: verb, reach: bypassed && reads ? `${reach}${w.c('explain.reach.besideViewAll')}` : reach });
  }
  if (bypassed) {
    return w.c('explain.records', { op: verb, reach: w.c(reads ? 'explain.reach.viewAll' : 'explain.reach.modifyAll') });
  }
  const owd = layerOf(d, 'owd_baseline')?.owd;
  const depth = layerOf(d, 'depth');
  const byCompany = owd !== undefined && opensToOwnCompany(d, owd);
  // The depth `own` is there for every member; own company in the default opens more than it.
  if (depth?.scope && !(byCompany && depth.scope === 'own')) {
    return w.c('explain.records', {
      op: verb,
      reach: w.c(`explain.reach.${depth.scope}` as AccessOverviewCopyKey),
    });
  }
  if (!owd) return null;
  const owdKey = byCompany ? sharingCopyKey(owd.model!) : sharingCopyKey(
    owd.effect === 'private'
      ? 'private'
      : owd.effect === 'read'
        ? 'public_read'
        : owd.model === 'controlled_by_parent'
          ? 'controlled_by_parent'
          : 'public_read_write',
  );
  return w.c('explain.records', { op: verb, reach: `${w.c('explain.reach.default', { owd: w.c(owdKey) })}${owdMark(owd, w)}` });
}

/**
 * A refusal the organization's adjustment decides (objectstack#41802), from
 * the report alone: the object layer's denying sets whose deciding cell the
 * organization turned off (`cell_adjusted`), else the sets the organization
 * took off a held position (the principal layer's `removed` contributors).
 * Empty when the report names neither: the phase-1 sentence stands.
 */
function adjustedRefusals(d: ExplainDecision, refusing: Layer, w: ExplainWording): string[] {
  const op = w.c(`explain.verb.${w.operation}` as AccessOverviewCopyKey);
  const turnedOff = (refusing.contributors ?? []).filter(
    (c) => c.kind === 'permission_set' && c.adjustment?.kind === 'cell_adjusted',
  );
  if (turnedOff.length > 0) {
    return turnedOff.map((c) => w.c('explain.adj.cellOff', { set: w.setLabel(c.name), op, object: w.objectLabel }));
  }
  const out: string[] = [];
  for (const c of layerOf(d, 'principal')?.contributors ?? []) {
    const adjustment = c.adjustment;
    if (c.kind !== 'permission_set' || c.state !== 'removed' || adjustment?.kind !== 'set_removed_from_position') continue;
    out.push(
      w.c('explain.adj.setRemoved', {
        position: w.positionLabel(adjustment.position ?? ''),
        set: w.setLabel(adjustment.permissionSet ?? c.name),
      }),
    );
  }
  return out;
}

/** Why not, from the first layer that refused, in the order the pipeline runs. */
function refusalSentences(d: ExplainDecision, w: ExplainWording): string[] {
  const refusing = d.layers.find((l) => l.verdict === 'denies');
  if (refusing?.layer === 'object_crud') {
    const adjusted = adjustedRefusals(d, refusing, w);
    if (adjusted.length > 0) return adjusted;
  }
  return [refusalSentence(refusing, d, w)];
}

function refusalSentence(refusing: Layer | undefined, d: ExplainDecision, w: ExplainWording): string {
  const op = w.c(`explain.verb.${w.operation}` as AccessOverviewCopyKey);
  const values = { person: w.person, object: w.objectLabel, op };
  switch (refusing?.layer) {
    case 'tenant_isolation':
      return w.c('explain.why.tenant', values);
    case 'principal':
      return w.c('explain.why.principal', values);
    case 'required_permissions':
      return w.c('explain.why.capability', values);
    case 'object_crud': {
      const positions = d.principal.positions ?? [];
      return positions.length > 0
        ? w.c('explain.why.crud', { ...values, positions: joinNames(positions.map(w.positionLabel), w.c('list.sep')) })
        : w.c('explain.why.crudNoPosition', values);
    }
    case 'rls':
      return w.c('explain.why.rows', values);
    default:
      return w.c('explain.why.other', values);
  }
}

type Reason = NonNullable<ExplainDecision['reason']>;
type ReasonSay = (key: string, more?: Record<string, string>) => string;

const quotedNames = (names: readonly string[], w: ExplainWording): string => names.map((name) => w.c('list.quoted', { name })).join(w.c('list.sep'));

/** What opens a record opens viewing it: the right to export is granted by itself. */
const recordVerb = (w: ExplainWording): string => w.c(`explain.verb.${w.operation === 'export' ? 'read' : w.operation}` as AccessOverviewCopyKey);

/** The clauses of `explain.co`, filled from one reason. */
function reasonWords(reason: Reason, w: ExplainWording, group: 'co' | 'you' = 'co'): ReasonSay {
  return (key, more = {}) => w.c(`explain.${group}.${key}` as AccessOverviewCopyKey, {
    person: w.person, op: recordVerb(w),
    sets: quotedNames((reason.permissionSets ?? []).map(w.setLabel), w), rule: quotedNames(reason.rule?.label ? [reason.rule.label] : [], w), ...more,
  });
}

/**
 * What lets the person reach the record. `named` says the clauses that name
 * the person. `null` for a refusal, and for a kind this page does not know
 * beside one: only a record that opens can be said to be opened by something.
 */
function openingClause(d: ExplainDecision, reason: Reason, w: ExplainWording, named: ReasonSay): string | null {
  const say = reasonWords(reason, w);
  switch (reason.kind) {
    case 'default_everyone': return say('everyone');
    case 'default_own_company': return named('own');
    case 'scope': return say(reason.oneOf ? 'scopeOne' : reason.scope === 'company' ? 'scopeCompany' : reason.scope === 'org' ? 'scopeAll' : 'scope');
    case 'view_all': return say(w.operation === 'read' || w.operation === 'export' ? 'viewAll' : 'modifyAll');
    // A rule the reader may not read, or one without a label, has only its API name.
    case 'sharing_rule': return named(!reason.rule?.label ? 'ruleUnnamed' : reason.rule.withinRecordCompany ? 'ruleWithin' : 'rule');
    case 'parent': return say('parent');
    case 'owner': case 'share': case 'approval': case 'queue': return named(reason.kind);
    case 'read_missing': case 'other_company': case 'none': return null;
    default: return d.record?.visible ? named('other') : null;
  }
}

/**
 * "Why they can view this record: sharing rule "Deals" opens it to Ola."
 * (objectstack#47959): the report's own reason, for a record the person
 * reaches. `null` where the report carries none.
 */
function reasonSentence(d: ExplainDecision, w: ExplainWording): string | null {
  const { reason } = d;
  if (!reason) return null;
  const clause = openingClause(d, reason, w, reasonWords(reason, w, w.self ? 'you' : 'co'));
  return clause === null ? null : w.c(w.self ? 'explain.you.why' : 'explain.whyRecord', { op: recordVerb(w), reason: clause });
}

/**
 * "The record belongs to East; its people may view it by default, Li among
 * them." (objectstack#44101): the record's company and the one reason, from the
 * report's `companies`. `null` where the report says nothing of companies (an
 * organization with fewer than two, a person who asks about themselves), where
 * another layer decided, or where a company it would name is one the reader may
 * not read: the answer then reads as it did without companies.
 */
function companySentence(d: ExplainDecision, w: ExplainWording): string | null {
  const { record, counted, reason } = d.companies ?? {};
  if (record === undefined || !counted || !reason || record?.name === null) return null;
  const say = reasonWords(reason, w);
  const why = (): string | null => {
    if (reason.kind === 'read_missing') return say('readMissing');
    if (reason.kind === 'other_company') return say('otherCompany');
    if (reason.kind !== 'none') return openingClause(d, reason, w, say);
    // The person's own companies count only where the default goes by company for this operation.
    const owd = layerOf(d, 'owd_baseline')?.owd;
    const ways = counted.filter((way) => way.through === 'scope' || (owd !== undefined && opensToOwnCompany(d, owd)));
    if (record === null || ways.length === 0 || ways.some((way) => way.coversRecord)) return say('nothing');
    const names = new Map(ways.flatMap((way) => way.companies).map(({ id, name }) => [id, name]));
    if (names.size === 0) return say('noCompany');
    const readable = [...names.values()].filter((name): name is string => name !== null);
    return readable.length === names.size ? say('others', { companies: quotedNames(readable, w) }) : null;
  };
  const because = why();
  return because === null ? null : `${say(record ? 'of' : 'none', { company: record?.name ?? '' })}${w.c('list.clause')}${because}${w.c('list.end')}`;
}

/**
 * The answer to one decision, in the page's language. Reads only the
 * report's structured fields (module doc), so a decision the server answered
 * reads the same here as in the explain contract.
 */
export function explainAnswerOf(d: ExplainDecision, w: ExplainWording): ExplainAnswer {
  const op = w.c(`explain.verb.${w.operation}` as AccessOverviewCopyKey);
  const values = { person: w.person, object: w.objectLabel, op };
  const record = d.record;
  if (!d.allowed) {
    return { allowed: false, headline: w.c(record ? 'explain.noRecord' : 'explain.no', values), lines: refusalSentences(d, w) };
  }
  if (record && !record.visible) {
    const why =
      record.decidedBy === undefined
        ? 'explain.why.recordMissing'
        : record.decidedBy === 'tenant_isolation'
          ? 'explain.why.tenant'
          : 'explain.why.recordOutside';
    // A row outside the reach of an adjusted baseline says the baseline first (S3).
    const outside = why === 'explain.why.recordOutside';
    const owd = outside ? owdAdjustedSentence(d, w) : null;
    const said = (outside ? companySentence(d, w) : null) ?? w.c(why, values);
    return { allowed: false, headline: w.c('explain.noRecord', values), lines: owd ? [owd, said] : [said] };
  }
  const lines: string[] = [];
  const granting = (layerOf(d, 'object_crud')?.contributors ?? []).filter((c) => c.kind === 'permission_set');
  if (granting.length > 0) {
    lines.push(w.c('explain.from', { sources: granting.map((c) => sourceSentence(c, w)).join(w.c('list.clause')) }));
  } else if (d.principal.posture === 'TENANT_ADMIN' || d.principal.posture === 'PLATFORM_ADMIN') {
    lines.push(w.c('explain.from', { sources: w.c('explain.src.admin') }));
  }
  // The company sentence carries the same reason, so only one of the two is said.
  const why = record ? companySentence(d, w) ?? reasonSentence(d, w) : null;
  if (why) lines.push(why);
  if (!record) {
    const reach = reachSentence(d, w);
    if (reach) {
      const opens = layerOf(d, 'sharing')?.verdict === 'widens';
      const narrows = rowRulesOf(d) === 'mayLimit';
      const caveat = opens ? (narrows ? 'explain.sharingAndRules' : 'explain.sharing') : narrows ? 'explain.rules' : null;
      lines.push(caveat ? `${reach}${w.c(caveat)}` : reach);
    }
  }
  return { allowed: true, headline: w.c(record ? 'explain.yesRecord' : 'explain.yes', values), lines };
}

type PeopleRead =
  | { state: 'loading' }
  | { state: 'ready'; people: MemberPerson[] }
  | { state: 'failed'; message: string };

type AnswerRead =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'answered'; decision: ExplainDecision; operation: ExplainDialogOperation }
  | { state: 'forbidden' }
  | { state: 'failed'; reason: string };

export interface ExplainAccessDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * The objects to offer, by label, each under its group's name, in the order
   * to draw them: consecutive objects of one group form that group.
   */
  objects: readonly ExplainObjectOption[];
  positionLabel: (name: string) => string;
  setLabel: (name: string) => string;
}

const SELECT = 'h-8 min-w-0 rounded-md border bg-background px-2 text-sm';

/** People's option texts: the name, with the email beside a name two people share. */
function personOptions(people: readonly MemberPerson[]): Array<{ id: string; text: string }> {
  const seen = new Map<string, number>();
  for (const p of people) seen.set(p.label, (seen.get(p.label) ?? 0) + 1);
  return people.map((p) => ({ id: p.id, text: (seen.get(p.label) ?? 0) > 1 && p.email ? `${p.label} (${p.email})` : p.label }));
}

export function ExplainAccessDialog({ open, onOpenChange, objects, positionLabel, setLabel }: ExplainAccessDialogProps): React.ReactElement {
  const { c } = useAccessOverviewCopy();
  const adapter = useAdapter() as ObjectStackAdapter | null;
  const auth = useAuth();
  const { objects: registered } = useMetadata();
  const organization = membershipOrganization(auth.activeOrganization?.id ?? null, registered);
  const selfId = auth.user?.id ? String(auth.user.id) : '';
  const { timezone } = useLocalization();
  const { t } = useObjectTranslation();
  const zone = calendarZone(timezone);

  const [people, setPeople] = React.useState<PeopleRead>({ state: 'loading' });
  const [personId, setPersonId] = React.useState('');
  const [objectName, setObjectName] = React.useState('');
  const [operation, setOperation] = React.useState<ExplainDialogOperation>('update');
  const [recordDraft, setRecordDraft] = React.useState('');
  const [recordId, setRecordId] = React.useState('');
  // What the box shows for a picked record; `null` while an id is typed.
  const [pickedTitle, setPickedTitle] = React.useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  // Clearing takes the clear button away with the focus on it, so the box that replaces it takes the focus.
  const focusBox = React.useRef(false);
  const takeRecord = (id: string, title: string | null) => {
    setRecordDraft(id);
    setRecordId(id);
    setPickedTitle(title);
  };
  const [answer, setAnswer] = React.useState<AnswerRead>({ state: 'idle' });

  React.useEffect(() => {
    if (!open || !adapter) return;
    let live = true;
    setPeople({ state: 'loading' });
    readCandidates(adapter as unknown as Parameters<typeof readCandidates>[0], {
      organizationId: organization,
      holding: new Set(),
      unitsRegistered: false,
    }).then(
      (read) => {
        if (!live) return;
        setPeople({ state: 'ready', people: read.people });
        setPersonId((current) => current || (read.people.some((p) => p.id === selfId) ? selfId : ''));
      },
      (err: unknown) => live && setPeople({ state: 'failed', message: failureText(err) }),
    );
    return () => {
      live = false;
    };
  }, [open, adapter, organization, selfId]);

  const options = React.useMemo(() => (people.state === 'ready' ? personOptions(people.people) : []), [people]);
  const personText = options.find((o) => o.id === personId)?.text ?? '';
  const objectLabel = objects.find((o) => o.name === objectName)?.label ?? '';
  // The groups in the order the objects arrive (objectstack#41687: the page
  // orders them); a group is a run of one app, never merged with a later run.
  const groups = React.useMemo(() => {
    const runs: Array<[string, ExplainObjectOption[]]> = [];
    for (const o of objects) {
      const last = runs[runs.length - 1];
      if (last && last[0] === o.app) last[1].push(o);
      else runs.push([o.app, [o]]);
    }
    return runs;
  }, [objects]);

  // A question missing its person or its object is not asked; the pick hint stands in for any answer.
  const asking = open && Boolean(adapter) && Boolean(personId) && Boolean(objectName);
  React.useEffect(() => {
    if (!open || !adapter || !personId || !objectName) return;
    let live = true;
    setAnswer({ state: 'checking' });
    adapter
      .getClient()
      .security.explain({ object: objectName, operation, userId: personId, ...(recordId ? { recordId } : {}) })
      .then(
        (decision) => live && setAnswer({ state: 'answered', decision, operation }),
        (err: unknown) => {
          if (!live) return;
          setAnswer(httpStatusOf(err) === 403 ? { state: 'forbidden' } : { state: 'failed', reason: failureText(err) });
        },
      );
    return () => {
      live = false;
    };
  }, [open, adapter, personId, objectName, operation, recordId]);

  let result: React.ReactNode;
  if (!asking || answer.state === 'idle') {
    result = <p className="text-sm text-muted-foreground" data-testid="explain-access-pick">{c('explain.pick')}</p>;
  } else if (recordDraft.trim() !== recordId) {
    result = <p className="text-sm text-muted-foreground" data-testid="explain-access-enter-record">{c('explain.enterRecord')}</p>;
  } else if (answer.state === 'checking') {
    result = <p className="text-sm text-muted-foreground" data-testid="explain-access-checking">{c('explain.checking')}</p>;
  } else if (answer.state === 'failed' || answer.state === 'forbidden') {
    result = (
      <p className="text-sm text-destructive" role="alert" data-testid="explain-access-failed">
        {answer.state === 'forbidden' ? c('explain.forbidden') : c('explain.failed', { reason: answer.reason })}
      </p>
    );
  } else {
    const said = explainAnswerOf(answer.decision, {
      c,
      // The inputs the answer was asked for: any change starts a new question first.
      person: personText,
      self: personId === selfId,
      objectLabel,
      operation: answer.operation,
      positionLabel,
      setLabel,
      endDay: (until) => {
        const at = Date.parse(until);
        return Number.isNaN(at) ? null : endDayOf(at, zone);
      },
    });
    result = (
      <div className="space-y-2" data-testid="explain-access-answer" data-allowed={String(said.allowed)}>
        <div
          className={cn(
            'rounded-lg border px-3 py-2 text-sm font-semibold',
            said.allowed
              ? 'border-success/30 bg-success-subtle text-success-subtle-foreground'
              : 'border-warning/30 bg-warning-subtle text-warning-subtle-foreground',
          )}
          data-testid="explain-access-headline"
        >
          {said.headline}
        </div>
        {said.lines.map((line) => (
          <p key={line} className="text-sm leading-relaxed" data-testid="explain-access-line">
            {line}
          </p>
        ))}
      </div>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px]" data-testid="explain-access-dialog">
        <DialogHeader className="px-6 sm:ps-0">
          <DialogTitle>{c('explain.title')}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5">
          <select
            className={cn(SELECT, 'max-w-[11rem]')}
            value={personId}
            onChange={(e) => setPersonId(e.target.value)}
            aria-label={c('explain.person')}
            data-testid="explain-access-person"
            disabled={people.state !== 'ready'}
          >
            <option value="">{people.state === 'loading' ? t('common.loading', { defaultValue: 'Loading…' }) : c('explain.person')}</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.text}
              </option>
            ))}
          </select>
          <select
            className={cn(SELECT, 'max-w-[14rem]')}
            value={objectName}
            onChange={(e) => {
              setObjectName(e.target.value);
              takeRecord('', null);
            }}
            aria-label={c('explain.object')}
            data-testid="explain-access-object"
          >
            <option value="">{c('explain.object')}</option>
            {groups.map(([app, list], i) => (
              <optgroup key={`${i}:${app}`} label={app}>
                {list.map((o) => (
                  <option key={o.name} value={o.name}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <select
            className={SELECT}
            value={operation}
            onChange={(e) => setOperation(e.target.value as ExplainDialogOperation)}
            aria-label={c('explain.operation')}
            data-testid="explain-access-operation"
          >
            {EXPLAIN_OPERATIONS.map((op) => (
              <option key={op} value={op}>
                {c(`explain.op.${op}` as AccessOverviewCopyKey)}
              </option>
            ))}
          </select>
          <div className="flex min-w-0 flex-1 basis-full gap-1.5">
            {pickedTitle === null ? (
              <input
                ref={(el) => {
                  if (!el || !focusBox.current) return;
                  focusBox.current = false;
                  el.focus();
                }}
                type="text"
                className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm"
                value={recordDraft}
                onChange={(e) => {
                  setRecordDraft(e.target.value);
                  // An emptied box is the question about the object again, with nothing left to confirm.
                  if (!e.target.value.trim()) setRecordId('');
                }}
                onBlur={() => setRecordId(recordDraft.trim())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') setRecordId(recordDraft.trim());
                }}
                placeholder={c('explain.record')}
                aria-label={c('explain.record')}
                data-testid="explain-access-record"
              />
            ) : (
              <div className="flex h-8 min-w-0 flex-1 items-center rounded-md border bg-background ps-2 text-sm">
                <span className="min-w-0 flex-1 truncate" title={pickedTitle} data-testid="explain-access-record-picked">
                  {pickedTitle}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 w-7 shrink-0 p-0 text-muted-foreground"
                  onClick={() => {
                    focusBox.current = true;
                    takeRecord('', null);
                  }}
                  aria-label={c('explain.clearRecord')}
                  title={c('explain.clearRecord')}
                  data-testid="explain-access-record-clear"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            )}
            <DisabledControlReason
              reason={objectName ? undefined : c('explain.object')}
              testId="explain-access-pick-record-reason"
              className="shrink-0"
            >
              {(describedBy) => (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 shrink-0 gap-1"
                  disabled={!objectName || !adapter}
                  onClick={() => setPickerOpen(true)}
                  aria-describedby={describedBy}
                  data-testid="explain-access-pick-record"
                >
                  <ChevronsUpDown className="h-3 w-3" />
                  {c('explain.pickRecord')}
                </Button>
              )}
            </DisabledControlReason>
          </div>
        </div>
        {people.state === 'failed' ? (
          <p className="text-sm text-destructive" data-testid="explain-access-people-failed">
            {c('explain.peopleFailed', { reason: people.message })}
          </p>
        ) : null}
        <div className="pt-1">{result}</div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} data-testid="explain-access-close">
            {c('explain.close')}
          </Button>
        </DialogFooter>
        {adapter && objectName && pickerOpen ? (
          <TitledRecordPicker
            dataSource={adapter as TitledRecordPickerProps['dataSource']}
            objectName={objectName}
            title={c('explain.pickRecord')}
            words={{ loading: t('common.loading', { defaultValue: 'Loading…' }), recordId: c('explain.recordId') }}
            onClose={() => setPickerOpen(false)}
            onPick={(record) => takeRecord(String(record.id), record.title ?? String(record.id))}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
