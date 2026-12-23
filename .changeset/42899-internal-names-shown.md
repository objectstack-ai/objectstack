---
'@objectstack/plugin-approvals': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/plugin-charts': patch
'@object-ui/fields': patch
'@object-ui/app-shell': patch
'@object-ui/components': patch
---

fix(approvals,ui): five surfaces that showed an internal name or English to an end user now speak the reader's language

Clause-②: no
Metadata-protocol: none

- The approval timeline's system notes no longer name `excludeSubmitter`, `fallbackApprovers` or `onEmptyApprovers`. They say what the step does ("this step does not let the submitter approve their own request"), in all eleven languages. The notes of requests already open read the new words too.
- An empty dashboard widget or chart names its dataset or object by its label (`Source: Time utilization`), never by its name. With no label to show, the source line is left out.
- The avatar field's button and size hint are translated.
- The AI chat's record chip shows a placeholder while the record is read, then the record's name. A record that cannot be read is named by its object's label. The internal `object · id` pair is no longer the chip's text.
- A live state-machine block whose rule has no `label` is titled "Lifecycle of" its object, instead of the rule's name.
