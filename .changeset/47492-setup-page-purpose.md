---
"@object-ui/app-shell": patch
"@object-ui/plugin-list": patch
"@objectstack/service-settings": patch
---

feat(console): Setup pages that the system keeps say what they are for

Clause-②: yes (widening)
Metadata-protocol: none

- **Page header.** In Setup, a page that lists what the system keeps (`managedBy: 'system-data'` or `'engine-owned'`, such as Search Terms or Knowledge Sync State) shows the object's description under its name all the time. It wraps instead of being cut, and on a phone it stands under the page's top row. It is no longer repeated in the ⋮ menu. Every other list keeps its description in ⋮.
- **Empty state.** An empty Search Terms page offers **Preview Terms** beside the add-record button, to readers who may run it. For this, `ListView` takes a new optional React prop, `emptyStateAction`: a node that the host draws in the empty state of a list that no search or filter of the reader emptied. Without the prop, nothing changes.
- **Settings pages.** Mail, SMS, company, localization, sign-in, file storage and AI settings say what they are for, when to change them, and whether they affect the whole system or only this organization, in all eleven languages.
