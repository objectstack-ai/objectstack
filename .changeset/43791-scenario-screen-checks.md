---
'@objectstack/scenarios': patch
---

Clause-②: no
Metadata-protocol: none

The scenario runner and the gallery exporter now check the screens a person uses.

`objectstack-scenarios run` reads each build it authored for three things and shows them in a row of their own, `Build · screens`, beside the Build figure and never in it: no action offered to a person asks for raw JSON, every menu entry opens something the app declares, and, with `--lang zh`, every label, option, help text and message a user reads is Chinese. Each failure names its item. The build prompts state these requirements, and with `--lang zh` they ask for Chinese screens, dataset labels included; before, that flag translated the card's own text only.

An answer now also cites an object by the label the build under test gives it, its Chinese translation included: `来源：发票` cites the invoice object of a build that calls it 发票, where only the card's own English names counted before. A label two objects share cites neither by itself, and a label counts only inside a source line. An ask-back may name a measure by its label in the build too (`asked-back` revision 5). Each Run half of a run record holds the labels it was graded with (`buildLabels`), and the exporter grades the recorded answers by them.

`exportGallery` (`@objectstack/scenarios/export`) offers an app only when these checks pass on the build it ships, always in Chinese, and when its browser checks pass on the app it boots for the screenshots: every menu entry opens without an error or an empty screen, the dashboard's figures equal the ones computed from the card's seed, and the create form is filled in and saved with its detail lines. An export without screenshots exports no new app, because a check that did not run is not a pass; it still keeps an app exported earlier with screenshots. `gallery-refresh` now runs the cards with `--lang zh`.

A custom `ScreenshotBrowser` must now also answer `read`, `tiles` and `create`, and a custom `CaptureScreenshots` must return its checks in `screens`, or the app is refused.
