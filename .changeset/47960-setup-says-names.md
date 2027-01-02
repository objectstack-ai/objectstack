---
'@object-ui/app-shell': patch
'@object-ui/plugin-list': patch
---

fix(console): Setup says names where it showed stored values (#47960)

Clause-②: no
Metadata-protocol: none

- The sharing rules an application ships are listed in the words of the rule form: the kind of recipient, who it is, and the access level. A rule for the business unit on a record says so, where it read like a rule for a user.
- The Clone dialog of such a rule says the same, names the rule and the object by their labels, and shows the condition as a sentence in place of raw JSON.
- A view for "mine" that compares a text column with the signed-in user's id shows that person's name in its condition. This covers "Granted to Me" of sharing details, "My Profile" of users and "My Pending" of approval requests.
