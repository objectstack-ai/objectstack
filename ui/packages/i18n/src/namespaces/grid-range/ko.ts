/**
 * 한국어 (ko) — the lazy `grid-range` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ko.ts`, holding only
 * the `grid.range` group, which `./index.ts` deep-merges into an i18next
 * instance when a list whose cells can be selected mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const ko = { … }` and `export default ko`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ko = {
  grid: {
    range: {
      stateTitle: '레코드 {{count}}개의 {{fields}} 값을 변경할까요?',
      stateTitle_one: '레코드 {{count}}개의 {{fields}} 값을 변경할까요?',
      stateTitle_other: '레코드 {{count}}개의 {{fields}} 값을 변경할까요?',
      stateTo: '{{fields}} 값이 {{to}}(으)로 바뀝니다. 저장하면 관련 자동화가 실행될 수 있습니다. 취소하면 아무것도 바뀌지 않습니다.',
      stateEach: '{{fields}} 값이 붙여넣은 값으로 바뀝니다. 저장하면 관련 자동화가 실행될 수 있습니다. 취소하면 아무것도 바뀌지 않습니다.',
      changed: '레코드 {{count}}개를 변경했습니다',
      changed_one: '레코드 {{count}}개를 변경했습니다',
      changed_other: '레코드 {{count}}개를 변경했습니다',
      changedSome: '레코드 {{count}}개를 변경했고 셀 {{left}}개는 그대로 두었습니다',
      nothing: '변경된 내용이 없습니다',
      reasonCells: '{{reason}} (셀 {{count}}개)',
      reasonRecords: '{{reason}} (레코드 {{count}}개)',
      moreReasons: '다른 이유는 표시된 셀에서 볼 수 있습니다',
      readOnlyColumns: '읽기 전용이라 그대로 둔 열: {{fields}}',
      outside: '목록을 벗어난 내용은 붙여넣지 않았습니다(행 {{rows}}개, 열 {{columns}}개)',
      view: '보기',
      changedMeanwhile: '방금 다른 사람이 이 레코드를 변경하여 덮어쓰지 않았습니다.',
      notKnown: '이 레코드의 저장 결과를 받지 못했습니다. 목록을 새로 고쳐 확인하세요.',
      keptByServer: '시스템이 이전 값을 유지했습니다.',
      needsFields: '먼저 {{fields}} 항목을 입력하세요.',
      referenceText: '목록에서 복사한 셀만 여기에 붙여넣을 수 있습니다. 이름만으로는 여러 레코드와 일치할 수 있습니다.',
      takesNumber: '이 열에는 숫자를 입력합니다(예: 2300.50).',
      takesPercent: '이 열에는 백분율을 입력합니다(예: 25%).',
      takesDate: '이 열에는 연도로 시작하는 날짜를 입력합니다(예: 2027-01-07).',
      takesDateTime: '이 열에는 연도로 시작하는 날짜와 시간을 입력합니다(예: 2027-01-07 09:30).',
      takesTime: '이 열에는 시간을 입력합니다(예: 09:30).',
      takesChoice: '이 열에는 그 이름의 옵션이 없습니다.',
      takesYesNo: '이 열에는 예 또는 아니요를 입력합니다.',
      undoneSome: '레코드 {{count}}개를 되돌렸고 {{left}}개는 되돌리지 못했습니다',
      selectedMissing: "선택한 레코드 {{total}}개 중 {{count}}개는 더 이상 존재하지 않거나 접근할 권한이 없습니다.",
      selectedMissing_one: "선택한 레코드 {{total}}개 중 {{count}}개는 더 이상 존재하지 않거나 접근할 권한이 없습니다.",
      selectedMissing_other: "선택한 레코드 {{total}}개 중 {{count}}개는 더 이상 존재하지 않거나 접근할 권한이 없습니다.",
      resultWaiting: ' · 대기 중 {{count}}',
      waitingRecords: '이 레코드의 플로우가 아직 끝나지 않았습니다. 지금 대기 중이며, 대기가 끝나면 계속됩니다:',
    },
  },
};

export default ko;
