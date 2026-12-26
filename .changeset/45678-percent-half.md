---
'@object-ui/core': patch
'@object-ui/fields': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-form': patch
'@object-ui/plugin-grid': patch
'@objectstack/spec': patch
---

fix(ui): a percentage that ends on a half is rounded up, never shown a tenth too low

Clause-②: no
Metadata-protocol: none

A share of 23 out of 80 is 28.75 %, and at one decimal it read `28.7%`. It now reads `28.8%`, half away from zero, as every other number is rounded. The fraction was multiplied by 100 in binary, which gives 28.749999999999996, and rounded after that. The scaling now moves the decimal point of the number as it is written, so it is exact.

- **`@object-ui/core`**: `percentDisplayValue` and `formatMeasure`: report and dashboard tables, totals and figures, the report's export, and the value axis of a chart over a percentage.
- **`@object-ui/fields`**: the percent cell and the percent field. The field's box shows a stored 0.07 as `7`; it showed `7.000000000000001`.
- **`@object-ui/plugin-grid`**: the footer's "percent filled" and "percent empty", and the text a copied percent cell puts on the clipboard.
- **`@objectstack/spec`**: `deriveColumnSummary` answers `percent_empty` as the empty count divided by the count. `1 − percent_filled` left a rest: 77 of 80 filled gave 0.03749999999999998. Its meaning is the same.
- **`@object-ui/plugin-dashboard`**: the change against the period before. A fall that ends on a half is rounded by its size, as a rise is: down 57.5 % reads 58 %. A change too small to show as a whole percent keeps its direction: up 0.4 % showed as down 0 %.
- **`@object-ui/plugin-form`**: the fill rate of a form's analytics.

A value that is really below the half, such as 28.7499 %, still reads `28.7%`.
