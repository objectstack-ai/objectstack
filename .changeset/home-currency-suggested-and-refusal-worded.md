---
'@object-ui/console': patch
'@object-ui/i18n': patch
'@objectstack/objectql': patch
'@objectstack/service-settings': patch
---

feat(console): the default currency is suggested, never stored unasked, and the refusal of an amount says where to choose it

Clause-②: yes (widening)
Metadata-protocol: none

Ruling record 8142681234 on objectstack#46460. The server stores no guessed
currency for a new organization any more, so the console is where an
administrator meets the empty field, and the engine's refusal is what a person
who saves an amount first reads.

The console:

- The first-run checklist's basics form and the Language & Region page show a
  suggested currency in an empty Default currency: the currency of the
  organization's stored language when one is stored, else of the browser's
  language. A language without a country (`en`, `es`) suggests nothing unless
  it is one country's language (`ja`, `ko`).
- The line under the field says that the suggestion is not saved, and when the
  currency becomes fixed: at the first exchange rate, or the first record in an
  object with converted amounts. Such a record may be stored before any
  currency is chosen (it saves without an amount), so for an unset currency the
  line says that the choice is then fixed from the moment it is saved.
- On the Language & Region page the suggestion is not an edit: it shows no
  unsaved-changes bar, and saving another setting on the page does not store
  it. One Confirm button stores it alone; a currency chosen by hand is an
  ordinary edit.
- In the first-run checklist the suggestion is a pre-filled field of the
  basics form: it is stored with that form's Save, where the administrator
  sees it with the line under the field. The form's opening line now says the
  suggestions come from the language and the browser (one changed sentence,
  `prefilled`, in each pack).
- Four new keys in the eleven locale packs:
  `console.settingsView.currencySuggestedNote`, `currencyUnsetNote`,
  `currencyChangeableNote`, and `currencySuggestedConfirm`.

The refusal `ERR_HOME_CURRENCY_UNSET`:

- `@objectstack/service-settings` words it in the eleven languages of its
  copy: the record was not saved, why, and where the default currency is
  chosen, by the Setup menu's and the page's own labels in that language. The
  language is the caller's, else the one the write carries for the
  organization, else the organization's stored language, else English.
- `@objectstack/objectql` gains no engine method. The reading a host
  registers with `ObjectQL#setHomeLocalizationResolver` may carry one optional
  member, `unsetCurrencyWording`, and the package exports its types
  `HomeCurrencyUnsetWording`, `HomeCurrencyUnsetWordingInput` and
  `HomeCurrencyUnsetRefused`. With none given, or when the wording answers
  nothing or throws, the refusal carries the English sentence it carried
  before.
- `@objectstack/service-settings` gains one public method,
  `SettingsService#homeCurrencyUnsetWording(input)`, which answers that
  sentence. The engine's own plugin asks the `settings` service for it at a
  refusal.
- The refusal's `code`, status (400) and fields (`object`, `field`, `setting`)
  are unchanged. Only its `message` changes where the settings service is
  composed; a caller that matched on the English text must match on `code`.
