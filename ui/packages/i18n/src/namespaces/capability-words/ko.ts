/**
 * 한국어 (ko) — the lazy `capability-words` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/ko.ts`, holding only
 * the `capability.description` group, which `./index.ts` deep-merges into an
 * i18next instance when a surface that describes capabilities mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const ko = { … }` and `export default ko`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const ko = {
  capability: {
    description: {
      manage_users: "플랫폼 전체에서 사용자를 생성, 편집, 비활성화합니다.",
      manage_org_users: "호출자 조직 내의 구성원을 관리합니다.",
      manage_metadata: "개체, 보기, 흐름 및 기타 메타데이터를 작성하고 게시합니다. 보유자는 모든 권한 세트와 직위가 부여하는 권한을 바꿀 수 있으므로 관리자로 지정할 만한 사람에게만 부여하세요.",
      manage_platform_settings: "전역 플랫폼 설정(메일, 스토리지, AI, 라이선스 등)과 플랫폼 전용 설정 페이지를 구성합니다.",
      setup_access: "설정 앱에 들어갑니다.",
      setup_write: "테넌트 및 설정 페이지의 변경 사항을 저장하고, 데이터 동기화를 지금 시작하며, 데이터 동기화가 기록한 행을 제거합니다.",
      studio_access: "App Studio의 메타데이터 디자인 화면에 들어갑니다.",
      manage_sharing: "레코드 공유를 관리합니다. 공유 규칙을 작성하고 평가하며, 자신의 레코드 이외의 레코드별 공유를 관리합니다.",
      view_all_audit_log: "상위 레코드 읽기 게이트를 넘어, 보유자의 감사 로그 권한과 행 범위가 미치는 모든 규정 준수 감사 로그(sys_audit_log) 행을 읽습니다. 삭제된 레코드, 종료된 세션, 보유자가 열 수 없는 레코드에 관한 행도 포함됩니다. 조직 격리 아래에서 조직 읽기 사용자의 행 범위는 해당 조직에 관한 행(tenant_id)입니다. 플랫폼 관리자는 배포 수준 행을 포함한 모든 행을 읽습니다. 격리가 적용되지 않는 단일 테넌트 구성에서도 배포 수준 행(tenant_id 없음)은 플랫폼 관리자에게만 제공됩니다. 각 행의 변경 전후 스냅샷은 여전히 필드 수준 보안으로 좁혀집니다.",
      manage_mailboxes: "수신 메일함을 관리합니다. 메일함 디렉터리를 읽고, 메일 읽기 게이트를 넘어 보유자 조직의 미러링된 모든 수신 메시지와 레코드 연결을 읽습니다. 미연결 풀(어떤 레코드와도 일치하지 않은 메시지)도 포함됩니다. 이 권한이 없으면 메시지는 해당 메일함 소유자와 연결된 레코드를 읽을 수 있는 호출자에게만 제공됩니다.",
      manage_connector_connections: "보유자 조직의 OAuth2 커넥터 인스턴스 연결을 연결, 재연결, 해지하고 상태를 읽습니다. 연결은 플랫폼이 조직을 대신해 공급업체를 호출하도록 승인합니다. 토큰은 보유자에게 절대 표시되지 않습니다.",
      manage_knowledge_sources: "지식 소스를 생성, 변경, 삭제합니다(메타데이터 관리와 함께 필요). 지식 소스는 선택한 모든 레코드에 대해 나열한 필드를 임베딩 공급자에게 보내고, 요금이 부과될 수 있는 인덱스 빌드를 시작합니다.",
    },
  },
};

export default ko;
