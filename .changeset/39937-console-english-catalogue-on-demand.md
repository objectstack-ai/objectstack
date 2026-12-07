---
'@object-ui/i18n': patch
'@object-ui/react': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

perf(i18n)!: the English catalogue is fetched on demand like the others, so only a member who reads English loads it (−74 KB gzip eager)

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authored metadata, stored row or public export changes; what changes is when the `en` catalogue object becomes resident in the `@object-ui/i18n` registry, and a caller that needs it synchronously awaits `loadBuiltInLocale('en')` first -->

Who sees it: every console member whose language is not English, whose first load no longer carries the English catalogue (1,863,576 → 1,789,727 gzip bytes in the console's eager closure), and a host that calls `createI18n()` without awaiting a catalogue first.

- `@object-ui/i18n`'s registry no longer imports `en` statically. It has a loader like the other ten, and nothing is resident at module evaluation: `getLoadedBuiltInLocales()` starts empty.
- `createI18n()` installs a missing-key handler on every instance (`saveMissing` is now always on). The first lookup that misses while a catalogue of the instance's fallback chain is not resident fetches it and merges it in under the caller's `resources`, once per instance. Every built-in pack carries every `en` key, so an instance in a built-in language fetches `en` only for a key no pack has. The dev-only missing-key warning skips the miss that started a fetch and warns on the next one.
- `preloadBootstrapLocale()` loads the boot language's catalogue as before, and `en` when the boot language has no built-in catalogue.
- `@object-ui/app-shell`'s splash reads the `en` catalogue's error copy only when it is resident. `@object-ui/react`'s row-ceiling note writes its two English defaults out instead of importing the pack (pinned equal to it by its test).
- `check:eager-locale-catalogues` now admits no eager catalogue, `en` included; its counter-probe reads the eager `i18n-runtime` chunk.

**BREAKING** for a caller that creates an instance with `createI18n()` and calls `t()` before anything loaded the `en` catalogue: that first `t()` now answers the key (or its `defaultValue`), the miss fetches `en`, and the store write (an `added` event) re-renders readers bound to the store (`useObjectTranslation` binds it; a plain react-i18next `useTranslation` does not by default). A failed fetch is retried by a later miss, up to three times per instance. `getLoadedBuiltInLocales().en` is `undefined` until something loads it.
The fix for such a caller: `await loadBuiltInLocale('en')` (or `await preloadBootstrapLocale(...)` with the options you pass to `I18nProvider`) before `createI18n()`. A test suite gets every catalogue resident with `registerBuiltInLocales()` from `@object-ui/i18n/locales`.
