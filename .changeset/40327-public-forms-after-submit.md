---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'create-objectstack': patch
---

feat(console): Setup › Public forms says where each form's submissions go, with a link to the routing recipe

Clause-②: yes (widening)
Metadata-protocol: none

A submission to a public form arrives with no owner and tells nobody unless the object's automation routes it, and the page never said so. Each row now carries a 提交后 / After submit line: the assignment rules the evaluator runs on the form's object (a package's declared rules minus those the activation ledger switches off, plus the organization's own Setup › Assignment Rules records), and the running flows started by the record's creation that send a `notify` (as `GET /automation/_status` reports them, never by the definition's status alone). It reads 「无分配规则 · 无提醒流程」 when there are none, names them otherwise, and links the recipe ("Queues and assignment rules → Tell the person who received it") while either half is missing. A failed read says 「无法读取」, never "none", and leaves the rest of the page working. Seven `publicFormsSetup.afterSubmit*` keys in every pack. The blank template's README gains "Route form submissions to an owner".
