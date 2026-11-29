/* İskorpit NiFi — arayüz: terminal, komut kütüphanesi, NiFi paneli, ayarlar */
(function () {
  'use strict';

  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const A = window.Android;
  const HAS = typeof A !== 'undefined';
  const LANGS = window.NF_LANGS;
  const esc = NiFi.esc;
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  };

  // ---------------------------------------------------------------- durum
  let lang = store.get('nf.lang', null);
  const firstRun = !lang;
  if (!lang) {
    const nav = String(navigator.language || 'tr').slice(0, 2).toLowerCase();
    lang = LANGS.indexOf(nav) >= 0 ? nav : 'tr';
  }
  const S = Object.assign({ dim: 45, blur: 0, fs: 13, bg: 'p1' }, store.get('nf.set', {}));
  let hist = store.get('nf.hist', []);
  let hIdx = -1;
  let draft = '';
  const HOME = (HAS && A.homeDir) ? A.homeDir() : '/data/user/0/com.iskorpit.nifi/files';
  let cwd = store.get('nf.cwd', '') || HOME;
  let running = null;
  let netBusy = 0;
  let tab = 'term';
  let nifiVer = '';
  const captures = {};

  function t(k) {
    const d = NF_I18N[lang] || NF_I18N.en;
    let s = d[k] !== undefined ? d[k] : (NF_I18N.en[k] !== undefined ? NF_I18N.en[k] : k);
    for (let i = 1; i < arguments.length; i++) s = s.split('{' + (i - 1) + '}').join(String(arguments[i]));
    return s;
  }

  // ---------------------------------------------------------------- ikonlar
  const P = {
    send: '<path d="M5 12h13M13 6l6 6-6 6"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
    plug: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    pulse: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
    box: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/>',
    bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 17l-5-5-9 8"/>',
    term: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M13 15h4"/>',
    phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
    flow: '<circle cx="5" cy="6" r="2.5"/><circle cx="19" cy="6" r="2.5"/><circle cx="12" cy="18" r="2.5"/><path d="M7.5 6h9M6.3 8.2l4.4 7.6M17.7 8.2l-4.4 7.6"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
    play: '<path d="M7 5l12 7-12 7z" fill="currentColor"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>'
  };
  const svg = n => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + (P[n] || '') + '</svg>';
  const ico = n => '<i data-ico="' + n + '">' + svg(n) + '</i>';
  function paintIcons(root) { (root || document).querySelectorAll('i[data-ico]').forEach(el => { if (!el.firstChild) el.innerHTML = svg(el.dataset.ico); }); }

  // ---------------------------------------------------------------- toast / pano / dosya
  let toastT = 0;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('on');
    clearTimeout(toastT);
    toastT = setTimeout(() => el.classList.remove('on'), 2600);
  }
  function copy(text) {
    if (HAS) A.copy(text);
    else if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {});
    toast(t('copied'));
  }
  function saveFile(name, mime, content) {
    if (HAS) { A.saveFile(name, mime, content); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type: mime }));
    a.download = name;
    a.click();
  }
  window.nfSaved = ok => toast(ok ? t('saved') : t('save_fail'));
  window.nfTermux = code => toast(t('tx_' + code));

  // ---------------------------------------------------------------- terminal çıktısı
  const out = $('#out');
  const inp = $('#in');
  let stick = true;
  out.addEventListener('scroll', () => { stick = out.scrollHeight - out.scrollTop - out.clientHeight < 80; });
  function scroll() { if (stick) out.scrollTop = out.scrollHeight; }
  function trim() { while (out.childNodes.length > 1500) out.removeChild(out.firstChild); }
  function addLine(html, cls) {
    const d = document.createElement('div');
    d.className = 'l' + (cls ? ' ' + cls : '');
    d.innerHTML = html;
    out.appendChild(d);
    trim();
    scroll();
    return d;
  }
  function addText(text, cls) {
    const d = document.createElement('div');
    d.className = 'l' + (cls ? ' ' + cls : '');
    d.textContent = text;
    out.appendChild(d);
    trim();
    scroll();
    return d;
  }
  function jsonHtml(o) {
    return esc(JSON.stringify(o, null, 2)).replace(
      /(&quot;(?:\\&quot;|\\.|[^\\&]|&(?!quot;))*?&quot;)(\s*:)?|\b(true|false|null)\b|-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/g,
      (m, str, colon, b) => {
        if (str) return colon ? '<span class="jk">' + str + '</span>' + colon : '<span class="js">' + str + '</span>';
        if (b) return '<span class="jb">' + m + '</span>';
        return '<span class="jn">' + m + '</span>';
      });
  }
  const io = {
    t,
    line: h => addLine(h),
    text: s => addText(s, 'stream'),
    err: s => addText(s, 'err'),
    hint: s => addText(s, 'hint'),
    json: o => {
      const s = JSON.stringify(o, null, 2);
      if (s.length > 300000) addText(s.slice(0, 300000) + '\n…', 'json');
      else addLine(jsonHtml(o), 'json');
    },
    save: saveFile
  };
  const clean = s => String(s).replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b[()][A-Za-z0-9]/g, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  function shortPath(p) {
    if (!p) return '~';
    if (p === HOME) return '~';
    if (p.indexOf(HOME + '/') === 0) return '~' + p.slice(HOME.length);
    return p;
  }
  function promptHtml() { return '<span class="pr">iskorpit@nifi</span>:<span class="pp">' + esc(shortPath(cwd)) + '</span>$ '; }
  function updatePrompt() {
    $('#prompt').textContent = shortPath(cwd) + ' $';
    updateCrumb();
  }
  function updateCrumb() {
    const c = NiFi.cfg;
    const conn = !!(c.url && (c.token || c.identity));
    const dot = $('#dot');
    dot.className = 'dot' + (netBusy > 0 || running ? ' busy' : conn ? ' on' : '');
    $('#crumbTxt').textContent = conn ? (c.identity || 'nifi') + '@' + NiFi.hostPort() + (nifiVer ? ' · ' + nifiVer : '') : 'iskorpit@nifi:' + shortPath(cwd) + '$';
  }
  window.nfOnCfg = updateCrumb;

  function busy(on) { netBusy += on ? 1 : -1; if (netBusy < 0) netBusy = 0; updateCrumb(); }
  function setRunning(on) {
    const b = $('.send');
    b.classList.toggle('stop', !!on);
    b.innerHTML = ico(on ? 'stop' : 'send');
    updateCrumb();
  }

  // ---------------------------------------------------------------- kabuk
  function envVars() {
    const e = NiFi.env();
    e.HOME = HOME;
    return e;
  }
  window.nfOut = (id, text) => {
    const c = captures[id];
    if (c) { c.buf += text; return; }
    if (!running || running.id !== id) return;
    const el = running.el;
    el.appendChild(document.createTextNode(clean(text)));
    if (el.childNodes.length > 400) { const s = el.textContent; el.textContent = s.length > 400000 ? s.slice(-400000) : s; }
    scroll();
  };
  window.nfDone = (id, code) => {
    const c = captures[id];
    if (c) { delete captures[id]; c.resolve({ code, out: c.buf }); return; }
    if (!running || running.id !== id) return;
    if (!running.el.textContent) running.el.remove();
    if (code !== 0 && !running.killed) addText(t('exitc', code), 'sys');
    running = null;
    setRunning(false);
  };
  function capture(cmd) {
    return new Promise(res => {
      const id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      captures[id] = { buf: '', resolve: res };
      A.exec(id, cmd, cwd, JSON.stringify(envVars()));
    });
  }
  function shell(cmd) {
    if (!HAS) { addText(t('preview'), 'hint'); return; }
    const id = 'x' + Date.now().toString(36);
    const el = document.createElement('div');
    el.className = 'l stream';
    out.appendChild(el);
    running = { id, el, killed: false };
    setRunning(true);
    A.exec(id, cmd, cwd, JSON.stringify(envVars()));
  }
  const shq = s => '\'' + String(s).replace(/'/g, '\'\\\'\'') + '\'';
  async function cd(arg) {
    if (!HAS) { addText(t('preview'), 'hint'); return; }
    let target = arg || HOME;
    if (target === '~' || target.indexOf('~/') === 0) target = HOME + target.slice(1);
    const r = await capture('cd ' + shq(target) + ' && pwd');
    if (r.code === 0) {
      cwd = r.out.trim().split('\n').pop() || HOME;
      store.set('nf.cwd', cwd);
      updatePrompt();
    } else addText(clean(r.out).trim() || ('cd: ' + target), 'err');
  }
  function ctrlC() {
    if (running) {
      running.killed = true;
      if (HAS) A.kill(running.id);
      addText(t('stopped'), 'err');
    } else {
      addLine(promptHtml() + esc(inp.value) + '<span class="err">^C</span>', 'cmdl');
      inp.value = '';
    }
  }

  // ---------------------------------------------------------------- termux
  function sendTermux(cmd) {
    cmd = String(cmd || '').trim();
    if (!HAS) { addText(t('preview'), 'hint'); return; }
    if (!cmd) { A.openTermux(); return; }
    const c = NiFi.cfg;
    const ver = c.ver || '2.10.0';
    const pre = 'export NIFI_VER=' + shq(ver) + ' NIFI_HOME="$HOME/nifi-' + ver.replace(/[^\w.-]/g, '') + '"'
      + (c.url ? ' NIFI=' + shq(c.url) + ' NIFI_API=' + shq(c.url + '/nifi-api') : '')
      + (c.token ? ' TOKEN=' + shq(c.token) : '') + '\n';
    A.runInTermux(pre + cmd);
  }

  // ---------------------------------------------------------------- yerleşik komutlar
  const BUILTINS = ['help', 'clear', 'connect', 'login', 'logout', 'insecure', 'session', 'nifi', 'registry', 'curl', 'api', 'portcheck', 'termux', 'lang', 'history', 'about', 'cd'];
  const SHELL_HINTS = ['ls', 'ps', 'ping', 'getprop', 'ip', 'cat', 'df', 'free', 'uname', 'id', 'top', 'netstat', 'uptime', 'date', 'env', 'pwd', 'echo', 'find', 'grep', 'toybox'];

  function help() {
    addLine('<b>' + esc(t('help_title')) + '</b>');
    const rows = [
      ['connect <url> [user] [pass]', 'hc_connect'], ['login', 'hc_login'], ['logout', 'hc_logout'], ['insecure on|off', 'hc_insecure'],
      ['session show|set|keys|clear', 'hc_session'], ['nifi <cmd> [-pgid …]', 'hc_nifi'], ['registry <cmd>', 'hc_registry'],
      ['curl -k $NIFI/nifi-api/…', 'hc_curl'], ['api GET /flow/about', 'hc_api'], ['portcheck <host> [port]', 'hc_port'],
      ['termux <cmd>', 'hc_termux'], ['lang tr|en|de|fr|it|pl', 'hc_lang'], ['history', 'hc_hist'], ['clear', 'hc_clear'], ['about', 'hc_about']
    ];
    rows.forEach(r => addLine('  <span class="k">' + esc(r[0]) + '</span>\n      <span class="dim">' + esc(t(r[1])) + '</span>'));
    addLine('<span class="dim">' + esc(t('help_foot')) + '</span>');
  }

  async function cmdConnect(a) {
    const c = NiFi.cfg;
    const url = a[0] || c.url;
    if (!url) { addText(t('need', 'URL'), 'err'); return; }
    const user = a[0] ? (a[1] || '') : c.user;
    const pass = a[0] ? (a.slice(2).join(' ') || '') : c.pass;
    addText(t('connecting', NiFi.normUrl(url)), 'sys');
    busy(true);
    try {
      const who = await NiFi.connect(url, user, pass);
      addLine('<span class="ok">' + esc(user ? t('login_ok', who) : t('conn_ok', who)) + '</span>');
      await fetchVersion();
      if (nifiVer) addLine('<span class="dim">Apache NiFi ' + esc(nifiVer) + ' · ' + esc(NiFi.cfg.url) + '</span>');
    } catch (e) {
      NiFi.report(e, io);
    } finally {
      busy(false);
      fillConnForm();
    }
  }
  async function fetchVersion() {
    try {
      const r = await NiFi.req('GET', '/flow/about');
      nifiVer = ((r.data || {}).about || {}).version || '';
      store.set('nf.nver', nifiVer);
    } catch (e) { /* sürüm alınamadı */ }
    updateCrumb();
  }

  async function portcheck(a) {
    let host = a[0];
    let port = parseInt(a[1], 10);
    if (!host && NiFi.cfg.url) host = NiFi.cfg.url;
    if (!host) { addText(t('need', 'host'), 'err'); return; }
    try {
      if (/^https?:\/\//i.test(host)) {
        const u = new URL(host);
        host = u.hostname;
        if (!port) port = parseInt(u.port, 10) || (u.protocol === 'https:' ? 443 : 80);
      } else if (host.indexOf(':') > 0 && !port) {
        const p = host.split(':');
        host = p[0];
        port = parseInt(p[1], 10);
      }
    } catch (e) { /* olduğu gibi kullan */ }
    if (!port) port = 8443;
    if (!HAS) { addText(t('preview'), 'hint'); return; }
    busy(true);
    const r = await NiFi.portCheck(host, port, 4000);
    busy(false);
    if (r.open) addLine('<span class="ok">' + esc(t('port_open', host, port, r.ms, r.ip)) + '</span>');
    else { addLine('<span class="bad">' + esc(t('port_closed', host, port, r.error || '')) + '</span>'); addText(t('h_bind'), 'hint'); }
    return r;
  }

  function about() {
    let d = {};
    try { d = HAS ? JSON.parse(A.deviceInfo()) : {}; } catch (e) { d = {}; }
    addLine('<b>İskorpit NiFi</b> v1.0 · <span class="dim">' + esc(LANGS.map(x => x.toUpperCase()).join(' ')) + '</span>');
    addLine('<span class="k">device</span> ' + esc((d.model || navigator.userAgent).slice(0, 80)));
    if (d.android) addLine('<span class="k">android</span> ' + esc(d.android + ' (SDK ' + d.sdk + ') · ' + d.abi));
    addLine('<span class="k">home</span> ' + esc(HOME));
    addLine('<span class="k">nifi</span> ' + esc((NiFi.cfg.url || '—') + (nifiVer ? ' · ' + nifiVer : '')));
    addLine('<span class="k">commands</span> ' + NF_CMDS.length + ' · nifi ' + NiFi.NIFI_LIST.length + ' · registry ' + NiFi.REG_LIST.length);
  }

  function pushHist(line) {
    if (hist[hist.length - 1] !== line) hist.push(line);
    if (hist.length > 300) hist = hist.slice(-300);
    store.set('nf.hist', hist);
    hIdx = -1;
  }

  async function run(raw) {
    const line = String(raw || '').trim();
    if (running) {
      addLine('<span class="dim">› ' + esc(raw) + '</span>');
      if (HAS) A.stdin(running.id, raw + '\n');
      return;
    }
    addLine(promptHtml() + esc(line), 'cmdl');
    if (!line) return;
    pushHist(line);
    let tk = NiFi.tokenize(line);
    let rest = line;
    if (/(^|\/)cli\.sh$/.test(tk[0] || '')) {
      if (tk.length === 1) { addLine('<span class="dim">cli.sh › </span>nifi … · registry … · session …'); return; }
      tk = tk.slice(1);
      rest = line.replace(/^\S+\s+/, '');
    }
    await dispatch(tk, rest);
    updateCrumb();
  }

  async function dispatch(tk, line) {
    const w = tk[0];
    const a = tk.slice(1);
    switch (w) {
      case 'help': case '?': help(); return;
      case 'clear': case 'cls': case 'reset': out.innerHTML = ''; return;
      case 'connect': await cmdConnect(a); return;
      case 'login':
        if (!NiFi.cfg.url) { addText(t('notconn'), 'err'); return; }
        await cmdConnect([]);
        return;
      case 'logout': await NiFi.logout(); nifiVer = ''; addText(t('logout'), 'sys'); fillConnForm(); return;
      case 'insecure':
        if (a[0]) { NiFi.cfg.insecure = /^(on|1|true|yes|evet|ja|oui|si|sì|tak)$/i.test(a[0]); NiFi.save(); fillConnForm(); }
        addText(t('insecure', NiFi.cfg.insecure ? t('on') : t('off')), 'sys');
        return;
      case 'session': NiFi.session(a, io); return;
      case 'nifi': busy(true); try { await NiFi.nifi(a, io); } finally { busy(false); } return;
      case 'registry': busy(true); try { await NiFi.registry(a, io); } finally { busy(false); } return;
      case 'curl': busy(true); try { await NiFi.curl(line, io); } finally { busy(false); } return;
      case 'api': busy(true); try { await NiFi.apiCmd(line, io); } finally { busy(false); } return;
      case 'portcheck': await portcheck(a); return;
      case 'termux': sendTermux(line.replace(/^\s*termux\s*/, '')); return;
      case 'lang':
        if (a[0] && LANGS.indexOf(a[0].toLowerCase()) >= 0) setLang(a[0].toLowerCase());
        else addLine(LANGS.map(l => '<span class="k">' + l + '</span> ' + esc(NF_LANG_NAMES[l][1])).join('  '));
        return;
      case 'history':
        if (!hist.length) addText(t('hist_empty'), 'sys');
        hist.slice(-50).forEach((h, i, arr) => addLine('<span class="dim">' + String(hist.length - arr.length + i + 1).padStart(4) + '</span>  ' + esc(h)));
        return;
      case 'about': about(); return;
      case 'cd': await cd(a[0]); return;
      case 'exit': case 'quit': out.innerHTML = ''; welcome(); return;
      default: break;
    }
    if (/(^|\/)nifi\.sh$/.test(w) || /^(docker|pkg|apt|apt-get|termux-|wget|unzip|java|systemctl|sudo)/.test(w)) {
      addText(t('srv_hint'), 'hint');
      addLine('<button class="act" data-tx="' + esc(line) + '">' + esc(t('run_termux')) + '</button><button class="act" data-copy="' + esc(line) + '">' + esc(t('c_copy')) + '</button>');
      return;
    }
    shell(line);
  }

  const ART = String.raw` ___ ___ _  _____  ___ ___ ___ _____
|_ _/ __| |/ / _ \| _ \ _ \_ _|_   _|
 | |\__ \ ' < (_) |   /  _/| |  | |
|___|___/_|\_\___/|_|_\_| |___| |_|`;
  function welcome() {
    addLine('<span class="ok">' + esc(ART) + '</span>  <span class="k">NiFi</span>');
    addLine('<span class="dim">' + esc(t('welcome')) + '</span>');
    if (!NiFi.cfg.url) addLine('<span class="hint">' + esc(t('w_conn')) + '</span>');
    else addLine('<span class="dim">' + esc((NiFi.cfg.identity || '') + ' @ ' + NiFi.cfg.url) + '</span>');
    if (!HAS) addText(t('preview'), 'hint');
  }

  // ---------------------------------------------------------------- tamamlama
  const NIFI_OPTS = ['-pgid', '-pgn', '-csid', '-rtid', '-pcid', '-nid', '-rcn', '-pid', '-cid', '-q', '-ac', '-r', '-ot', '-u', '-username', '-password', '-b', '-bn', '-f'];
  function complete() {
    const v = inp.value;
    const parts = v.split(/\s+/);
    const last = parts[parts.length - 1];
    let cands = [];
    if (parts.length <= 1) cands = BUILTINS.concat(SHELL_HINTS);
    else if (/^-/.test(last) && (parts[0] === 'nifi' || parts[0] === 'registry')) cands = NIFI_OPTS;
    else if (parts[0] === 'nifi' && parts.length === 2) cands = NiFi.NIFI_LIST;
    else if (parts[0] === 'registry' && parts.length === 2) cands = NiFi.REG_LIST;
    else if (parts[0] === 'session' && parts.length === 2) cands = ['show', 'set', 'remove', 'keys', 'clear'];
    else if (parts[0] === 'lang' && parts.length === 2) cands = LANGS;
    else if (parts[0] === 'insecure' && parts.length === 2) cands = ['on', 'off'];
    else if (parts[0] === 'api' && parts.length === 2) cands = ['GET', 'POST', 'PUT', 'DELETE'];
    const m = cands.filter(c => c.indexOf(last) === 0);
    if (m.length === 1) {
      parts[parts.length - 1] = m[0];
      inp.value = parts.join(' ') + ' ';
    } else if (m.length > 1) {
      let pre = m[0];
      m.forEach(x => { while (x.indexOf(pre) !== 0) pre = pre.slice(0, -1); });
      if (pre.length > last.length) { parts[parts.length - 1] = pre; inp.value = parts.join(' '); }
      addLine('<span class="dim">' + esc(t('tab_comp')) + '</span> ' + m.map(esc).join('  '));
    }
    inp.focus();
  }
  function histMove(d) {
    if (!hist.length) return;
    if (hIdx === -1) { if (d > 0) return; draft = inp.value; hIdx = hist.length; }
    hIdx += d;
    if (hIdx < 0) hIdx = 0;
    if (hIdx >= hist.length) { hIdx = -1; inp.value = draft; return; }
    inp.value = hist[hIdx];
    setTimeout(() => inp.setSelectionRange(inp.value.length, inp.value.length), 0);
  }
  function insertAtCursor(s) {
    const a = inp.selectionStart != null ? inp.selectionStart : inp.value.length;
    const b = inp.selectionEnd != null ? inp.selectionEnd : inp.value.length;
    inp.value = inp.value.slice(0, a) + s + inp.value.slice(b);
    inp.focus();
    inp.setSelectionRange(a + s.length, a + s.length);
  }
  function selectPlaceholder() {
    const v = inp.value;
    const a = v.indexOf('<');
    const b = a >= 0 ? v.indexOf('>', a) : -1;
    inp.focus();
    if (a >= 0 && b > a) inp.setSelectionRange(a, b + 1);
    else inp.setSelectionRange(v.length, v.length);
  }

  $('#inForm').addEventListener('submit', e => {
    e.preventDefault();
    const v = inp.value;
    inp.value = '';
    hIdx = -1;
    stick = true;
    run(v);
  });
  $('.send').addEventListener('click', e => {
    if (running) { e.preventDefault(); ctrlC(); }
  });
  inp.addEventListener('keydown', e => {
    if (e.key === 'Tab') { e.preventDefault(); complete(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); histMove(-1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); histMove(1); }
    else if (e.key === 'c' && e.ctrlKey) { e.preventDefault(); ctrlC(); }
    else if (e.key === 'l' && e.ctrlKey) { e.preventDefault(); out.innerHTML = ''; }
  });
  $('#keys').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const k = b.dataset.k;
    if (k === 'tab') complete();
    else if (k === 'up') { histMove(-1); inp.focus(); }
    else if (k === 'down') { histMove(1); inp.focus(); }
    else if (k === 'ctrlc') ctrlC();
    else if (k === 'clear') { out.innerHTML = ''; inp.focus(); }
    else if (k === 'ins') insertAtCursor(b.dataset.v);
  });
  // tuşların klavyeyi kapatmaması için
  $('#keys').addEventListener('mousedown', e => e.preventDefault());

  out.addEventListener('click', e => {
    const u = e.target.closest('.uid');
    if (u) {
      const v = u.dataset.v;
      copy(v);
      const cur = inp.value;
      if (cur && /<[^>]*>/.test(cur)) inp.value = cur.replace(/<[^>]*>/, v);
      else if (cur) inp.value = cur.replace(/\s*$/, ' ') + v;
      return;
    }
    const act = e.target.closest('.act');
    if (act) {
      if (act.dataset.tx) sendTermux(act.dataset.tx);
      else if (act.dataset.copy) copy(act.dataset.copy);
      else if (act.dataset.run) run(act.dataset.run);
      return;
    }
    const sel = window.getSelection && String(window.getSelection());
    if (!sel) inp.focus();
  });

  // ---------------------------------------------------------------- komut kütüphanesi
  let cat = 'all';
  let query = '';
  const li = () => Math.max(0, LANGS.indexOf(lang));
  const MODE_CLS = { app: 'm-app', sh: 'm-sh', srv: 'm-srv' };
  function phLocal(cmd) {
    return cmd.replace(/<([^<>]+)>/g, (m, k) => NF_PH[k] ? '<' + NF_PH[k][li()] + '>' : m);
  }
  function renderChips() {
    const items = [['all', '◎', t('c_all')]].concat(NF_CATS.map(c => [c[0], c[1], c[2 + li()]]));
    $('#chips').innerHTML = items.map(c => '<button class="chip' + (c[0] === cat ? ' on' : '') + '" data-c="' + c[0] + '">' + c[1] + ' ' + esc(c[2]) + '</button>').join('');
    $('#legend').innerHTML = ['app', 'sh', 'srv'].map(m => '<span><b class="' + MODE_CLS[m] + '"></b>' + esc(t('m_' + m)) + '</span>').join('') + '<span id="cmdCount"></span>';
  }
  function renderCmds() {
    const L = li();
    const q = query.toLowerCase();
    const list = $('#cmdList');
    let html = '';
    let n = 0;
    NF_CATS.forEach(c => {
      if (cat !== 'all' && cat !== c[0]) return;
      const items = [];
      NF_CMDS.forEach((x, i) => {
        if (x[0] !== c[0]) return;
        if (q && x[1].toLowerCase().indexOf(q) < 0 && x[3 + L].toLowerCase().indexOf(q) < 0 && x[4].toLowerCase().indexOf(q) < 0) return;
        items.push(i);
      });
      if (!items.length) return;
      html += '<div class="cat-h">' + c[1] + ' ' + esc(c[2 + L]) + ' <small>' + items.length + '</small></div>';
      items.forEach(i => {
        const x = NF_CMDS[i];
        const cmd = phLocal(x[1]);
        const hasPh = /<[^>]+>/.test(cmd);
        const code = esc(cmd).replace(/&lt;([^&]+?)&gt;/g, '<span class="ph">&lt;$1&gt;</span>');
        let btns = '';
        if (hasPh) btns += '<button class="run" data-a="edit">' + ico('edit') + esc(t('c_edit')) + '</button>';
        else if (x[2] === 'srv') btns += '<button class="tx" data-a="tx">' + ico('term') + esc(t('c_termux')) + '</button>';
        else btns += '<button class="run" data-a="run">' + ico('play') + esc(t('c_run')) + '</button>';
        btns += '<button data-a="copy">' + ico('copy') + esc(t('c_copy')) + '</button>';
        html += '<div class="cmd ' + x[2] + '" data-i="' + i + '"><code>' + code + '</code><p>' + esc(x[3 + L]) + '</p><div class="row"><span class="mode"><b class="' + MODE_CLS[x[2]] + '" style="display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:5px"></b>' + esc(t('m_' + x[2])) + '</span>' + btns + '</div></div>';
        n++;
      });
    });
    list.innerHTML = html || '<div class="empty">' + esc(t('c_none')) + '</div>';
    const cc = $('#cmdCount');
    if (cc) cc.textContent = '· ' + t('c_count', n);
  }
  $('#chips').addEventListener('click', e => {
    const b = e.target.closest('.chip');
    if (!b) return;
    cat = b.dataset.c;
    const sx = $('#chips').scrollLeft;
    renderChips();
    renderCmds();
    $('#chips').scrollLeft = sx;
    const on = $('#chips .chip.on');
    if (on && on.scrollIntoView) on.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    $('#cmdList').scrollTop = 0;
  });
  $('#q').addEventListener('input', e => { query = e.target.value.trim(); renderCmds(); });
  $('#cmdList').addEventListener('click', e => {
    const b = e.target.closest('button[data-a]');
    if (!b) return;
    const card = b.closest('.cmd');
    const x = NF_CMDS[+card.dataset.i];
    const cmd = phLocal(x[1]);
    const a = b.dataset.a;
    if (a === 'copy') { copy(cmd); return; }
    if (a === 'tx') { sendTermux(cmd); return; }
    switchTab('term');
    if (a === 'run') { stick = true; run(cmd); return; }
    if (a === 'edit') { inp.value = (x[2] === 'srv' ? 'termux ' : '') + cmd; setTimeout(selectPlaceholder, 50); }
  });

  // ---------------------------------------------------------------- NiFi paneli
  function fillConnForm() {
    const c = NiFi.cfg;
    $('#fUrl').value = c.url || '';
    $('#fUser').value = c.user || '';
    $('#fPass').value = c.pass || '';
    $('#fInsec').checked = !!c.insecure;
    $('#fReg').value = c.reg || '';
    $('#fVer').value = c.ver || '';
    const conn = !!(c.url && (c.token || c.identity));
    const info = $('#connInfo');
    if (conn) {
      info.innerHTML = '<span class="ok">● </span>' + esc(t('n_userlbl')) + ': <b>' + esc(c.identity || '—') + '</b>\n' + esc(c.url) + (nifiVer ? '\n' + esc(t('n_version')) + ': ' + esc(nifiVer) : '');
      $('#dash').hidden = false;
    } else {
      info.innerHTML = '<span class="dim">' + esc(t('n_off')) + '</span>';
      $('#dash').hidden = true;
    }
    updateCrumb();
  }
  function readConnForm() {
    const c = NiFi.cfg;
    c.insecure = $('#fInsec').checked;
    c.reg = $('#fReg').value.trim();
    c.ver = $('#fVer').value.trim() || '2.10.0';
    NiFi.save();
    return { url: $('#fUrl').value.trim(), user: $('#fUser').value.trim(), pass: $('#fPass').value };
  }
  function showInfo(html) { $('#connInfo').innerHTML = html; }
  $('#bConnect').addEventListener('click', async () => {
    const f = readConnForm();
    if (!f.url) { showInfo('<span class="bad">' + esc(t('need', t('n_url'))) + '</span>'); return; }
    const btn = $('#bConnect');
    btn.disabled = true;
    showInfo('<span class="warn">' + esc(t('connecting', NiFi.normUrl(f.url))) + '</span>');
    busy(true);
    try {
      await NiFi.connect(f.url, f.user, f.pass);
      await fetchVersion();
      fillConnForm();
      toast(t('login_ok', NiFi.cfg.identity));
      loadDash();
    } catch (e) {
      const hint = e.code === 'notconn' ? '' : (e.hint ? '\n' + t(e.hint) : '');
      showInfo('<span class="bad">' + esc(t('conn_fail', e.message)) + '</span><span class="warn">' + esc(hint) + '</span>');
      $('#dash').hidden = true;
    } finally {
      busy(false);
      btn.disabled = false;
    }
  });
  $('#bPort').addEventListener('click', async () => {
    const f = readConnForm();
    const url = NiFi.normUrl(f.url || NiFi.cfg.url);
    if (!url) { showInfo('<span class="bad">' + esc(t('need', t('n_url'))) + '</span>'); return; }
    if (!HAS) { showInfo('<span class="warn">' + esc(t('preview')) + '</span>'); return; }
    const u = new URL(url);
    const port = parseInt(u.port, 10) || (u.protocol === 'https:' ? 443 : 80);
    showInfo('<span class="warn">' + esc(u.hostname + ':' + port) + ' …</span>');
    const r = await NiFi.portCheck(u.hostname, port, 4000);
    showInfo(r.open ? '<span class="ok">' + esc(t('port_open', u.hostname, port, r.ms, r.ip)) + '</span>'
      : '<span class="bad">' + esc(t('port_closed', u.hostname, port, r.error || '')) + '</span>\n<span class="warn">' + esc(t('h_bind')) + '</span>');
  });
  $('#bLogout').addEventListener('click', async () => { await NiFi.logout(); nifiVer = ''; fillConnForm(); toast(t('logout')); });
  $('#fInsec').addEventListener('change', () => { NiFi.cfg.insecure = $('#fInsec').checked; NiFi.save(); });
  $('#pwEye').addEventListener('click', () => { const p = $('#fPass'); p.type = p.type === 'password' ? 'text' : 'password'; });
  $('#bRefresh').addEventListener('click', loadDash);

  function tile(cls, val, label, sub) {
    return '<div class="tile ' + cls + '"><b>' + esc(val) + '</b><span>' + esc(label) + (sub ? ' · ' + esc(sub) : '') + '</span></div>';
  }
  function row(k, v) { return '<div class="row"><span>' + esc(k) + '</span><b>' + esc(v == null || v === '' ? '—' : v) + '</b></div>'; }

  async function loadDash() {
    if (!NiFi.cfg.url) return;
    busy(true);
    const fail = e => '<div class="muted bad">' + esc(e.message || String(e)) + '</div>';
    const pStatus = NiFi.req('GET', '/flow/status').then(r => {
      const s = r.data.controllerStatus || {};
      $('#tiles').innerHTML = tile('ok', s.runningCount || 0, t('n_running')) + tile('bad', s.stoppedCount || 0, t('n_stopped')) + tile('warn', s.invalidCount || 0, t('n_invalid'))
        + tile('', s.disabledCount || 0, t('n_disabled')) + tile('c', s.activeThreadCount || 0, t('n_threads')) + tile('c', s.flowFilesQueued || 0, t('n_queued'), String(s.queued || '').split('/').pop().trim());
    }).catch(e => { $('#tiles').innerHTML = fail(e); });
    const pPgs = NiFi.rootId().then(id => NiFi.req('GET', '/process-groups/' + encodeURIComponent(id) + '/process-groups')).then(r => {
      const g = r.data.processGroups || [];
      $('#pgs').innerHTML = g.length ? g.map(x => '<div class="pg" data-id="' + esc(x.id) + '"><div class="nm"><b>' + esc((x.component || {}).name) + '</b><span class="cnt"><span class="st ok">▶' + (x.runningCount || 0) + '</span> <span class="st bad">■' + (x.stoppedCount || 0) + '</span> <span class="st warn">⚠' + (x.invalidCount || 0) + '</span></span> <small>' + esc(x.id.slice(0, 8)) + '…</small></div>'
        + '<button class="go" data-s="RUNNING" aria-label="' + esc(t('n_start')) + '">' + ico('play') + '</button><button class="halt" data-s="STOPPED" aria-label="' + esc(t('n_stop')) + '">' + ico('stop') + '</button></div>').join('')
        : '<div class="muted">' + esc(t('n_empty')) + '</div>';
    }).catch(e => { $('#pgs').innerHTML = fail(e); });
    const pBull = NiFi.req('GET', '/flow/bulletin-board?limit=8').then(r => {
      const b = ((r.data.bulletinBoard || {}).bulletins || []).slice().reverse();
      $('#bulls').innerHTML = b.length ? b.map(x => {
        const y = x.bulletin || {};
        const lv = String(y.level || '').toUpperCase();
        return '<div class="b"><span class="st ' + (lv === 'ERROR' ? 'bad' : lv === 'WARNING' ? 'warn' : 'dim') + '">' + esc(lv || '?') + '</span> <b>' + esc(y.sourceName || '') + '</b> <small>' + esc(y.timestamp || '') + '</small><div>' + esc(y.message || '') + '</div></div>';
      }).join('') : '<div class="muted ok">' + esc(t('n_nobull')) + '</div>';
    }).catch(e => { $('#bulls').innerHTML = fail(e); });
    const pSys = NiFi.req('GET', '/system-diagnostics').then(r => {
      const a = ((r.data.systemDiagnostics || {}).aggregateSnapshot) || {};
      const v = a.versionInfo || {};
      const pct = parseFloat(String(a.heapUtilization || '0').replace('%', '')) || 0;
      $('#sys').innerHTML = row(t('n_heap'), (a.usedHeap || '?') + ' / ' + (a.maxHeap || '?') + ' (' + (a.heapUtilization || '?') + ')')
        + '<div class="bar"><i style="width:' + Math.min(100, pct) + '%;background-position:' + Math.min(100, pct) + '% 0"></i></div>'
        + row('NiFi', v.niFiVersion) + row('Java', v.javaVersion) + row(t('n_cores'), a.availableProcessors) + row(t('n_load'), a.processorLoadAverage != null ? Number(a.processorLoadAverage).toFixed(2) : '')
        + row(t('n_threads'), a.totalThreads) + row(t('n_uptime'), a.uptime) + row('OS', ((v.osName || '') + ' ' + (v.osArchitecture || '')).trim());
    }).catch(e => { $('#sys').innerHTML = fail(e); });
    await Promise.all([pStatus, pPgs, pBull, pSys]);
    busy(false);
  }
  $('#pgs').addEventListener('click', async e => {
    const pg = e.target.closest('.pg');
    if (!pg) return;
    const id = pg.dataset.id;
    const b = e.target.closest('button[data-s]');
    if (!b) { copy(id); return; }
    b.disabled = true;
    try {
      await NiFi.req('PUT', '/flow/process-groups/' + encodeURIComponent(id), { json: { id, state: b.dataset.s, disconnectedNodeAcknowledged: false } });
      toast((b.dataset.s === 'RUNNING' ? '▶ ' : '■ ') + t('done'));
      setTimeout(loadDash, 700);
    } catch (err) {
      toast(t('conn_fail', err.message));
    } finally { b.disabled = false; }
  });

  // ---------------------------------------------------------------- ayarlar
  function bgUrl(k) {
    if (k === 'p2') return 'bg2.jpg';
    if (k === 'custom') return store.get('nf.bgc', '') || 'bg.jpg';
    return 'bg.jpg';
  }
  function applyLook() {
    const r = document.documentElement.style;
    r.setProperty('--dim', String(S.dim / 100));
    r.setProperty('--blur', S.blur + 'px');
    r.setProperty('--fs', S.fs + 'px');
    $('#bg').style.backgroundImage = 'url("' + bgUrl(S.bg) + '")';
  }
  function saveLook() { store.set('nf.set', S); applyLook(); }
  function renderBgGrid() {
    const items = [['p1', 'bg.jpg', 'İskorpit'], ['p2', 'bg2.jpg', 'Blackhat']];
    const c = store.get('nf.bgc', '');
    if (c) items.push(['custom', c, t('s_bg_custom')]);
    $('#bgGrid').innerHTML = items.map(x => '<button data-bg="' + x[0] + '" class="' + (S.bg === x[0] ? 'on' : '') + '" style="background-image:url(\'' + x[1] + '\')"><span>' + esc(x[2]) + '</span></button>').join('');
  }
  $('#bgGrid').addEventListener('click', e => {
    const b = e.target.closest('button[data-bg]');
    if (!b) return;
    S.bg = b.dataset.bg;
    saveLook();
    renderBgGrid();
  });
  $('#bgPick').addEventListener('click', () => $('#bgFile').click());
  $('#bgFile').addEventListener('change', e => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      const img = new Image();
      img.onload = () => {
        const max = 1440;
        const sc = Math.min(1, max / Math.max(img.width, img.height));
        const cv = document.createElement('canvas');
        cv.width = Math.round(img.width * sc);
        cv.height = Math.round(img.height * sc);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        let data = cv.toDataURL('image/jpeg', 0.85);
        if (!store.set('nf.bgc', data)) { data = cv.toDataURL('image/jpeg', 0.6); store.set('nf.bgc', data); }
        S.bg = 'custom';
        saveLook();
        renderBgGrid();
        toast(t('s_bg_ok'));
      };
      img.src = rd.result;
    };
    rd.readAsDataURL(f);
  });
  [['#rDim', 'dim'], ['#rBlur', 'blur'], ['#rFont', 'fs']].forEach(p => {
    const el = $(p[0]);
    el.value = S[p[1]];
    el.addEventListener('input', () => { S[p[1]] = +el.value; saveLook(); });
  });
  $('#txOpen').addEventListener('click', () => { if (HAS) A.openTermux(); else toast(t('preview')); });
  $('#txAllow').addEventListener('click', () => {
    copy('mkdir -p ~/.termux && echo "allow-external-apps=true" >> ~/.termux/termux.properties && termux-reload-settings');
    toast(t('tx_allow_ok'));
    if (HAS) setTimeout(() => A.openTermux(), 900);
  });
  $('#termuxBtn').innerHTML = ico('term');
  $('#termuxBtn').addEventListener('click', () => { if (HAS) A.openTermux(); else toast(t('preview')); });
  $('#bClearHist').addEventListener('click', () => { hist = []; store.set('nf.hist', hist); toast(t('done')); });
  let resetArm = 0;
  $('#bReset').addEventListener('click', () => {
    const b = $('#bReset span');
    if (Date.now() - resetArm < 3500) {
      try { localStorage.clear(); } catch (e) { /* yok */ }
      location.reload();
      return;
    }
    resetArm = Date.now();
    b.textContent = t('s_sure');
    setTimeout(() => { b.textContent = t('s_reset'); }, 3500);
  });
  function renderDevice() {
    let d = {};
    try { d = HAS ? JSON.parse(A.deviceInfo()) : {}; } catch (e) { d = {}; }
    $('#devInfo').innerHTML = row('Model', d.model || '—') + row('Android', d.android ? d.android + ' · SDK ' + d.sdk : '—') + row('ABI', d.abi || '—')
      + row('Kernel', d.kernel || '—') + row('Termux', d.termux === undefined ? '—' : (d.termux ? '✓' : '✗')) + row('Home', HOME);
  }

  // ---------------------------------------------------------------- dil
  function langButtons() {
    return LANGS.map(l => '<button data-l="' + l + '" class="' + (l === lang ? 'on' : '') + '"><span class="fl">' + NF_LANG_NAMES[l][0] + '</span>' + esc(NF_LANG_NAMES[l][1]) + '<small>' + l.toUpperCase() + '</small></button>').join('');
  }
  function applyI18n() {
    document.documentElement.lang = lang;
    $$('[data-i]').forEach(el => { el.textContent = t(el.dataset.i); });
    inp.placeholder = t('ph_input');
    $('#q').placeholder = t('c_search');
    $('#langBtn').innerHTML = '<span class="fl">' + NF_LANG_NAMES[lang][0] + '</span>' + lang.toUpperCase();
    $('#langGrid').innerHTML = langButtons();
    $('#langModalGrid').innerHTML = langButtons();
    $('#langTitle').textContent = t('pick_lang');
    renderChips();
    renderCmds();
    renderBgGrid();
    fillConnForm();
  }
  function setLang(l) {
    if (LANGS.indexOf(l) < 0) return;
    lang = l;
    store.set('nf.lang', l);
    applyI18n();
    addText(t('lang_set', NF_LANG_NAMES[l][1]), 'sys');
  }
  function onLangClick(e) {
    const b = e.target.closest('button[data-l]');
    if (!b) return;
    setLang(b.dataset.l);
    $('#langModal').hidden = true;
  }
  $('#langGrid').addEventListener('click', onLangClick);
  $('#langModalGrid').addEventListener('click', onLangClick);
  $('#langBtn').addEventListener('click', () => { $('#langModal').hidden = false; });
  $('#langModal').addEventListener('click', e => { if (e.target.id === 'langModal') $('#langModal').hidden = true; });

  // ---------------------------------------------------------------- sekmeler
  function switchTab(name) {
    tab = name;
    $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
    $$('.pane').forEach(p => p.classList.toggle('on', p.id === 'p-' + name));
    if (name === 'nifi') { fillConnForm(); if (NiFi.cfg.url && (NiFi.cfg.token || NiFi.cfg.identity)) loadDash(); }
    if (name === 'set') renderDevice();
    if (name === 'term') scroll();
  }
  $$('.tabs button').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  window.nfBack = function () {
    if (!$('#langModal').hidden) { $('#langModal').hidden = true; return true; }
    if (running) { ctrlC(); return true; }
    if (tab !== 'term') { switchTab('term'); return true; }
    return false;
  };

  // ---------------------------------------------------------------- açılış
  function boot(done) {
    const el = $('#bootlog');
    const L = [
      ['w', 'İskorpit NiFi v1.0 — Apache NiFi 2.x mobile terminal'],
      ['', ''],
      ['ok', '[  OK  ] Android bridge ........... ' + (HAS ? 'online' : 'preview')],
      ['ok', '[  OK  ] NiFi REST client ......... ready'],
      ['ok', '[  OK  ] NiFi CLI commands ........ ' + NiFi.NIFI_LIST.length],
      ['ok', '[  OK  ] Registry commands ........ ' + NiFi.REG_LIST.length],
      ['ok', '[  OK  ] Command library .......... ' + NF_CMDS.length],
      ['ok', '[  OK  ] Languages ................ TR EN DE FR IT PL'],
      ['rd', '[ İSKORPİT ] system armed ▸']
    ];
    let i = 0;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      $('#boot').classList.add('out');
      setTimeout(() => { $('#boot').hidden = true; done(); }, 360);
    };
    $('#boot').addEventListener('click', finish);
    const step = () => {
      if (finished) return;
      if (i >= L.length) { setTimeout(finish, 280); return; }
      const s = document.createElement('span');
      s.className = L[i][0];
      s.textContent = L[i][1] + '\n';
      el.appendChild(s);
      i++;
      setTimeout(step, 95);
    };
    step();
  }

  // ---------------------------------------------------------------- başlat
  paintIcons();
  applyLook();
  nifiVer = store.get('nf.nver', '');
  applyI18n();
  updatePrompt();
  welcome();
  boot(() => {
    if (firstRun) $('#langModal').hidden = false;
    if (NiFi.cfg.url && NiFi.cfg.token) fetchVersion();
  });

  // test kancası
  window.NFApp = { run, switchTab, setLang, loadDash, get lang() { return lang; } };
})();
