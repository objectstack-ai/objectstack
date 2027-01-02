---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(marketplace): an organization's own app with only pre-releases can be installed from its card

Clause-②: no
Metadata-protocol: none

- Marketplace, "Your organization": the card of an app that has no release yet shows its newest pre-release, marks it as one, and installs exactly that version. It reads the pre-release from the new field `latest_prerelease` of the control plane's answer. With a control plane that does not send the field yet, the card is as before.
- An install that is refused because the app has only pre-releases (`PACKAGE_HAS_NO_RELEASE`) says so, and no longer that a name is taken.
- An app that has a release is shown and installed as before.
