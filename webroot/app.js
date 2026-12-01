/* ============================================================
   更好的开机日志 · WebUI 逻辑
   通过 KernelSU WebUI 的 ksu.exec 调用 bin/query.sh，
   解析分节文本并渲染看板。非 KernelSU 环境自动进入演示模式。
   ============================================================ */
(function () {
  'use strict';

  var MOD_DIR = '/data/adb/modules/better_bootlog';

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  // 不同版本的管理器可能注入 ksu / KernelSU / kernelsu 等对象
  var ksuApi = (typeof ksu !== 'undefined' && ksu) ? ksu
    : ((typeof KernelSU !== 'undefined' && KernelSU) ? KernelSU : null);
  var hasKsu = !!(ksuApi && typeof ksuApi.exec === 'function');


  var state = {
    demo: !hasKsu,
    meta: {},
    stages: [],
    services: [],
    modules: [],
    history: [],
    unlock: {},
    config: { skin: 'miuix', appearance: 'auto', keep: 60, notify: 'on' },
    upBase: 0,
    epochBase: 0,
    lastUp: 0,
    filter: 'all',
    timer: null
  };

  /* ---------------- 与 root 交互 ---------------- */
  // 统一归一化：兼容同步对象 / Promise / JSON 字符串 / 纯文本输出 / code 字段
  function normalize(res) {
    if (res && typeof res === 'object') {
      var errno = (typeof res.errno === 'number') ? res.errno
        : (typeof res.code === 'number' ? res.code : 0);
      return {
        errno: errno,
        stdout: res.stdout == null ? '' : String(res.stdout),
        stderr: res.stderr == null ? '' : String(res.stderr)
      };
    }
    return { errno: -1, stdout: '', stderr: '无法识别的返回值: ' + String(res) };
  }

  function sh(cmd) {
    if (!hasKsu) {
      return Promise.resolve({ errno: 127, stdout: '', stderr: '当前环境没有 ksu.exec' });
    }
    var raw;
    try {
      raw = ksuApi.exec(cmd);
    } catch (e) {
      return Promise.resolve({ errno: -1, stdout: '', stderr: '调用 ksu.exec 抛错: ' + e });
    }
    if (raw && typeof raw.then === 'function') {
      return raw.then(normalize, function (e) {
        return { errno: -1, stdout: '', stderr: 'exec 异步失败: ' + e };
      });
    }
    if (typeof raw === 'string') {
      var parsed = parseLoose(raw);
      if (parsed) return Promise.resolve(normalize(parsed));
      // 完全无法解析时，把原始文本当作输出，交给上层展示诊断
      return Promise.resolve({ errno: 0, stdout: raw, stderr: '' });
    }
    return Promise.resolve(normalize(raw));
  }

  // 宽松解析 exec 返回值：
  // 部分管理器的 JSON 序列化没有转义 Tab，导致 JSON.parse 直接失败，
  // 这里先修补 Tab，再从原文里兜底提取 stdout 字段。
  function parseLoose(text) {
    var t = String(text);
    try { return JSON.parse(t); } catch (e) { /* 继续 */ }
    try { return JSON.parse(t.replace(/\t/g, '\\t')); } catch (e) { /* 继续 */ }

    var m = /"stdout"\s*:\s*"([\s\S]*?)"\s*,\s*"stderr"\s*:/.exec(t);
    if (m) {
      var body = m[1]
        .replace(/\\n/g, '\n')
        .replace(/\\t/g, '\t')
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\');
      return { errno: 0, stdout: body, stderr: '' };
    }
    return null;
  }

  // base64 -> UTF-8 文本
  function b64ToText(b64) {
    try {
      var bin = atob(b64);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      if (typeof TextDecoder !== 'undefined') {
        return new TextDecoder('utf-8').decode(bytes);
      }
      return decodeURIComponent(escape(bin));
    } catch (e) {
      return '';
    }
  }

  // 取数据：优先 base64 单行传输，失败再回退普通模式
  function fetchData(extra) {
    var b64Args = 'b64' + (extra ? ' ' + extra : '');
    return sh(queryCmd(b64Args)).then(function (r) {
      var b64 = (r.stdout || '').replace(/\s+/g, '');
      if (b64.length > 8) {
        var text = b64ToText(b64);
        if (text && text.indexOf('##') >= 0) {
          return { text: text, res: r };
        }
      }
      return sh(queryCmd(extra)).then(function (r2) {
        return { text: r2.stdout || '', res: r2 };
      });
    });
  }

  // 从页面地址反推模块目录（WebUI 可能由 file:// 或本地 http 提供）
  function guessModDir() {
    try {
      var p = decodeURIComponent(location.pathname);
      var key = '/data/adb/modules/';
      var i = p.indexOf(key);
      if (i >= 0) {
        var id = p.slice(i + key.length).split('/')[0];
        if (id) return key + id;
      }
    } catch (e) { /* ignore */ }
    return MOD_DIR;
  }

  function queryCmd(extra) {
    // 用绝对路径的 sh，避免个别环境 PATH 不完整
    return '/system/bin/sh ' + guessModDir() + '/bin/query.sh' + (extra ? ' ' + extra : '');
  }

  /* ---------------- 解析 ---------------- */
  function parseSections(text) {
    var map = {};
    var cur = null;
    String(text || '').split(/\r?\n/).forEach(function (line) {
      if (line.indexOf('##') === 0) {
        cur = line.slice(2).trim();
        map[cur] = map[cur] || [];
        return;
      }
      if (cur) map[cur].push(line);
    });
    return map;
  }

  function kv(lines) {
    var o = {};
    (lines || []).forEach(function (l) {
      var i = l.indexOf('=');
      if (i > 0) o[l.slice(0, i)] = l.slice(i + 1);
    });
    return o;
  }

  function tsv(lines) {
    return (lines || []).filter(function (l) { return l.trim() !== ''; }).map(function (l) {
      return l.split('\t');
    });
  }

  function num(v) {
    var n = parseInt(v, 10);
    return isNaN(n) ? 0 : n;
  }

  /* ---------------- 格式化 ---------------- */
  function pad(n) { return n < 10 ? '0' + n : String(n); }

  function fmtClock(epoch) {
    if (!epoch) return '--';
    var d = new Date(epoch * 1000);
    return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
      pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function fmtFull(epoch) {
    if (!epoch) return '--';
    var d = new Date(epoch * 1000);
    return (d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
      pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()));
  }

  function fmtDur(sec) {
    sec = Math.max(0, Math.floor(sec));
    var d = Math.floor(sec / 86400);
    var h = Math.floor((sec % 86400) / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = sec % 60;
    var hms = pad(h) + ':' + pad(m) + ':' + pad(s);
    return d > 0 ? d + '天 ' + hms : hms;
  }

  function fmtShort(sec) {
    sec = Math.max(0, Math.round(sec));
    if (sec < 60) return sec + ' 秒';
    if (sec < 3600) return Math.floor(sec / 60) + ' 分 ' + (sec % 60) + ' 秒';
    return Math.floor(sec / 3600) + ' 小时 ' + Math.floor((sec % 3600) / 60) + ' 分';
  }

  /* ---------------- 文案映射 ---------------- */
  var STAGE_LABEL = {
    boot_progress_start: '内核启动',
    boot_progress_preload_start: '预加载开始',
    boot_progress_preload_end: '预加载完成',
    boot_progress_system_run: 'SystemServer 启动',
    boot_progress_pms_start: '包管理开始扫描',
    boot_progress_pms_system_scan_start: '扫描系统应用',
    boot_progress_pms_data_scan_start: '扫描数据应用',
    boot_progress_pms_ready: '包管理就绪',
    boot_progress_ams_ready: 'AMS 就绪',
    boot_progress_enable_screen: '点亮开机画面',
    sf_stop_bootanim: '开机动画结束',
    wm_boot_animation_done: '窗口动画完成',
    system_ready: '系统就绪'
  };

  var SVC_LABEL = {
    servicemanager: 'ServiceManager',
    zygote: 'Zygote',
    surfaceflinger: 'SurfaceFlinger',
    vold: 'Vold',
    netd: 'Netd',
    installd: 'Installd',
    media: 'Media',
    audioserver: 'AudioServer',
    keystore2: 'Keystore2',
    wificond: 'WifiCond'
  };

  var SVC_STATE = {
    running: { text: '运行中', cls: 'ok' },
    stopped: { text: '已停止', cls: 'bad' },
    restarting: { text: '重启中', cls: 'bad' },
    '--': { text: '未检测', cls: '' }
  };

  /* ---------------- 渲染：顶部 ---------------- */
  function renderHeader() {
    var m = state.meta;
    var parts = [];
    if (m.brand || m.model) parts.push((m.brand || '') + ' ' + (m.model || ''));
    if (m.android) parts.push('Android ' + m.android);
    if (m.sdk) parts.push('API ' + m.sdk);
    if (state.demo) parts.push('演示模式');
    $('#deviceLine').textContent = parts.length ? parts.join(' · ') : '未读取到设备信息';
  }

  function renderHero() {
    var m = state.meta;
    var u = state.unlock;

    state.upBase = num(m.capture_uptime);
    state.epochBase = num(m.capture_epoch);
    state.lastUp = state.upBase;

    $('#bootTime').textContent = m.boot_epoch ? fmtClock(num(m.boot_epoch)) : '--';
    $('#unlockTime').textContent = u.epoch ? fmtClock(num(u.epoch)) : '未记录';

    var delay = num(u.uptime);
    if (!delay && m.ce_available === 'true') delay = num(m.capture_uptime);
    $('#unlockDelay').textContent = delay > 0 ? fmtShort(delay) : '--';

    var badge = $('#bootBadge');
    if (!m.boot_epoch) {
      badge.className = 'badge';
      badge.textContent = '暂无数据';
    } else if (m.prev_failed === '1') {
      badge.className = 'badge warn';
      badge.textContent = '上次启动异常';
    } else {
      badge.className = 'badge ok';
      badge.textContent = '启动正常';
    }

    tick();
  }

  function tick() {
    if (!state.epochBase) return;
    var up = state.upBase + (Date.now() / 1000 - state.epochBase);
    if (up < 0) up = 0;
    if (up > state.lastUp) state.lastUp = up;
    $('#uptime').textContent = fmtDur(state.lastUp);
  }

  /* ---------------- 渲染：启动阶段 ---------------- */
  function renderTimeline(container, stages) {
    container.innerHTML = '';
    if (!stages.length) {
      container.innerHTML = '<p class="hint">暂无阶段数据，重启一次后生成</p>';
      return;
    }
    // 以"系统就绪"之前的启动阶段为基准计算进度，
    // 否则采集时刻（可能是开机后很久）会把前面的节点压成一条线
    var total = 0;
    stages.forEach(function (s) {
      if (s.tag !== 'system_ready' && s.offset > total) total = s.offset;
    });
    if (!total) total = 1;

    stages.forEach(function (s, i) {
      var item = document.createElement('div');
      item.className = 'tl-item' + (i === 0 ? ' first' : '') + (i === stages.length - 1 ? ' last' : '');

      var pct = s.tag === 'system_ready'
        ? 100
        : Math.max(4, Math.min(100, Math.round((s.offset / total) * 100)));
      item.innerHTML =
        '<span class="tl-dot"></span>' +
        '<div class="tl-main">' +
        '  <div class="tl-top">' +
        '    <span class="tl-label"></span>' +
        '    <span class="tl-time">+' + (s.offset / 1000).toFixed(1) + 's</span>' +
        '  </div>' +
        '  <div class="tl-bar"><i style="width:' + pct + '%"></i></div>' +
        '  <div class="tl-sub">' + (s.clock === '-' ? '模块可运行' : s.clock) + '</div>' +
        '</div>';
      $('.tl-label', item).textContent = STAGE_LABEL[s.tag] || s.tag;
      container.appendChild(item);
    });
  }

  function renderStages() {
    renderTimeline($('#stages'), state.stages);
    var hint = $('#stageHint');
    if (!state.stages.length) {
      hint.textContent = '--';
      return;
    }
    var lastBoot = 0;
    state.stages.forEach(function (s) {
      if (s.tag !== 'system_ready' && s.offset > lastBoot) lastBoot = s.offset;
    });
    hint.textContent = '共 ' + state.stages.length + ' 个节点 · ' +
      (lastBoot / 1000).toFixed(1) + 's 启动完成';
  }

  /* ---------------- 渲染：关键服务 ---------------- */
  function renderServices(container, services) {
    container.innerHTML = '';
    if (!services.length) {
      container.innerHTML = '<p class="hint">暂无服务数据</p>';
      return;
    }
    services.forEach(function (s) {
      var st = SVC_STATE[s.state] || { text: s.state, cls: '' };
      var chip = document.createElement('span');
      chip.className = 'chip ' + st.cls;
      chip.innerHTML = '<i></i><span></span><em></em>';
      $('span', chip).textContent = SVC_LABEL[s.name] || s.name;
      $('em', chip).textContent = st.text;
      container.appendChild(chip);
    });
  }

  function renderServiceCard() {
    renderServices($('#services'), state.services);
    var running = state.services.filter(function (s) { return s.state === 'running'; }).length;
    $('#svcHint').textContent = state.services.length
      ? running + '/' + state.services.length + ' 运行中'
      : '--';
  }

  /* ---------------- 渲染：启动项 ---------------- */
  function renderModules(container, modules) {
    container.innerHTML = '';
    if (!modules.length) {
      container.innerHTML = '<p class="hint">未读取到模块信息</p>';
      return;
    }
    modules.forEach(function (m) {
      var row = document.createElement('div');
      row.className = 'row-item';
      row.innerHTML =
        '<div class="ri-main">' +
        '  <span class="ri-title"></span>' +
        '  <span class="ri-sub"></span>' +
        '</div>' +
        '<span class="pill ' + (m.enabled ? 'ok' : '') + '">' + (m.enabled ? '启用' : '禁用') + '</span>';
      $('.ri-title', row).textContent = m.name;
      $('.ri-sub', row).textContent = m.id + ' · v' + m.version;
      container.appendChild(row);
    });
  }

  function renderModuleCard() {
    renderModules($('#modules'), state.modules);
    var on = state.modules.filter(function (m) { return m.enabled; }).length;
    $('#modHint').textContent = state.modules.length
      ? on + '/' + state.modules.length + ' 已启用'
      : '--';
  }

  /* ---------------- 渲染：历史 ---------------- */
  function delayOf(r) {
    if (r.unlock && r.boot) return Math.max(0, r.unlock - r.boot);
    return r.capture || 0;
  }

  function visibleHistory() {
    return state.history.filter(function (r) {
      return state.filter === 'all' || r.abnormal;
    });
  }

  function renderChart() {
    var box = $('#chart');
    var rows = visibleHistory().slice(0, 12).reverse();
    box.innerHTML = '';
    if (!rows.length) {
      box.innerHTML = '<p class="hint">暂无历史记录</p>';
      return;
    }
    var max = 1;
    rows.forEach(function (r) { var d = delayOf(r); if (d > max) max = d; });

    rows.forEach(function (r, i) {
      var d = delayOf(r);
      var bar = document.createElement('div');
      var cls = 'chart-bar';
      if (r.abnormal) cls += ' bad';
      else if (i === rows.length - 1) cls += ' hot';
      bar.className = cls;
      bar.style.height = Math.max(6, Math.round((d / max) * 100)) + '%';
      if (rows.length <= 8 || i % 2 === 1) {
        var label = document.createElement('span');
        label.textContent = d >= 60 ? Math.round(d / 60) + 'm' : d + 's';
        bar.appendChild(label);
      }
      box.appendChild(bar);
    });
  }

  function renderHistoryList() {
    var box = $('#history');
    var rows = visibleHistory();
    box.innerHTML = '';
    if (!rows.length) {
      box.innerHTML = '<p class="hint">暂无记录，重启后自动生成</p>';
      return;
    }
    rows.forEach(function (r) {
      var btn = document.createElement('button');
      btn.className = 'hist-row';
      btn.type = 'button';
      var d = delayOf(r);
      btn.innerHTML =
        '<div class="hr-date">' +
        '  <b></b>' +
        '  <span></span>' +
        '</div>' +
        '<div class="hr-right">' +
        '  <span class="pill ' + (r.abnormal ? 'bad' : 'ok') + '">' + (r.abnormal ? '异常' : '正常') + '</span>' +
        '  <span class="chev">›</span>' +
        '</div>';
      $('b', btn).textContent = fmtClock(r.boot) + (r.isCurrent ? ' · 本次' : '');
      $('.hr-date span', btn).textContent = '解锁耗时 ' + (d ? fmtShort(d) : '未记录') +
        ' · ' + sourceText(r.source);
      btn.addEventListener('click', function () { openDetail(r.id); });
      box.appendChild(btn);
    });
  }

  function sourceText(src) {
    if (src === 'early') return '早期快照';
    if (src === 'watch') return '实时监听';
    if (src === 'capture') return '采集时刻';
    return '未知';
  }

  function renderHistory() {
    renderChart();
    renderHistoryList();
  }

  /* ---------------- 设置与关于 ---------------- */
  function renderSettings() {
    var c = state.config;
    $$('#segSkin button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.skin === c.skin);
    });
    $$('#segAppearance button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.appearance === c.appearance);
    });
    var input = $('#keepInput');
    if (document.activeElement !== input) input.value = String(c.keep || 60);

    var sw = $('#swNotify');
    if (sw) {
      var on = (c.notify || 'on') !== 'off';
      sw.classList.toggle('on', on);
      sw.setAttribute('aria-checked', on ? 'true' : 'false');
    }
  }

  function renderAbout() {
    var m = state.meta;
    var lines = [
      '版本 1.0.6 · 支持 Android 13-17（API 33-37）',
      '运行环境 ' + (m.root_env || '未知') + (m.ksu_version && m.ksu_version !== 'unknown' ? ' ' + m.ksu_version : ''),
      '内核 ' + (m.kernel || '未知'),
      '数据目录 /data/adb/better_bootlog',
      '本次会话 ' + (m.session_id || '--')
    ];
    $('#about').innerHTML = lines.map(function (l) {
      return '<div>' + escapeHtml(l) + '</div>';
    }).join('');
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------------- 数据装载 ---------------- */
  function applySections(sec) {
    state.meta = kv(sec.META);
    state.unlock = kv(sec.UNLOCK);

    state.stages = tsv(sec.STAGES).map(function (c) {
      return { offset: num(c[0]), tag: c[1] || '', clock: c[2] || '-' };
    }).sort(function (a, b) { return a.offset - b.offset; });

    state.services = tsv(sec.SERVICES).map(function (c) {
      return { name: c[0] || '', state: c[1] || '--' };
    });

    state.modules = tsv(sec.MODULES).map(function (c) {
      return { id: c[0] || '', name: c[1] || c[0], version: c[2] || '--', enabled: c[3] === '1' };
    });

    state.history = tsv(sec.HISTORY).map(function (c) {
      return {
        id: c[0] || '',
        boot: num(c[1]),
        unlock: num(c[2]),
        source: c[3] || 'none',
        abnormal: c[4] === '1',
        capture: num(c[5]),
        isCurrent: false
      };
    });
    if (state.history.length && state.meta.session_id) {
      state.history.forEach(function (r) {
        r.isCurrent = r.id === state.meta.session_id;
      });
    }

    var cfg = kv(sec.CONFIG);
    state.config = {
      skin: cfg.skin === 'md3' ? 'md3' : 'miuix',
      appearance: ['auto', 'light', 'dark'].indexOf(cfg.appearance) >= 0 ? cfg.appearance : 'auto',
      keep: num(cfg.keep) || 60,
      notify: cfg.notify === 'off' ? 'off' : 'on'
    };
  }

  function renderAll() {
    renderHeader();
    renderHero();
    renderStages();
    renderServiceCard();
    renderModuleCard();
    renderHistory();
    renderSettings();
    renderAbout();
  }

  function load(silent) {
    if (state.demo) {
      applySections(parseSections(mockText()));
      applyTheme();
      renderAll();
      return Promise.resolve();
    }
    return fetchData('').then(function (got) {
      var sec = parseSections(got.text || '');
      if (sec.ERROR) {
        showError('查询失败', got.res, sec.ERROR[0] || '');
        return;
      }
      if (!sec.META || !sec.META.length) {
        showError('读取失败', got.res, '没有拿到模块脚本的输出');
        return;
      }
      clearError();
      applySections(sec);
      applyTheme();
      renderAll();
      if (state.meta.empty === '1') {
        showError('尚未采集到开机记录', { errno: 0, stderr: '' },
          '模块脚本可能还没有运行过，重启一次设备后再生效');
      } else if (!silent) {
        toast('已刷新');
      }
    });
  }

  /* ---------------- 错误与诊断 ---------------- */
  function clearError() {
    var old = document.getElementById('errorCard');
    if (old) old.parentNode.removeChild(old);
  }

  function renderEmptyState() {
    $('#deviceLine').textContent = '未读取到设备信息';
    var badge = $('#bootBadge');
    badge.className = 'badge';
    badge.textContent = '暂无数据';
    $('#uptime').textContent = '--:--:--';
  }

  function showError(title, r, note) {
    clearError();
    var card = document.createElement('section');
    card.className = 'card error-card';
    card.id = 'errorCard';
    card.innerHTML =
      '<div class="card-head">' +
      '  <h2></h2>' +
      '  <button class="btn btn-tonal ripple" id="btnDiag">运行诊断</button>' +
      '</div>' +
      '<p class="hint"></p>' +
      '<pre class="diag-pre" id="diagOut">诊断中…</pre>';
    $('h2', card).textContent = title;
    $('.hint', card).textContent = (note ? note + ' · ' : '') +
      'errno=' + r.errno + (r.stderr ? ' · ' + r.stderr : '');
    $('#main').insertBefore(card, $('#main').firstChild);
    $('#btnDiag', card).addEventListener('click', runDiagnostics);
    renderEmptyState();
    runDiagnostics();
  }

  function runDiagnostics() {
    var out = document.getElementById('diagOut');
    if (!out) return;
    out.textContent = '';
    var dir = guessModDir();
    var cmds = [
      ['运行身份', 'id; /system/bin/sh -c "echo SHELL_OK"'],
      ['脚本文件', 'ls -l ' + dir + '/bin'],
      ['数据目录', 'ls -l /data/adb/better_bootlog; ls -1 /data/adb/better_bootlog/history 2>/dev/null | tail -n 3'],
      ['直接执行', '/system/bin/sh ' + dir + '/bin/query.sh 2>&1 | head -c 300'],
      ['输出字节数', '/system/bin/sh ' + dir + '/bin/query.sh 2>&1 | wc -c'],
      ['base64 传输', '/system/bin/sh ' + dir + '/bin/query.sh b64 2>&1 | head -c 120'],
      ['运行日志', 'tail -n 20 /data/adb/better_bootlog/run.log 2>&1']
    ];
    var idx = 0;
    (function next() {
      if (idx >= cmds.length) return;
      var item = cmds[idx++];
      sh(item[1]).then(function (r) {
        var text = (r.stdout || '') + (r.stderr ? '\n[stderr] ' + r.stderr : '');
        out.textContent += '### ' + item[0] + '  (errno=' + r.errno + ')\n' +
          (text.replace(/\s+$/, '') || '(无输出)') + '\n\n';
        next();
      });
    })();
  }

  /* ---------------- 皮肤 ---------------- */
  function applyTheme() {
    var appr = state.config.appearance || 'auto';
    var dark = appr === 'dark' ||
      (appr === 'auto' && window.matchMedia &&
       window.matchMedia('(prefers-color-scheme: dark)').matches);
    var el = document.documentElement;
    el.setAttribute('data-theme', dark ? 'dark' : 'light');
    el.setAttribute('data-skin', state.config.skin === 'md3' ? 'md3' : 'miuix');
  }

  function saveConfig(key, value) {
    try { localStorage.setItem('bbl.' + key, value); } catch (e) { /* ignore */ }
    if (state.demo) return Promise.resolve();
    return sh(queryCmd('setconfig ' + key + ' ' + value));
  }

  /* ---------------- 导出 ---------------- */
  function exportRows() {
    return state.history.slice().reverse();
  }

  function buildCsv() {
    var head = ['会话ID', '开机时刻', '首次解锁', '解锁耗时(秒)', '数据来源', '启动状态'];
    var lines = [head.join(',')];
    exportRows().forEach(function (r) {
      lines.push([
        r.id,
        fmtFull(r.boot),
        r.unlock ? fmtFull(r.unlock) : '',
        delayOf(r),
        sourceText(r.source),
        r.abnormal ? '异常' : '正常'
      ].join(','));
    });
    return '\ufeff' + lines.join('\r\n');
  }

  function buildJson() {
    var list = exportRows().map(function (r) {
      return {
        id: r.id,
        boot_epoch: r.boot,
        boot_time: fmtFull(r.boot),
        unlock_epoch: r.unlock || null,
        unlock_time: r.unlock ? fmtFull(r.unlock) : null,
        unlock_delay: delayOf(r),
        unlock_source: r.source,
        abnormal: !!r.abnormal
      };
    });
    return JSON.stringify({
      module: 'better_bootlog',
      version: '1.0.5',
      exported_at: fmtFull(Math.floor(Date.now() / 1000)),
      count: list.length,
      records: list
    }, null, 2);
  }

  function exportData(kind) {
    var content = kind === 'csv' ? buildCsv() : buildJson();
    var name = 'bootlog_' + new Date().toISOString().slice(0, 10).replace(/-/g, '') +
      '.' + (kind === 'csv' ? 'csv' : 'json');

    if (!hasKsu) {
      downloadFallback(content, name);
      return;
    }

    var b64;
    try {
      b64 = btoa(unescape(encodeURIComponent(content)));
    } catch (e) {
      toast('导出失败：编码错误');
      return;
    }
    var path = '/sdcard/Download/' + name;
    sh('mkdir -p /sdcard/Download; echo ' + b64 + ' | base64 -d > ' + path).then(function (r) {
      if (r.errno === 0) {
        toast('已导出到 ' + path);
      } else {
        toast('导出失败：' + (r.stderr || r.errno));
      }
    });
  }

  function downloadFallback(content, name) {
    try {
      var blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
      toast('演示模式：已生成 ' + name);
    } catch (e) {
      toast('当前环境不支持导出');
    }
  }

  /* ---------------- 会话详情 ---------------- */
  function openDetail(id) {
    var sec;
    var done = function (sections) {
      sec = sections;
      var meta = kv(sec.META);
      var unlock = kv(sec.UNLOCK);
      var stages = tsv(sec.STAGES).map(function (c) {
        return { offset: num(c[0]), tag: c[1] || '', clock: c[2] || '-' };
      }).sort(function (a, b) { return a.offset - b.offset; });
      var services = tsv(sec.SERVICES).map(function (c) {
        return { name: c[0] || '', state: c[1] || '--' };
      });
      var abnormal = (sec.FLAGS || []).join('').indexOf('abnormal=1') >= 0;

      $('#detailTitle').textContent = fmtClock(num(meta.boot_epoch)) + ' 的会话';

      var body = $('#detailBody');
      body.innerHTML =
        '<div class="field">' +
        '  <label>概要</label>' +
        '  <div class="list" id="dSummary"></div>' +
        '</div>' +
        '<div class="field">' +
        '  <label>启动阶段</label>' +
        '  <div class="timeline" id="dStages"></div>' +
        '</div>' +
        '<div class="field">' +
        '  <label>关键服务</label>' +
        '  <div class="chips" id="dServices"></div>' +
        '</div>';

      var summary = [
        ['开机时刻', fmtFull(num(meta.boot_epoch))],
        ['首次解锁', unlock.epoch ? fmtFull(num(unlock.epoch)) : '未记录'],
        ['解锁耗时', num(unlock.uptime) ? fmtShort(num(unlock.uptime)) : '--'],
        ['数据来源', sourceText(unlock.source)],
        ['启动状态', abnormal ? '上次异常' : '正常'],
        ['系统版本', 'Android ' + (meta.android || '?') + ' (API ' + (meta.sdk || '?') + ')']
      ];
      summary.forEach(function (row) {
        var el = document.createElement('div');
        el.className = 'row-item';
        el.innerHTML = '<div class="ri-main"><span class="ri-title"></span></div><span class="ri-sub"></span>';
        $('.ri-title', el).textContent = row[0];
        var v = $('.ri-sub', el);
        v.textContent = row[1];
        v.style.marginTop = '0';
        v.style.fontSize = '13px';
        $('#dSummary', body).appendChild(el);
      });

      renderTimeline($('#dStages', body), stages);
      renderServices($('#dServices', body), services);
      showSheet($('#detailSheet'));
    };

    if (state.demo) {
      done(parseSections(mockDetail(id)));
      return;
    }
    fetchData('detail ' + id).then(function (got) {
      var sections = parseSections(got.text || '');
      if (sections.ERROR) {
        toast(sections.ERROR[0] || '读取失败');
        return;
      }
      done(sections);
    });
  }

  /* ---------------- 面板控制 ---------------- */
  function showSheet(el) {
    $('#backdrop').classList.add('show');
    el.classList.add('show');
    document.body.style.overflow = 'hidden';
  }

  function hideSheets() {
    $('#backdrop').classList.remove('show');
    $('#sheet').classList.remove('show');
    $('#detailSheet').classList.remove('show');
    document.body.style.overflow = '';
  }

  var toastTimer = null;
  function toast(msg) {
    var el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2200);
  }

  /* ---------------- 演示数据 ---------------- */
  function mockText() {
    var now = Math.floor(Date.now() / 1000);
    var up = 18743;
    var boot = now - up;
    var lines = [];

    lines.push('##META');
    lines.push('session_id=demo_session');
    lines.push('boot_epoch=' + boot);
    lines.push('capture_epoch=' + now);
    lines.push('capture_uptime=' + up);
    lines.push('prev_failed=0');
    lines.push('brand=Xiaomi');
    lines.push('model=14 Pro');
    lines.push('device=nuwa');
    lines.push('android=15');
    lines.push('sdk=35');
    lines.push('patch=2026-09-01');
    lines.push('kernel=6.1.75-android14-g1a2b3c4d');
    lines.push('abi=arm64-v8a');
    lines.push('root_env=KernelSU');
    lines.push('ksu_version=1.1.1');
    lines.push('ce_available=true');

    lines.push('##UNLOCK');
    lines.push('epoch=' + (boot + 14));
    lines.push('uptime=14');
    lines.push('source=early');

    lines.push('##STAGES');
    [
      [0, 'boot_progress_start', '10:15:30.102'],
      [640, 'boot_progress_preload_start', '10:15:30.742'],
      [1420, 'boot_progress_preload_end', '10:15:31.522'],
      [2350, 'boot_progress_system_run', '10:15:32.452'],
      [5120, 'boot_progress_pms_start', '10:15:35.222'],
      [9860, 'boot_progress_pms_ready', '10:15:39.962'],
      [12480, 'boot_progress_ams_ready', '10:15:42.582'],
      [13960, 'boot_progress_enable_screen', '10:15:44.062'],
      [14120, 'sf_stop_bootanim', '10:15:44.222'],
      [up * 1000, 'system_ready', '-']
    ].forEach(function (s) {
      lines.push(s[0] + '\t' + s[1] + '\t' + s[2]);
    });

    lines.push('##SERVICES');
    [['servicemanager', 'running'], ['zygote', 'running'], ['surfaceflinger', 'running'],
      ['vold', 'running'], ['netd', 'running'], ['installd', 'running'], ['media', 'running'],
      ['audioserver', 'running'], ['keystore2', 'running'], ['wificond', '--']
    ].forEach(function (s) { lines.push(s[0] + '\t' + s[1]); });

    lines.push('##MODULES');
    [['better_bootlog', '更好的开机日志', '1.0.0', '1'],
      ['meta-overlayfs', 'Meta OverlayFS', '1.0.2', '1'],
      ['systemless_hosts', 'Systemless Hosts', '1.0', '0']
    ].forEach(function (s) { lines.push(s.join('\t')); });

    lines.push('##HISTORY');
    var delays = [12, 9, 14, 31, 11, 8, 128, 14];
    for (var i = 0; i < delays.length; i++) {
      var b = boot - (delays.length - i) * 86400 * 1.2;
      var d = delays[i];
      lines.push([
        'demo_' + i,
        Math.round(b),
        Math.round(b + d),
        i % 3 === 0 ? 'early' : 'watch',
        i === 6 ? '1' : '0',
        d
      ].join('\t'));
    }
    lines.push(['demo_session', boot, boot + 14, 'early', '0', 14].join('\t'));

    lines.push('##CONFIG');
    var skin = 'miuix', appr = 'auto', keep = '60', notify = 'on';
    try {
      skin = localStorage.getItem('bbl.skin') || 'miuix';
      appr = localStorage.getItem('bbl.appearance') || 'auto';
      keep = localStorage.getItem('bbl.keep') || '60';
      notify = localStorage.getItem('bbl.notify') || 'on';
    } catch (e) { /* ignore */ }
    lines.push('skin=' + skin);
    lines.push('appearance=' + appr);
    lines.push('keep=' + keep);
    lines.push('notify=' + notify);

    return lines.join('\n');
  }

  function mockDetail(id) {
    if (id === 'demo_session') return mockText().split('##HISTORY')[0];
    // 历史会话：复用当前演示数据，仅替换标题时间
    return mockText().split('##HISTORY')[0];
  }

  /* ---------------- 事件绑定 ---------------- */
  function bind() {
    // 水波纹
    document.addEventListener('pointerdown', function (e) {
      var t = e.target.closest ? e.target.closest('.ripple') : null;
      if (!t) return;
      var r = t.getBoundingClientRect();
      var s = document.createElement('span');
      s.className = 'rp';
      s.style.left = (e.clientX - r.left) + 'px';
      s.style.top = (e.clientY - r.top) + 'px';
      t.appendChild(s);
      setTimeout(function () { if (s.parentNode) s.parentNode.removeChild(s); }, 520);
    });

    $('#btnRefresh').addEventListener('click', function () { load(); });

    $('#btnSettings').addEventListener('click', function () {
      renderSettings();
      showSheet($('#sheet'));
    });
    $('#btnCloseSheet').addEventListener('click', hideSheets);
    $('#btnCloseDetail').addEventListener('click', hideSheets);
    $('#backdrop').addEventListener('click', hideSheets);

    // 过滤
    $$('#filterSeg button').forEach(function (b) {
      b.addEventListener('click', function () {
        state.filter = b.dataset.filter;
        $$('#filterSeg button').forEach(function (x) { x.classList.toggle('on', x === b); });
        renderHistory();
      });
    });

    // 皮肤
    $$('#segSkin button').forEach(function (b) {
      b.addEventListener('click', function () {
        state.config.skin = b.dataset.skin;
        applyTheme();
        renderSettings();
        saveConfig('skin', b.dataset.skin);
      });
    });

    // 外观
    $$('#segAppearance button').forEach(function (b) {
      b.addEventListener('click', function () {
        state.config.appearance = b.dataset.appearance;
        applyTheme();
        renderSettings();
        saveConfig('appearance', b.dataset.appearance);
      });
    });

    // 开机通知开关
    var swNotify = $('#swNotify');
    if (swNotify) {
      swNotify.addEventListener('click', function () {
        var next = (state.config.notify || 'on') === 'off' ? 'on' : 'off';
        state.config.notify = next;
        renderSettings();
        saveConfig('notify', next).then(function () {
          toast(next === 'on' ? '开机通知已开启' : '开机通知已关闭');
        });
      });
    }

    // 测试通知
    var btnTest = $('#btnTestNotify');
    if (btnTest) {
      btnTest.addEventListener('click', function () {
        if (state.demo) {
          toast('演示模式不会真正发送通知');
          return;
        }
        btnTest.disabled = true;
        sh(queryCmd('testnotify')).then(function (r) {
          btnTest.disabled = false;
          var sec = parseSections(r.stdout || '');
          if (sec.OK && sec.OK.length) {
            toast('测试通知已发送（' + (sec.OK[0] || '').replace('SENT ', '') + '）');
          } else {
            var msg = (sec.ERROR && sec.ERROR[0]) || '发送失败';
            toast('测试通知失败：' + msg);
          }
        }, function () {
          btnTest.disabled = false;
          toast('测试通知调用失败');
        });
      });
    }

    // 保留条数
    $('#btnSaveKeep').addEventListener('click', function () {
      var v = num($('#keepInput').value);
      if (v < 5) v = 5;
      if (v > 500) v = 500;
      state.config.keep = v;
      $('#keepInput').value = String(v);
      saveConfig('keep', String(v)).then(function () {
        toast('已保存，下次开机生效');
      });
    });

    $('#btnExportCsv').addEventListener('click', function () { exportData('csv'); });
    $('#btnExportJson').addEventListener('click', function () { exportData('json'); });

    $('#btnClear').addEventListener('click', function () {
      if (!window.confirm('确定清空历史记录吗？仅保留本次开机，且不可恢复。')) return;
      if (state.demo) {
        toast('演示模式不会修改数据');
        return;
      }
      sh(queryCmd('clear')).then(function (r) {
        if (r.errno === 0) {
          toast('历史记录已清空');
          hideSheets();
          load();
        } else {
          toast('清空失败');
        }
      });
    });

    // 系统深浅色变化
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      var onChange = function () {
        if ((state.config.appearance || 'auto') === 'auto') applyTheme();
      };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }
  }

  /* ---------------- 启动 ---------------- */
  function boot() {
    bind();
    applyTheme();
    load(true);
    state.timer = setInterval(tick, 1000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
