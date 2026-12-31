# @object-ui/i18n

Internationalization for Object UI — 11 built-in locales, RTL support, and date/currency formatting.

## Features

- 🌍 **11 Built-in Locales** - English, Simplified Chinese, Traditional Chinese, Spanish, Arabic, French, Portuguese (Brazil), Russian, German, Japanese, Korean
- 🔄 **RTL Support** - Automatic right-to-left layout for Arabic and other RTL languages
- 📅 **Date Formatting** - Locale-aware date, datetime, and relative time formatting
- 💰 **Currency & Number Formatting** - Locale-aware currency and number formatting
- 🎣 **React Hooks** - `useObjectTranslation` for translations, language switching, and direction
- 🏗️ **I18nProvider** - Context provider for internationalized applications
- 🗂️ **One pack per platform locale** - the set is the platform locale table (`PLATFORM_LOCALES` in `@objectstack/spec/system`), keyed by its tags (`zh-Hans`, `zh-Hant`, `pt-BR`); the Traditional Chinese pack is generated from the Simplified one
- 🪶 **Lazy catalogues** - only the active locale's catalogue is fetched; every other one is a separate chunk
- 🔌 **Extensible** - Add custom locales and translation keys
- 🎯 **Type-Safe** - Full TypeScript support with exported types

## Installation

```bash
npm install @object-ui/i18n
```

**Peer Dependencies:**
- `react` ^19.0.0

## Quick Start

```tsx
import { I18nProvider, useObjectTranslation } from '@object-ui/i18n';

function App() {
  return (
    <I18nProvider config={{ defaultLanguage: 'en' }}>
      <MyComponent />
    </I18nProvider>
  );
}

function MyComponent() {
  const { t, language, changeLanguage, direction } = useObjectTranslation();

  return (
    <div dir={direction}>
      <h1>{t('common.save')}</h1>
      <button onClick={() => changeLanguage('zh-Hans')}>Chinese</button>
      <button onClick={() => changeLanguage('ar')}>العربية</button>
    </div>
  );
}
```

## API

### I18nProvider

Wraps your application with i18n context:

```tsx
import type { ReactNode } from 'react';
import { I18nProvider } from '@object-ui/i18n';

// Your app supplies the tree being wrapped.
declare const App: () => ReactNode;

<I18nProvider config={{ defaultLanguage: 'en', fallbackLanguage: 'en' }}>
  <App />
</I18nProvider>;
```

#### Language persistence

The active language is a **user preference**, so it survives a reload: every
language change is written to `localStorage` under `objectui-locale`
(`LOCALE_STORAGE_KEY`), and the provider boots the next session in that
language.

Precedence at bootstrap: **stored choice → browser language → `defaultLanguage`**.
An explicit choice outranks browser detection — otherwise a user who picked 中文
on a `ja` browser would be handed `ja` back on every reload. A stored value the
app no longer offers (not a built-in pack, not in `config.resources`) is ignored
*and purged*, so a stale entry can never lock the UI to a locale with no
translations. A stored code is read as the platform locale tag it means —
`zh-CN` and a legacy `zh` are served by the `zh-Hans` pack, `zh-TW` and `zh-HK`
by `zh-Hant`, a legacy `pt` by `pt-BR`, `fr-CA` by `fr` — so it is kept, and kept
as written: for a `zh-TW` choice the provider's `language`, `<html lang>` and
the stored value all stay `zh-TW`.

```tsx
import type { ReactNode } from 'react';
import { I18nProvider } from '@object-ui/i18n';

declare const Preview: () => ReactNode;

// Fixed-language surfaces (previews, demos, screenshot harnesses) opt out —
// they neither restore nor write the preference.
<I18nProvider config={{ defaultLanguage: 'en' }} persistLanguage={false}>
  <Preview />
</I18nProvider>;
```

Bringing your own `instance`? Then its bootstrap language is yours to choose —
read the preference with `readStoredLanguage()` and pass it to `createI18n`.
Switching through such an instance is still persisted.

### useObjectTranslation

Hook for translations and language management:

```tsx
import { useObjectTranslation } from '@object-ui/i18n';

function LanguageBar() {
  const { t, language, changeLanguage, direction } = useObjectTranslation();

  return (
    <div dir={direction}>
      {t('common.save')} — {language}
      <button onClick={() => changeLanguage('zh-Hans')}>中文</button>
    </div>
  );
}
```

#### Count labels are i18next count families

A label a word must agree with — `3 replies`, `Approve 3 requests?` — is one
i18next count family: pass the number as `count` and let i18next pick the slot
`Intl.PluralRules` selects for the language. Every pack spells out each
category its language has (`en` `_one`/`_other`; `ru` adds `_few`/`_many`; `ar`
has all six), plus a count-invariant base key for a call made without a count.

```tsx
import { useObjectTranslation } from '@object-ui/i18n';

function ReplyCount({ replies }: { replies: readonly string[] }) {
  const { t } = useObjectTranslation();

  // "1 reply", "3 replies"; Russian «3 ответа», «5 ответов»
  return <span>{t('detail.replyCount', { count: replies.length })}</span>;
}
```

Pass `count` as a **number** — i18next selects a slot for nothing else — and
never choose the key yourself (`count === 1 ? 'xOne' : 'x'`): two keys give a
language two forms, and Russian needs three, Arabic five. A
`createSafeTranslation` defaults table answers the same way on a provider-less
host: it reads a family's `_one` / `_other` row for a numeric `count`, then the
base row. `count-families-11445.test.ts` holds every `{{count}}` value in
every pack to this rule.

### createI18n

Factory for creating an i18n instance outside React:

```tsx
import { createI18n } from '@object-ui/i18n';

const i18n = createI18n({ defaultLanguage: 'de' });
i18n.t('common.cancel'); // "Abbrechen"
```

### TranslateFn — typing a `t` you are handed

A helper that receives `t` from its caller, rather than calling a hook itself,
types that parameter with `TranslateFn`: i18next's `t` narrowed to
`(key: string, options?: Record<string, unknown>) => string`. This package is
the one authority for that type — import it rather than declaring a local
copy:

```ts
import type { TranslateFn } from '@object-ui/i18n';

export function saveLabel(t: TranslateFn): string {
  return t('common.save');
}
```

### Formatting Utilities

Locale-aware formatting functions:

Each formatter takes the value first and an **options object** second; the
locale is a field on that object (`DateFormatOptions`, `CurrencyFormatOptions`,
`NumberFormatOptions`), never a positional argument. `formatRelativeTime` is the
one exception: it takes the locale directly, and derives the unit from how far
the date is from now.

```tsx
import { formatDate, formatCurrency, formatNumber, formatRelativeTime } from '@object-ui/i18n';

formatDate(new Date(2025, 0, 1), { locale: 'en' });              // "Jan 1, 2025"
formatCurrency(99.99, { currency: 'USD', locale: 'en' });        // "$99.99"
formatNumber(1234567, { locale: 'de' });                         // "1.234.567"
formatRelativeTime(Date.now() - 3 * 86_400_000, 'en');           // "3 days ago"
```

A date-only string such as `'2026-09-01'` names a calendar day: every date
helper reads it as that day in every viewer's time zone (`formatDateTime` shows
its midnight, and `formatRelativeTime` counts to the start of it). A string
with a time part is an instant, read in the viewer's zone. `formatDateSpec`
applies its `timeZone` to an instant only. These helpers do not read the
display zone below; the field cells and measures format through
`@object-ui/core`'s date faces, which do.

### Regional defaults (`LocalizationProvider`)

`LocalizationProvider` carries the workspace's resolved regional defaults to
every renderer below it, and `useLocalization()` reads them (`{}` outside a
provider). The console fills it from `GET /api/v1/auth/me/localization`.

```tsx
import type { ReactNode } from 'react';
import { LocalizationProvider, useLocalization } from '@object-ui/i18n';

export function Regional({ children }: { children: ReactNode }) {
  return (
    <LocalizationProvider value={{ currency: 'EUR', locale: 'de-DE', timezone: 'Europe/Berlin' }}>
      {children}
    </LocalizationProvider>
  );
}

export function ZoneLabel() {
  const { timezone } = useLocalization();
  return <span>{timezone ?? 'viewer zone'}</span>;
}
```

- `currency` (ISO 4217) is the default a currency field without its own code
  renders in.
- `locale` (BCP-47) outranks the UI language for number and date formatting;
  read the effective tag with `useDisplayLocale()`.
- `timezone` (IANA) is the zone instants render in. The provider hands it to
  `setDisplayTimeZone` in `@object-ui/core`, so every date and datetime face
  takes it without any renderer passing a zone, and `useLocalization().timezone`
  reads back the zone those faces use (`undefined` for a name the runtime does
  not know). Without one, instants render in the viewer's zone. There is one
  display zone per page, and unmounting the provider clears it.
- `organizationTimezone` (IANA) is the organization's zone as the server resolves
  it, for a value that must match what the server stores or computes. It reads
  back `timezone` unless the provider states it, which a host does when it shows
  each viewer their own zone.
- `organizationLocale` (BCP-47) is the organization's language as the server
  resolves it, for a language the organization stores, such as the one a new
  notification template opens on. `locale` is the viewer's language and does not
  stand in for it: without a stated value it reads back `undefined`.

#### The first day of the week

`firstDayOfWeek(locale)` answers the first day of the week for a BCP-47 tag,
numbered as `Date.prototype.getDay` numbers weekdays (0 is Sunday), which is
also what react-day-picker's `weekStartsOn` takes. It reads the engine's
`Intl.Locale` week info, and CLDR's region table where the engine has none, so
a week grid or a "this week" bound starts where the user's locale says rather
than on a fixed day. There is no separate week-start setting: the tag is the
one the caller already formats its dates with, such as `useDisplayLocale()`.

```tsx
import { firstDayOfWeek, useDisplayLocale } from '@object-ui/i18n';

firstDayOfWeek('en-US'); // 0, Sunday
firstDayOfWeek('en-GB'); // 1, Monday
firstDayOfWeek('zh-CN'); // 1, Monday

function WeekHeader() {
  const weekStart = firstDayOfWeek(useDisplayLocale());
  // ...lay the week out from `weekStart`
}
```

A tag `Intl` refuses (`en_US`) throws the same `RangeError` that formatting a
date with it would.

### Built-in locales — one is resident, the rest are fetched on demand

The package entry re-exports **`en` only**. It is `fallbackLng`, it is the
source of the `TranslationKeys` type, and it is the synchronous dictionary the
app-shell splash renders from before i18n is usable, so it has to be there
without awaiting anything. Every other catalogue is a separate chunk your
bundler emits once each and the browser fetches only when that locale is
actually used — roughly 400 KB gzipped that a page load no longer pays
(objectui#7479).

```tsx
import {
  en,                        // resident
  BUILT_IN_LANGUAGE_CODES,   // every platform locale tag, no catalogue payload
  isBuiltInLanguage,
  resolveBuiltInLanguage,    // the tag a stored or browser code reads as
  loadBuiltInLocale,         // fetch one: Promise<catalogue | null>
  getLoadedBuiltInLocales,   // synchronous snapshot of what is resident
} from '@object-ui/i18n';

BUILT_IN_LANGUAGE_CODES;            // ['en','zh-Hans','zh-Hant','es','ar','fr','pt-BR','ru','de','ja','ko']
await loadBuiltInLocale('zh-Hans'); // the Simplified catalogue, fetched once and memoised
await loadBuiltInLocale('zh-CN');   // the same catalogue — `zh-CN` reads as `zh-Hans`
await loadBuiltInLocale('zh-TW');   // the Traditional catalogue — `zh-TW` reads as `zh-Hant`
await loadBuiltInLocale('tlh');     // null — not a code this package ships
resolveBuiltInLanguage('zh');       // 'zh-Hans' — a legacy stored code still resolves
resolveBuiltInLanguage('fr-CA');    // 'fr' — no alias, so its prefix
isBuiltInLanguage('xx-YY');         // false — no catalogue for the tag or its prefix
```

The catalogues are keyed by the tags of the platform locale table
(`PLATFORM_LOCALES` in `@objectstack/spec/system`), and a code is read **through
the table's read aliases first, then each shorter prefix**
(`platformLocaleTagOf`): `zh`, `zh-CN` and `zh-SG` are `zh-Hans`; `zh-TW`,
`zh-HK` and `zh-MO` are `zh-Hant`; `pt` is `pt-BR`; `zh-Hant-TW` is `zh-Hant`;
`fr-CA` is `fr`. The base language alone is never enough — `zh` cannot tell a
Taiwan reader from a mainland one. `isBuiltInLanguage` and
`isBuiltInLocaleLoaded` answer by the same rule as `loadBuiltInLocale`, and a
catalogue is memoised under its tag, so `zh`, `zh-CN` and `zh-Hans` share one
fetch. `createI18n`'s `fallbackLng` reads the same aliases, so an instance whose
language is a stored code (`zh-TW`) resolves its keys out of the tag's catalogue.

The `zh-Hant` pack is not hand-written: it is generated from `zh-Hans.ts` by
`scripts/gen-zh-hant.mjs` (OpenCC `s2twp` with the overrides the
www.objectos.ai site converts with). Edit `zh-Hans.ts`, then run
`pnpm --filter @object-ui/i18n gen:zh-hant` and commit both files;
`src/__tests__/zh-hant-generated.test.ts` fails when they disagree.

`I18nProvider` does this for you: it fetches the catalogue for whatever language
it boots into, and `changeLanguage()` awaits the new catalogue before switching,
so a switcher needs no extra wiring.

#### Resolving before the first render

Without a resolve, a provider booting into `zh` paints once through the `en`
fallback — correct strings, never a raw key — and re-renders in Chinese when the
catalogue lands. If your app already awaits something before mounting, spend
that await here instead and the first paint is already right:

```tsx
import { I18nProvider, preloadBootstrapLocale, resolveBootstrapLanguage } from '@object-ui/i18n';
import { createRoot } from 'react-dom/client';
import type { FC } from 'react';

declare const App: FC;
declare const container: HTMLElement;
declare const loadLanguage: (lang: string) => Promise<Record<string, unknown>>;

// Pass the SAME options you will pass to <I18nProvider>, or the two will
// disagree about which language this boot is in.
await preloadBootstrapLocale({ hasLoader: true });
createRoot(container).render(
  <I18nProvider loadLanguage={loadLanguage}>
    <App />
  </I18nProvider>,
);

resolveBootstrapLanguage({ hasLoader: true }); // 'zh' — the same answer, no fetch
```

`preloadBootstrapLocale` never rejects: a catalogue that will not download must
not take the boot down, and the provider retries on mount.
`apps/console/src/main.tsx` is the worked example.

#### When you really do want them all

The parity suites do, and so does an app that ships every language resident. The
door is a separate specifier, so the cost is visible at the import site:

```tsx
import { builtInLocales, zh, ru } from '@object-ui/i18n/locales';
```

⚠️ That module statically imports every catalogue. Never reach for it on a
page-load path — that is exactly the eager payload the split removed.

### RTL Helpers

```tsx
import { isRTL, RTL_LANGUAGES } from '@object-ui/i18n';

isRTL('ar'); // true
isRTL('en'); // false
```

### Localized value helpers — reading and editing an `I18nLabel`

Server-driven metadata types a label as a plain string **or** an inline
per-locale map (`{ en: 'Pricing', 'zh-CN': '定价' }`). An authoring surface that
shows one locale in one text input has to answer three separate questions, so
there is one function per question:

```tsx
import { pickLocalized, setLocalized, clearLocalized } from '@object-ui/i18n';

const stored = { en: 'Pricing', 'zh-CN': '定价' };

pickLocalized(stored, 'en-US');          // 'Pricing'   — which entry to DISPLAY
setLocalized(stored, 'en-US', 'Plans');  // { en: 'Plans', 'zh-CN': '定价' }
clearLocalized(stored, 'en-US');         // { 'zh-CN': '定价' }
```

⛔ Never write the input's string back as the whole value — that replaces the
map and every locale the author was not looking at is gone, silently, on the
first keystroke. `setLocalized` replaces **one** entry (adding it when the
active locale has none) and `clearLocalized` removes **one** entry (returning
`undefined` once nothing localized is left). Both choose that entry with the
same limbs, and deliberately stop short of `pickLocalized`'s display-only
fallbacks, so an author editing in `fr` while shown the `en` string can neither
overwrite nor delete English.

### Copy the server writes in several languages

A server answer can carry one sentence as a map keyed by language
(`{ en: '…', ko: '…', 'zh-CN': '…' }`). `readServerCopy` takes the map off the
wire and `serverCopyFor` picks the reader's text:

```tsx
import { readServerCopy, serverCopyFor } from '@object-ui/i18n';

const copy = readServerCopy({ en: 'Used up', ko: '모두 사용함', 'zh-CN': '已用完' });
// { en, ko, 'zh-Hans' }, or null when there is no English
copy && serverCopyFor(copy, 'ko');       // '모두 사용함'
copy && serverCopyFor(copy, 'zh-Hant');  // '已用完' — no Traditional text was sent
copy && serverCopyFor(copy, 'de');       // 'Used up'
```

Keys and the reader's language are read through the platform table's aliases,
and a key outside the table is dropped. For a label an app author localized, use
`pickLocalized` above.

## Scope — the Studio designer strings (the `studio` namespace)

The metadata-admin / Studio surface — the metadata directory, the inspectors,
package management, the flow designer and their refusal messages — does not
resolve its strings through the locale packs. Its keys (`engine.*`, `designer.*`,
`perm.*`) are a **two-locale** set, `en` and `zh`, read through app-shell's
`t()` / `tFormat()` / `tOptional()` with the designer's own `{token}`
placeholders.

**Where they live is changing.** objectui#4662 kept them in a module-local table
in `packages/app-shell/src/views/metadata-admin/i18n.ts` and recorded that as a
carve-out. The maintainer reopened it on objectstack#25922: ruling
6431032267 (Q2 = A) and the re-ruling 6431234244, which keeps Q2 and makes the
move dispatchable once app-shell stopped publishing. The table becomes this
package's **`studio` namespace**,
[`src/namespaces/studio/`](./src/namespaces/studio/index.ts), reached through the
`@object-ui/i18n/namespaces/studio` subpath:

- **One lazy namespace, two catalogues.** `en` is resident (it is the fallback);
  `zh` is its own chunk, fetched the first time a Chinese lookup asks for it.
- **Every other language falls back to `en`.** On an `ar` / `de` / `es` / `fr` /
  `ja` / `ko` / `pt-BR` / `ru` console these strings render English. A
  Traditional Chinese (`zh-Hant`, `zh-TW`) console reads the `zh` catalogue by
  base language, so its Studio strings are Simplified. No
  translation is invented for them; a language gains Studio coverage by adding
  a catalogue to the namespace, not by copying keys into its pack.
- **Not in the eager console catalogue.** `locales/en.ts` gains no key: the
  namespace's `en` loads with the designer code that reads it.
- **Outside the pack gates by construction.** Key parity
  ([`src/__tests__/all-locales-key-parity.test.ts`](./src/__tests__/all-locales-key-parity.test.ts))
  iterates `builtInLocales`, the locale packs; the namespace's catalogues are not
  packs and not members of it, so the namespace is outside that test's subject
  rather than an exception to it. Its own parity — every `en` key has a `zh`
  row with the same `{placeholders}` — is held by
  [`src/__tests__/studio-namespace.test.ts`](./src/__tests__/studio-namespace.test.ts).

The move ran in slices, and while it ran a key lived in exactly one home — the
app-shell table or the namespace — with app-shell's lookup asking the table
first and the namespace second, so no call site changed. The last slice
(objectstack#25922 S7) deleted the app-shell table and the table-first lookup,
and retired `check:i18n-designer-parity`, which paired the two homes. App-shell's
`t()` / `tOptional()` now resolve from the namespace alone. The call-site gate
([`scripts/check-i18n-call-site-keys.mjs`](../../scripts/check-i18n-call-site-keys.mjs))
still skips app-shell's translator **by declaration** (its `EXCLUDED_TRANSLATORS`
entry), so a second local table cannot appear silently.

## The `marketplace` namespace — the marketplace pages' strings, fetched with them

The `marketplace.*` keys are ordinary pack keys to their readers — app-shell's
marketplace pages ask `t('marketplace.…')` like any other component — but they
are not in the packs. They live in
[`src/namespaces/marketplace/`](./src/namespaces/marketplace/index.ts), reached
through the `@object-ui/i18n/namespaces/marketplace` subpath:

- **Ten catalogues, all lazy.** `src/namespaces/marketplace/<code>.ts` is a
  partial pack — the same shape as `src/locales/<code>.ts`, holding only the
  `marketplace` group. Each is its own chunk; none is in the console's first
  load, so the eager `en` pack does not carry two lazy pages' text.
- **A page waits for them.** `useMarketplaceNamespace()` fetches the catalogue
  for the instance's language plus `en` (the packs' fallback) and deep-merges
  them into the instance, never over a host's own `resources`. App-shell's
  marketplace pages render a copy-free loading frame until it answers `ready`,
  and again after a language switch, so a visitor never reads English in a
  translated page nor a raw key.
- **What Studio's packages page reads stays in the packs.** That page, outside
  the marketplace route, draws a marketplace install's row with app-shell's
  `MarketplaceRowActions` / `MarketplaceNotLoaded` and an import's refusal and
  protocol note with the `dependencyMissing` / `protocolCheckSkipped` readers,
  so the keys those read (`marketplace.installedAdditiveNote`,
  `marketplace.notLoaded.*`, three `marketplace.action.*` and four
  `marketplace.uninstall.*` leaves, `marketplace.install.dependencyMissing.*`,
  `marketplace.install.protocolCheckSkipped.*`) stay resident. App-shell's
  `marketplaceNamespaceBoundary` test holds that set to what those files read.
- **Inside the pack gates.** `@object-ui/i18n/locales` hands out each language
  COMPLETE — its pack merged with its namespace catalogue — so key parity and
  every suite that walks `builtInLocales` still walk these keys, and
  `registerBuiltInLocales()` makes them resident with the rest. The call-site,
  dead-key and `en`-drift gates under `ui/scripts/` read the namespace files as
  part of the packs and refuse a key defined in both.

The package entry's `en` is the resident pack alone, without the namespace.

## The `developer` namespace — the developer surfaces' strings, fetched with them

`console.developer.*` (the console's Developer pages: API console, flow runs,
public forms, integrations) and `connectAgent.*` (connecting an AI assistant
over MCP: the Integrations page's agent section, the Connect an assistant
page's widget and the AI Assistants tab of a user record) live in
[`src/namespaces/developer/`](./src/namespaces/developer/index.ts), reached
through the `@object-ui/i18n/namespaces/developer` subpath. It is shaped and
gated exactly like `marketplace` above: one lazy catalogue per platform locale
table tag holding only these two groups, `useDeveloperNamespace()` answering
`loading` / `ready` / `failed` with a `retry()`, app-shell's
`DeveloperNamespaceGate` as the frame every reader renders under, and the
all-packs door handing out each language complete.

## The `organization` namespace — the organization management pages' strings

The keys only the organization management pages read — `organization.tabs.*`,
`organization.members.*`, `organization.invitations.*` (bar `expiresAt`),
`organization.settings.*`, `organization.accept.*` and the not-found state —
live in [`src/namespaces/organization/`](./src/namespaces/organization/index.ts),
reached through the `@object-ui/i18n/namespaces/organization` subpath, shaped
and gated like `developer`: `useOrganizationNamespace()`, and app-shell's
generic `I18nNamespaceGate` as the frame every page in
`console/organizations/manage/` renders under. The rest of `organization.*`
(roles, the create dialog's errors, the organizations list's pending
invitations, the workspace switcher) is read outside those pages and stays in
the packs; the namespace module's header lists it.

## The `grid-import` namespace — the import wizard's strings

`grid.import.*` and `console.identityImport.*` (what importing users adds to the
wizard) live in
[`src/namespaces/grid-import/`](./src/namespaces/grid-import/index.ts), reached
through the `@object-ui/i18n/namespaces/grid-import` subpath and shaped like
`developer`: `useGridImportNamespace()`, with `@object-ui/plugin-grid`'s exported
`ImportWizard` as the frame. The rest of `grid.*` stays in the packs.

## The `grid-range` namespace — a paste over a list's cells

`grid.range.*`, what a list says of a block pasted into it or a range cleared,
lives in [`src/namespaces/grid-range/`](./src/namespaces/grid-range/index.ts),
reached through the `@object-ui/i18n/namespaces/grid-range` subpath. There is no
frame: `@object-ui/plugin-grid`'s list fetches it once its cells can be selected,
and says a sentence in English until it has landed.

## The `capability-words` namespace — what a platform capability permits

`capability.description.*` lives in
[`src/namespaces/capability-words/`](./src/namespaces/capability-words/index.ts),
reached through the `@object-ui/i18n/namespaces/capability-words` subpath:
`useCapabilityWordsNamespace()`. The permission set editor's system functions tab
renders under app-shell's `I18nNamespaceGate`; the capability picker's hover text
is the registry's English until the catalogue has landed. The rest of
`capability.*` stays in the packs.

## The `list-fields` namespace — creating a field on a list

`list.newField.*`, the words of **New field** on an object's list, lives in
[`src/namespaces/list-fields/`](./src/namespaces/list-fields/index.ts), reached
through the `@object-ui/i18n/namespaces/list-fields` subpath. app-shell's list
page fetches it only for a person who may create a field there, and offers the
entry once it has landed.

## The `settings-pages` namespace — single settings pages' strings

`linkedAccounts.*` (the account app's Linked accounts page),
`connectorConnections.*` (Setup's Connector connections page),
`publicFormsSetup.*` (Setup's Public forms page), `mobileApp.*` (the account
app's Mobile App page), `notificationSettings.*` and `slackLink.*` (its
Notification Settings page), `slackSetup.*` (Setup's Slack page),
`connectorCredentials.*` (Setup's Connector credentials page and the credential
step after a marketplace install) and `recycleBin.page.*` (Setup's Recycle bin
page) are each read by a page or two that no first load draws. They live together
in
[`src/namespaces/settings-pages/`](./src/namespaces/settings-pages/index.ts),
reached through the `@object-ui/i18n/namespaces/settings-pages` subpath, shaped
and gated like `organization`: `useSettingsPagesNamespace()`, with app-shell's
`I18nNamespaceGate` as the frame each of those pages renders under.

## The `setup-access` namespace — Setup's access pages' strings

`setupAccess.*` holds the words of Setup's access pages, one sub-group per
surface. `setupAccess.positions.*` (the positions list, a position's page and
its dialogs), `setupAccess.members.*` (its Members tab),
`setupAccess.companies.*` (which companies an assignment covers: that tab, its
dialogs, and a person's page),
`setupAccess.upgradeNotices.*`, `setupAccess.directory.*` (the directory's own
line), `setupAccess.accessOverview.*` (the overview, its dialogs, and who a
save really affects), `setupAccess.permissionSets.*` (the permission sets list
and its dialogs, and one set's page with its editor) and
`setupAccess.datasources.*` (the Datasources page and its dialogs) live in
[`src/namespaces/setup-access/`](./src/namespaces/setup-access/index.ts),
reached through the `@object-ui/i18n/namespaces/setup-access` subpath and gated
like `settings-pages`: `useSetupAccessNamespace()`, with app-shell's
`SetupAccessFrame` as the frame. Two of its catalogues have a subpath of their
own, `…/setup-access/en` and `…/setup-access/zh-Hans`: app-shell reads them
where one of these dialogs opens on a two-language surface (Studio).

## The `chart-notes` namespace — what a chart says when it cannot draw everything

`chartNotes.*` holds the sentences a chart draws in place of its plot, or under
it, when its metadata or its rows give it something it cannot draw. They live in
[`src/namespaces/chart-notes/`](./src/namespaces/chart-notes/index.ts), reached
through the `@object-ui/i18n/namespaces/chart-notes` subpath:
`useChartNotesNamespace()`, with `@object-ui/plugin-charts`' `ChartNote` as the
frame. A chart that draws everything never asks for them.

## The `block-words` namespace — the assistant, the app pages, the embeddable form

`chatWords.*`, `appPages.*`, `embeddableForm.*`, `attachmentVersions.*` and
`recordReadBasis.*` hold what five blocks that are never on the console's first
screen say. They live in
[`src/namespaces/block-words/`](./src/namespaces/block-words/index.ts), reached
through the `@object-ui/i18n/namespaces/block-words` subpath:
`useBlockWordsNamespace()`, with one frame per package in
`@object-ui/plugin-chatbot`, `@object-ui/plugin-designer` and
`@object-ui/plugin-form`, and one per block in `@object-ui/app-shell`.

Every pack-shaped namespace is built by one runtime, `createPackNamespace()` in
[`src/namespaces/packNamespace.ts`](./src/namespaces/packNamespace.ts). A new
pack-shaped namespace is a directory of catalogues, one call to it, a row in
`PACK_NAMESPACE_FRAMES` (`ui/scripts/check-i18n-call-site-keys.mjs`) naming the
directories its readers live in, and one `i18n-ns-<ns>-<tag>` chunk group per
catalogue in `apps/console/vite.config.ts` — never a second loader.

## Links

- 📦 [npm package](https://www.npmjs.com/package/@object-ui/i18n)
- 📝 [Changelog](./CHANGELOG.md)
- 🐛 [Report an issue](https://github.com/objectstack-ai/objectui/issues)
- 🤝 [Contributing Guide](https://github.com/objectstack-ai/objectstack/blob/main/CONTRIBUTING.md)
- 🗺️ [Roadmap](https://github.com/objectstack-ai/objectstack/blob/main/ROADMAP.md)

## License

Apache-2.0 — see [LICENSE](./LICENSE).
