// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { SnakeCaseIdentifierSchema } from '../shared/identifiers.zod';
import { EvaluatedExpressionInputSchema } from '../shared/expression.zod';
import { I18nLabelSchema } from './i18n.zod';
import { NavItemApiDataSourceSchema } from './page.zod';
import { strictObject, type StrictObjectOptions } from '../shared/strict-object';
import { lazySchema } from '../shared/lazy-schema';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { OverrideDeclarationFields } from '../kernel/override-declaration.zod';
import { ProtectionSchema } from '../shared/protection.zod';
import { requiredOneOf } from '../shared/refinement-projection';
import { checkAiChatNavParams, checkAppSingleAiChatEntry } from './ai-chat-nav-params.zod';
import { checkAppNavGroupRenamedFrom } from './app-nav-group-renamed-from';
import {
  CONTEXT_SELECTOR_ID_DATA_RESERVED,
  CONTEXT_SELECTOR_ID_NOT_DATA,
  CONTEXT_SELECTOR_ID_NOT_SESSION_VARIABLE,
  CONTEXT_SELECTOR_ID_SESSION_VARIABLE_RESERVED,
  navItemFiltersParamsReadNoData,
  navItemRecordIdDataNeedsDataSource,
} from './app-nav-record-id-data';
import { appNavUrlRefusal } from './navigation-target';

/*
 * ── Unknown-key strictness (#4001 app step, PR B) ───────────────────────────
 *
 * Every AUTHORING schema in this module is `.strict()`. The app shell is the
 * densest hand-authored surface on the platform — a navigation tree is where
 * an author (or AI) is most likely to write a key from memory — so a silent
 * strip here is the most probable instance of the #3405 trap: the entry
 * renders, just not the way it was declared.
 *
 * The nav-item union is a **discriminated** union on `type`. That is what
 * makes strict readable: a plain `z.union` of strict members answers one
 * unknown key with an `invalid_union` aggregate naming every branch's
 * failure, whereas the discriminated form matches on `type` FIRST and then
 * reports a single `unrecognized_keys` issue against that branch alone —
 * with an exact path through nested `children`. A mistyped `type` gets its
 * own precise "Invalid discriminator value" instead of the same wall.
 * (`view.zod.ts` and `widget.zod.ts` set the in-repo precedent.)
 *
 * Deliberately still OPEN: `PageNavItem.params` / `ComponentNavItem.params`
 * (React props passed verbatim to a component) and `ActionNavItem.actionDef.
 * params` (action arguments) — those are per-target payloads whose contract
 * belongs to the page/component/action, not to the nav item. The one exception
 * is a component entry whose `componentRef` is `ai:chat`: its `params` are
 * judged by `AiChatNavParamsSchema` (`ai-chat-nav-params.zod.ts`).
 *
 * PR A (#4142) is the precondition: the seven audit-dead App keys became
 * tombstones there, so strictness now guards the real contract rather than
 * dead surface (ADR-0049 enforce-or-remove).
 */

/**
 * Semantic near-misses shared by every nav-item variant.
 *
 * `visibleWhen` is the load-bearing entry, and the same one #3746 found on
 * action params: ADR-0089 made `visibleWhen` the canonical predicate on
 * view/page schemas, so an author who learned it there writes it here — and
 * before this, borrowing it silently REMOVED the entry's visibility gate,
 * rendering a nav item that should have been hidden. A capability gate that
 * fails open is the worst shape of the silent-strip bug.
 */
const NAV_ITEM_ALIASES: Readonly<Record<string, string>> = {
  visiblewhen: 'visible',
  visibleon: 'visible',
  visibility: 'visible',
  hidden: 'visible',
  title: 'label',
  name: 'id',
  sort: 'order',
  sortorder: 'order',
  position: 'order',
  permissions: 'requiredPermissions',
  requiredpermission: 'requiredPermissions',
  requiresobjects: 'requiresObject',
  badgecolor: 'badgeVariant',
  badgestyle: 'badgeVariant',
  // `synonyms` is the dataset member's word for the same idea (ADR-0149 D1).
  // `aliases` is NOT here: on a `group` it can also mean the retired group ids
  // of `renamedFrom`, so it is assembled per variant in {@link navItemSurface}.
  synonyms: 'keywords',
  searchterms: 'keywords',
  searchkeywords: 'keywords',
};

/**
 * The four spellings of "start expanded", which is a CROSS-VARIANT key and not
 * a shared one — so they are assembled per variant below, not listed above.
 *
 * Found by the alias gate: the platform's own Account app declared `defaultOpen`
 * on three groups (never a schema key), so all three shipped COLLAPSED while
 * their author believed they opened by default. The redirect that fixed that is
 * right only where `expanded` exists, i.e. on `group`.
 *
 * They lived in the shared table until #5555 measured the consequence: `expanded`
 * is declared on `group` alone, so on the other eight variants the redirect named
 * a key that variant ALSO rejects — the author fixed the spelling as instructed
 * and was rejected a second time, with no suggestion left (ledger finding 7, from
 * the #4001 campaign built to end exactly that). Below they get the same prose
 * treatment as the six cross-variant payload keys, for the same reason: the key
 * is spelled right, the `type` is wrong, and a bare key name cannot say so.
 *
 * Spelled out as two literal tables rather than derived, because the prose
 * string is contract surface: `alias-integrity.test.ts`'s `PROSE_ALIAS_TARGETS`
 * allowlist matches it exactly, and a reader who greps the message an author
 * reported has to land here.
 */
const NAV_EXPANDED_ALIASES_ON_GROUP: Readonly<Record<string, string>> = {
  defaultopen: 'expanded',
  open: 'expanded',
  collapsed: 'expanded',
  isopen: 'expanded',
};

const NAV_EXPANDED_ALIASES_ELSEWHERE: Readonly<Record<string, string>> = {
  defaultopen: 'type: \'group\' (with expanded)',
  open: 'type: \'group\' (with expanded)',
  collapsed: 'type: \'group\' (with expanded)',
  isopen: 'type: \'group\' (with expanded)',
};

/** Every `type` a navigation item can carry — one strict branch each. */
type NavItemVariant =
  | 'object' | 'dashboard' | 'page' | 'url' | 'report'
  | 'action' | 'component' | 'doc' | 'group' | 'separator';

/**
 * The two variants that ACCEPT `children`.
 *
 * Not on the branch schema itself — {@link NavigationItemSchema} `.extend()`s
 * the recursive `children` onto these two members, and strictness plus the
 * error map ride that extension, so `children` is legal on exactly these two at
 * the door anything actually parses. Two facts follow, and they are the reason
 * this set exists at all:
 *
 * 1. the `children` PRESCRIPTION must not be filed on them — it would be a dead
 *    entry on the extended surface, which `alias-integrity.test.ts` rejects;
 * 2. `children` belongs in their `extraKeys`, so a near-miss (`childs`,
 *    `childrens`) still resolves on the extended surface even though the branch
 *    schema's own `.shape` has no such key.
 *
 * Kept as a two-entry set rather than the nine-entry key transcription this
 * factory used to carry (#5593): everything else the suggestion pool needs is
 * read from each branch's own `.shape`. Getting this set wrong in the dangerous
 * direction — naming a variant whose member does accept `children` — fails the
 * gate rather than shipping a dead entry.
 */
const NAV_VARIANTS_ACCEPTING_CHILDREN: ReadonlySet<NavItemVariant> = new Set(['object', 'group']);

/**
 * The separator's own alias table — the subset of {@link NAV_ITEM_ALIASES} whose
 * TARGET the separator branch actually declares.
 *
 * A separator is a divider: `type`, an optional `id`, an optional `order`, and
 * nothing else. Every other entry in the shared table would name a key this
 * branch rejects, so it is demoted to {@link SEPARATOR_NAV_ITEM_GUIDANCE}.
 */
const SEPARATOR_NAV_ITEM_ALIASES: Readonly<Record<string, string>> = {
  name: 'id',
  sort: 'order',
  sortorder: 'order',
  position: 'order',
};

/**
 * What a separator answers for the base nav keys it does NOT declare.
 *
 * One sentence, filed under each key an author is likely to reach for, because
 * they all have the same answer: a divider carries no label, no icon, no badge
 * and no gate — those belong on the items it separates, and a *titled* section
 * is a `group`, not a separator. Filed as `guidance` rather than as aliases
 * because there is no key here to rename onto (finding 7 is exactly the mistake
 * of answering with one).
 */
const SEPARATOR_NAV_ITEM_GUIDANCE: Readonly<Record<string, string>> = Object.fromEntries(
  ['label', 'title', 'keywords', 'icon', 'badge', 'badgeVariant', 'visible', 'dataSource', 'requiredPermissions', 'requiresObject', 'requiresService']
    .map((key) => [
      key,
      `\`${key}\` is not a separator key — a separator is a divider and declares only `
      + '`id` and `order`. Put labels, icons, badges and visibility gating on the items it '
      + "separates, or use `{ type: 'group', label: '…' }` for a titled section.",
    ]),
);

/**
 * What a `group` answers for `aliases`, which names two different keys there.
 *
 * Everywhere else `aliases` can only mean search words, so it is renamed to
 * `keywords`. On a group it can also mean the retired group ids the group took
 * over (`renamedFrom`, the old-to-new map a navigation contribution is folded
 * through). A bare rename to `keywords` would parse clean and resolve nothing
 * for the author who meant the second, so the prescription names both.
 */
const NAV_GROUP_ALIASES_GUIDANCE =
  '`aliases` is not a navigation key. On a `group` it can mean two things: the words a person may type '
  + 'to find the group — write them in `keywords`; or the retired group ids this group took over, so a '
  + 'contribution still naming one lands here — write them in `renamedFrom`.';

/**
 * The accept set of one search alias, shared by a nav item's `keywords` and a
 * translation bundle node's `keywords` (`system/translation.zod.ts` restates
 * the same numbers and rule; `app-nav-keywords.test.ts` holds the two
 * doors to the same verdicts). The rule is the dataset synonym's (ADR-0149 D1),
 * the repo's precedent for match-input words: one word or short phrase as a
 * person types it, refused rather than trimmed, so what is stored is what was
 * written.
 */
const NAV_KEYWORD_MAX_LENGTH = 60;
const NAV_KEYWORDS_MAX = 20;
const NAV_KEYWORD_NOT_TRIMMED =
  'a navigation keyword is one word or phrase as a person types it in search: not empty, no leading or '
  + 'trailing whitespace, no line break. The schema refuses rather than trims it, so what is stored is '
  + 'what was written.';
const NAV_KEYWORDS_EMPTY =
  'a navigation entry\'s `keywords` list is never empty — give at least one word a person would type to '
  + 'find the entry, or leave the key out.';
const navKeywordsSchema = () => z.array(
  z.string()
    .max(NAV_KEYWORD_MAX_LENGTH, {
      error: () => `a navigation keyword is at most ${NAV_KEYWORD_MAX_LENGTH} characters — one word or short `
        + 'phrase a person would type to find the entry.',
    })
    .regex(/^\S(?:.*\S)?$/u, { error: () => NAV_KEYWORD_NOT_TRIMMED }),
).min(1, { error: () => NAV_KEYWORDS_EMPTY }).max(NAV_KEYWORDS_MAX, {
  error: () => `an entry takes at most ${NAV_KEYWORDS_MAX} keywords — keep the words people actually use for it.`,
});

/**
 * Authoring-surface options for one nav-item variant.
 *
 * Each variant gets its own table so the "did you mean" pool is that variant's
 * real key set — suggesting `dashboardName` on a `url` item would be noise, not
 * help. Before #5593 the pool was a hand-transcribed
 * `[...BASE_NAV_ITEM_KEYS, ...NAV_VARIANT_KEYS[variant]]`; `strictObject` reads
 * it from the branch's `.shape` instead, so the two copies became one and the
 * nine tables joined the shape-backed half of the alias-integrity gate — which
 * is where the "alias target must be a key this shape accepts" claim finally
 * reaches the family that historically broke it (#5555).
 *
 * ⚠️ The PROSE targets below survive that stronger judgement deliberately, and
 * `alias-integrity.test.ts`'s `PROSE_ALIAS_TARGETS` allowlist matches these
 * strings EXACTLY. They are not key names and must not become key names: the
 * key an author wrote is spelled correctly, it is the `type` that is wrong, so
 * answering with a bare key name would be ledger finding 7 (a rename onto a key
 * this variant also rejects).
 */
const navItemSurface = (variant: NavItemVariant): StrictObjectOptions => ({
  surface: `this \`${variant}\` navigation item`,
  aliases: {
    // ⚠️ `separator` is the ONE branch that spreads nothing — it declares
    // `type`/`id`/`order` and no more — so the shared table's targets (`label`,
    // `visible`, `requiredPermissions`, `badgeVariant`, `requiresObject`) are
    // keys IT REJECTS. Answering `title` with *"did you mean `label`?"* there
    // was ledger finding 7, live on `main`: the author fixes the spelling as
    // instructed and is rejected a second time, with no suggestion left. It
    // survived #5483's guard because the hand-transcribed key list handed every
    // variant `[...BASE_NAV_ITEM_KEYS, ...]`, base keys included, so the
    // transcription said `label` was known here and the guard believed it —
    // the exact array-vs-shape drift #5593 exists to abolish, found by the
    // migration itself. The nine base-only spellings become a PRESCRIPTION
    // below instead of a rename.
    ...(variant === 'separator' ? SEPARATOR_NAV_ITEM_ALIASES : NAV_ITEM_ALIASES),
    // Cross-variant payloads: naming the right key on the wrong `type` is
    // the commonest nav mistake, so point at the type that owns it.
    ...(variant !== 'object' ? { objectname: 'type: \'object\' (with objectName)' } : {}),
    ...(variant !== 'page' ? { pagename: 'type: \'page\' (with pageName)' } : {}),
    ...(variant !== 'url' ? { url: 'type: \'url\' (with url)' } : {}),
    ...(variant !== 'dashboard' ? { dashboardname: 'type: \'dashboard\' (with dashboardName)' } : {}),
    ...(variant !== 'report' ? { reportname: 'type: \'report\' (with reportName)' } : {}),
    ...(variant !== 'component' ? { componentref: 'type: \'component\' (with componentRef)' } : {}),
    ...(variant !== 'doc' ? { book: 'type: \'doc\' (with book)', doc: 'type: \'doc\' (with doc)' } : {}),
    // Every sibling target key is spelled `<thing>Name` (`pageName`,
    // `dashboardName`, `reportName`), so that is the spelling an author — or
    // an AI — reaches for here by analogy. The `doc` item's targets are the bare
    // `book` / `doc`, as the ruling that added it spells them.
    ...(variant === 'doc' ? { docname: 'doc', bookname: 'book', page: 'doc', docs: 'doc', books: 'book' } : {}),
    // `expanded` is a cross-variant key too — it just looks shared because
    // "start expanded" is a sidebar-wide idea. It exists on `group` alone, so
    // only `group` may answer with the bare key name (#5555).
    ...(variant !== 'group' ? NAV_EXPANDED_ALIASES_ELSEWHERE : NAV_EXPANDED_ALIASES_ON_GROUP),
    // `aliases` is a bare rename to `keywords` wherever it can mean only search
    // words. A `group` answers it with a prescription instead (below), and a
    // separator declares neither key.
    ...(variant !== 'group' && variant !== 'separator' ? { aliases: 'keywords' } : {}),
  },
  // The recursive `children` key, which lives on the UNION member rather than on
  // the branch — see {@link NAV_VARIANTS_ACCEPTING_CHILDREN}. Naming it keeps a
  // near-miss resolvable on the surface that really accepts it.
  ...(NAV_VARIANTS_ACCEPTING_CHILDREN.has(variant) ? { extraKeys: ['children'] } : {}),
  // Filed only where it can FIRE. `children` is legal on the `object` and
  // `group` members, so the prescription is written for the other seven; #5483's
  // guard had to exempt the two by name (`VARIANT_LEGAL_GUIDANCE`) because a
  // transcription cannot tell a legal variant from a dead entry. The shape can,
  // so the exemption is deleted and the table is simply correct per variant
  // (#5593) — the same demotion-instead-of-tolerance move #5555 made one field
  // over. The separator's own prescriptions ride alongside it.
  guidance: {
    ...(NAV_VARIANTS_ACCEPTING_CHILDREN.has(variant)
      ? {}
      : {
          children:
            '`children` is only meaningful on a `group` item (or an `object` item nesting its ' +
            'views). Nest entries under `{ type: \'group\', children: [...] }`.',
        }),
    ...(variant === 'separator' ? SEPARATOR_NAV_ITEM_GUIDANCE : {}),
    ...(variant === 'group' ? { aliases: NAV_GROUP_ALIASES_GUIDANCE } : {}),
  },
  history:
    'Until this shape was closed these were dropped silently — the entry still parsed, so a mis-spelled ' +
    'config shipped as a nav item that quietly ignored it (a stripped `visible` renders ' +
    'an entry that should have been gated).',
});

/**
 * Base Navigation Item Schema
 * Shared properties for all navigation types.
 *
 * **NAMING CONVENTION:**
 * Navigation item IDs are used in URLs and configuration and must be lowercase snake_case.
 *
 * @example Good IDs
 * - 'menu_accounts'
 * - 'page_dashboard'
 * - 'nav_settings'
 *
 * @example Bad IDs (will be rejected)
 * - 'MenuAccounts' (PascalCase)
 * - 'Page Dashboard' (spaces)
 */

/**
 * Shared shape of every navigation item — spread into the nine branches below.
 *
 * ## ⛔ Deliberately still `.strip()` — #4001 批 19 measured it and left it alone
 *
 * This is `ui/app.zod.ts`'s last open site, and it is NOT unfinished work.
 * The ledger held it as `verify` on the assumption that the branches
 * `.extend()` this base, which would make closing it inherit down into all
 * nine (finding 16 — the trap that turned `view`'s Studio round-trip overlay
 * into a 422). They do not: they spread `...BaseNavItemSchema.shape`, and a
 * spread copies the per-key schemas into a FRESH `z.object` whose posture is
 * its own. Nothing inherits from here, in either direction.
 *
 * And every branch already applies its own `strictObject` with the curated
 * per-variant table ({@link navItemSurface}; `navItemUnknownKeyError` until
 * #5593), so every key this base contributes is ALREADY gated at all nine
 * doors — and, since #5593, the "did you mean" pool each door offers is read
 * from that branch's own shape rather than from a transcription that included
 * these keys whether the branch spread them or not. This schema is module-private and is never parsed —
 * `.strict()` is a property of a PARSE, so closing it would enforce exactly
 * nothing while making a shape fragment look load-bearing (#4583: *"a
 * precisely-validated dead slot is the more convincing lie"*).
 *
 * The `Class` cell it should carry was an open question (#5249), because the
 * ledger's enumerated vocabulary had no word for a shape that is neither a door
 * nor dead. **Ruled 2026-08-06: the vocabulary grew one — `covered`** (carrier
 * absent, parse absent, vocabulary fully gated at every consumer; follow-up:
 * none), and this schema is its only instance in the five triaged directories —
 * a spread is what makes the base inert, and it is the only strip site in all
 * 197 that is spread rather than `.extend()`ed or carried under a key.
 *
 * Pinned in `app-strictness-batch19.test.ts`, including the mechanism itself
 * (`.extend()` inherits posture, `...shape` does not) and a guard that fails if
 * any branch ever stops rejecting unknown keys — which is the one change that
 * would make this verdict need re-taking.
 */
const BaseNavItemSchema = z.object({
  /** Unique identifier for the item */
  id: SnakeCaseIdentifierSchema.describe('Unique identifier for this navigation item (lowercase snake_case)').meta({ title: 'ID' }),
  
  /**
   * Display label — OPTIONAL since the cloud#2021 / objectui#9868 letter-A
   * ruling, and optional in the ACCEPT sense only: an entry still shows text.
   *
   * Resolved in ONE order, keyed by the entry's identity:
   *  1. the bundle entry `apps.<app>.navigation.<id>.label` for the active
   *     locale chain — applied at the `/meta` boundary by `translateApp`
   *     (`system/i18n-resolver.ts`), the one place this step runs, over the
   *     app's `navigation` tree and the tree of each of its `areas`;
   *  2. else a present label, the author's source text: its inline locale
   *     map's value for that locale, else the text as authored;
   *  3. else (absent) the CURRENT label of what the entry opens, **at render
   *     time** — the view's label when it names a view and that view is
   *     labelled, else the object's PLURAL label (its `pluralLabel`, falling
   *     back to its `label` when the object declares none — an object entry
   *     opens the object's list, so it is named as that list is; the
   *     objectstack#40629 ruling, 「同意方案 A」), else the dashboard's /
   *     report's / page's label (report and page by the objectstack#39426
   *     ruling, extending the letter-A ladder) — localized by the target's own
   *     translation.
   *
   * A present label is never replaced by its target's label and never
   * translated by matching its text (pinned in
   * `system/i18n-resolver.nav-label-identity.test.ts`). Nothing is stored for
   * the absent case: there is no `inherited` flag and no materialised copy,
   * which is what makes a renamed target show its new name on the next render
   * rather than a stale snapshot.
   *
   * The rule this relaxes — *every real destination must have identity and
   * text* — still holds: identity is the target, text is inherited at render.
   */
  label: I18nLabelSchema.optional().describe(
    'Display proper label. Optional. Resolved in one order: (1) the bundle entry '
    + "`apps.<app>.navigation.<id>.label` for the active locale chain, keyed by this entry's `id` — `translateApp` "
    + "applies it at the `/meta` boundary, over the app's `navigation` tree and the tree of each of its `areas`; (2) else a present label "
    + "as authored — its inline locale map's value for that locale, else its text; (3) else (absent) the CURRENT "
    + "label of what the entry opens, at render time — the view's label when it names a labelled view, else the "
    + "object's plural label (`pluralLabel`, falling back to the object's `label` when it declares none), else the "
    + "dashboard's / report's / page's label — localized by the target's own translation. A present label "
    + "is never replaced "
    + "by its target's label and never translated by matching its text. Every real destination must have identity "
    + 'and text: identity is the target, text is inherited at render. No stored inherited flag; nothing is '
    + 'materialised for the absent case.',
  ).meta({ title: 'Label' }),
  
  /**
   * Search aliases — other words a person may type to find this entry (#39052).
   *
   * A renamed page is still found by its old name, and a page is found by the
   * words its users say for it (部门 / 组织架构 for 业务单元). Source-language
   * strings, as authored; another locale's aliases come from the translation
   * bundle entry `apps.<app>.navigation.<id>.keywords`, keyed by this entry's
   * `id` like the label. Search only: never shown as the entry's text, never a
   * route, never a gate.
   *
   * Named `keywords` and NOT `aliases`: across `packages/spec/src/ai/*.zod.ts`
   * `aliases` is the retired-key rename map, so a nav key of that name would
   * read as one. An author who reaches for `synonyms` is pointed here by
   * {@link NAV_ITEM_ALIASES}, and for `aliases` by {@link navItemSurface} (on
   * a `group`, a prescription naming both `keywords` and `renamedFrom`).
   *
   * ## Read by the command palette
   *
   * `translateApp` serves the entry's match set for the reader's locale: these
   * source words plus that locale's bundle `keywords`, never one in place of
   * the other (the add rule, #39055). The console's command palette matches a
   * query against them as well as the label and machine name, and shows
   * 「原名 X」 when the match came only through one. The liveness row is
   * `liveness/app.json` → `navigation.children.keywords` (`live`).
   *
   * Read on the eight leaf kinds, each offered by the palette: `object`,
   * `dashboard`, `page`, `report`, `component`, `url`, `doc` and `action`
   * (#39168: an `action` hit is drawn in its own group, after every place to
   * go, and runs through the sidebar's own dispatcher); and on a `group`,
   * the ninth kind that carries it, whose keywords (a renamed group's old
   * name) find the visible entries under it.
   */
  keywords: navKeywordsSchema().optional().describe(
    'Search aliases: other words a person may type to find this entry, such as its old '
    + 'name after a rename. Source-language strings as authored; another locale\'s aliases come from the '
    + "translation bundle entry `apps.<app>.navigation.<id>.keywords`, keyed by this entry's `id`. Search only: "
    + 'never shown as the entry\'s text, never a route, never a gate. Each trimmed, non-empty, at most 60 '
    + 'characters; at least 1, at most 20. The command palette reads it on the eight leaf kinds, object, dashboard, '
    + 'page, report, component, url, doc and action entries (an action hit is drawn apart and runs the action), '
    + 'and on a group, whose keywords find the entries under it.',
  ).meta({ title: 'Keywords' }),

  /** Icon name (Lucide) */
  icon: z.string().optional().describe('Icon name').meta({ title: 'Icon' }),

  /** Sort order within the same level (lower numbers appear first) */
  order: z.number().optional().describe('Sort order within the same level (lower = first)').meta({ title: 'Order' }),

  /** Badge text or count displayed on the navigation item (e.g. "3", "New") */
  badge: z.union([z.string(), z.number()]).optional().describe('Badge text or count displayed on the item').meta({ title: 'Badge' }),

  /** Visual variant for the badge (consumed by objectui NavigationRenderer) */
  badgeVariant: z.enum(['default', 'secondary', 'destructive', 'outline']).optional().describe('Visual variant of the nav badge. Declared to match the objectui NavigationRenderer read (inverse-drift fix, liveness audit /).').meta({ title: 'Badge Variant' }),

  /** 
   * Visibility condition. 
   * Formula expression returning boolean. 
   * e.g. "user.is_admin || user.department == 'sales'"
   *
   * An entry that declares `dataSource` (the next key) reads that
   * binding's selected value here as `data` (`data.total == 1`) — the page
   * element's own reading of its API binding in its `visibleWhen`, one dialect
   * (CEL, the bare string normalised to `{ dialect: 'cel', source }`) and one
   * root name; the console reads the binding (see that key). An entry with no
   * `dataSource` has no `data` to read, and a `visible` that reads `data` on
   * such an entry is REFUSED at parse, at this key, with the fix
   * ({@link navItemVisibleDataNeedsDataSource}).
   */
  visible: EvaluatedExpressionInputSchema.optional().describe('Visibility predicate (CEL). e.g. P`\'org_admin\' in current_user.positions`. An entry that declares `dataSource` reads that binding\'s selected value here as `data`, e.g. `data.total == 1`, and is hidden until that read answers; an entry with no `dataSource` has no `data` to read, and a `visible` that reads `data` there is refused at parse: declare `dataSource` on the entry, or drop the `data.*` read.').meta({ title: 'Visible' }),

  /**
   * One API data source for this entry — the page element's API binding without
   * its `face`, {@link NavItemApiDataSourceSchema}, derived from it (#24332
   * shape 1, the spec half of the objectstack-ai/cloud#3002 letter A sidebar row):
   * `{ provider: 'api', read: { url }, path? }` reads one same-origin endpoint
   * with the console's signed-in fetch and binds the value `path` selects, which
   * this entry's `visible` reads as `data`.
   *
   * ## One binding, not a second one
   *
   * Derived, never restated: `provider`, `read` and `path`, and every refusal
   * of theirs, are the page element's — `read.url` a same-origin API path (an
   * absolute URL of any scheme, `//host`, a backslash read as a slash and a
   * relative path are refused at parse), `method` `GET` alone, no credential key (`headers`,
   * `token`, … are refused with the prescription to delete them), no `write`
   * block, and an unknown key refused rather than dropped. The refusal text is
   * therefore the binding's own, which names a page element; that wording is
   * `page.zod.ts`'s to change, for both doors at once. The one key this door
   * does not take is `face`, which says what a page element draws before its
   * binding answers: an entry is hidden until then, so it is refused at parse.
   *
   * The object binding (`ElementDataSourceSchema`, `page.zod.ts`) is NOT admitted: the
   * pull is one control-plane reading (how many environments the active
   * organisation has), which is an API answer, and no ruled consumer binds a
   * navigation entry to an object query.
   *
   * ## What reads `data`, and what does not
   *
   * This entry's `visible` (see that key), and an `object` entry's `recordId`,
   * which names the bound value `{data}` in the template vocabulary it already
   * has (#41604; see {@link ObjectNavItemSchema}). `label` and the other target
   * keys (`filters`, `params`) take no `data` read: a data-bearing label meets
   * the bundle rung `translateApp` applies by entry id, an open question on
   * #24332 rather than a dialect declared here. The binding is not published to `children`: a `group` that declares
   * one reads it in its own `visible`, and each child declares its own.
   *
   * Declared on the shared base, so all nine branches that spread it carry the
   * key (a separator spreads nothing and refuses it with its own prescription):
   * `visible` is a base key, and the console's item guard asks it of every
   * branch, a `group` included.
   *
   * ## Who reads it
   *
   * The console's navigation gates (`ui/packages/app-shell/src/hooks/useNavMemberGates.ts`,
   * the one evaluator the sidebar, the landing, the command palette and the
   * `nav:menu` block share) read every binding an app's navigation declares,
   * at every group depth, through the page element's own reader, and bind the
   * value `path` selects as `data` for the entry's `visible`. While the read
   * is pending, after it fails, or when `path` selects nothing, the entry is
   * hidden. The liveness row is `liveness/app.json` →
   * `navigation.children.dataSource` (`live`).
   */
  dataSource: NavItemApiDataSourceSchema.optional().describe(
    'One API data source for this navigation entry, the page element\'s API binding without its `face`: `{ provider: \'api\', read: { url }, path? }` reads one same-origin endpoint with the console\'s signed-in fetch and binds the value `path` selects, which this entry\'s `visible` reads as `data` (e.g. `data.total == 1`) and an `object` entry\'s `recordId` reads as `{data}`. Nothing else reads it: `label`, `filters` and `params` take no `data` read, and the binding is not published to `children`. The same refusals as the page element\'s binding apply: `read.url` must be a same-origin API path, `method` is `GET` alone, and no credential key is written. The console reads the binding and hides the entry while the read is pending, after it fails, or when `path` selects nothing, so there is no `face` to set: that key is refused here.',
  ).meta({ title: 'Data Source' }),

  /** Permissions required to see/access this navigation item */
  requiredPermissions: z.array(z.string()).optional().describe('Permissions required to access this item').meta({ title: 'Required Permissions' }),

  /**
   * Capability gate — registered object name.
   *
   * When set, the frontend MUST hide (or render disabled) this navigation
   * entry if the named object is not registered in the runtime's
   * SchemaRegistry. Useful for cloud-only objects (e.g. `sys_app`,
   * `sys_package`, `sys_package_installation`) that don't exist in
   * single-environment runtimes — declaring the dependency here avoids
   * 404-when-clicked traps without hard-coding environment checks in the
   * UI.
   *
   * Independent of `visible` (CEL) and `requiredPermissions` (RBAC) —
   * this gates on runtime *capability*, not user authorization.
   */
  requiresObject: z.string().optional().describe('Hide/disable this entry unless the named object is registered in the runtime').meta({ title: 'Requires Object' }),

  /**
   * Capability gate — registered service name.
   *
   * Same idea as `requiresObject` but keyed on a kernel service
   * (e.g. `'ai'`, `'tenant'`, `'realtime'`). Hide the entry when the
   * service isn't installed.
   */
  requiresService: z.string().optional().describe('Hide/disable this entry unless the named kernel service is registered').meta({ title: 'Requires Service' }),
});

/**
 * 1. Object Navigation Item
 *
 * Navigates to an object's list view by default. When `recordId` is set,
 * navigates directly to that record's detail page instead — useful for
 * "My Profile", "My Settings", or any other always-one-row entry where
 * dropping the user on a list view first would be wrong UX.
 *
 * `recordId` supports a small set of template variables resolved at render
 * time by the shell (see objectui's `NavigationRenderer`, whose `resolveHref`
 * substitutes them from the session ids the mounted `UnifiedSidebar` and the
 * console's `AppContent` supply):
 *   - `{current_user_id}` — the signed-in user's id
 *   - `{current_org_id}`  — the active organization id
 *   - `{data}` — the value this entry's own `dataSource` selects, for a record
 *     whose id only the server knows (the id differs per organization, say).
 *     Point `path` at the id itself: `{data}` is the whole selected value, and
 *     `{data.id}` is not a template. The entry opens that record inside the
 *     console and is marked on that record's page and on no other. It is hidden
 *     while the read is pending, after it fails, and when the selected value is
 *     not an id (a non-empty string or a number); it never opens the list
 *     instead. An entry that writes `{data}` and declares no `dataSource` is
 *     refused at parse (`app-nav-record-id-data.ts`), and no context selector
 *     may have the id `data`, so `{data}` has this one meaning.
 * The first two mirror the variables already understood by the view-layer
 * filter resolver (see e.g. `sys_user.me` listView), so authors only
 * have to learn one vocabulary.
 *
 * @example List view (existing behaviour)
 * ```ts
 * { id: 'nav_users', type: 'object', label: 'Users',
 *   objectName: 'sys_user', viewName: 'all_users' }
 * ```
 *
 * @example Direct-to-record (new)
 * ```ts
 * { id: 'nav_profile', type: 'object', label: 'My Profile',
 *   objectName: 'sys_user', recordId: '{current_user_id}' }
 * ```
 *
 * @example Direct to a record the server names (#41604)
 * ```ts
 * { id: 'nav_our_company', type: 'object', label: 'Our Company',
 *   objectName: 'account', recordId: '{data}',
 *   dataSource: { provider: 'api', read: { url: '/api/v1/data/account?is_own_company=true&top=1' }, path: 'records.0.id' } }
 * ```
 *
 * @example Parameterized slice on the bare data surface (objectui ADR-0055)
 * ```ts
 * { id: 'nav_my_open', type: 'object', label: 'My Open Tickets',
 *   objectName: 'ticket', filters: { owner_id: '{current_user_id}', status: 'open' } }
 * ```
 */
export const ObjectNavItemSchema = lazySchema(() => strictObject(navItemSurface('object'), {
  ...BaseNavItemSchema.shape,
  type: z.literal('object').meta({ title: 'Type' }),
  objectName: z.string().describe('Target object name').meta({ title: 'Object' }),
  /**
   * The rule this sentence states is the console's (read points recorded in
   * `liveness/app.json`, row `navigation.viewName`): an entry with no `viewName` links to the bare object
   * route, where `ObjectView` opens `defaultViewId || views[0]` — the view
   * `buildViewTabs` marks `isDefault` (the default `list`), else the first
   * declared list view. Its `all` tab is the fallback `buildViewTabs` adds only
   * when the object has no list view at all, so `all` is no default (#21973).
   */
  viewName: z.string().optional().describe(
    'Default list view to open. When omitted, the console opens the object\'s default list view, else its first declared list view; `all` names the console\'s fallback tab, which exists only for an object that declares no list view. Ignored when `recordId` is set.',
  ).meta({ title: 'View' }),
  /**
   * When set, navigate straight to the detail page of this specific
   * record instead of the object's list view. Supports template
   * variables `{current_user_id}` and `{current_org_id}` resolved by
   * the shell at render time, and `{data}`, the value this entry's own
   * `dataSource` selects (see the schema's docblock).
   *
   * Combining it with `viewName` is TOLERATED, not refused — it is the one
   * legacy pair {@link objectNavTargetExclusivity} deliberately lets through
   * (that guard's own docblock names it), and `viewName` is ignored when both
   * are set. Read as an exclusivity, this sentence would send an author away
   * from a combination the platform accepts, or have them file a bug when it
   * parses. The tolerance is deliberate and pinned by
   * `app-nav-target-exclusivity-export.test.ts`; the combinations that ARE
   * refused live on `filters` and `runAction`.
   */
  recordId: z.string().optional().describe(
    'Navigate directly to this record id instead of the list view. Supports template vars: {current_user_id}, {current_org_id}, and {data}, the value this entry\'s own `dataSource` selects (point its `path` at the id). The console hides a {data} entry while that read is pending, after it fails, and when it selects no id; it never opens the list instead. An entry that writes {data} and declares no `dataSource` is refused at parse.',
  ).meta({ title: 'Record ID' }),
  /**
   * Open the record in view (default) or edit mode. Only meaningful
   * when `recordId` is set.
   */
  recordMode: z.enum(['view', 'edit']).optional().describe(
    'Open the record in view (default) or edit mode. Only meaningful when `recordId` is set.',
  ).meta({ title: 'Record Mode' }),
  /**
   * URL filter conditions — the entry targets the parameterized bare data
   * surface (`/:objectName/data`, objectui ADR-0055) with each entry
   * serialized as a `filter[<field>]=<value>` search param (equality
   * semantics), instead of anchoring to a saved view. Use for one-off /
   * parameterized slices (dashboard drill-throughs, "assigned to me"
   * links); a slice worth curating and reusing belongs in a named view
   * via `viewName`. Values support the session and context-selector
   * template variables of `recordId`, not `{data}`.
   *
   * Mutually exclusive with `recordId` / `viewName` — enforced by
   * {@link objectNavTargetExclusivity}, chained on the `type: 'object'`
   * branch of {@link NavigationItemSchema} — so the ambiguous combination is
   * unrepresentable. There is deliberately NO precedence order stated here:
   * without the guard a consumer would have to resolve the combination by
   * picking one field and silently ignoring the rest, and a mirror that
   * copies an ordering from this docblock instead of chaining the guard ends
   * up accepting what this schema refuses — objectui's hand-written mirror
   * did exactly that, which is why commit 4cfc93b802 took the ordering out of
   * this docblock. The guard's own docblock names the one legacy combination
   * it tolerates (`recordId` + `viewName`).
   */
  filters: z.record(z.string(), z.string()).optional().describe(
    'URL filter conditions — targets the /:objectName/data bare surface via filter[<field>]=<value> params instead of a saved view. Values support template vars {current_user_id}, {current_org_id}, and {ID} of the app\'s context selectors; {data} is refused. Mutually exclusive with recordId/viewName.',
  ).meta({ title: 'Filters' }),
  /**
   * Deep-link open (#4848): after landing on the object's LIST surface, the
   * shell opens this declared action's own dialog — the entry navigates AND
   * opens the action (e.g. a create dialog) in one click, instead of dropping
   * the user on the list to find the toolbar button themselves. The person
   * still fills in the dialog or confirms, and cancelling runs nothing.
   *
   * An address opens an action's dialog, never runs it: an action with no
   * dialog of its own (no params, no `confirmText`) is neither opened nor run,
   * the rule a page address follows.
   *
   * This is the declared form of the `?runAction=<actionName>` URL contract
   * that cloud#844 shipped as two private string halves (objectui's
   * `CloudOnboardingNext.tsx` concatenating the query, its
   * `EnvironmentListToolbar.tsx` consuming it by literal match) — an implicit
   * cross-repo contract neither side's rename turned red. Declaring the
   * reference here is what makes it validatable: `defineStack`'s
   * cross-reference walk and `validate-action-name-refs` (lint) both reject a
   * name that resolves to no defined action.
   *
   * The name resolves against the stack's declared actions (global
   * `stack.actions` + any object's `actions`) — the same "defined ANYWHERE"
   * scope every other name-bound action surface uses. It does NOT additionally
   * assert the action is placed on this object's list toolbar; that is the
   * consumer's dispatch concern (same deliberate scope note as
   * `validate-action-name-refs`).
   *
   * List-surface semantics only, so it composes with `viewName`, `filters`,
   * or the default view — but not with `recordId` (a record detail has no
   * list toolbar to open it from; rejected by `objectNavTargetExclusivity` so the
   * dead combination is unrepresentable rather than silently ignored).
   */
  runAction: z.string().optional().describe(
    'Opens the action\'s own dialog (its params or its declared confirmation) on arrival at the object\'s list surface (deep-link "navigate = open action"). An address opens an action\'s dialog, never runs it: an action with no dialog of its own (no params, no confirmText) is neither opened nor run. Must name an action defined in the stack; validated by defineStack and lint. Not combinable with recordId.',
  ).meta({ title: 'Run Action' }),
}));

/**
 * Correct-by-construction guard (ADR-0053 philosophy): `filters` combined
 * with `recordId` or `viewName` is an authoring ambiguity — runtime
 * precedence would silently ignore one of them (a stale `recordId` hijacks
 * a configured `filters` slice). Reject it at validation with the fix in
 * the message. The legacy `recordId` + `viewName` combination stays
 * tolerated: it predates this guard and is documented as "viewName is
 * ignored when recordId is set".
 *
 * EXPORTED (commit 4cfc93b802), one function per refinement, the same posture
 * as the `check*` exports of #16489: a hand-written mirror of the object nav item
 * chains this very function in its own `superRefine` instead of restating
 * the rule from prose — a restatement is what drifts. Its one mount in this
 * module is the `type: 'object'` branch of {@link NavigationItemSchema}; the
 * exported {@link ObjectNavItemSchema} does NOT chain it, and exporting the
 * function moves no accept set — which schema mounts the check is a separate
 * question from whether a mirror can. The mount, the export and the two
 * asymmetries below (`recordId` + `viewName` tolerated; `runAction` refused
 * with `recordId` only) are pinned by `app-nav-target-exclusivity-export.test.ts`.
 */
export function objectNavTargetExclusivity(
  item: { filters?: unknown; recordId?: unknown; viewName?: unknown; runAction?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (item.filters && (item.recordId || item.viewName)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['filters'],
      message:
        '`filters` cannot be combined with `recordId` or `viewName` — pick ONE landing: '
        + 'recordId (record deep-link), filters (/data slice), or viewName (named view). '
        + 'Remove the extra field(s); runtime precedence would silently ignore them.',
    });
  }
  // `runAction` is a LIST-surface contract (#4848): the consumer opens the
  // action's own dialog from the list toolbar on arrival (an address opens an
  // action's dialog, never runs it). A `recordId` entry lands on a record detail instead, so the
  // declared deep link would silently do nothing — the exact dead affordance
  // the declared reference exists to make impossible.
  if (item.runAction && item.recordId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['runAction'],
      message:
        '`runAction` cannot be combined with `recordId` — the deep link opens the action on the '
        + 'object\'s LIST surface, and a recordId entry lands on a record detail instead, so the '
        + 'declared action would never open. Remove `recordId` to keep the list deep-link, or remove '
        + '`runAction` to keep the record deep-link.',
    });
  }
}

/**
 * 2. Dashboard Navigation Item
 * Navigates to a specific dashboard.
 */
export const DashboardNavItemSchema = lazySchema(() => strictObject(navItemSurface('dashboard'), {
  ...BaseNavItemSchema.shape,
  type: z.literal('dashboard').meta({ title: 'Type' }),
  dashboardName: z.string().describe('Target dashboard name').meta({ title: 'Dashboard' }),
}));

/**
 * 3. Page Navigation Item
 * Navigates to a custom UI page/component.
 */
export const PageNavItemSchema = lazySchema(() => strictObject(navItemSurface('page'), {
  ...BaseNavItemSchema.shape,
  type: z.literal('page').meta({ title: 'Type' }),
  pageName: z.string().describe('Target custom page component name').meta({ title: 'Page' }),
  // OPEN by design: the page owns its own param contract.
  params: z.record(z.string(), z.unknown()).optional().describe('Parameters passed to the page context. A string value supports the template vars of an object entry\'s `filters`; {data} is refused').meta({ title: 'Params' }),
}));

/** The subject every refusal of a navigation entry's `url` opens with. */
const NAV_URL_SUBJECT = "A `type: 'url'` navigation entry's `url`";

/**
 * 4. URL Navigation Item
 * Navigates to an external URL or an in-app path.
 *
 * **What `url` may open** is a closed set, judged at parse by
 * `appNavUrlRefusal` (`navigation-target.ts`, which carries the grammar and
 * names the console's half): an `http://` or `https://` URL, a `mailto:`
 * address, or an in-app path that starts with a single `/`. Every other value
 * is refused at publish with the rule and the fix, and the console opens no
 * stored value outside the set.
 */
export const UrlNavItemSchema = lazySchema(() => strictObject(navItemSurface('url'), {
  ...BaseNavItemSchema.shape,
  type: z.literal('url').meta({ title: 'Type' }),
  url: z
    .string()
    .superRefine((value, ctx) => {
      const refusal = appNavUrlRefusal(value, NAV_URL_SUBJECT);
      if (refusal !== undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, message: refusal });
    })
    .describe(
      'Address the entry opens: an http:// or https:// URL, a mailto: address, or an in-app path that starts with '
      + 'a single / (such as /apps/crm/lead). Every other scheme, a protocol-relative //host, a ./ path and a '
      + 'template are refused.',
    ).meta({ title: 'URL' }),
  target: z.enum(['_self', '_blank']).default('_self').describe('Link target window').meta({ title: 'Target' }),
}));

/**
 * 5. Report Navigation Item
 *
 * ONE variant with two targets, chosen by whether `reportName` is written:
 *
 * - `{ type: 'report', reportName }` opens that report (`report/NAME`).
 * - `{ type: 'report' }` opens the app's report index (`reports`): the list of
 *   the reports the app ships that the member may open, each linking to its
 *   own route.
 *
 * The index entry is the author's to place. The console draws an index entry
 * only where the navigation declares one, as it draws every other entry; an
 * app whose navigation declares none shows no index entry.
 */
export const ReportNavItemSchema = lazySchema(() => strictObject(navItemSurface('report'), {
  ...BaseNavItemSchema.shape,
  type: z.literal('report').meta({ title: 'Type' }),
  reportName: z
    .string()
    .optional()
    .describe(
      'Target report name. Omit it and the entry opens the app\'s report index (the reports the app ships '
      + 'that the member may open) instead of one report.',
    ).meta({ title: 'Report' }),
}));

/**
 * 6. Action Navigation Item
 * Triggers an action (e.g. opening a flow, running a script, or launching a screen action).
 */
export const ActionNavItemSchema = lazySchema(() => strictObject(navItemSurface('action'), {
  ...BaseNavItemSchema.shape,
  type: z.literal('action').meta({ title: 'Type' }),
  actionDef: strictObject(
    {
      surface: "this nav item's action definition",
      aliases: { action: 'actionName', name: 'actionName', args: 'params', input: 'params' },
      history:
        'Until this shape was closed, these were dropped silently — the definition still parsed, so clicking ' +
        'the entry dispatched a different action than the author declared.',
    },
    {
    actionName: z.string().describe('Action machine name to execute'),
    // OPEN by design: the action owns its own param contract.
    params: z.record(z.string(), z.unknown()).optional().describe('Parameters passed to the action'),
  }).describe('Action definition to execute when clicked').meta({ title: 'Action' }),
}));

/**
 * 7. Component Navigation Item
 * Navigates to a built-in front-end component registered in the runtime's
 * `ComponentRegistry` (e.g. `metadata:directory`, `metadata:resource`,
 * `setup:permission_matrix`). Unlike `page` (which resolves a user-defined
 * Page metadata record) and `url` (external link), `component` targets
 * a first-party UI shipped with the platform — typically admin/setup
 * surfaces that have no row in any data store.
 *
 * `params` are passed verbatim to the component as React props, so the
 * same component (e.g. `metadata:resource`) can be reused across many
 * nav entries with different `type` parameters.
 *
 * @example
 * ```ts
 * { id: 'nav_objects', type: 'component', label: 'Objects',
 *   componentRef: 'metadata:resource', params: { type: 'object' } }
 * ```
 */
export const ComponentNavItemSchema = lazySchema(() => strictObject(navItemSurface('component'), {
  ...BaseNavItemSchema.shape,
  type: z.literal('component').meta({ title: 'Type' }),
  componentRef: z.string().describe('Component registry key (e.g. "metadata:directory")').meta({ title: 'Component' }),
  // OPEN by design: props are the component's own contract — except for
  // `componentRef: 'ai:chat'`, whose params `checkAiChatNavParams` judges.
  params: z.record(z.string(), z.unknown()).optional().describe("Props passed to the component. For `componentRef: 'ai:chat'` they are the AI inquiry page's copy, judged by `AiChatNavParamsSchema`.").meta({ title: 'Params' }),
}));

/**
 * The name rule a `doc` target shares with the doc it names — `DocSchema.name`
 * (`system/doc.zod.ts`): the source filename stem, lowercase snake_case. Stated
 * here so a path or a filename (`guides/intro.md`, `crm_guide.md`) is refused at
 * the nav item instead of shipping an entry that opens nothing.
 */
const DOC_NAV_TARGET_NAME = /^[a-z][a-z0-9_]*$/;

/**
 * 8. Doc Navigation Item — a documentation entry on the app menu (ADR-0046).
 *
 * ONE variant with two targets, at least one of which is required:
 *
 * - `{ type: 'doc', book }` opens the BOOK — rendered as its first readable
 *   page with the book sidebar. The primary menu use (a "Help centre" /
 *   "Manual" entry): book membership is derived by rule (ADR-0046 §6.2.1), so a
 *   doc added later that matches a group rule appears under this entry with no
 *   navigation edit.
 * - `{ type: 'doc', doc }` opens that PAGE; its book context is the doc's own
 *   book, else the package's implicit book (§6.4).
 * - Both: that page, in that book's context.
 * - Neither: refused, with a remedy naming both keys ({@link requiredOneOf},
 *   which also publishes the rule to the JSON Schema as `anyOf` of `required`).
 *
 * **Audience.** The entry carries no gate of its own — it INHERITS the docs
 * audience gate (ADR-0046 §6.7, the rule `platform-core.docs-audience-gate`
 * pins for the book tree): a `book` entry renders the member's pruned subset of
 * the book's readable pages and is not rendered at all for a member with no
 * readable page in it; a `doc` entry the member may not read is not rendered.
 * The base `visible` / `requiredPermissions` keys still apply on top — they can
 * only narrow further.
 *
 * Whether the named book / doc EXISTS is a package-level question, not a shape
 * one: docs enter the artifact from `src/docs/*.md` at `os build`, after
 * `defineStack` has run, so the reference is checked by the CLI's docs publish
 * lint (`docs/nav-target`), the one step that holds the complete doc set.
 *
 * @example A help-centre entry opening a book
 * ```ts
 * { id: 'nav_help', type: 'doc', label: 'Help Centre', icon: 'book-open', book: 'crm_manual' }
 * ```
 *
 * @example One page, in its book's context
 * ```ts
 * { id: 'nav_lead_guide', type: 'doc', book: 'crm_manual', doc: 'crm_lead_guide' }
 * ```
 */
export const DocNavItemSchema = lazySchema(() => strictObject(navItemSurface('doc'), {
  ...BaseNavItemSchema.shape,
  type: z.literal('doc').meta({ title: 'Type' }),
  book: z.string().min(1).optional().describe(
    'Book to open (a declared `book` name, or the package id for the package\'s implicit book). Alone: opens the '
    + 'book at its first readable page with the book sidebar; membership is derived by rule, so docs added later '
    + 'appear under this entry with no navigation edit. With `doc`: that page in this book\'s context. At least '
    + 'one of `book` / `doc` is required.',
  ).meta({ title: 'Book' }),
  doc: z.string().regex(DOC_NAV_TARGET_NAME, {
    message: 'A doc target is a doc NAME — the source filename stem in lowercase snake_case '
      + '(`crm_lead_guide`, not `crm_lead_guide.md` or `docs/crm_lead_guide`).',
  }).optional().describe(
    'Doc to open (the doc name = its source filename stem, lowercase snake_case). Alone: its book context is the '
    + 'doc\'s own book, else the package\'s implicit book. At least one of `book` / `doc` is required.',
  ).meta({ title: 'Doc' }),
}).refine(requiredOneOf(['book', 'doc']), {
  message: 'A `doc` navigation item needs a target: set `book` (opens that book at its first readable page), '
    + '`doc` (opens that page), or both (that page in that book\'s context).',
}).describe(
  'Documentation entry on the app menu (ADR-0046). Targets a `book` and/or a `doc` — at least one is required. '
  + 'The entry inherits the docs audience gate (ADR-0046 §6.7): a `book` entry renders the member\'s pruned '
  + 'subset of the book\'s readable pages and is not rendered for a member with no readable page in it; a `doc` '
  + 'entry the member may not read is not rendered. `visible` / `requiredPermissions` can only narrow further.',
));

/**
 * 9. Group Navigation Item
 * A container for child navigation items (Sub-menu).
 * Does not perform navigation itself.
 */
export const GroupNavItemSchema = lazySchema(() => strictObject(navItemSurface('group'), {
  ...BaseNavItemSchema.shape,
  type: z.literal('group').meta({ title: 'Type' }),
  // ADR-0087 D3 `ui-nav-group-expanded-default-open`: a group that says
  // nothing opens; `expanded: false` is how an author keeps one closed.
  expanded: z.boolean().default(true).describe(
    'Whether the group starts open in the sidebar. Omitted, it opens; write `false` to keep it closed '
    + 'until the user opens it. A group holding the current route opens whatever it declares.',
  ).meta({ title: 'Expanded' }),
  /**
   * [#39053] The group ids THIS group replaced. A `navigationContributions[]`
   * entry whose `group` names one of them lands in this group, and the
   * contributing package gets a `nav_contribution_group_renamed` warning — at
   * runtime from the registry's fold and at compile time from `os build` /
   * `os validate`, both through `@objectstack/objectql`'s `resolveNavGroup`,
   * which tries every group's own id before any `renamedFrom`. Follows the
   * field and position `renamedFrom` precedents. The honesty rules (own id,
   * repeats, a live id, an old id two groups claim, a group in `areas`) live in
   * `app-nav-group-renamed-from.ts`.
   */
  renamedFrom: z.array(SnakeCaseIdentifierSchema).optional().describe(
    'Earlier ids of THIS navigation group, in the nav-id grammar (lowercase snake_case), e.g. '
    + "`renamedFrom: ['group_people_org']` on a group now `group_users_org`. A navigation contribution "
    + '(`navigationContributions[]`) whose `group` names one of them lands in this group, and the contributing '
    + 'package is warned to name the new id (`nav_contribution_group_renamed`, by the runtime at `warn` and by '
    + '`os build` / `os validate`). A group whose own id matches always wins over a `renamedFrom` entry. Several '
    + 'retired groups merged into this one are all listed. Each entry once; never this group\'s own id; never an id '
    + 'another entry of the app still declares; never an old id another group also claims; only on groups in the '
    + "app's `navigation` (contributions never fold into `areas`).",
  ).meta({ title: 'Renamed From' }),
  // children property is added in the recursive definition below
}));

/**
 * 10. Separator Navigation Item
 * A visual divider in the navigation list. Renders no target; declared to
 * match the objectui renderer's `item.type === 'separator'` branch
 * (inverse-drift fix, liveness audit #1878/#1891/#1894).
 */
const SeparatorNavItemSchema = lazySchema(() => strictObject(navItemSurface('separator'), {
  type: z.literal('separator').meta({ title: 'Type' }),
  id: SnakeCaseIdentifierSchema.optional().describe('Optional id for the separator').meta({ title: 'ID' }),
  order: z.number().optional().describe('Sort order within the same level (lower = first)').meta({ title: 'Order' }),
}));

/** Separator branch — internal, mirrors {@link SeparatorNavItemSchema}. */
type SeparatorNavItem = z.infer<typeof SeparatorNavItemSchema>;

/**
 * Recursive union of every navigation item type — the TYPE half of
 * {@link NavigationItemSchema}, and the annotation that breaks its circular
 * inference.
 *
 * Spelled out here rather than derived with `z.infer<typeof NavigationItemSchema>`
 * because that inference is exactly what the recursion cannot compute: the
 * schema needs an annotation, and the `z.ZodType<any>` this used to carry made
 * `NavigationItem` resolve to `any` for every consumer (#4171). `any` is
 * mutually assignable with everything, so a consumer deleting its own
 * `NavigationItem` in favour of this import — what #4115 asks for — silently
 * traded a precise type for one that constrains nothing.
 *
 * Only the recursive `children` knot is tied by hand; each branch still derives
 * from its own schema, so a key added to `ObjectNavItemSchema` lands here too.
 */
export type NavigationItem =
  | (ObjectNavItem & { children?: NavigationItem[] })
  | DashboardNavItem
  | PageNavItem
  | UrlNavItem
  | ReportNavItem
  | ActionNavItem
  | ComponentNavItem
  | DocNavItem
  | SeparatorNavItem
  | GroupNavItem;

/**
 * The INPUT half of {@link NavigationItemSchema} — what an author writes, as
 * opposed to what a parse returns.
 *
 * `z.ZodType` takes TWO type parameters, `<Output, Input>`, and **`Input`
 * defaults to `unknown`**. #4171 fixed the annotation's Output half (it used to
 * be `z.ZodType<any>`, which made the exported `NavigationItem` `any` for every
 * consumer) but left `Input` at that default — so `z.input<typeof AppSchema>`
 * resolved `navigation` to `unknown`, and `unknown` accepts everything. The
 * documented authoring entry point, `defineApp(config: z.input<typeof AppSchema>)`,
 * therefore took `navigation: [{ totally: 'made up' }, 42, 'nonsense']` with a
 * clean compile. That is the same "a type that constrains nothing" failure
 * #4171 describes, surviving on the half nobody re-measured: the fix was
 * verified through `z.infer` and `z.input` was never checked.
 *
 * The two halves genuinely differ, which is why one union cannot serve both:
 * `GroupNavItemSchema.expanded` and `UrlNavItemSchema.target` carry
 * `.default()`, so they are REQUIRED in the output and OPTIONAL here. Reusing
 * {@link NavigationItem} as the input type would demand authors write values
 * the schema exists to supply.
 *
 * Both recursive branches tie their `children` knot inline. The output union
 * ties `object` inline but inherits `group`'s knot from the {@link GroupNavItem}
 * alias — an asymmetry kept only because that alias is public API.
 * `app.nav-type-assertions.ts` pins both unions at compile level.
 */
export type NavigationItemInput =
  | (z.input<typeof ObjectNavItemSchema> & { children?: NavigationItemInput[] })
  | z.input<typeof DashboardNavItemSchema>
  | z.input<typeof PageNavItemSchema>
  | z.input<typeof UrlNavItemSchema>
  | z.input<typeof ReportNavItemSchema>
  | z.input<typeof ActionNavItemSchema>
  | z.input<typeof ComponentNavItemSchema>
  | z.input<typeof DocNavItemSchema>
  | z.input<typeof SeparatorNavItemSchema>
  | (z.input<typeof GroupNavItemSchema> & { children: NavigationItemInput[] });

/**
 * The CEL comprehension macros (and `cel.bind`) whose FIRST argument binds a
 * variable rather than reading one: in `xs.exists(data, data > 1)` the name
 * `data` is the macro's own iteration variable. A predicate that binds `data`
 * this way is not judged at all by {@link celReadsRootData} — the reader
 * would have to track the binding's scope to tell a bound `data` from the
 * root one, and an unsure reader must never refuse.
 */
const CEL_BINDING_MACROS: ReadonlySet<string> = new Set([
  'all', 'exists', 'exists_one', 'existsOne', 'map', 'filter', 'bind',
  'transformList', 'transformMap', 'transformMapEntry', 'sortBy',
]);

type CelToken = { kind: 'ident' | 'operand' | 'punct'; text: string };

/**
 * Lex a CEL source into the three token kinds the root reader needs: an
 * identifier, an operand that is not an identifier (a string, bytes or number
 * literal, a backquoted field name), and one punctuation character. String
 * literals — single, double and triple quoted, with the `r` / `b` prefixes —
 * and `//` comments are consumed whole, so a `data` inside a quoted string or
 * a comment is never read as an identifier.
 */
function lexCel(source: string): CelToken[] {
  const tokens: CelToken[] = [];
  let i = 0;
  const skipString = (start: number, raw: boolean): number => {
    const quote = source[start];
    const triple = source.startsWith(quote.repeat(3), start);
    const close = triple ? quote.repeat(3) : quote;
    let j = start + close.length;
    while (j < source.length) {
      if (!raw && source[j] === '\\') { j += 2; continue; }
      if (source.startsWith(close, j)) return j + close.length;
      if (!triple && source[j] === '\n') return j;
      j += 1;
    }
    return j;
  };
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) { i += 1; continue; }
    if (source.startsWith('//', i)) {
      const eol = source.indexOf('\n', i);
      i = eol === -1 ? source.length : eol;
      continue;
    }
    if (ch === '"' || ch === '\'') {
      i = skipString(i, false);
      tokens.push({ kind: 'operand', text: 'string' });
      continue;
    }
    if (ch === '`') {
      const end = source.indexOf('`', i + 1);
      i = end === -1 ? source.length : end + 1;
      tokens.push({ kind: 'operand', text: 'field' });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(source[i + 1] ?? ''))) {
      const m = /^(0[xX][0-9a-fA-F]+|[0-9]*\.?[0-9]+([eE][+-]?[0-9]+)?)[uU]?/.exec(source.slice(i));
      i += m ? m[0].length : 1;
      tokens.push({ kind: 'operand', text: 'number' });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(i))![0];
      const next = source[i + word.length];
      if (/^(r|b|rb|br)$/i.test(word) && (next === '"' || next === '\'')) {
        i = skipString(i + word.length, /r/i.test(word));
        tokens.push({ kind: 'operand', text: 'string' });
        continue;
      }
      tokens.push({ kind: 'ident', text: word });
      i += word.length;
      continue;
    }
    tokens.push({ kind: 'punct', text: ch });
    i += 1;
  }
  return tokens;
}

/**
 * Does this CEL source read the top-level identifier `data`?
 *
 * A reader of ONE fact, sound in the direction a refusal needs: it answers
 * `true` only for an occurrence that can be nothing but a read of the root
 * `data` — not a member selection (`x.data`), not a call named `data`, not a
 * field or key name written before a `:` in a `{ … }` literal, not text inside
 * a string or a comment — and it answers `false` for the whole predicate when
 * a comprehension macro binds a variable named `data`
 * ({@link CEL_BINDING_MACROS}). A leading-dot absolute name (`.data.total`)
 * is a root read and answers `true`. It is a lexer, not a CEL parser: a
 * syntactically broken predicate is not refused here (the evaluator owns that
 * verdict), it is only asked whether it names the root.
 *
 * Not a runtime dependency on `@objectstack/formula` (Prime Directive #2:
 * `packages/spec` imports no runtime package); the settings manifest's own
 * `visible` grammar check in `system/settings-manifest.zod.ts` is the
 * precedent for a predicate reader living beside the schema that refuses on it.
 */
function celReadsRootData(source: string): boolean {
  const tokens = lexCel(source);
  const isOperandEnd = (t: CelToken | undefined): boolean =>
    !!t && (t.kind !== 'punct' || t.text === ')' || t.text === ']' || t.text === '}');
  let reads = false;
  for (let k = 0; k < tokens.length; k += 1) {
    const t = tokens[k];
    if (t.kind !== 'ident' || t.text !== 'data') continue;
    const prev = tokens[k - 1];
    const next = tokens[k + 1];
    // A macro binding `data` as its iteration variable: `m(data, …)`.
    if (prev?.text === '(' && next?.text === ',' && tokens[k - 2]?.kind === 'ident'
      && CEL_BINDING_MACROS.has(tokens[k - 2].text)) {
      return false;
    }
    if (prev?.text === '.' && isOperandEnd(tokens[k - 2])) continue; // `x.data` — a member selection
    if (next?.text === '(') continue; // `data(…)` — a call, not a variable
    if (next?.text === ':' && (prev?.text === '{' || prev?.text === ',')) continue; // a field / key name
    reads = true;
  }
  return reads;
}

/**
 * An authored bare-string `visible` as the envelope the spec's parse makes of
 * it. It goes through {@link EvaluatedExpressionInputSchema}, the slot's own
 * schema, so the shorthand normalisation is reused and never restated here.
 * `undefined` when that schema refuses the string (a blank one).
 */
function authoredVisibleEnvelope(source: string): unknown {
  const parsed = EvaluatedExpressionInputSchema.safeParse(source);
  return parsed.success ? parsed.data : undefined;
}

/**
 * A navigation entry whose `visible` reads `data` must declare `dataSource` —
 * the narrowing arm of #24332's ruling, question 2 (letter A).
 *
 * `data` is the value an entry's OWN `dataSource` binds; nothing else puts a
 * `data` root in a navigation predicate's scope (the shell's ambient roots are
 * `current_user`, `user`, `ctx.user`, `os.user` and `features`), and a group's
 * binding is not published to its children. So an entry that reads `data`
 * without declaring a source has nothing to read, and before this check it
 * parsed, validated and shipped as an entry the console never shows, with the
 * author told nothing. Refused at the entry's own `visible`, with the fix.
 *
 * Judged on the `{ dialect, source }` envelope; only the `cel` dialect is read
 * (see the input paragraph below for the two spellings). Mounted once, on
 * {@link NavigationItemSchema} itself, so it reaches every navigation door —
 * `app.navigation`, `app.areas[].navigation`, every `children` array at any
 * depth, and a navigation contribution's `items`. The exported per-branch
 * schemas do not chain it, the same posture as
 * {@link objectNavTargetExclusivity}. Its migration record is the ADR-0087 D3
 * semantic entry `nav-item-visible-data-needs-data-source` (protocol 18).
 *
 * EXPORTED, one function per refinement, the same posture as
 * {@link objectNavTargetExclusivity} and the `check*` exports of #16489
 * (`checkPageRegionPlacement`, `checkPageMainRegionWidth`): a hand-written
 * mirror of the navigation item attaches this very function instead of
 * restating the rule from prose, because a restatement is what drifts.
 * Exporting it moves no accept set, and its issue (`custom` at `visible`, the
 * message above) is the same at every door that runs it.
 *
 * It accepts both spellings of `visible`, so it answers the same on an entry
 * as authored and on the entry the spec's parse produced:
 *
 * - the PARSED `{ dialect, source }` envelope, which is all the spec's own door
 *   ever hands it;
 * - the AUTHORED bare string (`'data.total == 1'`), which a mirror whose own
 *   `visible` stays the authored string hands it. It is normalised by
 *   {@link EvaluatedExpressionInputSchema}, the slot's own schema, whose string
 *   arm turns it into `{ dialect: 'cel', source }`. It is the very normaliser
 *   the parse runs, reused rather than restated, so a blank string it refuses
 *   is judged by nothing here either.
 *
 * A boolean or absent `visible` judges nothing. So a mirror attaches this as it
 * is, by identifier. The mount, the export, the barrel identity and both
 * spellings are pinned by
 * `app-nav-visible-data-needs-data-source-export.test.ts`.
 */
export function navItemVisibleDataNeedsDataSource(item: unknown, ctx: z.RefinementCtx): void {
  if (!item || typeof item !== 'object') return;
  const entry = item as { visible?: unknown; dataSource?: unknown };
  if (entry.dataSource !== undefined) return;
  const visible = (typeof entry.visible === 'string'
    ? authoredVisibleEnvelope(entry.visible)
    : entry.visible) as { dialect?: unknown; source?: unknown } | undefined;
  if (!visible || visible.dialect !== 'cel' || typeof visible.source !== 'string') return;
  if (!celReadsRootData(visible.source)) return;
  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    path: ['visible'],
    message:
      'This navigation entry\'s `visible` reads `data`, but the entry declares no `dataSource`, so there is no '
      + '`data` to read: `data` is the value an entry\'s own `dataSource` binds, and a group\'s binding is not '
      + 'published to its children. Declare `dataSource` on this entry (`{ provider: \'api\', read: { url }, '
      + 'path? }`), or drop the `data.*` read and gate on `current_user` or `features` instead.',
  });
}

/**
 * Recursive Union of all navigation item types.
 * Allows constructing an unlimited-depth navigation tree.
 *
 * The trailing cast to `z.ZodType<NavigationItem, NavigationItemInput>` is forced
 * by the member-array widening below: `discriminatedUnion` reports the output of a
 * `ZodObject<ZodRawShape>` member as `Record<string, unknown>`, so the union's
 * inferred output carries no branch shapes at all. That fits the `z.ZodType<any>`
 * this used to be annotated with — and nothing sharper, which is how the exported
 * `NavigationItem` came to be `any` for every consumer (#4171).
 *
 * BOTH type parameters are spelled out. Naming only the first leaves `Input` at
 * its `unknown` default, which silently un-checks every authoring path through
 * this schema — see {@link NavigationItemInput}.
 *
 * What the cast does NOT weaken: every branch of {@link NavigationItem} is
 * `z.infer<typeof XNavItemSchema>`, so a key added to any variant's schema still
 * flows into the exported type with no edit here. What it leaves unchecked is
 * only the MEMBERSHIP of the list — a branch added to the schema and not to the
 * type, or the reverse — which app.test.ts covers at runtime by parsing all nine
 * ("accepts every variant with its full declared payload").
 */
export const NavigationItemSchema: z.ZodType<NavigationItem, NavigationItemInput> = z.lazy(() =>
  // DISCRIMINATED on `type` (#4001 PR B). With `.strict()` members a plain
  // union would answer one unknown key with an `invalid_union` aggregate
  // listing all nine branches' failures; discriminating on `type` first means
  // the author gets a single `unrecognized_keys` issue against the branch they
  // actually wrote, at an exact path (`navigation.0.children.2`), and a
  // mistyped `type` gets "Invalid discriminator value" instead of that wall.
  z.discriminatedUnion('type', [
    ObjectNavItemSchema.extend({
      children: z.array(NavigationItemSchema).optional().describe('Child navigation items (e.g. specific views)').meta({ title: 'Children' }),
    }).strict().superRefine(objectNavTargetExclusivity),
    DashboardNavItemSchema,
    PageNavItemSchema,
    UrlNavItemSchema,
    ReportNavItemSchema,
    ActionNavItemSchema,
    ComponentNavItemSchema,
    DocNavItemSchema,
    SeparatorNavItemSchema,
    GroupNavItemSchema.extend({
      children: z.array(NavigationItemSchema).describe('Child navigation items').meta({ title: 'Children' }),
    }).strict(),
    // The members are lazySchema Proxies and a superRefine-wrapped variant, so
    // the array is widened for the discriminator-typed overload; runtime
    // discrimination works on all of them (asserted in app.test.ts).
  ] as unknown as readonly [z.ZodObject<z.ZodRawShape>, ...z.ZodObject<z.ZodRawShape>[]])
    .superRefine(navItemVisibleDataNeedsDataSource)
    // The same omission in `recordId`: `{data}` with no `dataSource` to select it.
    .superRefine(navItemRecordIdDataNeedsDataSource)
    // `{data}` where nothing fills it: an object entry's `filters`, a page entry's `params`.
    .superRefine(navItemFiltersParamsReadNoData)
    // `componentRef: 'ai:chat'` entries: params judged by `AiChatNavParamsSchema`.
    .superRefine(checkAiChatNavParams) as unknown as z.ZodType<NavigationItem, NavigationItemInput>
);

/**
 * Navigation Contribution (ADR-0029 D7)
 *
 * Lets a package inject navigation items into an app it does **not** own —
 * the UI-layer analog of object `objectExtensions`. A capability plugin
 * contributes its menu entries into a shared admin app (e.g. `setup`) so the
 * app can be a thin "shell + group anchors" while each plugin ships the menu
 * for the objects it owns.
 *
 * The runtime merges all contributions into the owning app's `navigation`
 * tree by **target group id + priority** (lower priority applied first,
 * mirroring object extender ordering). When `group` is omitted the items are
 * appended at the app's top level. A `group` that names a retired id lands in
 * the group listing that id in its `renamedFrom` (#39053), with a
 * `nav_contribution_group_renamed` warning telling the package to name the
 * new id. Naming a group the target app does not
 * declare is not refused either: the items are appended at the app top level
 * anyway and a `nav_contribution_group_missing` diagnostic is emitted — by the
 * runtime at `warn`, and by `os build` and `os validate` at compile time. That
 * second case is the one an author cannot detect from their own source,
 * because the target app belongs to another package. Contributed items keep
 * the normal nav gating fields (`requiresObject` / `requiredPermissions` /
 * `visible`), so an uninstalled capability simply contributes nothing and its
 * slot stays empty.
 *
 * @example
 * {
 *   app: 'setup',
 *   group: 'group_integrations_dev',
 *   priority: 100,
 *   items: [
 *     { id: 'nav_webhooks', type: 'object', label: 'Webhooks', objectName: 'sys_webhook', requiresObject: 'sys_webhook' },
 *   ],
 * }
 */
export const NavigationContributionSchema = lazySchema(() => strictObject(
  {
    surface: 'this navigation contribution',
    aliases: { targetapp: 'app', appname: 'app', targetgroup: 'group', groupid: 'group', order: 'priority', navigation: 'items' },
    history:
      'Until this shape was closed, these were dropped silently — the contribution still parsed, so a ' +
      'package injected its menu into the wrong place, or nowhere.',
  },
  {
  app: SnakeCaseIdentifierSchema.describe('Target app name to contribute navigation into (e.g. "setup")'),
  group: SnakeCaseIdentifierSchema.optional().describe('Target group nav-item id to append into (e.g. "group_integrations_dev"); omit to append at the app top level. A retired id that a group of the target app lists in its `renamedFrom` lands in that group, with a `nav_contribution_group_renamed` warning naming the new id. Naming a group the target app does not declare is not refused: the items are appended at the app top level anyway and a `nav_contribution_group_missing` diagnostic is emitted — by the runtime at `warn`, and by `os build` and `os validate` at compile time.'),
  priority: z.number().int().min(0).default(200).describe('Merge priority within the target group — lower applied first (matches object extender priority)'),
  items: z.array(NavigationItemSchema).describe('Navigation items contributed into the target app/group'),
}).describe('A navigation contribution: a package injecting nav items into an app it does not own (ADR-0029 D7)'));
/**
 * The authoring shape of a contribution (#4195) — `priority` is `.default(200)`
 * and each item is a {@link NavigationItemInput}, so this is what a package
 * declaring its menu entries actually writes. Spelled
 * `NavigationContributionInput` until ADR-0122 phase 2 retired that synonym.
 */
export type NavigationContribution = z.input<typeof NavigationContributionSchema>;
/** Post-parse shape of {@link NavigationContribution} — defaults applied, transforms run (ADR-0122). */
export type NavigationContributionParsed = z.infer<typeof NavigationContributionSchema>;

/**
 * App Branding Configuration
 * Allows configuring the look and feel of the specific app.
 */
export const AppBrandingSchema = lazySchema(() => strictObject(
  {
    surface: "this app's branding block",
    aliases: { primary: 'primaryColor', accent: 'accentColor', color: 'primaryColor', logourl: 'logo', icon: 'favicon', theme: 'primaryColor' },
    history:
      'Until this shape was closed, these were dropped silently — branding still parsed, so a theme the ' +
      'author set never reached the shell.',
  },
  {
  primaryColor: z.string().optional().describe('Primary theme color hex code'),
  accentColor: z.string().optional().describe('Accent color hex code (highlights, active states). Declared to match the objectui ConsoleLayout read of branding.accentColor (inverse-drift fix, liveness audit /).'),
  logo: z.string().optional().describe("Custom logo URL for this app: a 1:1 square app icon, SVG preferred, at least 64 px. It is the app's one logo asset — each surface scales it to the size it needs, and there is no second size or wordmark slot."),
  favicon: z.string().optional().describe('Custom favicon URL for this app'),
}));

/**
 * `app.areas[].order`, retired in 17.0.0 (#4667, ADR-0049).
 *
 * The sibling that works is what made this one read alive: nav-item `order` IS
 * sorted (`NavigationRenderer.tsx:1154`). Area-level order is not — `UnifiedSidebar`
 * and `AppSchemaRenderer` both iterate the `areas` array as authored — so
 * declaration order has always been display order, and an author who set
 * `order` to rearrange areas saw nothing move.
 */
const AREA_ORDER_RETIRED =
  '`areas[].order` was removed in @objectstack/spec 17.0.0 (ADR-0049) — no renderer '
  + 'ever sorted areas; both the sidebar and the schema renderer iterate the array as '
  + 'authored, so declaration order already IS display order. Delete the key and reorder the '
  + '`areas` array itself. NOTE the neighbour that behaves differently: a navigation ITEM\'s '
  + '`order` is genuinely sorted — this removal does not touch it. This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.';

/**
 * `app.areas[].visible` and `app.areas[].requiredPermissions`, retired in
 * 17.0.0 (#4651, ADR-0049).
 *
 * These were not ordinary dead keys. They were **fail-open capability gates**:
 * at the time of the retirement the authoritative server-side filter
 * (`filterAppForUser`, `packages/rest/src/rest-server.ts`) read the app's
 * `requiredPermissions` and then walked ONLY `item.navigation` — it returned
 * early when that tree was absent and never touched `item.areas` at all — while
 * the client rendered every area in the switcher. So an author who wrote
 * `requiredPermissions: ['sales.admin']` on an area got a clean parse, a stored
 * value, and an area visible to everyone.
 *
 * What made them read alive is that the SAME key names are genuinely enforced
 * one level up and one level down: app-level `requiredPermissions` drops the
 * whole app server-side, and a navigation ITEM's `requiredPermissions` /
 * `requiresService` are stripped server-side and re-checked in the shell, whose
 * item-level `visible` is a real CEL gate. Three layers, of which the middle one
 * was theatre — ADR-0078 false compliance, the `capabilities.readOnly` shape
 * (#4583).
 *
 * Enforcing them instead (route A) was considered and deliberately not taken in
 * the 17.0.0 window: it needs semantics decided first (does filtering an area
 * remove its items everywhere? does the server bind `user` for area CEL?), and
 * a retirement PR must not invent an authorization mechanism. Removing a gate
 * that never gated is strictly safer than shipping a major with it in place.
 *
 * SINCE #4722 the paragraph above is history on one point, and the prescription
 * below states the current fact: `filterAppForUser` now runs the same
 * `filterNav` over every `areas[].navigation`, so an ITEM's
 * `requiredPermissions` / `requiresService` is enforced server-side in both
 * trees and a gated entry never ships in the `/meta` body. That closed the
 * shell-only boundary these prescriptions used to warn about; it did NOT revive
 * the area-LEVEL keys, which stay retired. `visible` (CEL) and `requiresObject`
 * remain client-side only at every level — server-side CEL needs a bound `user`
 * context the read layer does not have. Mirrored in `liveness/app.json`
 * (`areas.navigation`) and pinned in `packages/rest/src/rest.test.ts`.
 */
const AREA_VISIBLE_RETIRED =
  '`areas[].visible` was removed in @objectstack/spec 17.0.0 (ADR-0049) — nothing ever '
  + 'evaluated an area-level predicate, so an area "hidden" by one rendered for EVERYONE: a '
  + 'gate that fails open, which is worse than no gate at all. Delete the key and gate the '
  + 'items INSIDE the area — a navigation ITEM\'s `visible` takes the same CEL expression and '
  + 'IS evaluated per item by the shell. For a gate the SERVER enforces, use '
  + '`requiredPermissions` instead: on the app itself, or on the ITEMS of either navigation '
  + 'tree — the app\'s top-level `navigation` AND every `areas[].navigation`, both stripped '
  + 'server-side. The distinction survives at every level: `visible` is CEL '
  + 'evaluated in the browser, so it hides an entry that has already been sent, while '
  + '`requiredPermissions` stops that entry from being served at all. This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.';

const AREA_REQUIRED_PERMISSIONS_RETIRED =
  '`areas[].requiredPermissions` was removed in @objectstack/spec 17.0.0 (ADR-0049) — '
  + 'no layer ever checked it, so a "permission-gated" area was served to, and rendered for, '
  + 'every user: a fail-open access gate, not merely an unread key. Delete it and move the '
  + 'gate to a layer that is actually enforced. `requiredPermissions` on the APP is checked '
  + 'server-side (the app is dropped from /meta entirely for a caller who lacks them), and '
  + '`requiredPermissions` / `requiresService` on a navigation ITEM are stripped server-side '
  + 'in BOTH trees — the app\'s top-level `navigation` AND every `areas[].navigation`, through '
  + 'the same filter — then re-checked in the shell, so an item gated inside an '
  + 'area never reaches the browser either. That enforces the items INSIDE an area; the '
  + 'area-level key is not revived. Still evaluated client-side ONLY, at every level: '
  + '`visible` (CEL) and `requiresObject` — so anything that must never reach the browser '
  + 'goes in `requiredPermissions`, never in `visible`. '
  + 'This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.';

/**
 * Navigation Area Schema
 * 
 * A logical grouping (zone/section) of navigation items, similar to Salesforce "App Areas"
 * or Dynamics 365 "Site Map Areas". Each area represents a business domain (e.g. Sales, Service, Settings)
 * and contains its own independent navigation tree.
 * 
 * Areas allow large applications to partition navigation by business function while
 * keeping a single AppSchema definition. The runtime may render areas as top-level tabs,
 * sidebar sections, or a switchable navigation context.
 *
 * An area is a LAYOUT grouping, not an access boundary: it carries no gate of
 * its own. Gate the items inside it (`visible` / `requiredPermissions` on a
 * navigation item) or gate the app (`requiredPermissions` on the AppSchema) —
 * see AREA_VISIBLE_RETIRED / AREA_REQUIRED_PERMISSIONS_RETIRED above for why
 * the area-level keys were removed in 17.0.0.
 *
 * @example
 * ```ts
 * const salesArea: NavigationArea = {
 *   id: 'area_sales',
 *   label: 'Sales',
 *   icon: 'briefcase',
 *   navigation: [
 *     { id: 'nav_leads', type: 'object', label: 'Leads', objectName: 'lead' },
 *     // gate per ITEM — the layer that is actually enforced
 *     { id: 'nav_forecast', type: 'object', label: 'Forecast', objectName: 'forecast',
 *       requiredPermissions: ['sales.admin'] },
 *   ],
 * };
 * ```
 */
export const NavigationAreaSchema = lazySchema(() => strictObject(
  {
    surface: 'this navigation area',
    // `sort: 'order'` retired with the key it pointed at (#4667); the three
    // gating aliases (`visibleWhen`/`visibleOn`/`permissions`) retired with
    // theirs (#4651). An alias must never rename onto a key that is itself
    // gone — it would answer "unknown key" with a second unknown key — so each
    // moves to `guidance` and carries the prescription instead.
    aliases: { title: 'label', name: 'id', items: 'navigation', children: 'navigation' },
    guidance: {
      order: AREA_ORDER_RETIRED,
      sort: AREA_ORDER_RETIRED,
      visible: AREA_VISIBLE_RETIRED,
      visibleWhen: AREA_VISIBLE_RETIRED,
      visibleOn: AREA_VISIBLE_RETIRED,
      requiredPermissions: AREA_REQUIRED_PERMISSIONS_RETIRED,
      permissions: AREA_REQUIRED_PERMISSIONS_RETIRED,
    },
    history:
      'Until this shape was closed, these were dropped silently — the area still parsed, so its gating or ' +
      'ordering was quietly ignored.',
  },
  {
  /** Unique area identifier */
  id: SnakeCaseIdentifierSchema.describe('Unique area identifier (lowercase snake_case)').meta({ title: 'ID' }),

  /** Display label */
  label: I18nLabelSchema.describe('Area display label').meta({ title: 'Label' }),

  /** Icon name (Lucide) */
  icon: z.string().optional().describe('Area icon name').meta({ title: 'Icon' }),

  // `order` removed in 17.0.0 (#4667) — see AREA_ORDER_RETIRED. Reorder the
  // `areas` array instead; declaration order is display order.

  /** Area description */
  description: I18nLabelSchema.optional().describe('Area description').meta({ title: 'Description' }),

  // `visible` and `requiredPermissions` removed in 17.0.0 (#4651) — see
  // AREA_VISIBLE_RETIRED / AREA_REQUIRED_PERMISSIONS_RETIRED. Both were
  // FAIL-OPEN gates: no layer read them, while the identically named keys on a
  // navigation ITEM and on the APP are enforced. Gate the items inside the area
  // (or the app) instead.

  /** Navigation items within this area */
  navigation: z.array(NavigationItemSchema).describe('Navigation items within this area').meta({ title: 'Navigation' }),
}));

/**
 * App Context Selector Schema
 *
 * Declares a sidebar-level "scope" dropdown (e.g. a Package filter, an
 * Environment switcher, a Locale picker) whose **current value is exposed
 * as a navigation template variable** named after `id`.
 *
 * This is the metadata-driven way to add a control at the top of the
 * navigation that transparently scopes every child navigation item —
 * without wiring the value into each item by hand. The shell:
 *   1. Renders the dropdown (options pulled from `optionsSource.endpoint`).
 *   2. Holds the selected value (persisted per `persist`).
 *   3. Substitutes `{<id>}` into any nav item's `params` / `recordId`
 *      exactly like the built-in `{current_user_id}` / `{current_org_id}`
 *      variables (see `ObjectNavItem.recordId`).
 *
 * @example Package filter for the Studio workbench
 * ```ts
 * contextSelectors: [{
 *   id: 'active_package',
 *   label: 'Package',
 *   icon: 'package',
 *   optionsSource: {
 *     endpoint: '/api/v1/packages',
 *     valueKey: 'manifest.id',
 *     labelKey: 'manifest.name',
 *     // Only offer third-party / custom (project-scoped) packages;
 *     // hide the platform's own system/cloud kernel packages.
 *     filter: [{ key: 'manifest.scope', op: 'nin', value: ['system', 'cloud'] }],
 *   },
 * }]
 * // …then in nav items:
 * { id: 'nav_objects', type: 'component', componentRef: 'metadata:resource',
 *   params: { type: 'object', package: '{active_package}' } }
 * ```
 */
/**
 * Keys retired from {@link AppContextSelectorSchema} in 17.0.0 (#4509, ADR-0049).
 *
 * Both carried schema defaults, so the liveness advisory lint could never warn
 * on them — a default materialises at parse time, making an authored value
 * indistinguishable from one the schema supplied (`_authorWarnSkipped` in
 * `liveness/app.json`). Removal was the only channel that could reach an
 * author, which is why they went out inside the 17.0.0 window.
 *
 * `includeAll` is the more important of the two: it was not merely unread, it
 * was deliberately DISOBEYED, and for a security reason.
 */
const CONTEXT_SELECTOR_RETIRED_KEY_GUIDANCE: Readonly<Record<string, string>> = {
  includeAll:
    '`contextSelectors[].includeAll` was removed in @objectstack/spec 17.0.0 ('
    + 'ADR-0049) — the shell deliberately ignored it. A context selector is a MANDATORY '
    + 'scope: an "All" row would clear the scope on a surface that exists to be scoped, and '
    + "on App Studio's package selector that means listing the platform's own system/cloud "
    + 'kernel metadata to a developer who scoped to their own package. The renderer never '
    + 'offered an All row regardless of this flag, so `includeAll: false` hardened nothing '
    + 'and `includeAll: true` unlocked nothing. Delete the key. To widen what a selector '
    + 'offers, widen `optionsSource.filter` instead. '
    + 'This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.',
  showall:
    '`contextSelectors[].includeAll` (which `showall` aliased) was removed in '
    + '@objectstack/spec 17.0.0 — selectors are mandatory-scope and never render an '
    + '"All" row. Delete the key; widen `optionsSource.filter` to widen the choices.',
  placement:
    '`contextSelectors[].placement` was removed in @objectstack/spec 17.0.0 ('
    + 'ADR-0049) — no renderer ever read it. Selectors always render in the sidebar header '
    + "block, and `'topbar'` placed nothing in the topbar. Delete the key. This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.",
  location:
    '`contextSelectors[].placement` (which `location` aliased) was removed in '
    + '@objectstack/spec 17.0.0 — selectors always render in the sidebar header. '
    + 'Delete the key.',
};

export const AppContextSelectorSchema = lazySchema(() => strictObject(
  {
    surface: 'this app context selector',
    aliases: { name: 'id', title: 'label', source: 'optionsSource', options: 'optionsSource' },
    guidance: CONTEXT_SELECTOR_RETIRED_KEY_GUIDANCE,
    history:
      'Until this shape was closed, these were dropped silently — the selector still parsed, so its scope ' +
      'variable behaved differently than declared.',
  },
  {
  /**
   * Identifier — also the template-variable name the selected value is
   * exposed under. Reference it in nav items as `{<id>}`
   * (e.g. `id: 'active_package'` → `{active_package}`). `data` is refused:
   * `{data}` is the value an entry's own `dataSource` selects. So are
   * `current_user_id` and `current_org_id`, which the session fills.
   */
  id: SnakeCaseIdentifierSchema
    .regex(CONTEXT_SELECTOR_ID_NOT_DATA, { message: CONTEXT_SELECTOR_ID_DATA_RESERVED })
    .regex(CONTEXT_SELECTOR_ID_NOT_SESSION_VARIABLE, { message: CONTEXT_SELECTOR_ID_SESSION_VARIABLE_RESERVED })
    .describe('Selector id; selected value is exposed as the nav template var {<id>}. `data` is refused: {data} is the value a navigation entry\'s own `dataSource` selects. `current_user_id` and `current_org_id` are refused: the session fills them'),

  /** Display label for the dropdown. */
  label: I18nLabelSchema.describe('Dropdown label'),

  /** Icon name (Lucide). */
  icon: z.string().optional().describe('Icon name'),

  /**
   * Where the dropdown options come from. The shell fetches `endpoint`
   * and maps each row to `{ value: row[valueKey], label: row[labelKey] }`.
   * Re-uses existing REST surfaces (e.g. `/api/v1/packages`) so no
   * bespoke option API is required.
   */
  optionsSource: strictObject(
    {
      surface: "this context selector's options source",
      aliases: { url: 'endpoint', path: 'endpoint', value: 'valueKey', label: 'labelKey', filters: 'filter', where: 'filter' },
      history:
        'Until this shape was closed, these were dropped silently — the source still parsed, so the ' +
        'dropdown resolved its options from a different shape than declared.',
    },
    {
    endpoint: z.string().describe('REST endpoint returning the option rows (e.g. /api/v1/packages)'),
    valueKey: z.string().default('id').describe('Row property used as the option value (dotted path allowed, e.g. "manifest.id")'),
    labelKey: z.string().default('name').describe('Row property used as the option label (dotted path allowed, e.g. "manifest.name")'),
    /**
     * Optional predicates applied to each fetched row before it becomes
     * an option. All predicates must pass (logical AND). Keys are dotted
     * paths so nested fields (e.g. `manifest.scope`) can be reached.
     *
     * This keeps shared REST surfaces (e.g. `/api/v1/packages`) generic
     * while letting an individual selector narrow the list. For example,
     * the Studio package scope hides platform/kernel packages so only
     * `project`-scoped (third-party / custom) packages are selectable —
     * the scope dropdown is a developer affordance, not a place to
     * surface the platform's own internal `system`/`cloud` packages:
     *
     * ```ts
     * filter: [{ key: 'manifest.scope', op: 'nin', value: ['system', 'cloud'] }]
     * ```
     */
    filter: z.array(strictObject(
      {
        surface: 'this context-selector option filter',
        aliases: { field: 'key', path: 'key', operator: 'op', values: 'value' },
        history:
          'Until this shape was closed, these were dropped silently — the predicate still parsed, so the ' +
          'option list was not narrowed the way the author declared.',
      },
      {
      key: z.string().describe('Dotted path on each row to compare (e.g. "manifest.scope")'),
      op: z.enum(['eq', 'ne', 'in', 'nin']).default('eq')
        .describe('Comparison operator: eq | ne | in | nin'),
      value: z.union([z.string(), z.array(z.string())])
        .describe('Comparison value (string for eq/ne, string[] for in/nin)'),
    })).optional().describe('Predicates (AND) each option row must satisfy'),
  }).describe('Option data source'),

  // `includeAll` and `placement` were removed in 17.0.0 (#4509) — see
  // CONTEXT_SELECTOR_RETIRED_KEY_GUIDANCE above.

  /**
   * The "nothing concrete is selected" sentinel.
   *
   * NOT an "All option" value — there is no All option (see the `includeAll`
   * prescription above). This is the value the scope variable holds before the
   * user picks a row: the shell auto-selects the first option when this is the
   * current value, and omits the query parameter while the selection equals it.
   * Empty string is almost always right; set it only if a real option value
   * would collide with `''`.
   */
  allValue: z.string().default('')
    .describe('Sentinel value meaning "no concrete selection yet" (empty string is almost always right)'),

  /** How the selection is persisted across navigation. */
  persist: z.enum(['query', 'session', 'none']).default('query')
    .describe('Persist selection via URL query, sessionStorage, or not at all'),
}));

export type AppContextSelector = z.input<typeof AppContextSelectorSchema>;
/** Post-parse shape of {@link AppContextSelector} — defaults applied, transforms run (ADR-0122). */
export type AppContextSelectorParsed = z.infer<typeof AppContextSelectorSchema>;

/**
 * One entry of an app's per-audience landing list, {@link AppSchema}`.landing`
 * (#28022, ruling record 6545223246, letter A).
 *
 * An app shared by several audiences opens on ONE page for all of them: its
 * first navigation item by `order`. Moving Sales above Service to suit the
 * sales team moves service staff's landing to Leads. `landing` lets the app
 * say, per audience, which of its own navigation entries it opens on: the
 * console asks the entries in order and opens the first whose `visible`
 * holds for the reader.
 *
 * ## Why an id into `navigation`, and why it cannot dangle
 *
 * The retired `homePageId` (see `HOME_PAGE_ID_RETIRED` below) was condemned
 * for its SHAPE: an id cross-reference into `navigation` with no referential
 * integrity, which a renderer resolved by falling back to the first item when
 * the id dangled — one fact with two sources, the wrong one failing quietly.
 * `item` is an id into the same tree, and the difference is the refusal:
 * {@link checkAppLandingItems} runs on every app parse, so an `item` that
 * names no entry of this app's own `navigation` or `areas[].navigation`, or
 * names an entry the landing redirect cannot open (a `group`, a `separator`
 * or an `action`, which open nothing, or a `url`, whose address is opened as
 * written rather than as a route of this app), is refused at its own path
 * before the app is stored. The landing is a
 * sidebar entry, so the sidebar highlights what the reader landed on; carrying
 * the target inline instead would have made a second copy of a navigation
 * target that the sidebar knows nothing about.
 *
 * ## Why `visible` is required
 *
 * The key exists for "each audience its own landing". An entry with no
 * predicate would land EVERY reader there, which is `homePageId` again under
 * a new name; "open somewhere other than the first item for everyone" is
 * still `navigation` order. A catch-all is unnecessary: when no entry
 * matches, the reader lands where the app lands today.
 */
export const AppLandingEntrySchema = lazySchema(() => strictObject(
  {
    surface: 'this landing entry',
    aliases: {
      navigationid: 'item',
      navitem: 'item',
      itemid: 'item',
      target: 'item',
      page: 'item',
      visiblewhen: 'visible',
      visibleon: 'visible',
      when: 'visible',
      condition: 'visible',
    },
    history:
      'A new key: there is no earlier shape whose keys were dropped silently. Strict from its first release so a '
      + 'mis-spelled entry is refused, not shipped as an entry that lands nobody.',
  },
  {
  /**
   * The navigation entry this audience lands on, by its `id`. Must name an
   * entry of this app's own `navigation` tree or of one of its
   * `areas[].navigation` trees (any depth); an item a package contributes
   * through `navigationContributions` is not part of the app being parsed
   * and cannot be named here.
   */
  item: SnakeCaseIdentifierSchema
    .describe("Id of the app's own navigation entry this audience lands on (any depth of `navigation` or `areas[].navigation`). Refused at parse when no such entry exists, when it is a `group`, `separator` or `action` entry, which open nothing, or when it is a `url` entry, whose address (an in-app path included) is opened as written rather than as a route of this app.")
    .meta({ title: 'Navigation item' }),

  /**
   * Who lands on `item` (CEL), the same predicate dialect and the same reader
   * roots as a navigation entry's own `visible`. Required: see the schema's
   * docblock.
   */
  visible: EvaluatedExpressionInputSchema
    .describe("Audience predicate (CEL), the dialect of a navigation entry's `visible`, e.g. P`'service_agent' in current_user.positions`. Required. It reads the signed-in reader (`current_user`, `features`); there is no `data` here, and a `visible` that reads `data` is refused at parse.")
    .meta({ title: 'Visible' }),
}));

export type AppLandingEntry = z.input<typeof AppLandingEntrySchema>;
/** Post-parse shape of {@link AppLandingEntry} — defaults applied, transforms run (ADR-0122). */
export type AppLandingEntryParsed = z.infer<typeof AppLandingEntrySchema>;

/**
 * Navigation entry types a landing may not name. A `group`, a `separator` and
 * an `action` open no page at all. A `url` entry opens its address as written
 * (an external URL, a `mailto:` address, or an in-app path rooted at `/` that
 * may lie in another app or outside the console), never as a route of this
 * app; the app-root landing is a redirect to a route of this app, and the
 * console derives no such route from a `url` entry, so a `url` landing would
 * land nobody (#28450).
 */
const LANDING_TARGET_REFUSED_TYPES: ReadonlySet<string> = new Set(['group', 'separator', 'action', 'url']);

/** Every navigation entry of one tree, at any depth, by `id`, first declaration wins. */
function collectNavEntriesById(items: unknown, into: Map<string, string>): void {
  if (!Array.isArray(items)) return;
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as { id?: unknown; type?: unknown; children?: unknown };
    if (typeof entry.id === 'string' && !into.has(entry.id)) {
      into.set(entry.id, typeof entry.type === 'string' ? entry.type : '');
    }
    collectNavEntriesById(entry.children, into);
  }
}

/**
 * The referential half of {@link AppSchema}`.landing`: every entry's `item`
 * names a navigation entry of THIS app that opens something, and no entry's
 * `visible` reads `data` (#28022).
 *
 * This is the refusal the `homePageId` tombstone asked of any future landing
 * key: a dangling target is refused at its own path
 * (`landing.N.item`), with the ids that do exist, instead of resolving to the
 * first navigation item without a word. It reads the app's own `navigation`
 * and every `areas[].navigation`, at any depth through `children`.
 *
 * A landing entry has no `dataSource`, so nothing binds `data` in its
 * predicate; the same lexer that refuses a navigation entry's unbound `data`
 * read ({@link navItemVisibleDataNeedsDataSource}) refuses it here.
 *
 * Mounted once, on {@link AppSchema}. EXPORTED for the same reason as
 * {@link navItemVisibleDataNeedsDataSource}: a hand-written mirror of the app
 * attaches this function rather than restating the rule. It accepts the
 * authored bare-string `visible` as well as the parsed envelope.
 */
export function checkAppLandingItems(app: unknown, ctx: z.RefinementCtx): void {
  if (!app || typeof app !== 'object') return;
  const { landing, navigation, areas } = app as { landing?: unknown; navigation?: unknown; areas?: unknown };
  if (!Array.isArray(landing) || landing.length === 0) return;
  const entries = new Map<string, string>();
  collectNavEntriesById(navigation, entries);
  if (Array.isArray(areas)) {
    for (const area of areas) {
      if (area && typeof area === 'object') collectNavEntriesById((area as { navigation?: unknown }).navigation, entries);
    }
  }
  const openable = [...entries].filter(([, type]) => !LANDING_TARGET_REFUSED_TYPES.has(type)).map(([id]) => `\`${id}\``);
  landing.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object') return;
    const entry = raw as { item?: unknown; visible?: unknown };
    if (typeof entry.item === 'string') {
      const type = entries.get(entry.item);
      if (type === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['landing', index, 'item'],
          message:
            `\`landing[${index}].item\` names \`${entry.item}\`, but this app declares no navigation entry with that id `
            + '(its own `navigation` and `areas[].navigation`, at any depth). A landing must be an entry of this app: '
            + (openable.length > 0
              ? `name one of ${openable.join(', ')}, or add the entry to \`navigation\` first.`
              : 'add the entry to `navigation` first.'),
        });
      } else if (LANDING_TARGET_REFUSED_TYPES.has(type)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['landing', index, 'item'],
          message:
            (type === 'url'
              ? `\`landing[${index}].item\` names \`${entry.item}\`, a \`url\` navigation entry, whose address is opened as `
                + 'written rather than as a route of this app (an in-app path included), so the landing redirect has no route '
                + 'to open. Name an entry that opens something inside the app (an object, page, dashboard, report, component '
                + 'or doc entry).'
              : `\`landing[${index}].item\` names \`${entry.item}\`, a \`${type}\` navigation entry, which opens no page, `
                + 'so a reader could not land on it. Name an entry that opens something inside the app (an object, page, dashboard, '
                + 'report, component or doc entry), e.g. one of the entries inside that group.'),
        });
      }
    }
    const visible = (typeof entry.visible === 'string'
      ? authoredVisibleEnvelope(entry.visible)
      : entry.visible) as { dialect?: unknown; source?: unknown } | undefined;
    if (visible && visible.dialect === 'cel' && typeof visible.source === 'string' && celReadsRootData(visible.source)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['landing', index, 'visible'],
        message:
          `\`landing[${index}].visible\` reads \`data\`, but a landing entry binds no \`data\`: it has no \`dataSource\`, `
          + 'and its predicate is asked of the signed-in reader alone. Gate on `current_user` or `features` instead.',
      });
    }
  });
}

/**
 * Schema for Applications (Apps).
 * A logical container for business functionality (e.g., "Sales CRM", "HR Portal").
 * 
 * **NAMING CONVENTION:**
 * App names are used in URLs and routing and must be lowercase snake_case.
 * Prefix with 'app_' is recommended for clarity.
 * 
 * @example Good app names
 * - 'app_crm'
 * - 'app_finance'
 * - 'app_portal'
 * - 'sales_app'
 * 
 * @example Bad app names (will be rejected)
 * - 'CRM' (uppercase)
 * - 'FinanceApp' (mixed case)
 * - 'Sales App' (spaces)
 */
/**
 * App Configuration Schema
 * Defines a business application container, including its navigation, branding, and permissions.
 * 
 * The App is the top-level navigation shell. The `navigation[]` field holds the complete
 * sidebar tree with unlimited nesting depth via `type: 'group'` items. Pages are referenced
 * by name via `type: 'page'` items and defined independently.
 * 
 * @example CRM App with nested navigation tree
 * {
 *   name: "crm",
 *   label: "Sales CRM",
 *   icon: "briefcase",
 *   navigation: [
 *     { type: "group", id: "grp_sales", label: "Sales Cloud", expanded: true, children: [
 *       { type: "page", id: "nav_pipeline", label: "Pipeline", pageName: "page_pipeline" },
 *       { type: "page", id: "nav_accounts", label: "Accounts", pageName: "page_accounts" },
 *     ]},
 *     { type: "page", id: "nav_settings", label: "Settings", pageName: "admin_settings" },
 *   ]
 * }
 */
/**
 * `app.homePageId`, retired in 17.0.0 (#4667, ADR-0049) — **premise corrected in
 * #4709**, retirement itself upheld.
 *
 * #4667 retired the key saying "no shell ever read it". That was FALSE, and this
 * repo's own record already said so: the 2026-06 AppSchema liveness audit
 * (`docs/audits/2026-06-appschema-property-liveness.md`) listed `homePageId` on
 * the LIVE side, because objectui's console read it —
 * `resolveLandingRoute()`, `packages/app-shell/src/console/AppContent.tsx`
 * (objectui @785b8a5d) — and it was the only thing deciding where an app opened.
 * A tombstone is what the next reader reasons from, so a false reason in one is
 * not cosmetic: #4709 was opened by someone who believed this sentence and only
 * then checked the renderer.
 *
 * What actually condemns the key is its SHAPE, not disuse. It encoded the
 * landing page as an ID cross-reference into `navigation` with no referential
 * integrity — a dangling id fell back to the first item *silently* (that is
 * literally what `resolveLandingRoute` did) — so one fact had two sources and
 * the wrong one failed quietly. If "land somewhere other than first" is ever
 * wanted again, it belongs on the navigation item itself (a
 * `navigation[].landing`-shaped marker: single source, cannot dangle), designed
 * enforce-first — renderer and tests before schema. Until then an app's landing
 * page IS its first navigation item in `order`, and the ROOT landing follows
 * `isDefault` routing (objectui's `RootLandingRedirect`, which was always
 * correct here). Retiring the key left a dead `if (homePageId)` branch in
 * objectui, tracked for removal in objectstack-ai/objectui#3264.
 *
 * Landing per AUDIENCE came back as `app.landing` (#28022, ruling record
 * 6545223246, letter A), and it answers both objections above. It cannot
 * dangle: {@link checkAppLandingItems} refuses, at parse, an `item` that
 * names no entry of the app's own navigation, so the id is checked rather
 * than trusted. And it is not a second "where everyone lands": every entry
 * carries a required audience predicate, so "everyone" is still the first
 * navigation item. The maintainer ruled it spec-first rather than
 * enforce-first; the console's landing redirect followed (#28450), and the
 * liveness ledger carries it `live`.
 */
const HOME_PAGE_ID_RETIRED =
  '`app.homePageId` was removed in @objectstack/spec 17.0.0 (ADR-0049). '
  + 'objectui\'s console did read it before v17 (`resolveLandingRoute`), so this key had a '
  + 'consumer — it was retired because the capability is better expressed on the navigation '
  + 'item itself than as an ID cross-reference that silently falls back when it dangles. An '
  + 'app\'s landing page IS its first navigation item (by `order`), and the root landing '
  + 'follows `isDefault` routing. Delete the key; to change where an app opens, '
  + 'reorder `navigation` so the intended entry is first, and set `isDefault` on the app that '
  + 'should own the root landing. To open a different entry for each audience, declare '
  + '`landing: [{ item, visible }]`, whose `item` must name an entry of the app\'s own navigation. '
  + 'This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.';

/**
 * The prescription for every author-shaped spelling of the ADR-0045 publish
 * gate (#4829).
 *
 * The gate's key is `_unpublished`, and the `_` prefix is load-bearing: it
 * marks the channel tooling stamps onto artifacts (ADR-0010's `_lock` /
 * `_provenance` envelope, and the prefix `lintAuthoredRecordKeys` skips), so
 * "the machine writes this" is legible from the key alone. That property is
 * only worth having if the near-miss spellings do not route an author onto it,
 * which is why this text tells them to stop rather than to rename.
 *
 * `published` and `draft` are here for the same reason as `unpublished`: an
 * author reaching for publish state on an app reaches for one of the three, and
 * the honest answer to all three is that publish state is not authored — it is
 * the outcome of `POST /packages/:id/publish-drafts`.
 */
const UNPUBLISHED_IS_MACHINE_MANAGED =
  'Publish state is not authorable on an app. The ADR-0045 publish gate is the machine-managed '
  + '`_unpublished` key: the AI materialization path sets it, and `POST /packages/:id/publish-drafts` '
  + '(the "Publish" button) clears it. Delete this key. If you wanted to keep the app out of the App '
  + 'Switcher — the personal-settings case, e.g. Account — that is `hidden: true`, which is navigation '
  + 'presentation ONLY and never affects access.';

export const AppSchema = lazySchema(() => strictObject(
  {
    surface: 'this app',
    aliases: {
      title: 'label',
      nav: 'navigation',
      menu: 'navigation',
      menus: 'navigation',
      items: 'navigation',
      sidebar: 'navigation',
      tabs: 'navigation',
      sections: 'areas',
      groups: 'areas',
      permissions: 'requiredPermissions',
      // `home` / `homepage` / `landingpage` aliased `homePageId`, retired in
      // 17.0.0 (#4667). They fall through to the tombstone's own prescription
      // rather than renaming onto a key that no longer exists.
      agent: 'defaultAgent',
      logo: 'branding',
      theme: 'branding',
      enabled: 'active',
      default: 'isDefault',
      selectors: 'contextSelectors',
      landings: 'landing',
      landingpages: 'landing',
    },
    guidance: {
      pages:
        '`pages` is not an App field — a page is its own metadata record; reference it from ' +
        "navigation with `{ type: 'page', pageName: '<name>' }`.",
      views:
        '`views` is not an App field — views belong to their object (`listViews`); reference ' +
        "one from navigation with `{ type: 'object', objectName, viewName }`.",
      flows:
        '`flows` is not an App field — flows are top-level stack metadata ' +
        '(`defineStack({ flows })`), not app-scoped.',
      // The three retired `homePageId` aliases. `retiredKey` already answers the
      // canonical spelling; these cover the spellings that used to route to it.
      home: HOME_PAGE_ID_RETIRED,
      homepage: HOME_PAGE_ID_RETIRED,
      landingpage: HOME_PAGE_ID_RETIRED,
      // #4829 — the publish gate is `_unpublished`, and it is MACHINE-managed.
      // An explicit entry rather than the edit-distance suggester, which would
      // answer this spelling with a bare "did you mean `_unpublished`?" and so
      // teach the one thing the key exists to prevent: an author writing it.
      unpublished: UNPUBLISHED_IS_MACHINE_MANAGED,
      published: UNPUBLISHED_IS_MACHINE_MANAGED,
      draft: UNPUBLISHED_IS_MACHINE_MANAGED,
    },
    history:
      'Until this shape was closed, these were dropped silently — the app still parsed, so navigation or ' +
      'gating the author declared never reached the shell.',
  },
  {
  /** Machine name (id) */
  name: SnakeCaseIdentifierSchema.describe('App unique machine name (lowercase snake_case)'),
  
  /** Display label */
  label: I18nLabelSchema.describe('App display label'),

  /** Description */
  description: I18nLabelSchema.optional().describe('App description'),
  
  /** Icon name (Lucide) */
  icon: z.string().optional().describe('App icon used in the App Launcher'),
  
  /** Branding/Theming Configuration */
  branding: AppBrandingSchema.optional().describe('App-specific branding'),
  
  /** Application status */
  active: z.boolean().optional().default(true).describe('Whether the app is enabled'),

  /** Is this the default app for new users? */
  isDefault: z.boolean().optional().default(false).describe('Is default app'),

  /**
   * Hide this app from the top-level App Switcher.
   *
   * Hidden apps stay fully routable and permission-checked — they just
   * don't appear in the apps dropdown. The shell is expected to surface
   * them through the avatar / user dropdown instead, so this is the
   * right knob for personal-settings-style apps ("Account") that would
   * feel out of place next to business apps (CRM, HR, Setup).
   *
   * Mirrors GitHub Settings / Google account chip / Salesforce
   * "Personal Settings" — visible to every user, but reached from the
   * avatar rather than the app launcher.
   *
   * ⛔ **NOT an access gate, and never was one on this surface.** Between
   * ADR-0045 (2026-06-12) and its 2026-08 revision the REST metadata gate
   * (`filterAppForUser`, `packages/rest/src/rest-server.ts`) read THIS key as
   * "unpublished ⇒ externally unobservable", which is a second, contradictory
   * contract on one boolean. The measured cost (#4829): the platform's own
   * `account` app is authored `hidden: true` for exactly the reason this
   * docblock gives, so every user without `studio.access`/`setup.access` had it
   * erased from `GET /meta/app` — password, avatar, sessions and inbox all
   * unreachable, while any admin saw a healthy system. Presentation and
   * lifecycle are orthogonal; the publish gate now rides its own machine-managed
   * key, `_unpublished` (declared directly below). Authoring `hidden: true` affects
   * navigation and nothing else.
   */
  hidden: z.boolean().optional()
    .describe('Hide from the App Switcher; the shell surfaces hidden apps via the avatar menu instead (navigation only — never an access gate)'),

  /**
   * ADR-0045 §3 — the **publish gate**. `true` means the app is *unpublished*:
   * externally unobservable, not merely unlisted. `filterAppForUser` drops it
   * from every metadata response except a builder's (`studio.access` /
   * `setup.access`, for direct-URL preview); ADR-0045's discovery, direct-API
   * and outbound-side-effect gates hang off the same bit.
   *
   * **Machine-managed — do not author it.** It is written by the AI additive
   * materialization path (which lands a real, invisible app) and cleared by
   * `POST /packages/:id/publish-drafts` (the visibility flip that IS "Publish").
   * The `_` prefix is this repo's marker for the channel tooling stamps onto
   * artifacts rather than an author writing it — the same channel as ADR-0010's
   * `_lock` / `_provenance` / `_packageId` envelope, and the prefix
   * `lintAuthoredRecordKeys` already exempts from the unknown-authoring-key
   * report for that reason.
   *
   * Why a dedicated key and not `hidden` (#4829, maintainer ruling 2026-08-04):
   * `hidden: true` is a spelling an author — very often an AI (ADR-0033) —
   * reaches for naturally on a personal-settings app, and under the old regime
   * that spelling silently 404'd the app for every non-builder. Nobody reaches
   * for `_unpublished` by accident, so the failure mode this key can produce is
   * bounded to the machine that owns it.
   *
   * It is declared here (rather than omitted) because the write path validates
   * against this very schema — `saveMetaItem` answers 422 on an off-spec body,
   * and `Registry.validate('app', …)` runs `AppSchema.parse` — so the flip and
   * the ADR-0087 conversion of stored rows both need the key to be legal.
   */
  _unpublished: z.boolean().optional()
    .describe('Machine-managed publish gate (ADR-0045 §3) — true = unpublished, externally unobservable. Written by AI materialization, cleared by publish-drafts. Never authored.'),

  /**
   * Full Navigation Tree — supports unlimited nesting depth.
   * Pages are referenced by name via `type: 'page'` items.
   * Groups can contain other groups for arbitrary sidebar depth.
   * 
   * For simple apps, use `navigation` directly.
   * For enterprise apps with multiple business domains, use `areas` instead.
   */
  navigation: z.array(NavigationItemSchema).optional()
    .describe('Full navigation tree for the app sidebar'),

  /**
   * Navigation Areas — partitions navigation by business domain.
   * Each area defines an independent navigation tree (e.g. Sales, Service, Settings).
   * When areas are defined, they take precedence over the top-level `navigation` array.
   * 
   * @example
   * ```ts
   * areas: [
   *   { id: 'area_sales', label: 'Sales', icon: 'briefcase', order: 1, navigation: [...] },
   *   { id: 'area_service', label: 'Service', icon: 'headset', order: 2, navigation: [...] },
   * ]
   * ```
   */
  areas: z.array(NavigationAreaSchema).optional()
    .describe('Navigation areas for partitioning navigation by business domain'),

  /**
   * App-level context selectors — sidebar/topbar "scope" dropdowns whose
   * selected value is injected into navigation items as a template
   * variable (`{<id>}`). Use to add a Package / Environment / Locale
   * filter that transparently scopes every child nav item. See
   * {@link AppContextSelectorSchema}.
   */
  contextSelectors: z.array(AppContextSelectorSchema).optional()
    .describe('App-level scope dropdowns whose value is injected into nav items as {<id>} template vars'),

  /**
   * Per-audience landing (#28022, ruling record 6545223246, letter A): which
   * of this app's own navigation entries a reader opens on, by audience. The
   * console asks the entries in order and opens the first whose `visible`
   * holds for the reader and whose `item` the reader can see (an entry the
   * reader's own navigation gates hide is passed over). When none matches, or
   * the key is absent, the app opens where it always has: its first
   * navigation item by `order`. Every `item` must name an entry of this app,
   * refused at parse otherwise ({@link checkAppLandingItems}).
   *
   * The console's app-root landing reads it (#28450): each `visible` is asked
   * with the evaluator a navigation entry's `visible` is asked with, over the
   * same reader roots (`current_user` and `features`; no `data`). A predicate
   * that faults, a root outside those included, passes its entry over, and the
   * next entry is asked. A `doc` entry is a landing like any other: it opens
   * the in-app docs portal, and which docs a reader may open is the server's
   * audience gate on the doc (objectstack#19790), not the landing's.
   *
   * @example Sales staff open on Leads, service staff on the service console
   * ```ts
   * landing: [
   *   { item: 'nav_service_console', visible: "'service_agent' in current_user.positions" },
   *   { item: 'nav_leads', visible: "'sales_rep' in current_user.positions" },
   * ]
   * ```
   */
  landing: z.array(AppLandingEntrySchema).min(1).optional()
    .describe('Per-audience landing: the first entry whose `visible` (CEL) holds for the reader names the navigation entry (`item`, an `id` of this app\'s own `navigation` or `areas[].navigation`) the app opens on; an entry whose `item` the reader\'s own navigation gates hide, or whose `visible` faults, is passed over. An `item` that names no entry of this app, or a `group` / `separator` / `action` / `url` entry, is refused at parse. No match, or no key: the app opens on its first navigation item by `order`, as before.'),

  /** 
   * Access Control
   * List of permissions required to access this app.
   * Modern replacement for role/profile based assignment.
   * Example: ["app.access.crm"]
   */
  requiredPermissions: z.array(z.string()).optional().describe('Permissions required to access this app'),
  
  /**
   * Default agent for this app's ambient chat surface.
   *
   * The console's agent surfaces read this key; no server route does. The
   * chat dock hands the active app's `defaultAgent` to the console's one
   * surface→agent resolver (objectui `surfaceAgent.ts`, called from
   * `ChatDock.tsx`), which honours it only when it names `ask` or `build`
   * (legacy aliases included) and otherwise falls back to the surface
   * default. The agent it resolves is then called by name on the agent route,
   * `POST /api/v1/ai/agents/:agentName/chat` — the one chat door, where the
   * `:agentName` path segment, not this key, selects the agent.
   *
   * The bare `POST /api/v1/ai/chat` route resolves no agent at all, so this
   * key does not scope it either. Do not read this key as a guarantee over
   * any endpoint.
   *
   * ADR-0063 §1/§2 — this is a SURFACE-BINDING knob, not a custom-agent
   * slot: the resolvable values are the two platform agents (`ask` for a
   * data surface — the default everywhere, so most apps never set this —
   * and `build` for an authoring surface such as Studio). Tenant/app-package
   * custom agents were withdrawn (ADR-0040 §3 reversed); a name that is not
   * a platform agent will not resolve at chat time. To give an app deeper
   * AI capability, author skills — they attach to the platform agents by
   * surface affinity.
   *
   * @example
   * ```ts
   * // An authoring surface pins the build agent; data apps just omit this.
   * defineApp({ name: 'studio', defaultAgent: 'build', ... })
   * ```
   */
  defaultAgent: SnakeCaseIdentifierSchema.optional()
    .describe("Platform agent bound to this app's ambient chat ('ask' is the implicit default; 'build' for authoring surfaces) — ADR-0063 §1"),

  /**
   * ADR-0010 §3.7 — Package-level protection envelope. Package
   * authors declare lock policy here, in a code package's source;
   * the loader translates it into the private `_lock` envelope at
   * registration time and strips this block. The metadata API's
   * save door does not translate it and refuses it (`400
   * VALIDATION_ERROR`), so that door never stores it. See
   * `shared/protection.zod.ts`.
   */
  protection: ProtectionSchema.optional().describe(
    'Package author protection block — lock policy for this app.',
  ),

  // ADR-0010 — runtime protection envelope (internal — set by loader).
  ...MetadataProtectionFields,
  // ADR-0146 D2 — the override declaration (authored; travels with the item).
  ...OverrideDeclarationFields,
}).superRefine(checkAppLandingItems).superRefine(checkAppSingleAiChatEntry).superRefine(checkAppNavGroupRenamedFrom));

/**
 * App Factory Helper
 */
export const App = {
  create: (config: z.input<typeof AppSchema>): App => AppSchema.parse(config),
} as const;

/**
 * Type-safe factory for creating application definitions.
 *
 * Validates the config at creation time using Zod `.parse()`.
 *
 * @example CRM App with nested navigation tree
 * ```ts
 * const crmApp = defineApp({
 *   name: 'crm',
 *   label: 'Sales CRM',
 *   navigation: [
 *     { id: 'grp_sales', type: 'group', label: 'Sales Cloud', expanded: true, children: [
 *       { id: 'nav_pipeline', type: 'page', label: 'Pipeline', pageName: 'page_pipeline' },
 *       { id: 'nav_accounts', type: 'page', label: 'Accounts', pageName: 'page_accounts' },
 *     ]},
 *     { id: 'nav_settings', type: 'page', label: 'Settings', pageName: 'admin_settings' },
 *   ],
 * });
 * ```
 */
export function defineApp(config: z.input<typeof AppSchema>): AppParsed {
  return AppSchema.parse(config);
}

// Main Types
export type App = z.input<typeof AppSchema>;
/** Post-parse shape of {@link App} — defaults applied, transforms run (ADR-0122). */
export type AppParsed = z.infer<typeof AppSchema>;
export type AppBranding = z.input<typeof AppBrandingSchema>;
// `NavigationItem` is declared next to NavigationItemSchema — it IS that
// schema's annotation, so it cannot be inferred back out of it (#4171).
export type NavigationArea = z.input<typeof NavigationAreaSchema>;
/** Post-parse shape of {@link NavigationArea} — defaults applied, transforms run (ADR-0122). */
export type NavigationAreaParsed = z.infer<typeof NavigationAreaSchema>;

// Discriminated Item Types (Helper exports)
export type ObjectNavItem = z.input<typeof ObjectNavItemSchema>;
/** Post-parse shape of {@link ObjectNavItem} — defaults applied, transforms run (ADR-0122). */
export type ObjectNavItemParsed = z.infer<typeof ObjectNavItemSchema>;
export type DashboardNavItem = z.input<typeof DashboardNavItemSchema>;
/** Post-parse shape of {@link DashboardNavItem} — defaults applied, transforms run (ADR-0122). */
export type DashboardNavItemParsed = z.infer<typeof DashboardNavItemSchema>;
export type PageNavItem = z.input<typeof PageNavItemSchema>;
/** Post-parse shape of {@link PageNavItem} — defaults applied, transforms run (ADR-0122). */
export type PageNavItemParsed = z.infer<typeof PageNavItemSchema>;
export type UrlNavItem = z.input<typeof UrlNavItemSchema>;
/** Post-parse shape of {@link UrlNavItem} — defaults applied, transforms run (ADR-0122). */
export type UrlNavItemParsed = z.infer<typeof UrlNavItemSchema>;
export type ReportNavItem = z.input<typeof ReportNavItemSchema>;
/** Post-parse shape of {@link ReportNavItem} — defaults applied, transforms run (ADR-0122). */
export type ReportNavItemParsed = z.infer<typeof ReportNavItemSchema>;
export type ActionNavItem = z.input<typeof ActionNavItemSchema>;
/** Post-parse shape of {@link ActionNavItem} — defaults applied, transforms run (ADR-0122). */
export type ActionNavItemParsed = z.infer<typeof ActionNavItemSchema>;
export type ComponentNavItem = z.input<typeof ComponentNavItemSchema>;
/** Post-parse shape of {@link ComponentNavItem} — defaults applied, transforms run (ADR-0122). */
export type ComponentNavItemParsed = z.infer<typeof ComponentNavItemSchema>;
export type DocNavItem = z.input<typeof DocNavItemSchema>;
/** Post-parse shape of {@link DocNavItem} (ADR-0122). */
export type DocNavItemParsed = z.infer<typeof DocNavItemSchema>;
export type GroupNavItem = z.infer<typeof GroupNavItemSchema> & { children: NavigationItem[] };
