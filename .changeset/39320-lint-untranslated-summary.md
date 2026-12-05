---
'@objectstack/cli': patch
---

feat(cli): default `os lint` summarizes missing translations in non-source locales in one line instead of listing them

Clause-②: no
Metadata-protocol: none

Who sees it: a developer running `os lint` on a project whose `i18n.supportedLocales` declares more than its source language.

- **Default `os lint` lists no non-source-locale gap as an issue.** Every missing translation in a locale other than the source locale leaves `issues` and is counted in one console line, ``translations: N locales have untranslated keys (M missing) — run `os i18n check` for the list``, and in a new `--json` field outside `issues`, `untranslated: { locales: [{ locale, missing }], missing }` (`{ locales: [], missing: 0 }` when nothing was left out). Translation completeness is reported by `os i18n check`, which is unchanged.
- **What stays an issue:** a gap in the source locale (`i18n/missing-*`, error), and a bundle that references metadata which does not exist (the translation-reference rules, unchanged).
- **`--i18n-strict` reports exactly as before:** every gap, in every declared locale, is an error issue, and `untranslated` is empty.

**Behaviour change for `os lint --strict` users.** A non-source-locale gap was a warning, so `os lint --strict` failed on it (exit 1). It is no longer an issue, so the same project now passes `os lint --strict`. A CI job that relied on `os lint --strict` to fail on an incomplete translation should add `--i18n-strict` (`os lint --strict --i18n-strict`) or run `os i18n check --strict`.
