---
'@object-ui/fields': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
'@object-ui/plugin-detail': patch
---

feat(fields): time, code, JSON and location fields edit with the platform's own controls

Clause-②: no
Metadata-protocol: none

Who sees it: everyone who edits a `time` field, or edits or reads a `code`, `json` or `location` field, in a record form, an action dialog, a grid cell or a record page's in-place editor.

- **Time.** A text box showing the time as the record page writes it (`2:30 pm`, `下午2:30`) replaces the browser's time input, whose clock followed the computer's language rather than the console's. Type a time and press Enter or leave the box: `9:5` is 09:05, `930` is 09:30, `2:30 pm` is 14:30. Text that is not a time is not saved; the box is marked and says how to type it. A clock button opens hour and minute lists, the same ones the date-and-time picker shows under its calendar; in a grid cell those lists show under the box already. The saved value is unchanged: `HH:mm`, or `HH:mm:ss` when the stored time had seconds, which an edit keeps. The picker loads with the date picker, not on the console's first load.

- **Code and JSON.** Both fields use one code box: the text is coloured for its language (`json`, `javascript`, `typescript`, `sql`, `python`, `html`, `css`, `yaml`, `bash`; any other language shows plain text), in 13px monospace. The box opens 3 lines tall when empty and grows with the content up to 16 lines; past that it scrolls. Tab indents by two spaces (each selected line when the selection spans lines) and Shift+Tab outdents. Enter is a new line; in a record page's in-place editor, Ctrl/Cmd+Enter saves. The read-only face is the same box, coloured, without the text area; a record page now reads `code` and `json` values through it too, instead of as wrapped prose and a one-line compact JSON. Copying a value is unchanged. In the in-place editor the box is at least 28rem wide.
- **JSON formats on leaving the box.** Valid JSON is rewritten with a two-space indent when the box loses focus (`{"a":1}` becomes a block). Invalid text stays as typed, with the existing "Invalid JSON" message, and nothing is written.
- **Location.** Two boxes side by side, latitude then longitude, each named and hinted by its coordinate. A pair typed or pasted into either box (`31.23, 121.47`) fills both, and a comma typed after the latitude moves on to the longitude. The range refusal and its message are unchanged, shown under the pair. A "Use my location" button fills both boxes from the device where the browser can locate, and is hidden where it cannot. The saved value is unchanged: `{ lat, lng }`, with any stored `altitude` and `accuracy` kept.
- **Loading.** The highlighter loads the first time a code box is shown, in a chunk of its own; it is not part of the console's first load. Until it arrives, and if it cannot be fetched, the text shows plain and edits as before.
