---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
'@object-ui/plugin-chatbot': patch
---

feat(studio,setup): public forms, approval flows and assignment rules link between App Studio and Setup, and back

Clause-②: yes (widening)
Metadata-protocol: none

App Studio designs these three and Setup administers them, but each side only named the other in plain text.

- **Public forms.** Setup → Public forms opens App Studio to make a new form, and each row opens its form there. App Studio's form editor says beside the title whether the published form takes submissions now, with a link to switch it off or on in Setup; so does each row of its form list.
- **Approval flows.** Setup's Approval Requests and Approval History link to the flows in App Studio, and the flow list links to the requests.
- **Assignment rules.** Setup's list holds the organization's own rules, App Studio's the rules that come with apps. Each says so and links to the other.
- **The way back** leads to the page the person came from: Setup draws “Back to App Studio”, App Studio draws “Back to Setup”. Someone who may not open the other side sees no link to it.

**Widening.** The language bundles that load with their page gain keys: five in 11 languages (`settings-pages`, `setup-access`) and the App Studio bundle its own in English and Chinese. None is removed, and the first load carries none of the five. `DraftReviewPublishResult` (`@object-ui/plugin-chatbot`) gains `{ kind: 'cancelled' }`, which a host may report and need not.

**A form switched off while the publish question is open stays off.** App Studio's form editor read the switches before it asked and wrote them after the answer. It reads them again once the question is answered.

**A cancelled publish in the AI chat is no error.** Answering no to the public form question left the draft's row reading "Not published." in the error colour. The row now offers Publish again.
