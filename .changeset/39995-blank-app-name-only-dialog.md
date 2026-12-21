---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): 「新建空白应用」 / "New blank app" asks only for a name, then opens the new app

Clause-②: yes (widening) — widened face: nine new `home.build.blankApp` keys in @object-ui/i18n (its TranslationKeys and all eleven locale packs)
Metadata-protocol: none

The three doors labelled "New blank app" in the console (the "Add app" entry, Home's chip and the `/ai` screen) now open a short dialog for everyone they are offered to: type a name, press Create, and the new app opens. Before, they opened the full New Package form (package ID, namespace, version and type behind Advanced) and landed on Studio's package overview, a developer screen.

Create calls what the New Package form already calls with its defaults and "Also create an app" ticked: `POST /api/v1/packages` with the package ID derived from the name as the form derives it (`com.<org>.<name>`, a Chinese name through its pinyin), the namespace derived from that ID, version `0.1.0` and type `app`, then the package's app is created and published under the namespace. The server still decides who may create: a refused create is shown in the dialog in the reader's language. The full New Package form is unchanged in Setup · Installed Apps and Studio's package doors. The locale packs gain the dialog's strings under `home.build.blankApp` in all eleven languages. The only published-contract change is that widening: nine keys added, none removed or renamed. No metadata changed. Nothing to migrate.
