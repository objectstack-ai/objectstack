# Settings that an app package declares: design

**Status**: accepted for objectstack#48395. The maintainer settled the three open points on 2027-01-02 (ruling 8307242369, part 9).

Read and run on `main` at 8890a8aac, 2027-01-02. "Ran" means a real server on SQLite with a scratch file that registered the page; "read" means read in the code only.

## In short

- An app package may carry one key, `settings`, in its manifest: one page of switches and numbers. It is a strict part of `SettingsManifest` (ADR-0007), not a second form.
- The platform registers the page when the package is registered, on every way in. Values stay in `sys_setting`, one row for each organization.
- An administrator finds the page under *Setup*, in the "Apps & AI" group. The rights are the ones of today.
- A hook, an action or a job reads the values with `ctx.settings.read()`. It takes no address, so it answers this app's settings and nothing else.

Most of the page exists already. In the run, a package with one switch and one number got its page in English and Chinese, a save for one organization, the limits, and a 403 for an ordinary member. Missing are the key, the registration, the read for bodies, and the words of an app.

## 1. What an author writes

File `src/hotservice.settings.ts`, handed to the package's manifest: `defineStack({ manifest: { …, settings: hotServiceSettings } })`. One object for each package, because a package has one page and one manifest. As a key beside `manifest` it would need its own rule for two modules that each bring a page. An app made of several packages (`packages[]`) may have one page for each of them. A customization package (`<app>.custom`) may not carry the key.

```ts
export const hotServiceSettings = defineAppSettings({
  label: 'HotService',
  description: 'How solved tickets are closed.',
  icon: 'timer',
  specifiers: [
    { type: 'toggle', key: 'auto_close', label: 'Close solved tickets by themselves', default: false },
    { type: 'number', key: 'auto_close_days', label: 'Days until a solved ticket closes',
      description: 'Counted from the day it was solved.', default: 7, min: 1, max: 90, step: 1 },
  ],
});
```

The Chinese words stand where the app's other words stand, in its translation files:

```ts
'zh-CN': { settings: {
  title: '热服务', description: '已解决的工单如何关闭。',
  keys: { auto_close: { label: '自动关闭已解决的工单' },
          auto_close_days: { label: '解决后几天关闭', help: '从解决当天算起。' } } } }
```

The schema is picked from `SettingsManifestSchema` and `SpecifierSchema`, so one source stays. Any other key is refused by name.

| Part | In an app | Reason |
|---|---|---|
| `toggle`, `number` with `min`, `max`, `step` | yes | What the card asks for. |
| `label`, `description`, `icon`, `default` | yes; `default` is required | A body then always gets a value, never "nothing". |
| `text`, `select`, `group`, `visible` and the other types | later, each by a small card | The platform can do them. Each adds a rule for updates (an option that goes away). |
| `namespace`, `version`, `category`, `order` | no | The platform sets them (sections 2 and 7). |
| `scope`, `availableScopes`, `lockable` | no; always the organization | The card says the value belongs to the organization. |
| `readPermission`, `writePermission` | no | Section 5. |
| `password`, `encrypted` | no | The reader hands values to app code. A secret needs its own design. |
| `action_button` (a test action) | no | Its handler is plugin code, and an installed app runs none. |
| An environment variable | nothing to write | ADR-0007 lets the operator of a server pin any key. That stays: the page shows the value as locked. |

`manifest.configuration` was removed in protocol 17 because nothing read it, with the note that such a surface needs "an enforcing reader first". So the key and its reader land in one pull request (section 10), and that note then points to `manifest.settings`.

## 2. Names

The author writes no namespace. The platform makes it from the package id: `app_`, then the id with `-` as `__` and `.` as `_`, then one `_`. `com.example.hot-service` becomes `app_com_example_hot__service_`. Two different ids never give the same name, and the result fits the namespace rule of the spec.

- **Two apps** cannot meet, because a package id is unique in an installation. The package's short `namespace` would not do: packages of one vendor may share it, and another app may take it after an uninstall and would then find the old values.
- **An app and a platform plugin** cannot meet either. `registerManifest` refuses a namespace that starts with `app_` from anybody but the package registration. No plugin in this repository uses one.
- **The variable** of a key is `OS_APP_COM_EXAMPLE_HOT__SERVICE__AUTO_CLOSE_DAYS`, which is no variable of the platform's own. Two apps never share one either: the `_` at the end of the namespace puts `__` before the key, and a key of an app may not contain `__`. Without that, key `crm_days` of `com.example` and key `days` of `com.example.crm` would read the same variable.

What is refused, and when: a wrong declaration (unknown key, a key with `__` in its name, no default, a default outside its limits, the same key twice, a name over 64 characters) at `os validate` and `os build`, at the install, and at the start from an artifact. The 64 characters are what `sys_setting.namespace` holds; they leave 59 for the package id, where a hyphen counts twice. Without the check the page would stand and no value could be saved. There is no name conflict left to refuse.

## 3. How the declaration arrives

Every way ends in `ObjectQL.registerApp`, which tells its listeners once the package stands (`packages/objectql/src/engine-registration.ts:416`, `onPackageInstalled` in `registry.ts:2155`). The settings plugin subscribes in its `start()` (`settings-service-plugin.ts:340`), takes the packages that are there already, and then follows the notices of install, uninstall, enable and disable. It registers through `SettingsService.registerManifest` (`settings-service.ts:1606`). Three things to build there:

- **Taking a page away.** `SettingsService` can only add a manifest today. It gets the counterpart `unregisterManifest`, for uninstall, for disable, and for an update that drops the key.
- **A registration that is rolled back** must take the page back too (`recordRestoreOnRefusal`).
- **The notice is only a hint.** It may name an id without a package record, or a package that is switched off. So the listener reads the record, and registers a page only for a package that is there and enabled.

| Way in | Path to `registerApp` | Checked |
|---|---|---|
| `os start` from an artifact | `standalone-stack.ts:1343`, then `app-plugin.ts:758` | ran |
| `os dev` | builds the same artifact, then the same path | read |
| Install on a running server of one's own | `marketplace-install-local-plugin.ts:4734` | ran with the package in the request, not from the marketplace; the page was there without a restart |
| The next start of that server | the same file, line 2756, from `OS_HOME/installed-packages` | ran |
| Hosted environment | `app-plugin.ts`, as above | answered by triage, see below |

**Older platforms.** The start from an artifact refuses the unknown key `settings` by name. The install with the package in the request accepted it and said nothing. So `os build` must refuse an app with settings that does not name the platform release it needs (`engines.platform`); the install already checks that range.

**The hosted environment** (triage's answers on the card, 8307710639)

| Question | Answer |
|---|---|
| How is an installed app registered there? | Through `AppPlugin` of this repository, so the page comes up as on a server of one's own. |
| Is a key kept that the cloud does not know? | Not in a flat app: its publish stores a fixed list of manifest keys, and `manifest.settings` is dropped. An app of several packages keeps it. objectstack-ai/cloud#6682 adds the key. |
| Is the settings plugin started, and is *Setup* the same one? | Yes, in every environment. |
| One organization, or several? | One. Jobs of an installed app run on the plans with scheduled work, and not on Free. |
| Is the release in `engines.platform` compared? | No. The install and the publish judge the protocol major only, this one and the one before. |

So until the cloud card is done, a flat app published there has no page, and `ctx.settings.read()` in its scripts is refused with a sentence that says so.

**An older hosted environment** takes an app with settings, because nothing there compares the release (read, not run). It shows no page. A hook, an action or a job that names `settings.read` is not registered there, because that release does not know the capability: the server's log has a warning, and the script never runs. The rest of the app works. So an author publishes an app with settings there only once the environments have the release.

#48351 touches this at one point. It is about keys at the top of the built stack that the start from an artifact drops. `settings` stands in the manifest of its package and does not take that road, so neither card waits for the other.

## 4. Uninstall, disable, update

| Event | Page | Saved values |
|---|---|---|
| Uninstall | goes at once | stay, unused |
| Install again | comes back | count again (ran: 21 was still there) |
| Disable | hidden while the package is off, also after a restart. An installed app itself cannot be switched off today (422); a module of it can, and so can a package one owns | stay |
| Update | the new declaration | stay (ran: update on a running server, and a new version at a restart) |

What an update finds, with what the platform does today and what the design does:

| Change in the new version | Today (ran) | Design |
|---|---|---|
| A key goes away | the row stays, unused | the same; if the key comes back, it counts again |
| A key is renamed | a new key at its default | the same in the first version; carrying the value over belongs to upgrade scripts (#48137) |
| Limits get narrower than the saved value (14 saved, maximum now 10) | 14 is still handed out | the nearest allowed value, 10 |
| The type changes (14 saved, now a switch) | 14 is still handed out | the default |

"Nearest allowed" means inside `min` and `max` and on the grid of `step`, counted from `min` (or 0) as at a save. Halfway between two, the lower one counts. So a saved 14 under a new `step` of 5 from 1 becomes 16.

The saved row is never rewritten by an update. The judgement is made in the one resolver, for app namespaces, so page and body read the same value. Its answer names this state beside "saved" and "default", and carries the saved value too. The page says beside the field what is saved and why it does not count, until somebody saves a new value. In the run, another key of the page could be saved meanwhile.

**Editable copies: refused in the first version (read).** A copy (`installModes: unmanaged`, or a duplicate) is written item by item and never goes through `registerApp`, so it would get no page while its copied hooks still ask for the values. Therefore:

- `settings` gets the class `uncopyable` in `UNMANAGED_INSTALL_KEY_DISPOSITIONS`. `os validate` then refuses an app that has settings and allows `unmanaged`, and the install refuses it too. The sentence is the key's own: today's sentence of that class speaks of items another package owns.
- The duplicate refuses a source that carries `settings`, before it writes anything.

An app is `managed` unless it says otherwise, and HotSRM, HotCRM and HotERP say nothing else. A package offered as a template must allow copies, so a template cannot have settings. Giving copies a page of their own can follow later as its own card, about 400 lines (estimated from reading): the copy has to keep the declaration, get its page at the install and at each start, take the translations over, and its hooks have to be known as its own.

## 5. Who sees and changes them

Today `setup.access` opens a settings page and `setup.write` saves it (`settings-service.ts`, `assertPermitted`). Platform administrators and administrators of an organization hold both; an ordinary member holds neither. In the run, the member got 403 for reading and for saving, an empty list of pages, and no *Setup* in the browser.

An app's page uses these two and declares none of its own. A right for each app would be one more thing to grant before the first use. It can be added later without moving a value.

Each save is in the audit log as for any setting, with the person, the time and the value (ran).

## 6. How the app reads

```js
const { auto_close, auto_close_days } = await ctx.settings.read();
```

It needs the new capability `settings.read` in the body's `capabilities`. `os build` adds it where it sees the call, as for the other `ctx` calls. It is built like `ctx.workCalendar` (#48255), in `installBodyDoors` (`packages/runtime/src/sandbox/body-runner.ts:1663`).

- **Answer:** an object with every key that the app declares: the saved value, or the default where nobody saved one. Never `undefined`.
- **Whose organization:** the platform decides, the body cannot name one. An action: the caller's. A job: the job's. A hook: the record's own, by the rule of the working calendar (`body-runner.ts:1712`); a batch over several organizations is refused.
- **No organization:** with one organization in the installation, the platform takes that one. With several, the call is refused with a sentence. It does not fall back to the default, because a company that switched something off would be treated as if it had not.
- **Only its own:** the call takes no argument. The platform knows which package shipped the body and reads that namespace. This holds between an app and its modules too: a hook in a module reads the module's page, not the app's. So a setting stands in the package whose code reads it. Reading the page of a package one depends on can be added later, as an argument. A customized action of an app reads the page of the app whose action it replaces. Any other body written in the environment belongs to no app, and gets a refusal that says so.
- **Writing:** none. Only the page writes.
- **Transactions:** as the working calendar: read before `ctx.api.transaction`; beside a transaction that the read cannot join it is refused at once.

**What the sandbox has today (ran):** neither a hook body nor a job body has `ctx.settings`. No supported call hands an app its own setting with its default.

**Flows and formulas: later.** HotService can close tickets in a job. A formula is also computed in lists and reports, where a changed setting would have to recompute stored results. A flow could get a read step as its own small card.

**The limit of jobs.** A job carries the organization that its declaration names. An app from the marketplace cannot know that id. With one organization this does no harm. With a wall between several, such a job is not scheduled (`isolated`) or runs for no organization (`group`), and then has no settings to read. That is the standing rule for scheduled work, and this design does not change it. A hosted environment has one organization, so a job reads its settings there on a plan with scheduled work.

## 7. Where the page stands, and its words

- One entry for each app with settings in the *Setup* group "Apps & AI", below "Installed Apps", with the app's label and icon. The platform adds and removes it with the page. The author writes no menu entry.
- The page also stands under "All settings", in a new section "Apps". The section name needs its words in the 11 languages of the platform; in the run it was missing in Chinese.
- **Words of the app:** today the group `settings` is refused in an app's translations, because an app could not declare a page and could only have rewritten the platform's words. The design opens it for the app's own page: `settings` without a namespace, so there is no way to address another page. On load the platform puts it under the app's namespace, where the page already looks. In the run, title, description, label and help came out in Chinese this way.
- The menu entry takes the same title. In the run a hand-written entry stayed English beside the Chinese page.
- A language without words falls back to the text in the declaration. `os i18n check` lists the missing ones.
- A label written in several languages inside the declaration is not offered: the settings page cannot show that form today (read), and one place for translations is enough.

## 8. Acceptance

1. **Both settings under *Setup* in English and Chinese; an administrator changes them, somebody else cannot.** Met by sections 1, 3, 5 and 7. Shown on a server of one's own with a scratch registration. On a hosted environment a flat app needs objectstack-ai/cloud#6682 first (section 3).
2. **A hook and a job read the values of their organization, and the default.** Met by section 6 for a hook everywhere, and for a job where the installation has one organization. It cannot be met for a job of a marketplace app where several organizations are walled off, because that job has no organization.
3. **An update keeps what was saved.** Met by section 4. Today's storage already does it.

## 9. What the maintainer settled

Ruling 8307242369 on the card, 2027-01-02: all three as proposed (「都按建议」).

1. **Where an administrator finds an app's settings:** one entry for each app in the *Setup* group "Apps & AI", because the administrator looks for the app by its name. One shared entry "App settings" would keep the menu short and cost one more click.
2. **What becomes of saved settings at an uninstall:** they stay and count again after a new install, so an uninstall by mistake loses nothing.
3. **A new version allows 1 to 30 days and a company had saved 60:** the app gets 30, the nearest allowed value, and the page says why. The default of 7 would close tickets much earlier than the company chose.

## 10. The cut into pull requests

| # | What | Files | Size | `Clause-②` | Review |
|---|---|---|---|---|---|
| 1 | A dated note in ADR-0007: an app package declares one page, its namespace comes from the package id, and a saved value outside the declaration is judged in the resolver | `docs/adr/0007-…md` | S, 30 lines | no | In the pull request of number 2, because it names symbols that exist only there. Contract review, and the maintainer approves it |
| 2 | The key, the registration with install, update, disable and uninstall, `unregisterManifest`, the refusal of copies, the judged value with its state, and `ctx.settings.read()`. Useful alone: set under "All settings", read by the app | `packages/spec` (schema, package body, capability, generated lists), `service-settings`, `metadata-protocol` (duplicate), `runtime/src/sandbox`, `cli` (build, inferred capability), `lint`, docs, changeset | L, about 1,450 lines | yes (narrowing): the key and the capability are new, and `app_` is reserved, which refuses a namespace accepted before | L1, contract review, dogfood run; `Metadata-protocol: added` |
| 3 | The menu entry, the words of an app in every language, the section "Apps", the note beside a value that no longer counts, `os i18n check` | `packages/spec` (translation), `service-i18n`, `service-settings`, `platform-objects`, `cli`, `ui/apps/console`, `ui/packages/i18n` | M, about 700 lines | yes (widening) | L1, contract review, browser check |
| 4 | The cloud half: keep `manifest.settings` at the publish of a flat app | cloud repository | S | its own | objectstack-ai/cloud#6682, after number 2 |

Order: 1, 2, 3. Numbers 2 and 3 should go out in one release, so that no release offers an app's page in one language only. The skill text for app authors follows as its own card, as usual for `skills/`.
