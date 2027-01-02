// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the report tells about one record beside its verdict: the one reason the
 * row rules came to (`ExplainDecision.reason`), in every organization, and
 * [ADR-0117 D6/D7] the companies behind it where there are several: which
 * company the record belongs to, and which companies count for the person and
 * why (`ExplainDecision.companies`, which carries the same reason).
 *
 * ⛔ Nothing here decides access. The record pass of the explain engine hands
 * over what it found ({@link RecordStory}), the posts come from the function a
 * record depth is added up from ({@link heldDepths}), and what each covers is
 * the coverage that depth was judged by (`CompanyDepth.coverageOf`).
 *
 * Only the security service's explain asks for it, for one record the person
 * asking reads. The companies are told only to a person who explains ANOTHER
 * one: a person who explains themselves could learn a company here that no list
 * shows them. The reason names no company, so they get that.
 */

import { COMPANY_REACH_FIELD, companyReachAdmits, recordsNameACompany } from '@objectstack/core';
import type { II18nService, ISharingRuleService } from '@objectstack/spec/contracts';
import type { ExplainDecision, ExplainMatchedRule, PermissionSet } from '@objectstack/spec/security';
import { registeredItemOwnerPackageId, translateSharingRule } from '@objectstack/spec/system';
import type { CompanyDepth } from './company-depth.js';
import type { PermissionEvaluator } from './permission-evaluator.js';
import { heldDepths, type HeldDepths, type PostDepth } from './record-depth.js';
import { labelTranslation } from './security-catalog-labels.js';

export type ExplainCompanies = NonNullable<ExplainDecision['companies']>;
type Reason = NonNullable<ExplainDecision['reason']>;
/** What is told about one record; empty where nothing is. */
export type ToldStory = Pick<ExplainDecision, 'reason' | 'companies'>;
type Row = Readonly<Record<string, unknown>>;

const text = (value: unknown): string | null => (value === null || value === undefined || value === '' ? null : String(value));

/** A share of the record that opens the operation for the person. */
export interface OpeningShare {
  readonly kind: 'share' | 'sharing_rule' | 'approval' | 'queue';
  readonly rule?: string;
  /** The rule's id, its row's or a declared rule's name: the rule says its label and whether it stays within the record's company. */
  readonly ruleId?: string;
}

/** What the record pass found about one stored record, for one person and operation. */
export interface RecordStory {
  readonly object: string;
  readonly opClass: 'read' | 'write';
  readonly context: any;
  readonly sets: readonly PermissionSet[];
  readonly isPrivate: boolean;
  readonly record: Row;
  /** `row`: the row rules let the person do it, or refuse it. `parent`: the record it follows refuses it. `other`: another layer decided. */
  readonly decided: 'row' | 'parent' | 'other';
  readonly visible: boolean;
  /** The record follows another one, and names it. */
  readonly followsParent: boolean;
  /** [#48183] `parent`, and the person reads the record it follows: its company is what keeps it from them. */
  readonly otherCompany?: boolean;
  readonly owns: boolean;
  /** What the object's default visibility opens for this operation. */
  readonly byDefault: 'everyone' | 'own_company' | null;
  /** Row-level security composed a rule of its own for this operation beside the ways above. */
  readonly rowRule: boolean;
  readonly shares: readonly OpeningShare[];
  /** The sets with View All, or Modify All for a write; empty where that does not count. */
  readonly bypassSets: readonly string[];
  /** The record depth reached the record. Read only where no other way did. */
  readonly depthReached: boolean;
  /**
   * A write that stops because the person cannot read the record: what refuses
   * that read, the row rules (`row`) or something else (`other`). The rest of
   * the story is the write's, as it would be if they could read it.
   */
  readonly unread?: 'row' | 'other';
}

/** The shares that open `operation` for the person: a write needs more than a read share, and no share opens a delete. */
export function openingShares(rules: readonly ExplainMatchedRule[], shares: ReadonlyArray<{ source_id?: unknown }>, operation: string): OpeningShare[] {
  if (operation === 'delete') return [];
  // The first rules are the shares', one each and in their order; what follows them is no share row.
  return rules.flatMap((rule, index): OpeningShare[] => {
    if (rule.effect !== 'admits' || (operation !== 'read' && rule.grants === 'read')) return [];
    if (rule.kind === 'queue_membership') return [{ kind: 'queue' }];
    if (rule.kind === 'queue_claim') return [];
    if (index >= shares.length) return [{ kind: 'approval' }];
    const ruleId = text(shares[index]!.source_id);
    return rule.kind === 'sharing_rule' ? [{ kind: 'sharing_rule', rule: rule.name, ...(ruleId ? { ruleId } : {}) }] : [{ kind: 'share' }];
  });
}

/** What the facts are read through. */
export interface ExplainStoryHost {
  readonly ql: any;
  readonly permissionEvaluator: PermissionEvaluator;
  readonly companyDepth: Pick<CompanyDepth, 'coverageOf' | 'reachOf'>;
  /** Who asks: the names of the companies and the label of a rule are read as they may read them. */
  readonly askerContext: any;
  /** The record as the asker reads it, for the companies. Empty where they explain themselves, or cannot read it: no company is told. */
  readonly askerRow: Row | null | undefined;
  /** plugin-sharing's rule service, which answers a rule to those its list of rules answers; absent where there is none. */
  readonly sharingRules?: Partial<Pick<ISharingRuleService, 'getRule'>>;
  /** What a declared rule's label is translated with, in the asker's language. */
  readonly i18n?: Partial<II18nService>;
}

/** The names of `sets` that satisfy `test`, each once, in the order they are held. */
const namesWhere = (sets: readonly PermissionSet[], test: (set: PermissionSet) => boolean): string[] =>
  [...new Set(sets.filter(test).map((set) => set.name))];

/** Where a depth beyond the person's own records applies: a unit, or the people below them on the manager chain. */
interface DepthPlace {
  readonly scope: 'own_and_reports' | 'unit' | 'unit_and_below';
  readonly unit: string | null;
  readonly sets: Set<string>;
}

/**
 * What the depths by unit and by reports reached the record with. The pass reads
 * who the posts reach all together, and not which unit the owner is in, so a set
 * is named as the one only where that is certain: it is held at every place the
 * depth applies in. Else the answer is one of the sets it names.
 */
function unitScopeReason(declared: (set: PermissionSet) => string | undefined, posts: readonly PostDepth[]): Reason | undefined {
  const places: DepthPlace[] = [];
  for (const { depth, unit, sets } of posts) {
    if (depth === 'own' || depth === 'org') continue;
    const at = depth === 'own_and_reports' ? null : unit;
    let place = places.find((one) => one.scope === depth && one.unit === at);
    if (!place) places.push(place = { scope: depth, unit: at, sets: new Set() });
    // A post's depth is the widest its own sets declare: a narrower one brings nothing there.
    for (const name of namesWhere(sets, (set) => declared(set) === depth)) place.sets.add(name);
  }
  // `unit_and_below` reaches all that `unit` reaches at the same unit.
  const apart = places.filter(({ scope, unit }) => scope !== 'unit' || !places.some((other) => other.scope === 'unit_and_below' && other.unit === unit));
  if (apart.length === 0) return undefined;
  const all = [...new Set(apart.flatMap(({ sets }) => [...sets]))];
  const certain = all.filter((name) => apart.every(({ sets }) => sets.has(name)));
  const [scope, ...others] = new Set(apart.map((place) => place.scope));
  return {
    kind: 'scope',
    ...(others.length === 0 ? { scope } : {}),
    permissionSets: certain.length > 0 ? certain : all,
    ...(certain.length > 0 ? {} : { oneOf: true }),
  };
}

/** How a coverage of the person's posts is asked for. Its one read is kept by the anchor, for the reach and for the companies. */
const coverageRequest = (context: any, held: HeldDepths) => ({ context, anchor: held.anchor, places: [...held.places, { unit: null }] });

/**
 * Whether the depth `company`, held at one of `posts`, reaches the record, as
 * the depth itself is added up (`CompanyDepth.reachOf`): `every` where the
 * organization has fewer than two companies, so that it reaches every record.
 * `unread` where no coverage could be told: the companies could not be read, or
 * the request names no organization to read them in. The depth adds nothing
 * then, and this report does not say what reached the record instead.
 */
async function companyPostsReaching(host: ExplainStoryHost, { object, context, record }: RecordStory, held: HeldDepths): Promise<'every' | 'unread' | readonly PostDepth[]> {
  const request = coverageRequest(context, held);
  const reaching: PostDepth[] = [];
  for (const post of held.posts.filter(({ company }) => company)) {
    const reach = await host.companyDepth.reachOf({ ...request, object, posts: [post] });
    if (reach === 'every') return 'every';
    if (reach && companyReachAdmits(reach, record)) reaching.push(post);
    // Nothing reached is an answer only where the coverage was read.
    if (!reach && !(await host.companyDepth.coverageOf(request, null))) return 'unread';
  }
  return reaching;
}

/** The depth that reached the record, where no other way did: what `org` gives, then `company`, then the depths by unit and reports. */
async function scopeReason(host: ExplainStoryHost, story: RecordStory, held: HeldDepths | null): Promise<Reason | undefined> {
  if (!held) return undefined;
  const { object, opClass, isPrivate } = story;
  const evaluator = host.permissionEvaluator;
  const declared = (set: PermissionSet) => evaluator.getDeclaredScope(opClass, object, [set], { isPrivate });
  const all = held.posts.filter((post) => post.depth === 'org').flatMap((post) => post.sets);
  if (all.length > 0) return { kind: 'scope', scope: 'org', permissionSets: namesWhere(all, (set) => declared(set) === 'org') };
  const reaching = await companyPostsReaching(host, story, held);
  if (reaching === 'unread') return undefined;
  // A write by company needs a record somebody owns (`company-depth-arm.ts`, plugin-sharing), unless the depth is `org`.
  const company = reaching === 'every' ? held.posts.filter((post) => post.company)
    : opClass === 'read' || text(story.record.owner_id) !== null ? reaching : [];
  if (company.length > 0) {
    const sets = company.flatMap((post) => post.sets);
    return { kind: 'scope', scope: 'company', permissionSets: namesWhere(sets, (set) => evaluator.declaresCompanyDepth(opClass, object, [set], { isPrivate })) };
  }
  return unitScopeReason(declared, held.posts);
}

/** The one reason, in the order the report credits them; `undefined` where another layer decided. */
async function reasonOf(story: RecordStory, scope: () => Promise<Reason | undefined>): Promise<Reason | undefined> {
  const [share] = story.shares;
  if (story.decided === 'parent' && story.otherCompany) return { kind: 'other_company' };
  if (story.decided === 'parent') return { kind: story.followsParent ? 'parent' : 'none' };
  if (story.decided === 'other') return undefined;
  if (!story.visible) return { kind: 'none' };
  if (story.followsParent) return { kind: story.shares.some(({ kind }) => kind === 'approval') ? 'approval' : 'parent' };
  if (story.owns) return { kind: 'owner' };
  if (story.byDefault) return { kind: `default_${story.byDefault}` };
  if (share) return { kind: share.kind };
  if (story.bypassSets.length > 0) return { kind: 'view_all', permissionSets: [...story.bypassSets] };
  return story.depthReached ? scope() : undefined;
}

/**
 * The reason of a write that stops at the read before it. Where a way to write
 * covers the record, what is missing is the read, and the reason says so with
 * the sets of that way. Where none does, the write's own refusal stands.
 */
function unreadReason({ unread, visible }: RecordStory, write: Reason | undefined): Reason | undefined {
  if (!visible || write?.kind === 'parent' || write?.kind === 'other_company') return write;
  if (unread !== 'row') return undefined;
  const { permissionSets, scope, oneOf } = write ?? {};
  return { kind: 'read_missing', ...(scope ? { scope } : {}), ...(permissionSets ? { permissionSets } : {}), ...(oneOf ? { oneOf } : {}) };
}

/** The names of `ids` as the asker may read them. A read that fails names none. */
async function readableNames(host: ExplainStoryHost, ids: readonly string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (ids.length === 0) return names;
  const rows = await Promise.resolve(host.ql.find('sys_business_unit', { where: { id: { $in: [...ids] } }, fields: ['id', 'name'], context: host.askerContext })).catch(() => []);
  for (const row of Array.isArray(rows) ? rows : []) {
    const name = text((row as Row).name);
    if (name !== null) names.set(String((row as Row).id), name);
  }
  return names;
}

/**
 * The rule `id` where the asker may not read a row of it. A rule an app
 * declares has no row at all: its id is its name, and the rule service reads it
 * from the registry. The service's own test of who sees a rule in the list of
 * rules decides, and a refusal answers none. It finds by name too, so an answer
 * counts only where it is this rule and not another one of that name.
 */
async function ruleInList({ sharingRules, askerContext }: ExplainStoryHost, id: string): Promise<Row | null> {
  if (typeof sharingRules?.getRule !== 'function') return null;
  const rule = await sharingRules.getRule(id, askerContext).catch(() => null);
  return rule?.id === id ? { ...rule } : null;
}

/**
 * A declared rule's label in the asker's language, as `GET /meta/sharing_rule`
 * serves it; the authored one where nothing translates it. The rule service
 * answers the name for a rule that declares no label: that is none.
 */
function declaredRuleLabel({ ql, i18n, askerContext }: ExplainStoryHost, name: string, answered: string): string | null {
  const authored = answered === name ? null : answered;
  const translation = labelTranslation(i18n, askerContext?.locale);
  if (!translation) return authored;
  try {
    const { bundle, options } = translation.forItem(registeredItemOwnerPackageId(ql?.registry, 'sharing_rule', name));
    return text(translateSharingRule({ name, ...(authored === null ? {} : { label: authored }) }, bundle, options).label) ?? authored;
  } catch {
    return authored; // A misbehaving service costs the label's language, never the answer.
  }
}

/**
 * The rule behind a share: the name the report carries already (`rules[].name`
 * of the `sharing` layer), and what the rule itself adds, where the asker may
 * read its row or sees it in the list of rules.
 */
async function ruleOf(host: ExplainStoryHost, { rule = '', ruleId }: OpeningShare): Promise<NonNullable<Reason['rule']>> {
  const stored = ruleId === undefined ? null
    : await Promise.resolve(host.ql.findOne('sys_sharing_rule', { where: { id: ruleId }, context: host.askerContext })).catch(() => null);
  const row: Row | null = stored ?? (ruleId === undefined ? null : await ruleInList(host, ruleId));
  const answered = text(row?.label);
  // An organization's own rule has a minted id, and its label is data.
  const label = answered !== null && !stored && ruleId !== undefined && ruleId === row?.name ? declaredRuleLabel(host, ruleId, answered) : answered;
  // As the rule is enforced: for a position alone (`sharesWithinRecordCompany`, plugin-sharing).
  const within = row?.recipient_type === 'position' && (row.within_record_company === true || row.within_record_company === 1);
  return { name: rule, ...(label ? { label } : {}), ...(within ? { withinRecordCompany: true } : {}) };
}

/**
 * What the report tells about the record: the reason, and the companies, whose
 * own reason is the same one. The one difference: where the default visibility
 * opens the record and a row rule narrows it, only the companies say "by
 * default", and the decision's reason is absent, as another layer decided.
 * Nothing for a principal that names no user, or that acts for
 * one: two principals have to be let in there, and no one reason says both.
 */
export async function explainStory(host: ExplainStoryHost, story: RecordStory): Promise<ToldStory> {
  const { object, opClass, context } = story;
  if (!context?.userId || context.onBehalfOf?.userId) return {};
  let asked: Promise<HeldDepths | null> | undefined;
  const held = () => (asked ??= heldDepths(host, opClass, object, context, story.sets, { isPrivate: story.isPrivate }));
  const found = await reasonOf(story, async () => scopeReason(host, story, await held()));
  const reason = story.unread ? unreadReason(story, found) : found;
  if (reason?.kind === 'sharing_rule') reason.rule = await ruleOf(host, story.shares[0]!);
  const companies = await companiesOf(host, story, held);
  // A default that a row rule narrows opens the record to those the rule admits, and not to everyone.
  const ruled = story.rowRule && (reason?.kind === 'default_everyone' || reason?.kind === 'default_own_company');
  return {
    ...(reason && !ruled ? { reason } : {}),
    ...(companies ? { companies: { ...companies, ...(reason ? { reason } : {}) } } : {}),
  };
}

/** The companies, or `undefined` where the report says nothing of them. */
async function companiesOf(host: ExplainStoryHost, story: RecordStory, heldOf: () => Promise<HeldDepths | null>): Promise<Omit<ExplainCompanies, 'reason'> | undefined> {
  const { object, opClass, context, record } = story;
  if (!host.askerRow || !(COMPANY_REACH_FIELD in host.askerRow) || !recordsNameACompany(host.ql?.getSchema?.(object))) return undefined;
  const held = await heldOf();
  if (!held) return undefined;
  const coverage = await host.companyDepth.coverageOf(coverageRequest(context, held), text(record.organization_id));
  if (!coverage) return undefined;

  // The own-company rule, for each unit the person belongs to: a record that names no company is nobody's own.
  const own = { ...coverage.reach({ unit: null }), withoutCompany: false };
  const ways = [
    { through: 'membership' as const, companies: coverage.of({ unit: null }).companies, coversRecord: companyReachAdmits(own, record) },
    ...held.posts.filter((post) => post.company).map((post) => ({
      through: 'scope' as const,
      permissionSets: namesWhere(post.sets, (set) => host.permissionEvaluator.declaresCompanyDepth(opClass, object, [set], { isPrivate: story.isPrivate })),
      ...(post.position ? { position: post.position } : {}),
      companies: coverage.of(post).companies,
      coversRecord: companyReachAdmits(coverage.reach(post), record),
    })),
  ];
  const mark = text(record[COMPANY_REACH_FIELD]);
  const names = await readableNames(host, [...new Set([...(mark ? [mark] : []), ...ways.flatMap((way) => [...way.companies])])]);
  const named = (id: string) => ({ id, name: names.get(id) ?? null });
  return {
    record: mark ? named(mark) : null,
    counted: ways.map((way) => ({ ...way, companies: [...way.companies].map(named) })),
  };
}
