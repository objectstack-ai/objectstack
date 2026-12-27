---
'@objectstack/spec': minor
'@objectstack/plugin-auth': minor
'@object-ui/auth': minor
'@object-ui/app-shell': minor
'@object-ui/console': minor
---

feat(plugin-auth,app-shell): the console draws a screen watermark where the server puts one on the session

Clause-②: yes (widening)
Metadata-protocol: added (`SessionSchema.screenWatermark`, a key of the session answer)

The console can repeat the signed-in person's name, account and the time faintly over every signed-in page, so a screenshot or a photo of the screen can be traced. The open edition has no switch for it and never shows it: nothing changes in an open deployment.

- **`IScreenWatermarkService`** (`@objectstack/spec/contracts`, registered as `screen-watermark`) says whether one organization's sessions show the mark. The open edition registers none.
- **`GET /auth/get-session`** carries `session.screenWatermark` (`{ name?, account }`) while that service says yes. The account is the person's email, else their phone number with its middle digits starred (`138****5678`), else the last eight characters of their user id. A generated placeholder address is never shown. In an impersonation session the mark names the administrator who started it.
- **The mark** takes no clicks, is hidden from screen readers and from print, and lies over dialogs and fullscreen views. The sign-in page and public forms have none. It deters and helps trace; it prevents nothing, and nothing may rely on it as an access control.
- **After a sign-in** the console now reads the session once, so what the server states on it, the active organization included, is there without a reload.
