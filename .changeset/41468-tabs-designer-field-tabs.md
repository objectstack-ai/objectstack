---
'@object-ui/app-shell': patch
---

fix(app-shell): Studio's 「Configure tabs」 offers no tab for a child a field tab draws

Clause-②: no (designer reads an existing key)
Metadata-protocol: none

Since a record-page field tab (`fieldTabs`) can name a field group that places a child (`fieldGroups[].relatedList`), the record page draws that child's table inside the field tab and draws no related-list tab of its own. The record-tabs editor still listed a separate tab for the child, one the page never draws. The editor now asks the record page's own tab synthesis which lists sit in a field tab and leaves them out; a parent with no `fieldTabs` is unchanged.
