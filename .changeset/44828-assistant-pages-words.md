---
'@object-ui/i18n': patch
'@object-ui/plugin-chatbot': patch
'@object-ui/plugin-designer': patch
'@object-ui/plugin-form': patch
---

fix(console): the assistant, the app pages and the embeddable form speak the reader's language

Clause-②: yes (widening)
Metadata-protocol: none

These texts were written in English for everyone. They now come in every language the console ships. They are fetched when one of the three is first on the page, so the console's first page does not grow. A component used without a language provider keeps its English.

- **Assistant.** The line under a running answer, the headings of a tool call's payload, how many sources an answer used, and what became of a decision on a waiting action: being sent, approved, rejected and why, refused, or failed. A message the server wrote is still shown as it is.
- **Create and edit app pages.** The messages after a save, a draft and a refused name, the page of an app that is not there or cannot be read, and the example title, logo and row buttons of the wizard.
- **Embeddable form.** Every line around the fields, the refusals and the thank-you page, wherever the form's author wrote no `texts` of their own. The author's text still wins.

For hosts of `@object-ui/plugin-chatbot`: a `ToolDecisionState` can carry the new optional `sentence`, which says which of the card's own sentences to draw in place of `message` (`useHitlInChat` sets it beside every English `message` it writes, and its messages are unchanged). A host that writes its own `message` into a copy of such a decision leaves `sentence` out of the copy. `ToolInput` and `ToolOutput` take an optional `heading`.

Some English changes with it: one source is counted in the singular ("Used 1 source"), a decision handed in without a message reads "Approving…", "Rejecting…", "Approved — action executed." or "Rejected.", a tool call with nothing to decide says "This call has no action waiting for a decision.", and the embeddable form's thank-you title reads "Thank you!" and its button "Submitting…".

On a narrow screen the wizard's buttons wrap onto a second row instead of leaving the card, and the embeddable form's footer no longer squeezes its link and its icons.

Three translations from the change before this one read more naturally: two German sentences (the hint of a new filter tab, a related list the reader may not see) and the Chinese words for an empty signature.

Nothing to migrate.
