---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

The console tells the person who started a flow, or answered one of its screens, how many of its records were not created and why. A flow step that creates a list of records succeeds when some or all of them are refused, so the success toast alone read as if every record were there. A warning now stands beside it: "Records not created: 3 of 5", with the first refusal's reason, in all eleven languages.
