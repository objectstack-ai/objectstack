---
"@objectstack/lint": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

fix(studio): the object editor says in the author's language why a save is refused, and asks once before a field is deleted

Clause-②: no
Metadata-protocol: none

- **Refusals.** When a formula, a field condition or a validation rule reads a field the object does not have, or a formula, roll-up, relationship or choice field lacks the setting it works by, the refusal now carries a sentence in the language of the request (`userMessage`), in every platform locale. Studio shows that sentence and a **Show me** button for the field. The raw text, with its paths and engine source, is under **Developer details**. A finding on a field's expression or condition now has the field's key path (`objects.<object>.fields.<field>.expression`) instead of a line of prose. Rule ids and verdicts are unchanged.
- **Changes to stored data.** The server's list of what a save would lose reads as one sentence per change, with the field's label, in English and Chinese.
- **Formula fields.** A formula field with no formula is caught before Save, as a choice field without options is.
- **Deleting a field.** Studio looks up what uses the field first. If a formula, condition, validation rule or action needs it, the first dialog names that place and offers no Delete. Otherwise the same dialog names the stored values that go, and any list view, form, flow, report or dashboard that shows the field. That is the only question: Save no longer asks again, and no browser `confirm` box opens.
- **Smaller texts.** The hint under an empty Studio list quotes the button as it reads. The example in an empty value expression fits the field's type. A value made from a Chinese option label is one word (`待到访` gives `daidaofang`, not `daidao_fang`); values already saved do not change.
