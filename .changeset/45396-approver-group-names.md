---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/plugin-approvals': minor
'@object-ui/app-shell': minor
'@object-ui/console': minor
---

An app can name an approval step's approver groups in each language.

On a step that needs approval from every group (`behavior: 'per_group'`), the approval request showed each group's key, such as `finance`, in every language. The flow translations now take a name for it:

```ts
flows: { expense_signoff: { approvals: { signoff: { label: '签批', groups: { finance: '财务' } } } } }
```

The request then shows that name on the group's tally and beside each approver. The server serves it as `decision_progress.groups[].label`; `group` and `pending_approver_groups` keep the key, and a group with no translation shows as the flow writes it. `os validate` refuses a name for a group the step's approvers and fallback approvers do not carry, and `os i18n check` lists the groups still to translate. The groups an `expression` approver forms from departments, positions or teams (`resolveAs`) are known only when the request opens, so they have no key and show as before.

Studio's list of views names each view's type in the reader's language, where it showed the stored word, such as `grid`.

Clause-②: yes (widening)
Metadata-protocol: added
