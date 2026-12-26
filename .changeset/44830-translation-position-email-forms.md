---
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
---

feat(studio): the translation, position and email template pages say what to enter in the author's language

Clause-②: yes (widening)
Metadata-protocol: none

- `translation` now has a declared form (`translationForm`, in `METADATA_FORM_REGISTRY`): its name, label and language, with plain help in all eleven languages. Its texts stay in the table and the JSON view below the form, or in the Source tab of the environment's own item page.
- Every row of the position and email template forms has a help line that says what to enter. A row without one showed the English text of its schema.
- The variables and the sender of an email template are drawn from declared rows, so their boxes and the kinds of value are named in the author's language too.
- The help of a book group's page list says what emptying it does.
- Two help texts of the connector page name the right place: the retry block in French, and the Setup app in Russian.
- The knowledge source page uses one word for a passage in German and one for the store in French.
