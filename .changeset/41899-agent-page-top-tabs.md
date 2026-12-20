---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
---

feat(studio)!: an agent's test run, runs and background runs are tabs at the top of its page; the design canvas is gone

Clause-②: no (narrowing)
Metadata-protocol: none

**BREAKING** narrowing of `@object-ui/i18n`'s `studio` namespace: the catalogue keys only the retired agent summary read are removed (`engine.agentPreview.*` other than `tryInChat` and `tryInChatTitle`, `engine.agentRun.tab.overview`, `engine.agentRun.tabsLabel`, `engine.agentRun.writeBackPill`). A host that overrides or reads one of them gets nothing back for it. No switch restores them.

A customer agent's page in Studio, for a person who holds `manage_metadata`, now has these tabs at the top: Details, Test run, Runs, Background, Referenced by, History and Source. Details is the full-width form, with the agent's on/off switch above it. Test run, Runs and Background are the panels that used to sit inside the Preview tab's canvas, each with its own `?tab=` address (`test`, `runs`, `background`), so a refresh or a shared link reopens it; the Background tab's label carries the 「未运行」 / "Not running" mark. A run is still a deliberate button press, and a draft still runs only as saved and only as a preview.

The agent has no Preview tab and no design canvas any more, and its Overview summary is removed: it repeated the form, showed skills with no flag and read memory keys the agent schema no longer has. A platform agent (`ask`, `build` and their older names), a new agent that is not saved yet, and a person without `manage_metadata` get Details, Referenced by, History and Source; on a platform agent "Try in chat" is in the page header. An old `?tab=preview` link opens Test run where it is offered and Details otherwise. The page still opens in editing and stays there after Save.

Underneath, a metadata type can now contribute tabs of its own to the item page (`registerItemTypeTabs`, between Details and Referenced by); the agent is the first. The sentence 「工具来自所关联的技能；知识依据在指令中描述。」 / "Tools come from the attached skills; grounding is described in the instructions." moved into the help text of the agent form's Skills field (`agentForm` in `@objectstack/spec`, and its en, zh-CN, zh-Hant, ja-JP and es-ES translations in `@objectstack/platform-objects`). The Studio catalogue strings only the removed summary used (`engine.agentPreview.*` other than the two "Try in chat" strings, `engine.agentRun.tab.overview`, `engine.agentRun.tabsLabel`, `engine.agentRun.writeBackPill`) are removed from `@object-ui/i18n`'s `studio` namespace; nothing outside Studio read them. That is the narrowing this change declares.

<!-- adr-0087: not-required (no-migration-prescription) the removed keys are Studio catalogue strings that only the retired agent summary read; no metadata, config or code a customer writes names them, so there is nothing to migrate -->
