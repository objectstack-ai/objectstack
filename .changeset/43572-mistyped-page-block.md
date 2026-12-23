---
'@objectstack/lint': patch
'@object-ui/react': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(pages): a mistyped block name is caught at the save, and users of the page no longer see a red box with JSON

Clause-②: yes (widening)
Metadata-protocol: none

Saving a page that holds a block named `object-metirc` now answers with a warning: no component has this name, did you mean `object-metric`? The page is still saved. `os validate`, `os lint` and `os build` print the same warning. A name that resembles no component, such as `acme-weather`, is a custom block and gets no message.

In Studio, the block's Type field is now a list you can search by the block's name in your language or by its technical name. A block that is not in the list keeps its name, and a custom name can still be typed. When the name is close to a known block, one line under the field names that block.

A user of the published app who meets such a block now reads one sentence, in their own language, that this part of the page can't be shown. Before, they saw a red box in English with the block's JSON. The person building the page still sees the details in Studio's design canvas and preview, and in a development build.

New text key `element.component.unavailable` in all eleven languages. No metadata changed. Nothing to migrate.
