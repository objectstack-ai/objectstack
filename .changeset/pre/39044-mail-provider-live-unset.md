---
'@object-ui/console': patch
---

fix(console): a settings key at its manifest default reads unset while the server states nothing is in use for it

Clause-②: no
Metadata-protocol: none

On a fresh install, Setup › Mail Delivery showed the Provider select as SMTP, with an empty Host and port 587, under a banner saying no mail leaves the machine and the live transport is the development log. The select showed the manifest default (`provider: { value: 'smtp', source: 'default' }`), not what runs.

The settings page now reads the namespace's `live` statement: a key whose value comes from the manifest default (`source: 'default'`) while the server states nothing is in use for it (`live[key].source === 'none'`) shows as unset. Mail's Provider select reads its "Select…" placeholder, and the SMTP rows, visible only for `smtp`, stay hidden until a provider is chosen. A save is checked on what the page shows, so a save that leaves the provider unset is blocked on Provider until one is picked (choose "None (log only)" to keep logging). A provider somebody saved is shown as saved, whatever is live; the banner states the live one. Nothing the server serves or stores changes.
