/**
 * 简体中文 (zh-Hans) — the lazy `grid-range` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/zh-Hans.ts`, holding only
 * the `grid.range` group, which `./index.ts` deep-merges into an i18next
 * instance when a list whose cells can be selected mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const zh = { … }` and `export default zh`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const zh = {
  grid: {
    range: {
      stateTitle: '更改 {{count}} 条记录的{{fields}}？',
      stateTitle_one: '更改 {{count}} 条记录的{{fields}}？',
      stateTitle_other: '更改 {{count}} 条记录的{{fields}}？',
      stateTo: '{{fields}}改为{{to}}，保存后可能触发相关自动化。取消则什么都不改。',
      stateEach: '{{fields}}改为粘贴的值，保存后可能触发相关自动化。取消则什么都不改。',
      changed: '已改 {{count}} 条记录',
      changed_one: '已改 {{count}} 条记录',
      changed_other: '已改 {{count}} 条记录',
      changedSome: '已改 {{count}} 条记录，{{left}} 个格子没改',
      nothing: '没有改动任何内容',
      reasonCells: '{{reason}}（{{count}} 个格子）',
      reasonRecords: '{{reason}}（{{count}} 条记录）',
      moreReasons: '其他原因见标记的格子',
      readOnlyColumns: '只读列，没有改动：{{fields}}',
      outside: '超出列表的内容没有粘贴（{{rows}} 行、{{columns}} 列）',
      view: '查看',
      changedMeanwhile: '这条记录刚被别人改过，没有覆盖。',
      notKnown: '没有收到这条记录的保存结果，请刷新列表确认。',
      keptByServer: '系统保留了原来的值。',
      needsFields: '需要先填写{{fields}}。',
      referenceText: '这里只能粘贴从列表里复制的格子，单凭名称可能对应多条记录。',
      takesNumber: '这一列要填数字，例如 2300.50。',
      takesPercent: '这一列要填百分比，例如 25%。',
      takesDate: '这一列要填日期，年份在前，例如 2027-01-07。',
      takesDateTime: '这一列要填日期和时间，年份在前，例如 2027-01-07 09:30。',
      takesTime: '这一列要填时间，例如 09:30。',
      takesChoice: '这一列没有叫这个名称的选项。',
      takesYesNo: '这一列只能填是或否。',
      undoneSome: '已撤销 {{count}} 条记录，{{left}} 条没有撤销',
      selectedMissing: '所选的 {{total}} 条记录中，有 {{count}} 条已不存在，或者你没有权限查看。',
      selectedMissing_one: '所选的 {{total}} 条记录中，有 {{count}} 条已不存在，或者你没有权限查看。',
      selectedMissing_other: '所选的 {{total}} 条记录中，有 {{count}} 条已不存在，或者你没有权限查看。',
      resultWaiting: ' · 等待中 {{count}}',
      waitingRecords: '这些记录的流程尚未结束，正在等待。等待结束后会继续：',
    },
  },
};

export default zh;
