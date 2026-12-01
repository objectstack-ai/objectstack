---
'@objectstack/spec': patch
'@objectstack/service-automation': patch
---

docs(spec): the screen-input refusal's `fields` carries one entry per finding, not one per field

Clause-②: no
Metadata-protocol: none

The `AutomationResult.fields` contract comment, the `TriggerFlowResponseSchema` `data.fields` description and the flows guide said a `400 INVALID_SCREEN_INPUT` refusal carries one `error.details.fields` entry per violated field. It carries one entry per finding, so one field can carry two: a `required` `record_link` field sent `null` breaks both `required` and `invalid_value`, and a value above a field's `max` but below its larger `min` breaks both bounds. For `unknown_field`, `field` is the key the caller sent, not a declared screen field name. A runner that sizes its error display by one row per field groups the entries by `field`. The `ScreenInputIssue.code` comment now points at `error.details.fields`, where these codes travel. Text only: the response is unchanged.
