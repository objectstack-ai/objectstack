---
'@objectstack/plugin-email': patch
'@objectstack/example-starter': patch
---

fix(plugin-email, example-starter): the invitation mail prints its expiry the way a person writes it, and the starter app has one name in every language

Clause-②: no
Metadata-protocol: none

- **The invitation mail.** Its expiry line printed the time zone's code: 「2026年12月25日 GMT-8 03:08:39」 in Chinese, "December 25, 2026 at 3:08:39 AM PST" in English. It now prints the day and the time alone, in the organization's time zone as before: 「2026年12月25日 03:08:39」, "Dec 25, 2026, 3:08:39 AM". The same holds in Japanese and Spanish, in both the HTML and the text body. The `datetime:long` format itself is unchanged for every other template.
- **The starter app.** In all ten translated languages its package had one name and its app another: 入门示例 and 入门应用 in Simplified Chinese, Starter-App and Starter in German. The package and its two permission sets now carry the app's name, so the marketplace, the install wizard, the menu and the permission screens agree. English already did.
