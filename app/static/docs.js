'use strict';
/* Политика обработки данных и условия использования на 8 языках.
   Перед публикацией укажите реквизиты правообладателя в OWNER. */
const _escDoc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const OWNER = {
  name: 'AOHTAIINIA',
  contact: 'https://github.com/AOHTAIINIA/FolderWeb',
};
const OWNER_NAME = _escDoc(OWNER.name);
const DOC_DATE = '2026-12-10';

function makeDocHtml(meta, sections) {
  return `<p class="meta">${meta}</p>` + sections.map(([h, body]) => `<h4>${h}</h4>${body}`).join('');
}

const DOCS = {
  ru: {
    privacy: {
      title: 'Политика обработки данных',
      html: makeDocHtml(`Редакция от ${DOC_DATE}. Программа «Паутина папок», версия <span data-ver></span>.`, [
        ['1. Коротко', '<p>Программа работает только на вашем компьютере. Она ничего не отправляет в интернет, не собирает статистику, не требует регистрации и не хранит историю анализов после закрытия окна.</p>'],
        ['2. Что программа читает', '<ol><li>Список запущенных процессов: имя, PID, путь к exe, родительский процесс, время запуска.</li><li>Пути загруженных библиотек (DLL) и пути открытых файлов процессов выбранной программы. Содержимое этих файлов не читается.</li><li>Встроенные иконки exe, dll и ico для показа в интерфейсе.</li><li>Командную строку и рабочую папку процессов выбранной программы.</li><li>Имена папок в профиле пользователя, AppData, ProgramData и Program Files.</li><li>Разделы реестра Uninstall и Software: имена разделов и пути установки.</li><li>Ярлыки (.lnk) в меню «Пуск», на рабочем столе и в панели задач.</li><li>Сведения о версии exe: название, производитель, версия.</li></ol><p>Размер папки считается только после нажатия кнопки «Размер».</p>'],
        ['3. Где хранятся результаты', '<p>Только в оперативной памяти, пока программа открыта. Настройки языка и темы сохраняются в <code>%LOCALAPPDATA%\\FolderWeb\\prefs.json</code>. Файлы PNG и JSON создаются лишь по вашей команде.</p>'],
        ['4. Окно приложения', '<p>Интерфейс работает в отдельном окне Windows через системный компонент Microsoft Edge WebView2 (профиль хранится в <code>%LOCALAPPDATA%\\FolderWeb\\webview</code>). Если WebView2 недоступен, открывается браузер по умолчанию.</p>'],
        ['5. Защита', '<p>Встроенный сервер слушает только локальный адрес 127.0.0.1. Каждый запуск создаёт случайный ключ доступа, без которого запросы отклоняются.</p>'],
        ['6. Только по вашей команде', '<p>Программа ничего не удаляет и не меняет в файлах и реестре. Запуск приложения, открытие Проводника и перезапуск от администратора выполняются только по клику пользователя.</p>'],
        ['7. Контакты', `<p>${OWNER_NAME}, ${_escDoc(OWNER.contact)}</p>`],
      ]),
    },
    terms: {
      title: 'Условия использования (публичная оферта)',
      html: makeDocHtml(`Редакция от ${DOC_DATE}.`, [
        ['1. Стороны и предмет', `<p>${OWNER_NAME} предлагает любому лицу использовать программу «Паутина папок» на условиях ниже.</p>`],
        ['2. Согласие', '<p>Запуск программы означает согласие с этими условиями. Если вы не согласны, закройте программу и удалите файл.</p>'],
        ['3. Лицензия', '<p>Программа распространяется бесплатно на условиях лицензии MIT, без подписок и платных функций.</p>'],
        ['4. Допустимое использование', '<p>Анализируйте только программы и устройства, которыми владеете или на проверку которых имеете разрешение.</p>'],
        ['5. Предупреждение', '<p>Принадлежность папок определяется по косвенным признакам и может быть неполной или ошибочной. Не удаляйте папки без проверки и резервной копии.</p>'],
        ['6. Ответственность', '<p>Программа предоставляется «как есть», без гарантий. Автор не отвечает за убытки или потерю данных, возникшие после действий пользователя.</p>'],
        ['7. Реквизиты', `<p>${OWNER_NAME}, ${_escDoc(OWNER.contact)}</p>`],
      ]),
    },
  },

  en: {
    privacy: {
      title: 'Data Policy',
      html: makeDocHtml(`Effective ${DOC_DATE}. FolderWeb version <span data-ver></span>.`, [
        ['1. Summary', '<p>FolderWeb runs strictly locally on your PC. It makes no network calls, collects no telemetry, requires no account, and discards scan history when closed.</p>'],
        ['2. What is read', '<ol><li>Running processes: name, PID, exe path, parent PID, start time.</li><li>Paths of loaded DLLs and open disk handles for the selected app. File contents are not read.</li><li>Embedded icons from exe, dll, and ico files for display in the UI.</li><li>Command lines and working directories of the selected app processes.</li><li>Folder names inside User Profile, AppData, ProgramData, and Program Files.</li><li>Uninstall and Software registry keys and install paths.</li><li>Shortcut (.lnk) files in Start Menu, Desktop, and Quick Launch.</li><li>Executable version metadata (product, company, version).</li></ol><p>Folder size is calculated only when you click Size.</p>'],
        ['3. Storage', '<p>Scan results stay only in RAM while running. Only your chosen theme and language are saved in <code>%LOCALAPPDATA%\\FolderWeb\\prefs.json</code>. PNG and JSON files are written only on export.</p>'],
        ['4. Application window', '<p>FolderWeb renders inside a dedicated Windows desktop window powered by the built-in Microsoft Edge WebView2 runtime (profile in <code>%LOCALAPPDATA%\\FolderWeb\\webview</code>). If WebView2 is unavailable, it falls back to your default browser.</p>'],
        ['5. Local security', '<p>The embedded HTTP server binds exclusively to 127.0.0.1 and requires a fresh random per-launch token on API requests.</p>'],
        ['6. Read-only behavior', '<p>FolderWeb never modifies or deletes files or registry keys. Launching apps, opening Explorer, and requesting elevation happen only on explicit user action.</p>'],
        ['7. Contact', `<p>${OWNER_NAME}, ${_escDoc(OWNER.contact)}</p>`],
      ]),
    },
    terms: {
      title: 'Terms of Use',
      html: makeDocHtml(`Effective ${DOC_DATE}.`, [
        ['1. Scope', `<p>${OWNER_NAME} offers FolderWeb under the terms below. Running the software constitutes acceptance.</p>`],
        ['2. License', '<p>Provided free of charge under the MIT License, with no paid tiers or subscriptions.</p>'],
        ['3. Acceptable use', '<p>Inspect only applications and machines you own or are authorized to inspect.</p>'],
        ['4. Accuracy warning', '<p>Folder ownership is inferred from heuristics (names, registry, open handles) and may be incomplete or inaccurate. Verify and back up before deleting anything.</p>'],
        ['5. Disclaimer', '<p>The software is provided "as is", without warranty of any kind. The author is not liable for data loss or damages resulting from actions taken based on its output.</p>'],
        ['6. Contact', `<p>${OWNER_NAME}, ${_escDoc(OWNER.contact)}</p>`],
      ]),
    },
  },

  es: {
    privacy: {
      title: 'Política de datos',
      html: makeDocHtml(`Vigente desde ${DOC_DATE}. FolderWeb versión <span data-ver></span>.`, [
        ['1. Resumen', '<p>FolderWeb funciona solo en tu equipo. No envía datos a internet, no recopila telemetría ni guarda historial al cerrar la ventana.</p>'],
        ['2. Qué lee', '<p>Lee nombres y rutas de procesos, rutas de DLL y archivos abiertos (no su contenido), iconos incrustados, línea de comandos, directorio de trabajo, nombres de carpetas habituales, claves Uninstall/Software del registro, accesos directos (.lnk) y metadatos de versión.</p>'],
        ['3. Almacenamiento', '<p>Los resultados permanecen solo en memoria RAM. El tema y el idioma se guardan en <code>%LOCALAPPDATA%\\FolderWeb\\prefs.json</code>. Los archivos PNG y JSON se crean únicamente al exportar.</p>'],
        ['4. Ventana y seguridad', '<p>La aplicación se abre en su propia ventana de Windows mediante Microsoft Edge WebView2 (o en el navegador predeterminado si no está disponible). El servidor escucha solo en 127.0.0.1 con un token aleatorio por sesión.</p>'],
        ['5. Contacto', `<p>${OWNER_NAME}, ${_escDoc(OWNER.contact)}</p>`],
      ]),
    },
    terms: {
      title: 'Condiciones de uso',
      html: makeDocHtml(`Vigente desde ${DOC_DATE}.`, [
        ['1. Licencia', `<p>${OWNER_NAME} ofrece FolderWeb de forma gratuita bajo la licencia MIT. Ejecutar el programa implica aceptar estas condiciones.</p>`],
        ['2. Uso permitido', '<p>Analiza solo programas y equipos de tu propiedad o con autorización.</p>'],
        ['3. Advertencia', '<p>La pertenencia de las carpetas se deduce automáticamente y puede contener errores. Comprueba y haz copia de seguridad antes de borrar nada.</p>'],
        ['4. Responsabilidad', '<p>El software se entrega "tal cual", sin garantías ni responsabilidad por pérdida de datos.</p>'],
        ['5. Contacto', `<p>${OWNER_NAME}, ${_escDoc(OWNER.contact)}</p>`],
      ]),
    },
  },

  pl: {
    privacy: {
      title: 'Polityka danych',
      html: makeDocHtml(`Wersja z ${DOC_DATE}. FolderWeb <span data-ver></span>.`, [
        ['1. Skrót', '<p>FolderWeb działa wyłącznie lokalnie. Nie łączy się z internetem, nie zbiera telemetrii i nie zapisuje historii po zamknięciu okna.</p>'],
        ['2. Jakie dane są odczytywane', '<p>Lista procesów, ścieżki bibliotek DLL i otwartych plików (bez ich zawartości), wbudowane ikony exe, wiersz poleceń, katalog roboczy, nazwy standardowych folderów, klucze rejestru Uninstall i Software, skróty (.lnk) oraz informacje o wersji pliku.</p>'],
        ['3. Przechowywanie', '<p>Wyniki istnieją tylko w pamięci RAM. Motyw i język są zapisywane w <code>%LOCALAPPDATA%\\FolderWeb\\prefs.json</code>. Pliki PNG i JSON powstają wyłącznie po eksporcie.</p>'],
        ['4. Okno i bezpieczeństwo', '<p>Program działa w osobnym oknie Windows przez Microsoft Edge WebView2 (lub w domyślnej przeglądarce, jeśli WebView2 jest niedostępny). Serwer nasłuchuje tylko na 127.0.0.1 i wymaga losowego tokena sesji.</p>'],
        ['5. Kontakt', `<p>${OWNER_NAME}, ${_escDoc(OWNER.contact)}</p>`],
      ]),
    },
    terms: {
      title: 'Warunki użycia',
      html: makeDocHtml(`Wersja z ${DOC_DATE}.`, [
        ['1. Licencja', `<p>${OWNER_NAME} udostępnia FolderWeb bezpłatnie na licencji MIT. Uruchomienie oznacza akceptację tych warunków.</p>`],
        ['2. Dozwolone użycie', '<p>Analizuj wyłącznie programy i komputery, do których masz uprawnienia.</p>'],
        ['3. Ostrzeżenie', '<p>Przynależność folderów jest określana heurystycznie i może być niepełna lub błędna. Przed usunięciem wykonaj kopię zapasową.</p>'],
        ['4. Odpowiedzialność', '<p>Program jest dostarczany w stanie „takim, jaki jest”, bez gwarancji i odpowiedzialności za utratę danych.</p>'],
        ['5. Kontakt', `<p>${OWNER_NAME}, ${_escDoc(OWNER.contact)}</p>`],
      ]),
    },
  },

  uk: {
    privacy: {
      title: 'Політика обробки даних',
      html: makeDocHtml(`Редакція від ${DOC_DATE}. Павутина тек, версія <span data-ver></span>.`, [
        ['1. Коротко', '<p>Програма працює лише на вашому компʼютері. Вона нічого не надсилає в інтернет, не збирає телеметрію та не зберігає історію після закриття вікна.</p>'],
        ['2. Що програма читає', '<p>Список процесів, шляхи завантажених DLL і відкритих файлів (без їхнього вмісту), вбудовані іконки exe, командний рядок, робочу теку, імена стандартних тек, розділи реєстру Uninstall і Software, ярлики (.lnk) та відомості про версію.</p>'],
        ['3. Зберігання', '<p>Результати перебувають лише в оперативній памʼяті. Тема й мова зберігаються в <code>%LOCALAPPDATA%\\FolderWeb\\prefs.json</code>. Файли PNG та JSON створюються лише за командою експорту.</p>'],
        ['4. Вікно та захист', '<p>Програма працює в окремому вікні Windows через Microsoft Edge WebView2 (або в браузері за замовчуванням, якщо WebView2 недоступний). Сервер слухає лише 127.0.0.1 із випадковим токеном запуску.</p>'],
        ['5. Контакти', `<p>${OWNER_NAME}, ${_escDoc(OWNER.contact)}</p>`],
      ]),
    },
    terms: {
      title: 'Умови використання (оферта)',
      html: makeDocHtml(`Редакція від ${DOC_DATE}.`, [
        ['1. Ліцензія', `<p>${OWNER_NAME} надає програму безкоштовно за ліцензією MIT. Запуск означає згоду з цими умовами.</p>`],
        ['2. Допустиме використання', '<p>Аналізуйте лише програми та пристрої, якими володієте або маєте дозвіл перевіряти.</p>'],
        ['3. Попередження', '<p>Належність тек визначається автоматично за непрямими ознаками й може містити помилки. Перед видаленням перевірте дані та зробіть резервну копію.</p>'],
        ['4. Відповідальність', '<p>Програма надається «як є», без гарантій і відповідальності за втрату даних.</p>'],
        ['5. Реквізити', `<p>${OWNER_NAME}, ${_escDoc(OWNER.contact)}</p>`],
      ]),
    },
  },

  zh: {
    privacy: {
      title: '数据政策',
      html: makeDocHtml(`生效日期：${DOC_DATE}。FolderWeb 版本 <span data-ver></span>。`, [
        ['1. 概要', '<p>FolderWeb 仅在本地电脑运行，不连接网络，不收集遥测数据，关闭窗口后不保留扫描记录。</p>'],
        ['2. 读取的信息', '<p>读取进程名称与路径、已加载 DLL 与打开文件的路径（不读取文件内容）、可执行文件内置图标、命令行、工作目录、常见目录名、Uninstall/Software 注册表项、快捷方式 (.lnk) 以及版本元数据。</p>'],
        ['3. 数据存储', '<p>扫描结果仅保存在内存中。主题和语言保存在 <code>%LOCALAPPDATA%\\FolderWeb\\prefs.json</code>。PNG 和 JSON 文件仅在您导出时生成。</p>'],
        ['4. 窗口与安全', '<p>程序通过系统内置 Microsoft Edge WebView2 在独立 Windows 窗口中运行（若不可用则回退至默认浏览器）。内置服务器仅监听 127.0.0.1，每次启动生成随机访问令牌。</p>'],
        ['5. 联系方式', `<p>${OWNER_NAME}, ${_escDoc(OWNER.contact)}</p>`],
      ]),
    },
    terms: {
      title: '使用条款',
      html: makeDocHtml(`生效日期：${DOC_DATE}。`, [
        ['1. 许可', `<p>${OWNER_NAME} 按 MIT 许可证免费提供 FolderWeb。运行本程序即表示同意本条款。</p>`],
        ['2. 合法使用', '<p>请仅分析您拥有或获得授权检查的程序与设备。</p>'],
        ['3. 重要提示', '<p>文件夹归属基于名称、注册表和句柄自动推断，可能不完整或存在误判。删除任何文件夹前请先确认并备份。</p>'],
        ['4. 免责声明', '<p>本软件按“原样”提供，不附带任何担保，作者不对由此产生的数据丢失或损失负责。</p>'],
        ['5. 联系方式', `<p>${OWNER_NAME}, ${_escDoc(OWNER.contact)}</p>`],
      ]),
    },
  },

  ja: {
    privacy: {
      title: 'データポリシー',
      html: makeDocHtml(`発効日: ${DOC_DATE}。FolderWeb バージョン <span data-ver></span>。`, [
        ['1. 概要', '<p>FolderWeb はローカル PC 上でのみ動作します。外部送信やテレメトリは行わず、終了後に履歴を保持しません。</p>'],
        ['2. 読み取る情報', '<p>実行中プロセスの名前とパス、読み込まれた DLL と開いているファイルのパス（内容は読み取りません）、exe 内蔵アイコン、コマンドライン、作業フォルダ、主要ディレクトリ名、Uninstall/Software レジストリキー、ショートカット (.lnk)、バージョン情報を読み取ります。</p>'],
        ['3. 保存先', '<p>スキャン結果はメモリ内にのみ保持されます。テーマと言語設定は <code>%LOCALAPPDATA%\\FolderWeb\\prefs.json</code> に保存されます。PNG と JSON はエクスポート時のみ作成されます。</p>'],
        ['4. ウィンドウとセキュリティ', '<p>UI は Windows 標準の Microsoft Edge WebView2 を使った専用ウィンドウで動作します（利用できない場合のみ既定のブラウザで開きます）。サーバーは 127.0.0.1 のみで待ち受け、起動ごとのランダムトークンを検証します。</p>'],
        ['5. 連絡先', `<p>${OWNER_NAME}, ${_escDoc(OWNER.contact)}</p>`],
      ]),
    },
    terms: {
      title: '利用規約',
      html: makeDocHtml(`発効日: ${DOC_DATE}。`, [
        ['1. ライセンス', `<p>${OWNER_NAME} は MIT ライセンスに基づき FolderWeb を無償で提供します。起動により本規約に同意したものとみなします。</p>`],
        ['2. 利用範囲', '<p>ご自身が所有または許可を得た端末およびアプリのみ解析してください。</p>'],
        ['3. 注意事項', '<p>フォルダの帰属判定は推測に基づくため、不完全または誤る場合があります。削除前に必ず確認とバックアップを行ってください。</p>'],
        ['4. 免責', '<p>本ソフトは現状のまま提供され、いかなる保証も行いません。結果に基づく操作によるデータ損失等の責任は負いません。</p>'],
        ['5. 連絡先', `<p>${OWNER_NAME}, ${_escDoc(OWNER.contact)}</p>`],
      ]),
    },
  },

  ko: {
    privacy: {
      title: '데이터 정책',
      html: makeDocHtml(`시행일: ${DOC_DATE}. FolderWeb 버전 <span data-ver></span>.`, [
        ['1. 요약', '<p>FolderWeb은 사용자 PC에서만 로컬로 동작합니다. 네트워크 전송이나 원격 수집이 없으며 창을 닫으면 기록이 사라집니다.</p>'],
        ['2. 읽는 정보', '<p>실행 중인 프로세스 이름과 경로, 로드된 DLL 및 열린 파일 경로(파일 내용은 읽지 않음), 내장 아이콘, 명령줄, 작업 폴더, 기본 디렉터리 이름, Uninstall/Software 레지스트리 키, 바로 가기(.lnk), 버전 정보를 읽습니다.</p>'],
        ['3. 저장', '<p>스캔 결과는 메모리에만 유지됩니다. 테마와 언어 설정은 <code>%LOCALAPPDATA%\\FolderWeb\\prefs.json</code>에 저장됩니다. PNG 및 JSON 파일은 내보내기 시에만 생성됩니다.</p>'],
        ['4. 창 및 보안', '<p>Windows 내장 Microsoft Edge WebView2 기반의 별도 앱 창으로 실행됩니다(사용할 수 없는 경우 기본 브라우저로 열립니다). 내장 서버는 127.0.0.1에만 바인딩되며 실행마다 새 무작위 토큰을 요구합니다.</p>'],
        ['5. 연락처', `<p>${OWNER_NAME}, ${_escDoc(OWNER.contact)}</p>`],
      ]),
    },
    terms: {
      title: '이용약관',
      html: makeDocHtml(`시행일: ${DOC_DATE}.`, [
        ['1. 라이선스', `<p>${OWNER_NAME}은(는) MIT 라이선스에 따라 FolderWeb을 무료로 제공합니다. 실행 시 약관에 동의한 것으로 간주됩니다.</p>`],
        ['2. 허용된 사용', '<p>본인이 소유하거나 권한을 부여받은 기기와 프로그램만 분석하세요.</p>'],
        ['3. 주의사항', '<p>폴더 소유 여부는 이름, 레지스트리, 열린 핸들로 추정하므로 부정확하거나 누락될 수 있습니다. 삭제 전 확인 및 백업이 필요합니다.</p>'],
        ['4. 면책', '<p>소프트웨어는 "있는 그대로" 제공되며 보증하지 않습니다. 사용 결과로 발생한 데이터 손실이나 손해에 대해 책임지지 않습니다.</p>'],
        ['5. 연락처', `<p>${OWNER_NAME}, ${_escDoc(OWNER.contact)}</p>`],
      ]),
    },
  },
};
