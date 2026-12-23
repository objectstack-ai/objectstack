---
'@objectstack/scenarios': patch
---

Clause-②: no
Metadata-protocol: none

The scenario runner and the gallery exporter now check the screens a person uses.

`objectstack-scenarios run` reads each build it authored for three things and shows them in a row of their own, `Build · screens`, beside the Build figure and never in it: no action offered to a person asks for raw JSON, every menu entry opens something the app declares, and, with `--lang zh`, every label, option, help text and message a user reads is Chinese. Each failure names its item. The build prompts state these requirements, and with `--lang zh` they ask for Chinese screens, dataset labels included; before, that flag translated the card's own text only.

`exportGallery` (`@objectstack/scenarios/export`) offers an app only when these checks pass on the build it ships, always in Chinese, and when its browser checks pass on the app it boots for the screenshots: every menu entry opens without an error or an empty screen, the dashboard's figures equal the ones computed from the card's seed, and the create form is filled in and saved with its detail lines. An export without screenshots exports no new app, because a check that did not run is not a pass; it still keeps an app exported earlier with screenshots. `gallery-refresh` now runs the cards with `--lang zh`.

A custom `ScreenshotBrowser` must now also answer `read`, `tiles` and `create`, and a custom `CaptureScreenshots` must return its checks in `screens`, or the app is refused.
