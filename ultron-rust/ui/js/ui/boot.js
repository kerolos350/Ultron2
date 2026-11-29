'use strict';
/* Ultron — startup loader.
 * Shows the animated emblem while the renderer boots, advances a short phase
 * list, then fades out. If the bridge never answers, the overlay still goes
 * away and the renderer can show its own error state.
 *
 * The splash paints before the renderer has loaded F097, so it reads the
 * language the previous session cached in localStorage. English is the
 * fallback for a first launch. */

(function () {
  const SPLASH = {
    en: {
      status: 'Booting the workspace...',
      phases: [
        'Polishing the arc reactor...',
        'Loading feature modules...',
        'Restoring your workspace...',
        'Warming up the model router...',
      ],
      ready: 'Ready',
      hint: 'Agentic coding desktop · your own keys',
      error: 'Startup hit an error — opening the workspace.',
      bridge: 'The desktop bridge did not answer.',
    },
    ar: {
      status: 'جارٍ تهيئة مساحة العمل...',
      phases: [
        'تجهيز المحرك...',
        'تحميل وحدات الميزات...',
        'استعادة مساحة عملك...',
        'تسخين موجه النماذج...',
      ],
      ready: 'جاهز',
      hint: 'سطح مكتب للبرمجة الوكيلة · مفاتيحك الخاصة',
      error: 'تعثّر بدء التشغيل — يتم فتح مساحة العمل.',
      bridge: 'لم يستجب جسر سطح المكتب.',
    },
    es: {
      status: 'Iniciando el espacio de trabajo...',
      phases: [
        'Puliendo el reactor de arco...',
        'Cargando módulos de funciones...',
        'Restaurando tu espacio de trabajo...',
        'Calentando el enrutador de modelos...',
      ],
      ready: 'Listo',
      hint: 'Escritorio de programación con agentes · tus propias claves',
      error: 'El inicio falló — abriendo el espacio de trabajo.',
      bridge: 'El puente de escritorio no respondió.',
    },
    fr: {
      status: 'Démarrage de l’espace de travail...',
      phases: [
        'Peaufinage du réacteur Arc...',
        'Chargement des modules de fonctions...',
        'Restauration de votre espace de travail...',
        'Préparation du routeur de modèles...',
      ],
      ready: 'Prêt',
      hint: 'Bureau de programmation agentique · vos propres clés',
      error: 'Le démarrage a échoué — ouverture de l’espace de travail.',
      bridge: 'Le pont du bureau n’a pas répondu.',
    },
    de: {
      status: 'Arbeitsbereich wird gestartet...',
      phases: [
        'Arc-Reaktor wird poliert...',
        'Funktionsmodule werden geladen...',
        'Arbeitsbereich wird wiederhergestellt...',
        'Modell-Router wird aufgewärmt...',
      ],
      ready: 'Bereit',
      hint: 'Agentische Coding-Desktop-App · deine eigenen Schlüssel',
      error: 'Start fehlgeschlagen — Arbeitsbereich wird geöffnet.',
      bridge: 'Die Desktop-Brücke hat nicht geantwortet.',
    },
    pt: {
      status: 'Iniciando o espaço de trabalho...',
      phases: [
        'Polindo o reator Arc...',
        'Carregando módulos de recursos...',
        'Restaurando seu espaço de trabalho...',
        'Aquecendo o roteador de modelos...',
      ],
      ready: 'Pronto',
      hint: 'Desktop de programação agêntica · suas próprias chaves',
      error: 'A inicialização falhou — abrindo o espaço de trabalho.',
      bridge: 'A ponte do desktop não respondeu.',
    },
    ru: {
      status: 'Запуск рабочего пространства...',
      phases: [
        'Полировка дугового реактора...',
        'Загрузка модулей функций...',
        'Восстановление рабочего пространства...',
        'Разогрев маршрутизатора моделей...',
      ],
      ready: 'Готово',
      hint: 'Десктоп для агентной разработки · свои ключи',
      error: 'Сбой запуска — открываем рабочее пространство.',
      bridge: 'Мост десктопа не ответил.',
    },
    hi: {
      status: 'वर्कस्पेस शुरू हो रहा है...',
      phases: [
        'आर्क रिएक्टर तैयार हो रहा है...',
        'फ़ीचर मॉड्यूल लोड हो रहे हैं...',
        'आपका वर्कस्पेस बहाल हो रहा है...',
        'मॉडल राउटर तैयार हो रहा है...',
      ],
      ready: 'तैयार',
      hint: 'एजेंटिक कोडिंग डेस्कटॉप · आपकी अपनी कुंजियाँ',
      error: 'शुरुआत में त्रुटि — वर्कस्पेस खोला जा रहा है।',
      bridge: 'डेस्कटॉप ब्रिज ने जवाब नहीं दिया।',
    },
    zh: {
      status: '正在启动工作区...',
      phases: [
        '正在打磨方舟反应堆...',
        '正在加载功能模块...',
        '正在恢复你的工作区...',
        '正在预热模型路由...',
      ],
      ready: '就绪',
      hint: '智能体编码桌面 · 使用你自己的密钥',
      error: '启动出错 — 正在打开工作区。',
      bridge: '桌面桥接未响应。',
    },
    ja: {
      status: 'ワークスペースを起動しています...',
      phases: [
        'アークリアクターを調整中...',
        '機能モジュールを読み込み中...',
        'ワークスペースを復元中...',
        'モデルルーターを準備中...',
      ],
      ready: '準備完了',
      hint: 'エージェント型コーディングデスクトップ · 自分のキーを使用',
      error: '起動エラー — ワークスペースを開きます。',
      bridge: 'デスクトップブリッジが応答しません。',
    },
  };

  /* Renderer boot steps are short status overrides sent through step(). */
  const STEP_KEYS = [
    'Loading appearance...',
    'Desktop bridge unavailable',
    'Loading feature modules...',
    'Restoring theme...',
    'Restoring chats...',
    'Arranging the workspace...',
    'Ready',
  ];
  const STEP_TEXT = {
    en: STEP_KEYS,
    ar: ['تحميل المظهر...', 'جسر سطح المكتب غير متاح', 'تحميل وحدات الميزات...', 'استعادة السمة...', 'استعادة المحادثات...', 'ترتيب مساحة العمل...', 'جاهز'],
    es: ['Cargando apariencia...', 'Puente de escritorio no disponible', 'Cargando módulos de funciones...', 'Restaurando tema...', 'Restaurando chats...', 'Organizando el espacio de trabajo...', 'Listo'],
    fr: ['Chargement de l’apparence...', 'Pont du bureau indisponible', 'Chargement des modules de fonctions...', 'Restauration du thème...', 'Restauration des conversations...', 'Organisation de l’espace de travail...', 'Prêt'],
    de: ['Darstellung wird geladen...', 'Desktop-Brücke nicht verfügbar', 'Funktionsmodule werden geladen...', 'Design wird wiederhergestellt...', 'Chats werden wiederhergestellt...', 'Arbeitsbereich wird eingerichtet...', 'Bereit'],
    pt: ['Carregando aparência...', 'Ponte do desktop indisponível', 'Carregando módulos de recursos...', 'Restaurando tema...', 'Restaurando conversas...', 'Organizando o espaço de trabalho...', 'Pronto'],
    ru: ['Загрузка оформления...', 'Мост десктопа недоступен', 'Загрузка модулей функций...', 'Восстановление темы...', 'Восстановление чатов...', 'Обустройство рабочего пространства...', 'Готово'],
    hi: ['दिखावट लोड हो रही है...', 'डेस्कटॉप ब्रिज उपलब्ध नहीं', 'फ़ीचर मॉड्यूल लोड हो रहे हैं...', 'थीम बहाल हो रही है...', 'चैट बहाल हो रही हैं...', 'वर्कस्पेस व्यवस्थित हो रहा है...', 'तैयार'],
    zh: ['正在加载外观...', '桌面桥接不可用', '正在加载功能模块...', '正在恢复主题...', '正在恢复聊天...', '正在布置工作区...', '就绪'],
    ja: ['外観を読み込み中...', 'デスクトップブリッジを利用できません', '機能モジュールを読み込み中...', 'テーマを復元中...', 'チャットを復元中...', 'ワークスペースを整えています...', '準備完了'],
  };
  const STEPS = STEP_KEYS.reduce((map, key, index) => {
    map[key] = (STEP_TEXT[splashLanguage()] || STEP_TEXT.en)[index] || key;
    return map;
  }, {});

  const RTL = new Set(['ar', 'fa', 'ur', 'he']);

  function splashLanguage() {
    let code = 'en';
    try { code = String(window.localStorage.getItem('ultron:language') || 'en'); } catch {}
    code = code.toLowerCase().split(/[-_]/)[0];
    return SPLASH[code] ? code : 'en';
  }

  const LANG = splashLanguage();
  const TEXT = SPLASH[LANG];
  const PHASES = TEXT.phases;

  let finished = false;
  let phase = 0;
  let phaseTimer = null;
  let hideTimer = null;
  let progress = 8;

  // Match the document direction before the renderer takes over so the splash
  // is not laid out LTR and then flipped.
  if (LANG !== 'en') {
    document.documentElement.lang = LANG;
    document.documentElement.dir = RTL.has(LANG) ? 'rtl' : 'ltr';
  }

  function overlay() {
    return document.getElementById('u-boot');
  }

  function statusNode() {
    return document.getElementById('u-boot-status');
  }

  function barNode() {
    return document.getElementById('u-boot-bar');
  }

  function paint(value, text) {
    progress = Math.max(progress, Math.min(100, value));
    const bar = barNode();
    if (bar) bar.style.width = `${progress}%`;
    if (text) {
      const node = statusNode();
      if (node) node.textContent = text;
    }
  }

  function translateStatic() {
    const status = statusNode();
    if (status) status.textContent = TEXT.status;
    const hint = document.querySelector('.boot-hint');
    if (hint) hint.textContent = TEXT.hint;
  }

  function startPhases() {
    translateStatic();
    clearInterval(phaseTimer);
    phaseTimer = setInterval(() => {
      if (finished) return clearInterval(phaseTimer);
      if (progress >= 76) return;
      phase = (phase + 1) % PHASES.length;
      paint(Math.min(76, progress + 9), PHASES[phase]);
    }, 1500);
  }

  function step(text, percent) {
    if (finished) return;
    const label = text && STEPS[text] ? STEPS[text] : text;
    if (percent != null) paint(percent, label);
    else if (label) {
      const node = statusNode();
      if (node) node.textContent = label;
    }
  }

  function done() {
    if (finished) return;
    finished = true;
    clearInterval(phaseTimer);
    paint(100, TEXT.ready);
    const node = overlay();
    if (!node) return;
    node.classList.add('boot-done');
    hideTimer = setTimeout(() => {
      node.classList.add('boot-hidden');
      setTimeout(() => {
        node.hidden = true;
        document.body.classList.remove('booting');
      }, 420);
    }, 180);
  }

  function fail(message) {
    if (finished) return;
    const node = statusNode();
    if (node) node.textContent = message || TEXT.bridge;
    const overlayNode = overlay();
    if (overlayNode) overlayNode.classList.add('boot-error');
    setTimeout(done, 1400);
  }

  function booting() {
    return !finished;
  }

  document.body.classList.add('booting');
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startPhases, { once: true });
  } else {
    startPhases();
  }

  // Failsafe: never trap the user behind the splash.
  setTimeout(() => {
    if (!finished) done();
  }, 6500);

  window.addEventListener('error', () => {
    if (!finished) fail(TEXT.error);
  });

  window.UltronBoot = { step, done, fail, booting, progress: () => progress, language: LANG };
})();