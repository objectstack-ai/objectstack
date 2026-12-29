/**
 * @object-ui/i18n - Locale index — the explicit ALL-PACKS door.
 *
 * ⛔ This module is NOT reachable from the package entry any more
 * (objectui#7479). Importing it pulls every catalogue this package ships —
 * ~1.8 MB raw / ~450 KB gzipped — which is exactly the eager payload that card
 * removed from the console. The entry exposes `en` plus
 * `loadBuiltInLocale()` instead; see `./registry.js`.
 *
 * What it is still for, and the only two things it is for:
 *
 *   - the parity / drift suites, which must compare every pack at once and
 *     run in Node, where a megabyte of translations costs nobody anything;
 *   - an app that deliberately wants every catalogue resident, which reaches it
 *     through the published `@object-ui/i18n/locales` subpath — a specifier
 *     that says what it costs.
 *
 * ⚠️ Anything on a page-load path belongs on `./registry.js`, not here.
 *
 * ## Each catalogue here is COMPLETE: the pack plus its lazy namespaces
 *
 * Some of a language's strings are not in its pack: the `marketplace.*` group
 * is a lazy namespace (`../namespaces/marketplace/`), fetched when a
 * marketplace page mounts, and `console.developer.*` / `connectAgent.*` are
 * another (`../namespaces/developer/`), and `timesheet.*` a third
 * (`../namespaces/timesheet/`), and the organization management pages' part of
 * `organization.*` a fourth (`../namespaces/organization/`), and
 * `calendarSubscription.*` a fifth (`../namespaces/calendar-subscription/`), and
 * `grid.import.*` a sixth (`../namespaces/grid-import/`), and the groups that
 * single settings pages read (`linkedAccounts.*`, `slackSetup.*` and others) a
 * seventh (`../namespaces/settings-pages/`), and
 * `setupAccess.*` (Setup's access pages) an eighth
 * (`../namespaces/setup-access/`), `chartNotes.*` (what a chart says when it
 * cannot draw all it was given) a ninth (`../namespaces/chart-notes/`),
 * `chatWords.*`, `appPages.*`, `embeddableForm.*`, `attachmentVersions.*` and
 * `recordReadBasis.*` (the assistant, the app pages, the embeddable form, the
 * attachments panel's version dialogs and the record page's line for a pending
 * approver) a tenth (`../namespaces/block-words/`), and
 * `grid.range.*` (what a pasted or cleared range says) an eleventh
 * (`../namespaces/grid-range/`), and `list.newField.*` (creating a field on a
 * list) a twelfth (`../namespaces/list-fields/`), so the
 * console's eager `en` pack does not carry them.
 * This door's two purposes both want every string, so each language it hands
 * out is its pack deep-merged with its catalogue from every such namespace:
 * the parity / drift suites keep walking the moved keys, and an app that makes
 * every catalogue resident gets the namespaces' text resident too. A key in
 * both places is refused at module evaluation — the gates refuse it as well.
 *
 * ⚠️ So `en` here is not the same object as the package entry's `en`, which is
 * the RESIDENT pack alone (what an instance holds before any namespace has
 * loaded), nor as `@object-ui/i18n/locales/en`, the pack module itself.
 */
import enPack from './en.js';
import zhHansPack from './zh-Hans.js';
import zhHantPack from './zh-Hant.js';
import jaPack from './ja.js';
import koPack from './ko.js';
import dePack from './de.js';
import frPack from './fr.js';
import esPack from './es.js';
import ptBrPack from './pt-BR.js';
import ruPack from './ru.js';
import arPack from './ar.js';
import enMarketplace from '../namespaces/marketplace/en.js';
import zhHansMarketplace from '../namespaces/marketplace/zh-Hans.js';
import zhHantMarketplace from '../namespaces/marketplace/zh-Hant.js';
import jaMarketplace from '../namespaces/marketplace/ja.js';
import koMarketplace from '../namespaces/marketplace/ko.js';
import deMarketplace from '../namespaces/marketplace/de.js';
import frMarketplace from '../namespaces/marketplace/fr.js';
import esMarketplace from '../namespaces/marketplace/es.js';
import ptBrMarketplace from '../namespaces/marketplace/pt-BR.js';
import ruMarketplace from '../namespaces/marketplace/ru.js';
import arMarketplace from '../namespaces/marketplace/ar.js';
import enDeveloper from '../namespaces/developer/en.js';
import zhHansDeveloper from '../namespaces/developer/zh-Hans.js';
import zhHantDeveloper from '../namespaces/developer/zh-Hant.js';
import jaDeveloper from '../namespaces/developer/ja.js';
import koDeveloper from '../namespaces/developer/ko.js';
import deDeveloper from '../namespaces/developer/de.js';
import frDeveloper from '../namespaces/developer/fr.js';
import esDeveloper from '../namespaces/developer/es.js';
import ptBrDeveloper from '../namespaces/developer/pt-BR.js';
import ruDeveloper from '../namespaces/developer/ru.js';
import arDeveloper from '../namespaces/developer/ar.js';
import enTimesheet from '../namespaces/timesheet/en.js';
import zhHansTimesheet from '../namespaces/timesheet/zh-Hans.js';
import zhHantTimesheet from '../namespaces/timesheet/zh-Hant.js';
import jaTimesheet from '../namespaces/timesheet/ja.js';
import koTimesheet from '../namespaces/timesheet/ko.js';
import deTimesheet from '../namespaces/timesheet/de.js';
import frTimesheet from '../namespaces/timesheet/fr.js';
import esTimesheet from '../namespaces/timesheet/es.js';
import ptBrTimesheet from '../namespaces/timesheet/pt-BR.js';
import ruTimesheet from '../namespaces/timesheet/ru.js';
import arTimesheet from '../namespaces/timesheet/ar.js';
import enOrganization from '../namespaces/organization/en.js';
import zhHansOrganization from '../namespaces/organization/zh-Hans.js';
import zhHantOrganization from '../namespaces/organization/zh-Hant.js';
import jaOrganization from '../namespaces/organization/ja.js';
import koOrganization from '../namespaces/organization/ko.js';
import deOrganization from '../namespaces/organization/de.js';
import frOrganization from '../namespaces/organization/fr.js';
import esOrganization from '../namespaces/organization/es.js';
import ptBrOrganization from '../namespaces/organization/pt-BR.js';
import ruOrganization from '../namespaces/organization/ru.js';
import arOrganization from '../namespaces/organization/ar.js';
import enCalendarSubscription from '../namespaces/calendar-subscription/en.js';
import zhHansCalendarSubscription from '../namespaces/calendar-subscription/zh-Hans.js';
import zhHantCalendarSubscription from '../namespaces/calendar-subscription/zh-Hant.js';
import jaCalendarSubscription from '../namespaces/calendar-subscription/ja.js';
import koCalendarSubscription from '../namespaces/calendar-subscription/ko.js';
import deCalendarSubscription from '../namespaces/calendar-subscription/de.js';
import frCalendarSubscription from '../namespaces/calendar-subscription/fr.js';
import esCalendarSubscription from '../namespaces/calendar-subscription/es.js';
import ptBrCalendarSubscription from '../namespaces/calendar-subscription/pt-BR.js';
import ruCalendarSubscription from '../namespaces/calendar-subscription/ru.js';
import arCalendarSubscription from '../namespaces/calendar-subscription/ar.js';
import enGridImport from '../namespaces/grid-import/en.js';
import zhHansGridImport from '../namespaces/grid-import/zh-Hans.js';
import zhHantGridImport from '../namespaces/grid-import/zh-Hant.js';
import jaGridImport from '../namespaces/grid-import/ja.js';
import koGridImport from '../namespaces/grid-import/ko.js';
import deGridImport from '../namespaces/grid-import/de.js';
import frGridImport from '../namespaces/grid-import/fr.js';
import esGridImport from '../namespaces/grid-import/es.js';
import ptBrGridImport from '../namespaces/grid-import/pt-BR.js';
import ruGridImport from '../namespaces/grid-import/ru.js';
import arGridImport from '../namespaces/grid-import/ar.js';
import enGridRange from '../namespaces/grid-range/en.js';
import zhHansGridRange from '../namespaces/grid-range/zh-Hans.js';
import zhHantGridRange from '../namespaces/grid-range/zh-Hant.js';
import jaGridRange from '../namespaces/grid-range/ja.js';
import koGridRange from '../namespaces/grid-range/ko.js';
import deGridRange from '../namespaces/grid-range/de.js';
import frGridRange from '../namespaces/grid-range/fr.js';
import esGridRange from '../namespaces/grid-range/es.js';
import ptBrGridRange from '../namespaces/grid-range/pt-BR.js';
import ruGridRange from '../namespaces/grid-range/ru.js';
import arGridRange from '../namespaces/grid-range/ar.js';
import enListFields from '../namespaces/list-fields/en.js';
import zhHansListFields from '../namespaces/list-fields/zh-Hans.js';
import zhHantListFields from '../namespaces/list-fields/zh-Hant.js';
import jaListFields from '../namespaces/list-fields/ja.js';
import koListFields from '../namespaces/list-fields/ko.js';
import deListFields from '../namespaces/list-fields/de.js';
import frListFields from '../namespaces/list-fields/fr.js';
import esListFields from '../namespaces/list-fields/es.js';
import ptBrListFields from '../namespaces/list-fields/pt-BR.js';
import ruListFields from '../namespaces/list-fields/ru.js';
import arListFields from '../namespaces/list-fields/ar.js';
import enSettingsPages from '../namespaces/settings-pages/en.js';
import zhHansSettingsPages from '../namespaces/settings-pages/zh-Hans.js';
import zhHantSettingsPages from '../namespaces/settings-pages/zh-Hant.js';
import jaSettingsPages from '../namespaces/settings-pages/ja.js';
import koSettingsPages from '../namespaces/settings-pages/ko.js';
import deSettingsPages from '../namespaces/settings-pages/de.js';
import frSettingsPages from '../namespaces/settings-pages/fr.js';
import esSettingsPages from '../namespaces/settings-pages/es.js';
import ptBrSettingsPages from '../namespaces/settings-pages/pt-BR.js';
import ruSettingsPages from '../namespaces/settings-pages/ru.js';
import arSettingsPages from '../namespaces/settings-pages/ar.js';
import enSetupAccess from '../namespaces/setup-access/en.js';
import zhHansSetupAccess from '../namespaces/setup-access/zh-Hans.js';
import zhHantSetupAccess from '../namespaces/setup-access/zh-Hant.js';
import jaSetupAccess from '../namespaces/setup-access/ja.js';
import koSetupAccess from '../namespaces/setup-access/ko.js';
import deSetupAccess from '../namespaces/setup-access/de.js';
import frSetupAccess from '../namespaces/setup-access/fr.js';
import esSetupAccess from '../namespaces/setup-access/es.js';
import ptBrSetupAccess from '../namespaces/setup-access/pt-BR.js';
import ruSetupAccess from '../namespaces/setup-access/ru.js';
import arSetupAccess from '../namespaces/setup-access/ar.js';
import enChartNotes from '../namespaces/chart-notes/en.js';
import zhHansChartNotes from '../namespaces/chart-notes/zh-Hans.js';
import zhHantChartNotes from '../namespaces/chart-notes/zh-Hant.js';
import jaChartNotes from '../namespaces/chart-notes/ja.js';
import koChartNotes from '../namespaces/chart-notes/ko.js';
import deChartNotes from '../namespaces/chart-notes/de.js';
import frChartNotes from '../namespaces/chart-notes/fr.js';
import esChartNotes from '../namespaces/chart-notes/es.js';
import ptBrChartNotes from '../namespaces/chart-notes/pt-BR.js';
import ruChartNotes from '../namespaces/chart-notes/ru.js';
import arChartNotes from '../namespaces/chart-notes/ar.js';
import enBlockWords from '../namespaces/block-words/en.js';
import zhHansBlockWords from '../namespaces/block-words/zh-Hans.js';
import zhHantBlockWords from '../namespaces/block-words/zh-Hant.js';
import jaBlockWords from '../namespaces/block-words/ja.js';
import koBlockWords from '../namespaces/block-words/ko.js';
import deBlockWords from '../namespaces/block-words/de.js';
import frBlockWords from '../namespaces/block-words/fr.js';
import esBlockWords from '../namespaces/block-words/es.js';
import ptBrBlockWords from '../namespaces/block-words/pt-BR.js';
import ruBlockWords from '../namespaces/block-words/ru.js';
import arBlockWords from '../namespaces/block-words/ar.js';
import enCapabilityWords from '../namespaces/capability-words/en.js';
import zhHansCapabilityWords from '../namespaces/capability-words/zh-Hans.js';
import zhHantCapabilityWords from '../namespaces/capability-words/zh-Hant.js';
import jaCapabilityWords from '../namespaces/capability-words/ja.js';
import koCapabilityWords from '../namespaces/capability-words/ko.js';
import deCapabilityWords from '../namespaces/capability-words/de.js';
import frCapabilityWords from '../namespaces/capability-words/fr.js';
import esCapabilityWords from '../namespaces/capability-words/es.js';
import ptBrCapabilityWords from '../namespaces/capability-words/pt-BR.js';
import ruCapabilityWords from '../namespaces/capability-words/ru.js';
import arCapabilityWords from '../namespaces/capability-words/ar.js';
import type { PlatformLocaleTag } from '@objectstack/spec/system';

export type { TranslationKeys } from './en.js';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * `pack` deep-merged with each namespace's partial pack. Groups both sides
 * hold (`marketplace`, `marketplace.install`, `console`) merge; a LEAF both
 * sides hold is a key defined twice, which no reader could resolve the same
 * way twice, and throws.
 */
function complete<P extends object, M extends object, D extends object, T extends object, O extends object, C extends object, G extends object, R extends object, L extends object, S extends object, A extends object, N extends object, B extends object, W extends object>(
  pack: P,
  marketplace: M,
  developer: D,
  timesheet: T,
  organization: O,
  calendarSubscription: C,
  gridImport: G,
  gridRange: R,
  listFields: L,
  settingsPages: S,
  setupAccess: A,
  chartNotes: N,
  blockWords: B,
  capabilityWords: W,
  label: string,
): P & M & D & T & O & C & G & R & L & S & A & N & B & W {
  const merge = (into: Record<string, unknown>, from: Record<string, unknown>, at: string) => {
    const out: Record<string, unknown> = { ...into };
    for (const key of Object.keys(from)) {
      if (key === '__proto__') continue;
      const path = at ? `${at}.${key}` : key;
      if (isPlainObject(out[key]) && isPlainObject(from[key])) {
        out[key] = merge(out[key] as Record<string, unknown>, from[key] as Record<string, unknown>, path);
      } else if (Object.prototype.hasOwnProperty.call(out, key)) {
        throw new Error(`${label}: \`${path}\` is defined both in the pack and in a namespace catalogue.`);
      } else {
        out[key] = from[key];
      }
    }
    return out;
  };
  let out = pack as Record<string, unknown>;
  for (const partial of [marketplace, developer, timesheet, organization, calendarSubscription, gridImport, gridRange, listFields, settingsPages, setupAccess, chartNotes, blockWords, capabilityWords]) {
    out = merge(out, partial as Record<string, unknown>, '');
  }
  return out as P & M & D & T & O & C & G & R & L & S & A & N & B & W;
}

// Export names are JavaScript identifiers, not pack keys: `zh` is the zh-Hans
// catalogue, `zhHant` the zh-Hant one and `pt` the pt-BR one. The KEYS — the
// table tags — are {@link builtInLocales}'.
//
// Annotated rather than inferred: the inferred type spells the packs' literal
// types out inline in the emitted declaration, which outgrew what tsc will
// serialize (TS7056). Each `typeof` is emitted as a reference.
export const en: typeof enPack & typeof enMarketplace & typeof enDeveloper & typeof enTimesheet & typeof enOrganization & typeof enCalendarSubscription & typeof enGridImport & typeof enGridRange & typeof enListFields & typeof enSettingsPages & typeof enSetupAccess & typeof enChartNotes & typeof enBlockWords & typeof enCapabilityWords = complete(
  enPack,
  enMarketplace,
  enDeveloper,
  enTimesheet,
  enOrganization,
  enCalendarSubscription,
  enGridImport,
  enGridRange,
  enListFields,
  enSettingsPages,
  enSetupAccess,
  enChartNotes,
  enBlockWords,
  enCapabilityWords,
  'en',
);
export const zh: typeof zhHansPack & typeof zhHansMarketplace & typeof zhHansDeveloper & typeof zhHansTimesheet & typeof zhHansOrganization & typeof zhHansCalendarSubscription & typeof zhHansGridImport & typeof zhHansGridRange & typeof zhHansListFields & typeof zhHansSettingsPages & typeof zhHansSetupAccess & typeof zhHansChartNotes & typeof zhHansBlockWords & typeof zhHansCapabilityWords = complete(
  zhHansPack,
  zhHansMarketplace,
  zhHansDeveloper,
  zhHansTimesheet,
  zhHansOrganization,
  zhHansCalendarSubscription,
  zhHansGridImport,
  zhHansGridRange,
  zhHansListFields,
  zhHansSettingsPages,
  zhHansSetupAccess,
  zhHansChartNotes,
  zhHansBlockWords,
  zhHansCapabilityWords,
  'zh-Hans',
);
export const zhHant: typeof zhHantPack & typeof zhHantMarketplace & typeof zhHantDeveloper & typeof zhHantTimesheet & typeof zhHantOrganization & typeof zhHantCalendarSubscription & typeof zhHantGridImport & typeof zhHantGridRange & typeof zhHantListFields & typeof zhHantSettingsPages & typeof zhHantSetupAccess & typeof zhHantChartNotes & typeof zhHantBlockWords & typeof zhHantCapabilityWords = complete(
  zhHantPack,
  zhHantMarketplace,
  zhHantDeveloper,
  zhHantTimesheet,
  zhHantOrganization,
  zhHantCalendarSubscription,
  zhHantGridImport,
  zhHantGridRange,
  zhHantListFields,
  zhHantSettingsPages,
  zhHantSetupAccess,
  zhHantChartNotes,
  zhHantBlockWords,
  zhHantCapabilityWords,
  'zh-Hant',
);
export const ja: typeof jaPack & typeof jaMarketplace & typeof jaDeveloper & typeof jaTimesheet & typeof jaOrganization & typeof jaCalendarSubscription & typeof jaGridImport & typeof jaGridRange & typeof jaListFields & typeof jaSettingsPages & typeof jaSetupAccess & typeof jaChartNotes & typeof jaBlockWords & typeof jaCapabilityWords = complete(
  jaPack,
  jaMarketplace,
  jaDeveloper,
  jaTimesheet,
  jaOrganization,
  jaCalendarSubscription,
  jaGridImport,
  jaGridRange,
  jaListFields,
  jaSettingsPages,
  jaSetupAccess,
  jaChartNotes,
  jaBlockWords,
  jaCapabilityWords,
  'ja',
);
export const ko: typeof koPack & typeof koMarketplace & typeof koDeveloper & typeof koTimesheet & typeof koOrganization & typeof koCalendarSubscription & typeof koGridImport & typeof koGridRange & typeof koListFields & typeof koSettingsPages & typeof koSetupAccess & typeof koChartNotes & typeof koBlockWords & typeof koCapabilityWords = complete(
  koPack,
  koMarketplace,
  koDeveloper,
  koTimesheet,
  koOrganization,
  koCalendarSubscription,
  koGridImport,
  koGridRange,
  koListFields,
  koSettingsPages,
  koSetupAccess,
  koChartNotes,
  koBlockWords,
  koCapabilityWords,
  'ko',
);
export const de: typeof dePack & typeof deMarketplace & typeof deDeveloper & typeof deTimesheet & typeof deOrganization & typeof deCalendarSubscription & typeof deGridImport & typeof deGridRange & typeof deListFields & typeof deSettingsPages & typeof deSetupAccess & typeof deChartNotes & typeof deBlockWords & typeof deCapabilityWords = complete(
  dePack,
  deMarketplace,
  deDeveloper,
  deTimesheet,
  deOrganization,
  deCalendarSubscription,
  deGridImport,
  deGridRange,
  deListFields,
  deSettingsPages,
  deSetupAccess,
  deChartNotes,
  deBlockWords,
  deCapabilityWords,
  'de',
);
export const fr: typeof frPack & typeof frMarketplace & typeof frDeveloper & typeof frTimesheet & typeof frOrganization & typeof frCalendarSubscription & typeof frGridImport & typeof frGridRange & typeof frListFields & typeof frSettingsPages & typeof frSetupAccess & typeof frChartNotes & typeof frBlockWords & typeof frCapabilityWords = complete(
  frPack,
  frMarketplace,
  frDeveloper,
  frTimesheet,
  frOrganization,
  frCalendarSubscription,
  frGridImport,
  frGridRange,
  frListFields,
  frSettingsPages,
  frSetupAccess,
  frChartNotes,
  frBlockWords,
  frCapabilityWords,
  'fr',
);
export const es: typeof esPack & typeof esMarketplace & typeof esDeveloper & typeof esTimesheet & typeof esOrganization & typeof esCalendarSubscription & typeof esGridImport & typeof esGridRange & typeof esListFields & typeof esSettingsPages & typeof esSetupAccess & typeof esChartNotes & typeof esBlockWords & typeof esCapabilityWords = complete(
  esPack,
  esMarketplace,
  esDeveloper,
  esTimesheet,
  esOrganization,
  esCalendarSubscription,
  esGridImport,
  esGridRange,
  esListFields,
  esSettingsPages,
  esSetupAccess,
  esChartNotes,
  esBlockWords,
  esCapabilityWords,
  'es',
);
export const pt: typeof ptBrPack & typeof ptBrMarketplace & typeof ptBrDeveloper & typeof ptBrTimesheet & typeof ptBrOrganization & typeof ptBrCalendarSubscription & typeof ptBrGridImport & typeof ptBrGridRange & typeof ptBrListFields & typeof ptBrSettingsPages & typeof ptBrSetupAccess & typeof ptBrChartNotes & typeof ptBrBlockWords & typeof ptBrCapabilityWords = complete(
  ptBrPack,
  ptBrMarketplace,
  ptBrDeveloper,
  ptBrTimesheet,
  ptBrOrganization,
  ptBrCalendarSubscription,
  ptBrGridImport,
  ptBrGridRange,
  ptBrListFields,
  ptBrSettingsPages,
  ptBrSetupAccess,
  ptBrChartNotes,
  ptBrBlockWords,
  ptBrCapabilityWords,
  'pt-BR',
);
export const ru: typeof ruPack & typeof ruMarketplace & typeof ruDeveloper & typeof ruTimesheet & typeof ruOrganization & typeof ruCalendarSubscription & typeof ruGridImport & typeof ruGridRange & typeof ruListFields & typeof ruSettingsPages & typeof ruSetupAccess & typeof ruChartNotes & typeof ruBlockWords & typeof ruCapabilityWords = complete(
  ruPack,
  ruMarketplace,
  ruDeveloper,
  ruTimesheet,
  ruOrganization,
  ruCalendarSubscription,
  ruGridImport,
  ruGridRange,
  ruListFields,
  ruSettingsPages,
  ruSetupAccess,
  ruChartNotes,
  ruBlockWords,
  ruCapabilityWords,
  'ru',
);
export const ar: typeof arPack & typeof arMarketplace & typeof arDeveloper & typeof arTimesheet & typeof arOrganization & typeof arCalendarSubscription & typeof arGridImport & typeof arGridRange & typeof arListFields & typeof arSettingsPages & typeof arSetupAccess & typeof arChartNotes & typeof arBlockWords & typeof arCapabilityWords = complete(
  arPack,
  arMarketplace,
  arDeveloper,
  arTimesheet,
  arOrganization,
  arCalendarSubscription,
  arGridImport,
  arGridRange,
  arListFields,
  arSettingsPages,
  arSetupAccess,
  arChartNotes,
  arBlockWords,
  arCapabilityWords,
  'ar',
);

/**
 * Map of all built-in locales, keyed by platform locale table tag
 * (`PLATFORM_LOCALES` in `@objectstack/spec/system`), in table order — each
 * one complete (see the header).
 *
 * ⛔ Keys are table tags, not the codes stored values carry: there is no `zh`
 * or `pt` key. A reader holding a stored code (`zh-CN`, `pt`) finds its pack
 * through `resolveBuiltInLanguage` (`./registry.js`), which reads the table's
 * read aliases.
 *
 * Annotated rather than inferred, for the same TS7056 reason as the exports
 * above. `satisfies` holds the key set to the table: a tag added to the table
 * without its pack here (or a pack here the table lacks) is a compile error.
 */
export const builtInLocales: {
  readonly en: typeof en;
  readonly 'zh-Hans': typeof zh;
  readonly 'zh-Hant': typeof zhHant;
  readonly es: typeof es;
  readonly ar: typeof ar;
  readonly fr: typeof fr;
  readonly 'pt-BR': typeof pt;
  readonly ru: typeof ru;
  readonly de: typeof de;
  readonly ja: typeof ja;
  readonly ko: typeof ko;
} = {
  en,
  'zh-Hans': zh,
  'zh-Hant': zhHant,
  es,
  ar,
  fr,
  'pt-BR': pt,
  ru,
  de,
  ja,
  ko,
} as const satisfies Record<PlatformLocaleTag, unknown>;

// Direction and the lazy registry live in payload-free modules so the runtime
// can reach them without reaching the packs above. Re-exported here so the
// historical import path keeps answering.
export { RTL_LANGUAGES, isRTL } from './rtl.js';
export {
  BUILT_IN_LANGUAGE_CODES,
  DEFAULT_BUILT_IN_LANGUAGE,
  getLoadedBuiltInLocales,
  isBuiltInLanguage,
  isBuiltInLocaleLoaded,
  loadBuiltInLocale,
  resolveBuiltInLanguage,
  type LocaleCatalogue,
} from './registry.js';

import { registerBuiltInLocale } from './registry.js';

/**
 * Make every catalogue this module holds RESIDENT — synchronously, and without
 * a single `import()`.
 *
 * ⛔ Deliberately a CALL and not an import-time side effect: this package
 * declares `"sideEffects": false`, and a module that registered on import would
 * make that declaration false for every consumer's bundler. A caller that wants
 * every pack resident says so.
 *
 * Who calls it:
 *
 *   - a test that renders in a non-`en` locale and asserts SYNCHRONOUSLY. One
 *     line at module scope, next to the import that already paid for these
 *     modules, is the shape AGENTS.md prescribes for a cost that belongs in the
 *     import phase — ⛔ never a `beforeAll`, which is bounded by `hookTimeout`
 *     and only moves the race;
 *   - an app that deliberately ships every language resident and wants no
 *     fetch at switch time.
 *
 * ⚠️ It is NOT how a normal app boots. Calling it costs the whole ~2 MB of
 * catalogues on the page-load path, which is the payload objectui#7479 removed.
 * `preloadBootstrapLocale()` — one catalogue, the active one — is that path.
 */
export function registerBuiltInLocales(): void {
  for (const [code, catalogue] of Object.entries(builtInLocales)) {
    registerBuiltInLocale(code, catalogue as unknown as Record<string, unknown>);
  }
}
