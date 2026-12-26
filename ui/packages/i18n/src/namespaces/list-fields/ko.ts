/**
 * 한국어 (ko) — the lazy `list-fields` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ko.ts`, holding only
 * the `list.newField` group, which `./index.ts` deep-merges into an i18next
 * instance when a list that offers creating a field mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const ko = { … }` and `export default ko`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ko = {
  list: {
    newField: {
      entry: '필드 만들기',
      forEveryone: '모두에게 적용',
      mark: '저장 안 됨',
      separator: ', ',
      result: '새 필드: {{fields}}',
      unsaved: '저장 안 됨: 새 필드 {{fields}}. 저장하면 모두에게 표시됩니다.',
      unsavedOwn: '열은 내 보기 {{view}}에 추가됩니다.',
      saved: '저장했습니다. 이제 모두가 {{fields}} 필드를 사용할 수 있습니다.',
      savedOffRecordPage: '저장했습니다. 이제 모두가 {{fields}} 필드를 사용할 수 있습니다. 레코드 페이지는 따로 디자인되어 있으므로 별도로 추가하세요.',
      takenSince: '이제 이 오브젝트에 "{{name}}" 필드가 있습니다. 덮어쓰지 않았습니다.',
      ownViewGone: '내 보기 "{{view}}"가 더 이상 없어 열을 추가하지 않았습니다.',
      name: '이름',
      description: '설명(선택 사항)',
      descriptionPlaceholder: '이 필드에 입력할 내용',
      type: '유형',
      options: '옵션',
      optionName: '옵션 이름',
      optionColor: '{{name}} 색상',
      addOption: '옵션 추가',
      removeOption: '{{name}} 제거',
      moveOption: '{{name}} 순서 변경',
      add: '추가',
      needsName: '이름을 입력하세요.',
      needsOption: '옵션을 하나 이상 추가하세요.',
      optionTwice: '"{{name}}" 옵션이 두 개 있습니다.',
      exists: '이 목록에 이미 "{{name}}" 필드가 표시되어 있습니다. 다른 이름을 사용하세요.',
      existsHidden: '"{{name}}" 필드가 이미 있지만 이 목록에는 표시되지 않습니다.',
      show: '이 목록에 표시',
      systemName: '시스템 이름',
      systemNameHint: '영문 소문자, 숫자, 밑줄만 사용할 수 있으며 나중에 변경할 수 없습니다.',
      systemNameTaken: '다른 필드가 이 시스템 이름을 사용하고 있습니다.',
      moreTypes: '다른 레코드에 연결하거나 다른 유형이 필요한가요?',
      openSettings: '오브젝트 설정에서 만들기',
      ownView: '내 보기를 열었습니다. 필드는 모두에게 추가되고 열은 내 보기에 추가됩니다.',
      checking: '이 보기를 변경할 수 있는지 확인하는 중…',
      objectNotWritable: '이 오브젝트의 패키지를 변경할 수 없어 여기에서 필드를 만들 수 없습니다.',
      objectPendingDraft: '이 오브젝트에는 App Studio에 게시되지 않은 변경 사항이 있습니다. 먼저 게시하거나 취소한 다음 여기에서 필드를 만드세요.',
      types: {
        text: '텍스트',
        textarea: '긴 텍스트',
        number: '숫자',
        currency: '통화',
        percent: '퍼센트',
        date: '날짜',
        datetime: '날짜 및 시간',
        boolean: '체크박스',
        select: '단일 선택',
        multiselect: '다중 선택',
        user: '사용자',
        email: '이메일',
        phone: '전화번호',
        url: '링크',
      },
      colors: {
        gray: '회색',
        red: '빨간색',
        orange: '주황색',
        yellow: '노란색',
        green: '초록색',
        blue: '파란색',
        indigo: '남색',
        purple: '보라색',
        pink: '분홍색',
      },
    },
  },
};

export default ko;
