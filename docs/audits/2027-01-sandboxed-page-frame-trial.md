# An app page's own code in an isolated frame: trial

**Taken:** 2027-01-02 · **Tree:** `main` `0ba0e490` · **Card:** #48152 · **Builds on:** ADR-0026 (tier U1, deferred), ADR-0081 (`kind:'react'`, trusted authors)

> **This document decides nothing.** It is the record of a trial the maintainer asked for. The code was thrown away. `OS_PAGE_REACT_ENABLED` and the Console's content-security-policy are what they were. A draft ADR is a separate card.

## Result

**It works in desktop Chromium.** A page's code ran in a frame with no session and no storage, while the Console around it still refused `eval`. It read and wrote only the objects its page declared, as the person looking at it. Three things an ADR has to settle before anybody relies on it:

1. **Give the frame's script by its hash, not by a nonce.** With a nonce, the page's code could send data to any host through `import()`.
2. **WebRTC gets out.** The frame's policy does not stop it. Removing it from the frame before the page's code runs did.
3. **An endless loop is harmless only where the browser gives the frame its own process.** Desktop Chromium does. Without that, the whole Console tab hangs, and nothing inside the page can end it.

Only Chromium was tried. **Firefox, Safari and phones were not.**

## The questions of the card

| Question | Answer | Measured |
|:--|:--|:--|
| The frame has an address and policy of its own, and compiles code while the Console refuses `eval` | **Yes** | [1](#1-the-frames-policy) |
| From inside, each way to the session, the Console, the API and another host fails | **Yes for every way the card names**, once the script is given by its hash. **No for WebRTC**, which the card does not name | [2](#2-getting-out) |
| A declared read answers what the viewer may read, field by field; the rest is refused | **Yes** | [3](#3-data) |
| A message from another frame or window is ignored | **Yes** | [4](#4-messages) |
| The Console still answers while the frame loops | **Yes** with a process of its own, **no** without | [5](#5-an-endless-loop) |
| Time to first content | 155 ms cold, 122 ms warm (medians) | [6](#6-time) |

## What was built

- **The server** answered one more address, `/_console/page-frame/`: an empty document, one script, and this policy:

  ```
  default-src 'none'; script-src 'sha256-…' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data:;
  connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; webrtc 'block'; sandbox allow-scripts
  ```

- **The script** is React, the compiler and the message client: 433 KB, 118 KB gzipped. It has none of the platform's components.
- **The Console** showed `<iframe sandbox="allow-scripts">` where it shows the "React pages are disabled" notice today. It handed the page's source to the frame with a private message channel, and answered `find`, `findOne`, `create` and `update` with its own data adapter.
- **The declaration** was a comment in the page's source, which the Console read from the metadata. `PageSchema` has no key for it.

The frame's address is on the Console's own host, so the Console's `default-src 'self'` admits it. That policy did not have to change.

**How it was run.** The showcase app, built with `os build` and started with `os start` in production mode, with `OS_PAGE_REACT_ENABLED=false`, in Chromium 159 (headless, the full browser). "Another host" was a second port of the same machine that recorded what reached it. Every answer has a control: the same attempt with a protection taken away. An attempt whose control did not succeed is listed under [Not tried](#not-tried), not as a pass.

## 1. The frame's policy

| Document of the frame | The page's code | `eval` in the Console |
|:--|:--|:--|
| its own address | runs | refused |
| `srcdoc` | refused: `'unsafe-eval'` is missing | refused |
| `blob:` | the frame does not load | refused |
| `srcdoc` or `blob:`, Console policy removed (control) | runs | runs |

A `srcdoc` frame does inherit the Console's policy, as the card supposed. An address of its own is needed.

## 2. Getting out

*Fails* means that an exception was raised or nothing arrived. In the last column the sandbox, the frame's policy or the Console's policy was removed, and the attempt succeeded.

| Attempt from inside the frame | Result | Control |
|:--|:--|:--|
| Cookie, `localStorage`, `sessionStorage`, IndexedDB, Cache Storage | fails | reads the Console's |
| The Console's document, globals, storage and address | fails | reads them |
| `fetch` to the app's API | fails | answers |
| `fetch`, `XMLHttpRequest`, beacon, WebSocket, event stream to another host | fails | arrives |
| Image, style sheet, CSS image, CSS import, font, video, `object`, prefetch, preload | fails | arrives |
| Script from another host, worker | fails | arrives |
| A frame inside the frame, by address or `srcdoc` | fails | arrives |
| Form posted to another host | fails | arrives |
| The frame navigates itself to another host, or to a `data:` or `blob:` document | fails | arrives |
| New window, navigating the whole tab, download, `alert`, writing to the clipboard | fails | happens |
| `import()` from another host, script given **by its hash** | fails | arrives |
| `import()` from another host, script given **by a nonce** | **gets out** | |
| WebRTC | **gets out** | |
| WebRTC, removed before the page's code runs | fails | gets out |

- **`import()` and the nonce.** Code compiled by a script that has a nonce inherits it, and the browser then lets that code import from any host. The address can carry data. A hash names one file and is not inherited. It costs one header: the frame's origin is opaque, so the script has to be served with `access-control-allow-origin: *`.
- **WebRTC.** The frame contacted the other port as its connection server, and three packets arrived. Chromium ignored `webrtc 'block'`. With `RTCPeerConnection` deleted first, the page could not get it back from a frame of its own: a frame in a sandbox has another opaque origin, so its globals are closed to the page.
- **Navigating itself is stopped by the Console's policy, not by the frame's.** Nothing in the sandbox or in the frame's own policy prevents it. So every host that the Console's `frame-src` names is one the frame can navigate to, with data in the address. The Console adds the file store's origin there when files are in S3, and Cloudflare's when the sign-up challenge is on.
- **Navigating to the app's own API** is possible and worthless: the browser sent no session, and the answer was 401.

## 3. Data

Two people opened one page. It declares `read` on `showcase_project`, and `read` and `create` on `showcase_task`. One is an administrator. The other holds the permission set that hides the project's budget fields.

| From the frame | Administrator | Person without the budget fields |
|:--|:--|:--|
| Read a project | 23 fields, the same as a direct API call | 20 fields, the same as a direct API call, none of the three budget fields |
| Ask for `budget` by name | the value | the record without it |
| Filter on `budget` | rows | refused by the server |
| Read an object that is not declared (`showcase_account`, `sys_user`) | refused | refused |
| Create or update a project | refused | refused |
| Create a task | created | created |
| Expand the project's account | refused | refused |
| Select or filter on `account.name` | refused | refused |

**Control:** with the Console's check off, the second person's page read `showcase_account` and `sys_user`, and expanded the account. The server still refused the write, the hidden fields and the dotted paths. So the server remains the limit of what the *viewer* may do, and the Console's check is the only limit of what the *page* may do.

**`expand` has to be refused by name.** A list of allowed objects does not catch it: the call names the declared object, and the answer carries another.

## 4. Messages

The frame says hello to the window. The Console answers only its own frame, and once, with a private channel. Everything after that goes through the channel.

- A second frame in the same document, a window opened from the Console, and the page's own frame on a second try each asked for a channel and for data. None was answered, and no call was made.
- **Control:** with the check off, all three were given a channel.
- In the other direction, a frame took its page from the window that contains it and ignored one sent by a frame beside it.

## 5. An endless loop

The page ran `for (;;) {}` after a click. The Console asked the frame for a sign of life every second, and removed it after five seconds without one.

| Browser | Frame in its own process | The Console | The frame |
|:--|:--|:--|:--|
| Chromium | yes | answers, slowest picture 19 ms | removed after about 5 s; a click in the Console works |
| Chromium, without the check for life | yes | answers | loops on, one processor busy |
| Chromium, isolation of sandboxed frames turned off | no | **hangs** | never removed: the check hangs too |
| The same, frame served from **another site** | yes | answers, slowest picture 20 ms | removed after about 5 s |
| Chromium's headless shell, which does not isolate the frame | no | **hangs** | never removed |

Two things together stop it: a process of its own, and a check that removes the frame. Serving the frame from another site gave it a process where the sandbox did not. Whether that holds in Firefox and Safari was not tried. The check also ends an honest calculation that takes longer than its limit.

## 6. Time

From the moment the Console puts the frame in the page, on a local server, 15 runs each, median (fastest to slowest):

| | First content | Rows of a list read through the Console |
|:--|:--|:--|
| Cold, empty browser cache | 155 ms (130–228) | 176 ms (150–245) |
| Warm, second visit in the same tab | 122 ms (112–146) | 100 ms (79–113) |

About 50 ms of it passes inside the frame: compiling, and the first picture. First content is counted when the Console hears of it, two pictures later, so on a warm visit the rows can be there first. A network would add the download of 118 KB once. A slow device was not measured: the browser's throttle slows the Console and not a frame in another process.

## What a cloud with many customers on one host would need besides

1. **A site of its own for the frame.** Then the process does not depend on how the browser treats sandboxed frames, and a mistake in the sandbox does not land on the Console's origin. The Console's `frame-src` and the frame's `frame-ancestors` would each have to name the other, so the Console's policy does change.
2. **A place for the declaration**, in the page's metadata and not in its source, checked at publish, and **somebody who agrees to it** when the app is installed.
3. **A limit on what leaves through the app itself.** A page that may read one object and create in another can copy the first into the second, where the app's author may be able to read it. Neither frame nor policy sees that. Only the person who agrees to the declaration can.
4. **A trace.** The server sees the Console's request and the viewer's name. It cannot tell that a page's code made it.
5. **A limit on calls.** A page can write as often as it likes while it is open, with no click from the viewer.
6. **A frame that cannot pass for the product.** It can draw a sign-in form. What the person types can reach the app's own objects, by point 3.
7. **Doors for what is closed**, each asked for by message: open a record, a link, a download, a file, print.
8. **A second look at `frame-src`** before S3 storage or the sign-up challenge is combined with such pages (section 2).

## Not tried

- **Firefox, Safari, Chrome on Android, and the mobile app.** No answer here carries over to them.
- **Name lookups** (`dns-prefetch`, `preconnect`): the control did not leave either, so nothing is known. A lookup can carry data in the host name.
- **Location:** refused in the control too. **Reading the clipboard:** no attempt was made.
- A page that floods the Console with messages, or fills the memory.
- Two framed pages at once, and whether one that loops stops the other.
- The Console with S3 storage or the sign-up challenge on, and an app behind a proxy.
- Timing attacks between processes.
- Keyboard focus, screen readers, print, and a page that is taller than its frame.
- The platform's components in the frame. Whether a page is good to use this way is the other card.
