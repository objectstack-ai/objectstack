---
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
---

fix(app-shell): the app AI page's first question box offers the model picker

Clause-②: no
Metadata-protocol: none

When two or more AI models are offered, the conversation composer shows a model picker, but the first question box on an app's AI page (`componentRef: 'ai:chat'`) did not, so the first question always went to the default model. The box now shows the same picker under the same rule (no picker for a single model), and the model picked there is the one the conversation that follows keeps. `@object-ui/plugin-chatbot` now exports `ModelPicker` and the `ChatbotModelOption` type, and `ChatDockConversation`'s `renderEmptyState` receives the held model choice as a second argument.
