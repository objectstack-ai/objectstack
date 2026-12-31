// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47393] The sentences Setup's Test connection answers a failure with, one
 * entry per language on the platform locale table.
 *
 * The console prints the answer's `error` bare, so the sentence is the
 * administrator's whole answer: what happened, at which host and port, and what
 * to check. A failure that is none of the five kinds keeps the driver's own
 * text, without its secrets, behind a lead-in that says what it is.
 *
 * The operator's channels (the log, the admin list's `statusReason`) keep the
 * driver's text in English.
 */

import { platformLocaleTagOf, type PlatformLocaleTag } from '@objectstack/spec/system';
import {
  connectionFailureOf,
  connectionPlaceOf,
  connectionPlaceText,
  withoutConnectionSecrets,
  type ConnectionFailure,
  type ConnectionFailureKind,
  type ConnectionSettings,
} from './connection-failure.js';

/** Each sentence takes the place in its own brackets, or an empty string. */
type Copy = Readonly<Record<ConnectionFailureKind, (at: string) => string>> & {
  /** What stands before a driver's own text; alone when the driver said nothing. */
  readonly failed: string;
  readonly colon: string;
  readonly brackets: readonly [string, string];
};

const HALF: Copy['brackets'] = [' (', ')'];
const FULL: Copy['brackets'] = ['（', '）'];

export const CONNECTION_TEST_COPY: Readonly<Record<PlatformLocaleTag, Copy>> = {
  en: {
    timeout: (at) => `Connection timed out${at}. Check the host and port, and that the network lets this system reach it.`,
    refused: (at) => `Connection refused${at}. Check the port, and that the database is running and accepts connections.`,
    host_not_found: (at) => `Host not found${at}. Check the spelling of the host name.`,
    sign_in: (at) => `The database refused the sign-in${at}. Check the username and password, and that this account may connect from here.`,
    database_missing: (at) => `The server answered, but it has no such database${at}. Check the database name.`,
    failed: 'Connection test failed',
    colon: ': ',
    brackets: HALF,
  },
  'zh-Hans': {
    timeout: (at) => `连接超时${at}。请检查主机和端口，以及网络是否允许本系统访问它。`,
    refused: (at) => `连接被拒绝${at}。请检查端口，并确认数据库已启动、允许连接。`,
    host_not_found: (at) => `找不到主机${at}。请检查主机名是否写对。`,
    sign_in: (at) => `数据库拒绝登录${at}。请检查用户名和密码，并确认这个账号可以从这里连接。`,
    database_missing: (at) => `服务器有响应，但没有这个数据库${at}。请检查数据库名称。`,
    failed: '连接测试失败',
    colon: '：',
    brackets: FULL,
  },
  'zh-Hant': {
    timeout: (at) => `連線逾時${at}。請檢查主機和連接埠，以及網路是否允許本系統存取它。`,
    refused: (at) => `連線被拒絕${at}。請檢查連接埠，並確認資料庫已啟動、允許連線。`,
    host_not_found: (at) => `找不到主機${at}。請檢查主機名稱是否正確。`,
    sign_in: (at) => `資料庫拒絕登入${at}。請檢查使用者名稱和密碼，並確認這個帳號可以從這裡連線。`,
    database_missing: (at) => `伺服器有回應，但沒有這個資料庫${at}。請檢查資料庫名稱。`,
    failed: '連線測試失敗',
    colon: '：',
    brackets: FULL,
  },
  ja: {
    timeout: (at) => `接続がタイムアウトしました${at}。ホストとポート、およびこのシステムからの通信がネットワークで許可されているかを確認してください。`,
    refused: (at) => `接続が拒否されました${at}。ポートを確認し、データベースが起動していて接続を受け付けることを確認してください。`,
    host_not_found: (at) => `ホストが見つかりません${at}。ホスト名の綴りを確認してください。`,
    sign_in: (at) => `データベースがサインインを拒否しました${at}。ユーザー名とパスワード、およびこのアカウントがここから接続できることを確認してください。`,
    database_missing: (at) => `サーバーは応答しましたが、そのデータベースは存在しません${at}。データベース名を確認してください。`,
    failed: '接続テストに失敗しました',
    colon: '：',
    brackets: FULL,
  },
  ko: {
    timeout: (at) => `연결 시간이 초과되었습니다${at}. 호스트와 포트를 확인하고, 네트워크에서 이 시스템의 접근을 허용하는지 확인하세요.`,
    refused: (at) => `연결이 거부되었습니다${at}. 포트를 확인하고, 데이터베이스가 실행 중이며 연결을 허용하는지 확인하세요.`,
    host_not_found: (at) => `호스트를 찾을 수 없습니다${at}. 호스트 이름의 철자를 확인하세요.`,
    sign_in: (at) => `데이터베이스가 로그인을 거부했습니다${at}. 사용자 이름과 비밀번호, 그리고 이 계정이 여기에서 연결할 수 있는지 확인하세요.`,
    database_missing: (at) => `서버가 응답했지만 해당 데이터베이스가 없습니다${at}. 데이터베이스 이름을 확인하세요.`,
    failed: '연결 테스트에 실패했습니다',
    colon: ': ',
    brackets: HALF,
  },
  es: {
    timeout: (at) => `Se agotó el tiempo de conexión${at}. Compruebe el host y el puerto, y que la red permita el acceso desde este sistema.`,
    refused: (at) => `Conexión rechazada${at}. Compruebe el puerto y que la base de datos esté en marcha y acepte conexiones.`,
    host_not_found: (at) => `No se encontró el host${at}. Compruebe que el nombre del host esté bien escrito.`,
    sign_in: (at) => `La base de datos rechazó el inicio de sesión${at}. Compruebe el usuario y la contraseña, y que esta cuenta pueda conectarse desde aquí.`,
    database_missing: (at) => `El servidor respondió, pero no tiene esa base de datos${at}. Compruebe el nombre de la base de datos.`,
    failed: 'La prueba de conexión ha fallado',
    colon: ': ',
    brackets: HALF,
  },
  fr: {
    timeout: (at) => `Délai de connexion dépassé${at}. Vérifiez l’hôte et le port, et que le réseau autorise l’accès depuis ce système.`,
    refused: (at) => `Connexion refusée${at}. Vérifiez le port, et que la base de données est démarrée et accepte les connexions.`,
    host_not_found: (at) => `Hôte introuvable${at}. Vérifiez l’orthographe du nom d’hôte.`,
    sign_in: (at) => `La base de données a refusé l’identification${at}. Vérifiez le nom d’utilisateur et le mot de passe, et que ce compte peut se connecter d’ici.`,
    database_missing: (at) => `Le serveur a répondu, mais cette base de données n’existe pas${at}. Vérifiez le nom de la base de données.`,
    failed: 'Le test de connexion a échoué',
    colon: ' : ',
    brackets: HALF,
  },
  'pt-BR': {
    timeout: (at) => `Tempo de conexão esgotado${at}. Verifique o host e a porta, e se a rede permite o acesso a partir deste sistema.`,
    refused: (at) => `Conexão recusada${at}. Verifique a porta e se o banco de dados está em execução e aceita conexões.`,
    host_not_found: (at) => `Host não encontrado${at}. Verifique se o nome do host está correto.`,
    sign_in: (at) => `O banco de dados recusou o login${at}. Verifique o usuário e a senha, e se esta conta pode se conectar a partir daqui.`,
    database_missing: (at) => `O servidor respondeu, mas esse banco de dados não existe${at}. Verifique o nome do banco de dados.`,
    failed: 'O teste de conexão falhou',
    colon: ': ',
    brackets: HALF,
  },
  ru: {
    timeout: (at) => `Время ожидания подключения истекло${at}. Проверьте хост и порт, а также разрешает ли сеть доступ из этой системы.`,
    refused: (at) => `В подключении отказано${at}. Проверьте порт, а также что база данных запущена и принимает подключения.`,
    host_not_found: (at) => `Хост не найден${at}. Проверьте, правильно ли указано имя хоста.`,
    sign_in: (at) => `База данных отклонила вход${at}. Проверьте имя пользователя и пароль, а также что этой учётной записи разрешено подключаться отсюда.`,
    database_missing: (at) => `Сервер ответил, но такой базы данных на нём нет${at}. Проверьте имя базы данных.`,
    failed: 'Проверка подключения не удалась',
    colon: ': ',
    brackets: HALF,
  },
  de: {
    timeout: (at) => `Zeitüberschreitung beim Verbindungsaufbau${at}. Prüfen Sie Host und Port und ob das Netzwerk den Zugriff von diesem System zulässt.`,
    refused: (at) => `Verbindung abgelehnt${at}. Prüfen Sie den Port und ob die Datenbank läuft und Verbindungen annimmt.`,
    host_not_found: (at) => `Host nicht gefunden${at}. Prüfen Sie die Schreibweise des Hostnamens.`,
    sign_in: (at) => `Die Datenbank hat die Anmeldung abgelehnt${at}. Prüfen Sie Benutzername und Passwort und ob sich dieses Konto von hier verbinden darf.`,
    database_missing: (at) => `Der Server hat geantwortet, aber diese Datenbank gibt es dort nicht${at}. Prüfen Sie den Datenbanknamen.`,
    failed: 'Der Verbindungstest ist fehlgeschlagen',
    colon: ': ',
    brackets: HALF,
  },
  ar: {
    timeout: (at) => `انتهت مهلة الاتصال${at}. تحقق من المضيف والمنفذ، ومن أن الشبكة تسمح لهذا النظام بالوصول إليه.`,
    refused: (at) => `تم رفض الاتصال${at}. تحقق من المنفذ، ومن أن قاعدة البيانات تعمل وتقبل الاتصالات.`,
    host_not_found: (at) => `تعذّر العثور على المضيف${at}. تحقق من كتابة اسم المضيف.`,
    sign_in: (at) => `رفضت قاعدة البيانات تسجيل الدخول${at}. تحقق من اسم المستخدم وكلمة المرور، ومن أن هذا الحساب يمكنه الاتصال من هنا.`,
    database_missing: (at) => `استجاب الخادم، لكن قاعدة البيانات هذه غير موجودة${at}. تحقق من اسم قاعدة البيانات.`,
    failed: 'فشل اختبار الاتصال',
    colon: ': ',
    brackets: HALF,
  },
};

/** The table's entry for a caller's locale: shortened a subtag at a time (`fr-CA` → `fr`), else English. */
function copyFor(locale: string | undefined): Copy {
  const subtags = locale ? locale.split('-') : [];
  for (let n = subtags.length; n > 0; n -= 1) {
    const tag = platformLocaleTagOf(subtags.slice(0, n).join('-'));
    if (tag) return CONNECTION_TEST_COPY[tag];
  }
  return CONNECTION_TEST_COPY.en;
}

/** A failed test before it is worded: the operator's text, and the failure it was recognised as. */
export interface ConnectionTestFailure {
  error: string;
  failure?: ConnectionFailure;
}

/** A thrown value as a failed test. */
export function connectionTestFailureOf(error: unknown): ConnectionTestFailure {
  const failure = connectionFailureOf(error);
  return { error: error instanceof Error ? error.message : String(error), ...(failure ? { failure } : {}) };
}

/** What the person testing reads, in the language of `locale`. */
export function connectionTestSentence(
  { error, failure }: ConnectionTestFailure,
  settings: ConnectionSettings,
  locale: string | undefined,
): string {
  const copy = copyFor(locale);
  if (failure) {
    const configured = connectionPlaceOf(settings.config, settings.secret);
    const place = connectionPlaceText({
      host: configured.host ?? failure.host,
      port: configured.port ?? failure.port,
    });
    return copy[failure.kind](place === undefined ? '' : `${copy.brackets[0]}${place}${copy.brackets[1]}`);
  }
  const reason = withoutConnectionSecrets(error, settings).trim();
  return reason === '' ? copy.failed : `${copy.failed}${copy.colon}${reason}`;
}
