---
'@objectstack/plugin-webhooks': patch
'@objectstack/service-messaging': patch
---

feat(webhooks): a webhook saves without a Definition, its form help is in an administrator's words, and HTTP deliveries show their status as a label

Clause-②: yes
Metadata-protocol: none

- **Definition is optional.** `sys_webhook.definition_json` is no longer required. A webhook created in Setup, or with `POST /api/v1/data/sys_webhook`, with no definition used to be refused (`400`, `required` on `definition_json`; typing `{}` passed). It is now saved, and it delivers exactly as a webhook whose definition is `{}`: every reader of the column already took an absent value that way. A column the platform created is already nullable (ADR-0113), so there is nothing to migrate. A database whose column was created `NOT NULL` before ADR-0113 now reports it as drift (`relax_not_null`, needs confirmation); until it is relaxed with `os migrate apply`, saving a webhook without a Definition there fails at the database instead of with the old `required` error.
- **Help text.** The help under Name, Object, Triggers, Target URL, Active, Definition, Custom Headers, Signing Secret, Managed By and Customized no longer names `snake_case`, `bulk_update` / `bulk_delete`, `sys_secret`, the signature header or a spec package path. It says what to enter and what happens, in every shipped locale.
- **Delivery status labels.** `sys_http_delivery.status` is now a select over the same five stored values (`pending`, `in_flight`, `success`, `failed`, `dead`), so Setup → HTTP Deliveries shows Waiting to send, Sending, Delivered, Failed and Given up, translated. Stored values, filters, saved views and the API answer are unchanged; the field's served `type` is now `select` and carries its `options`. A newly created table sizes the column as every select is sized (`varchar(255)`); an existing `varchar(16)` column is left as it is and reports no drift.
- **Error column.** The Recent and Pending delivery lists show the Error column, as Failures already did, so a delivery waiting for its retry shows why the last attempt failed.
