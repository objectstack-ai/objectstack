---
'@objectstack/spec': minor
'@objectstack/service-settings': patch
'@object-ui/fields': patch
---

fix(ui): a country picked in an address stores the same English name in every browser

Clause-②: yes
Metadata-protocol: none

- An address stores the code and the English name of the picked country. The name came from the browser's own language data, which names Hong Kong, Macao, Palestine and the Falkland Islands differently from one browser to another (`Hong Kong`, `Hong Kong SAR China`), so one country could be stored under two names and a filter or rule on the name found only one. It now comes from one fixed list.
- The four are stored as `Hong Kong`, `Macao`, `Palestine` and `Falkland Islands`. Every other country keeps the name it had.
- Stored addresses are not rewritten. One that holds the other English name (`Hong Kong SAR China`, `Macao SAR China`, `Palestinian Territories`, `Falkland Islands (Islas Malvinas)`) now shows the country in the reader's language, where some browsers showed the English name. To find every address of a country, filter by `countryCode`.
- The country list in US English, and the English country names in Settings, show the same names.
- New export: `ISO_3166_ALPHA2_ENGLISH_NAMES` in `@objectstack/spec/shared` and `@objectstack/spec/browser-safe`, the English name of every code in `ISO_3166_ALPHA2_CODES`.
