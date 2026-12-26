---
'@object-ui/fields': patch
'@object-ui/components': patch
'@objectstack/rest': patch
'@objectstack/service-storage': patch
---

fix(fields,components,rest,service-storage): a full line of long text stops before the character counter, and a failing i18n service behind a refusal is logged

Clause-②: no
Metadata-protocol: none

- A long text box, an HTML box and the rich text and Markdown editors with a length limit keep room at the end of each line for the character counter, also where no full-screen button is drawn. A line that filled the box ran under the counter. The room is set by the limit, never by what is typed, so nothing moves while a person types, and a box with no limit is unchanged.
- When the i18n service fails while a public form or an anonymous file write is refused, the server logs one warning that says so. The refusal the visitor gets is unchanged. The warning names no language tag, header or submitted value.
