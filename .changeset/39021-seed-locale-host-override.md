---
'@objectstack/runtime': patch
---

feat(runtime): a host can choose the boot seed's locale with `OS_SEED_LOCALE`

Clause-②: yes (widening) — @objectstack/runtime reads a new host environment variable, OS_SEED_LOCALE (boot seed and dev hot-reload seeder only), and the exported describeSeedLocale also accepts the boot seed's answer; nothing is removed or renamed
Metadata-protocol: none

The first boot on an empty database seeds the `Seed.locale` datasets for the app's `i18n.defaultLocale`. A local or self-hosted Chinese demo of an app whose default is `en` therefore always started with the English sample data, and the only way round it was to change `defaultLocale`, which also changes every user's default interface language.

Set `OS_SEED_LOCALE` (for example `OS_SEED_LOCALE=zh-CN`) and the boot seed, plus the `os dev` seeder for objects added while it runs, load for that locale instead. `i18n.defaultLocale` and the interface language are untouched. Installs, reseeds and the replay that seeds each new organization keep their own order: the organization's language setting, then the user's language, then the app's default.

When the datasets declare locales and none of them lists the tag, the boot seed writes nothing, the banner's `Seeds:` row counts it as rejected, and the log names the declared locales. A fallback set that does not list the tag does not count. When no dataset declares a locale, the variable changes nothing and the boot logs one warning. With the variable unset, nothing changes. Nothing to migrate.
