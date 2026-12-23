---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): the Background tab says when an agent's runs will fail, and names the object and fields by label

Clause-②: yes (widening)
Metadata-protocol: none

The status strip of an agent's Background tab stayed green ("Running in the background") while the bound AI service account could not read the write-back object or edit the field, so every run would fail. It is now amber and says so, "Background runs are on, but they will fail", with the "Assign permissions" link for an administrator. The latest run and the 24-hour count stay under it. When the agent is not running for another reason, that reason is still what the strip shows.

The tab and its "Choose an AI service account" dialog also name the write-back object and fields by their labels in the reader's language instead of their API names. A name with no label is shown as it is. The trigger's condition stays as written.
