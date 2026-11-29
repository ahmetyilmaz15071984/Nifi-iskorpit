/* İskorpit NiFi — NiFi REST istemcisi + CLI (toolkit cli.sh komutlarının uygulama içi karşılığı) */
(function () {
  'use strict';

  const HAS_ANDROID = typeof window.Android !== 'undefined';
  let seq = 0;
  const waiters = {};

  // ---------------------------------------------------------------- köprü yardımcıları
  function nid(p) { seq += 1; return p + seq + '_' + Date.now().toString(36); }

  window.nfHttp = function (id, res) {
    const w = waiters[id];
    if (w) { delete waiters[id]; w(res); }
  };
  window.nfPort = function (id, res) {
    const w = waiters[id];
    if (w) { delete waiters[id]; w(res); }
  };

  function http(method, url, headers, body, insecure, timeoutMs) {
    if (HAS_ANDROID && window.Android.http) {
      return new Promise(resolve => {
        const id = nid('h');
        waiters[id] = resolve;
        window.Android.http(id, method, url, JSON.stringify(headers || {}), body || '', !!insecure, timeoutMs || 20000);
      });
    }
    // Tarayıcı önizlemesi: fetch (CORS izin verirse)
    const t0 = Date.now();
    return fetch(url, { method, headers: headers || {}, body: (method === 'GET' || method === 'HEAD' || method === 'DELETE') ? undefined : body })
      .then(async r => {
        const h = {};
        r.headers.forEach((v, k) => { h[k] = v; });
        return { status: r.status, body: await r.text(), headers: h, ms: Date.now() - t0 };
      })
      .catch(e => ({ status: 0, error: String(e && e.message || e) }));
  }

  function portCheck(host, port, timeoutMs) {
    if (HAS_ANDROID && window.Android.portCheck) {
      return new Promise(resolve => {
        const id = nid('p');
        waiters[id] = resolve;
        window.Android.portCheck(id, host, port, timeoutMs || 4000);
      });
    }
    return Promise.resolve({ open: false, error: 'preview' });
  }

  // ---------------------------------------------------------------- ayarlar
  const DEF = { url: '', user: '', pass: '', token: '', insecure: true, reg: '', ver: '2.10.0', identity: '' };
  let cfg = Object.assign({}, DEF);
  try { cfg = Object.assign({}, DEF, JSON.parse(localStorage.getItem('nf.cfg') || '{}')); } catch (e) { /* bozuk kayıt */ }
  let rootCache = '';

  function save() {
    try { localStorage.setItem('nf.cfg', JSON.stringify(cfg)); } catch (e) { /* kota */ }
    if (window.nfOnCfg) window.nfOnCfg();
  }

  function normUrl(u) {
    u = String(u || '').trim();
    if (!u) return '';
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    u = u.replace(/\/+$/, '').replace(/\/nifi-api$/i, '').replace(/\/nifi$/i, '').replace(/\/+$/, '');
    return u;
  }
  const api = () => cfg.url + '/nifi-api';
  function regBase() {
    if (cfg.reg) return normUrl(cfg.reg).replace(/^https:\/\/(?=[^/]*:18080)/i, 'http://');
    if (!cfg.url) return '';
    try { return 'http://' + new URL(cfg.url).hostname + ':18080'; } catch (e) { return ''; }
  }
  function hostPort() {
    try { const u = new URL(cfg.url); return u.host; } catch (e) { return ''; }
  }

  // ---------------------------------------------------------------- istek
  function parse(text) {
    if (text == null) return null;
    const s = String(text).trim();
    if (!s || (s[0] !== '{' && s[0] !== '[')) return null;
    try { return JSON.parse(s); } catch (e) { return null; }
  }

  async function raw(method, url, opt) {
    opt = opt || {};
    const h = Object.assign({ Accept: opt.accept || 'application/json, text/plain, */*' }, opt.headers || {});
    let body = '';
    if (opt.json !== undefined) { body = JSON.stringify(opt.json); h['Content-Type'] = 'application/json'; }
    else if (opt.form) {
      body = Object.keys(opt.form).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(opt.form[k])).join('&');
      h['Content-Type'] = 'application/x-www-form-urlencoded';
    } else if (opt.body) body = opt.body;
    if (!opt.noAuth && cfg.token && !h.Authorization) h.Authorization = 'Bearer ' + cfg.token;
    const r = await http(method, url, h, body, opt.insecure !== undefined ? opt.insecure : cfg.insecure, opt.timeout);
    r.data = parse(r.body);
    return r;
  }

  async function req(method, path, opt) {
    if (!cfg.url) { const e = new Error('notconn'); e.code = 'notconn'; throw e; }
    let r = await raw(method, api() + path, opt);
    if (r.status === 401 && cfg.user && cfg.pass && !(opt && opt.noRetry)) {
      const ok = await login(true);
      if (ok) r = await raw(method, api() + path, opt);
    }
    if (!(opt && opt.allowFail) && (r.status === 0 || r.status >= 400)) throw httpError(r);
    return r;
  }

  function httpError(r) {
    const msg = r.status === 0 ? (r.error || 'network') : ('HTTP ' + r.status + (r.body ? ' — ' + String(r.body).slice(0, 400) : ''));
    const e = new Error(msg);
    e.resp = r;
    e.hint = hintFor(r);
    return e;
  }

  function hintFor(r) {
    const s = ((r.error || '') + ' ' + (r.body || '')).toLowerCase();
    if (s.includes('host header')) return 'h_host';
    if (/ssl|certif|trust anchor|certpath|handshake/.test(s)) return 'h_cert';
    if (/refused|failed to connect|connectexception|timed out|timeout|unreachable|no route/.test(s)) return 'h_bind';
    if (r.status === 401 || r.status === 403 || s.includes('username and password')) return 'h_auth';
    return '';
  }

  async function login(silent) {
    if (!cfg.url || !cfg.user) return false;
    const r = await raw('POST', api() + '/access/token', { form: { username: cfg.user, password: cfg.pass }, noAuth: true, accept: 'text/plain' });
    if (r.status >= 200 && r.status < 300 && r.body) {
      cfg.token = String(r.body).trim();
      save();
      return true;
    }
    if (!silent) throw httpError(r);
    return false;
  }

  async function connect(url, user, pass) {
    cfg.url = normUrl(url);
    if (user !== undefined) cfg.user = user || '';
    if (pass !== undefined) cfg.pass = pass || '';
    cfg.token = '';
    rootCache = '';
    save();
    if (cfg.user) await login(false);
    const r = await req('GET', '/flow/current-user', { noRetry: true });
    cfg.identity = (r.data && r.data.identity) || cfg.user || 'anonymous';
    save();
    return cfg.identity;
  }

  async function logout() {
    if (cfg.url && cfg.token) {
      try { await raw('DELETE', api() + '/access/logout', {}); } catch (e) { /* önemli değil */ }
    }
    cfg.token = '';
    cfg.identity = '';
    save();
  }

  async function rootId() {
    if (rootCache) return rootCache;
    const r = await req('GET', '/flow/process-groups/root');
    rootCache = r.data.processGroupFlow.id;
    return rootCache;
  }
  async function pgid(o, required) {
    let v = o.pgid || o._[0];
    if (!v) {
      if (required) throw needErr('-pgid');
      return rootId();
    }
    if (v === 'root') return rootId();
    return v;
  }

  // ---------------------------------------------------------------- argüman ayrıştırma
  function tokenize(s) {
    const out = [];
    let cur = '';
    let q = '';
    let has = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) {
        if (c === q) { q = ''; continue; }
        if (c === '\\' && q === '"' && i + 1 < s.length) { cur += s[++i]; continue; }
        cur += c;
        continue;
      }
      if (c === '"' || c === '\'') { q = c; has = true; continue; }
      if (c === '\\' && i + 1 < s.length) { cur += s[++i]; has = true; continue; }
      if (/\s/.test(c)) { if (cur || has) { out.push(cur); cur = ''; has = false; } continue; }
      cur += c;
      has = true;
    }
    if (cur || has) out.push(cur);
    return out;
  }

  const OPT = {
    '-u': 'baseUrl', '--baseUrl': 'baseUrl',
    '-pgid': 'pgid', '--processGroupId': 'pgid',
    '-pgn': 'pgn', '--processGroupName': 'pgn',
    '-csid': 'csid', '--controllerServiceId': 'csid',
    '-rtid': 'rtid', '--reportingTaskId': 'rtid',
    '-pcid': 'pcid', '--paramContextId': 'pcid',
    '-nid': 'nid', '--nodeId': 'nid',
    '-rcn': 'rcn', '--registryClientName': 'rcn',
    '-b': 'bucket', '--bucketIdentifier': 'bucket',
    '-bn': 'bucketName', '--bucketName': 'bucketName',
    '-f': 'flow', '--flowIdentifier': 'flow',
    '-ot': 'ot', '--outputType': 'ot',
    '-username': 'username', '--username': 'username',
    '-password': 'password', '--password': 'password',
    '-ac': 'action', '--accessPolicyAction': 'action',
    '-r': 'resource', '--accessPolicyResource': 'resource',
    '-pid': 'pid', '--processorId': 'pid',
    '-cid': 'cid', '--connectionId': 'cid',
    '-q': 'q', '--query': 'q',
    '-p': 'props', '--properties': 'props'
  };
  const FLAGS = { '-verbose': 'verbose', '--verbose': 'verbose', '-h': 'help', '--help': 'help' };

  function opts(args) {
    const o = { _: [] };
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (OPT[a]) { o[OPT[a]] = args[i + 1] !== undefined ? args[++i] : ''; continue; }
      if (FLAGS[a]) { o[FLAGS[a]] = true; continue; }
      o._.push(a);
    }
    return o;
  }

  function needErr(name) { const e = new Error(name); e.code = 'need'; return e; }

  // ---------------------------------------------------------------- çıktı yardımcıları
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]));
  const uid = id => id ? '<span class="uid" data-v="' + esc(id) + '">' + esc(id) + '</span>' : '';
  function badge(state) {
    const s = String(state || '').toUpperCase();
    const cls = /RUNNING|ENABLED|CONNECTED|UP_TO_DATE|VALID$/.test(s) ? 'ok' : /STOPPED|DISCONNECTED|ERROR/.test(s) ? 'bad' : /INVALID|WARN|STALE|ENABLING|DISABLING/.test(s) ? 'warn' : 'dim';
    return '<span class="st ' + cls + '">' + esc(s || '?') + '</span>';
  }
  const short = t => String(t || '').split('.').pop();
  function bytes(n) {
    n = Number(n) || 0;
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (i ? n.toFixed(1) : n) + ' ' + u[i];
  }

  function list(io, items, fmt) {
    if (!items || !items.length) { io.line('<span class="dim">' + esc(io.t('no_items')) + '</span>'); return; }
    items.forEach((it, i) => io.line(fmt(it, i)));
  }
  function out(io, o, data, simple) {
    if (o.ot === 'json') { io.json(data); return; }
    simple();
  }
  function kv(io, pairs) {
    pairs.forEach(p => { if (p[1] !== undefined && p[1] !== null && p[1] !== '') io.line('<span class="k">' + esc(p[0]) + '</span> ' + (p[2] ? p[1] : esc(p[1]))); });
  }

  // ---------------------------------------------------------------- nifi komutları
  const C = {};

  C.about = async (o, io) => {
    const r = await req('GET', '/flow/about');
    out(io, o, r.data, () => {
      const a = r.data.about || {};
      kv(io, [['title', a.title], ['version', a.version], ['build', a.buildTag], ['time', a.buildTimestamp], ['tz', a.timezone], ['uri', a.uri]]);
    });
  };

  C.status = async (o, io) => {
    const r = await req('GET', '/flow/status');
    out(io, o, r.data, () => {
      const s = r.data.controllerStatus || {};
      io.line('<span class="st ok">▶ ' + (s.runningCount || 0) + '</span> <span class="st bad">■ ' + (s.stoppedCount || 0) + '</span> <span class="st warn">⚠ ' + (s.invalidCount || 0) + '</span> <span class="st dim">⊘ ' + (s.disabledCount || 0) + '</span>');
      kv(io, [['threads', s.activeThreadCount], ['terminated', s.terminatedThreadCount], ['queued', s.queued], ['up-to-date', s.upToDateCount], ['locally-modified', s.locallyModifiedCount], ['stale', s.staleCount], ['sync-failure', s.syncFailureCount]]);
    });
  };

  C['current-user'] = async (o, io) => {
    const r = await req('GET', '/flow/current-user');
    out(io, o, r.data, () => kv(io, [['identity', r.data.identity], ['anonymous', String(!!r.data.anonymous)], ['canVersionFlows', String(!!r.data.canVersionFlows)]]));
  };

  C['get-root-id'] = async (o, io) => { rootCache = ''; io.line(uid(await rootId())); };

  C['cluster-summary'] = async (o, io) => {
    const r = await req('GET', '/flow/cluster/summary');
    out(io, o, r.data, () => {
      const c = r.data.clusterSummary || {};
      kv(io, [['clustered', String(!!c.clustered)], ['connectedToCluster', String(!!c.connectedToCluster)], ['connectedNodes', c.connectedNodes], ['totalNodes', c.totalNodeCount]]);
    });
  };

  C['get-nodes'] = async (o, io) => {
    const r = await req('GET', '/controller/cluster');
    out(io, o, r.data, () => list(io, (r.data.cluster || {}).nodes, n =>
      badge(n.status) + ' ' + esc(n.address + ':' + n.apiPort) + ' <span class="dim">' + esc((n.roles || []).join(',')) + '</span>\n   ' + uid(n.nodeId) + ' <span class="dim">q ' + esc(n.queued || '') + '</span>'));
  };

  C['get-node'] = async (o, io) => {
    const id = o.nid || o._[0];
    if (!id) throw needErr('-nid');
    const r = await req('GET', '/controller/cluster/nodes/' + encodeURIComponent(id));
    io.json(r.data);
  };

  C['get-controller-configuration'] = async (o, io) => {
    const r = await req('GET', '/controller/config');
    out(io, o, r.data, () => kv(io, [['maxTimerDrivenThreadCount', (r.data.component || {}).maxTimerDrivenThreadCount], ['revision', (r.data.revision || {}).version]]));
  };

  C['get-access-token'] = async (o, io) => {
    if (o.username) cfg.user = o.username;
    if (o.password) cfg.pass = o.password;
    if (o.baseUrl) cfg.url = normUrl(o.baseUrl);
    if (!cfg.url) { const e = new Error('notconn'); e.code = 'notconn'; throw e; }
    if (!cfg.user) throw needErr('-username');
    await login(false);
    io.line('<span class="ok">' + esc(cfg.token.slice(0, 32)) + '…</span>');
    io.line(esc(io.t('token_saved')));
  };

  C['logout-access-token'] = async (o, io) => { await logout(); io.line(esc(io.t('logout'))); };

  function pgCounts(g) {
    return '<span class="st ok">▶' + (g.runningCount || 0) + '</span> <span class="st bad">■' + (g.stoppedCount || 0) + '</span> <span class="st warn">⚠' + (g.invalidCount || 0) + '</span> <span class="st dim">⊘' + (g.disabledCount || 0) + '</span>';
  }

  C['pg-list'] = async (o, io) => {
    const id = await pgid(o, false);
    const r = await req('GET', '/process-groups/' + encodeURIComponent(id) + '/process-groups');
    out(io, o, r.data, () => list(io, r.data.processGroups, (g, i) => {
      const snap = ((g.status || {}).aggregateSnapshot) || {};
      return (i + 1) + '. <b>' + esc((g.component || {}).name) + '</b> ' + pgCounts(g) + '\n   ' + uid(g.id) + (snap.queued ? ' <span class="dim">q ' + esc(snap.queued) + '</span>' : '');
    }));
  };

  C['pg-status'] = async (o, io) => {
    const id = await pgid(o, false);
    const r = await req('GET', '/flow/process-groups/' + encodeURIComponent(id) + '/status');
    out(io, o, r.data, () => {
      const s = r.data.processGroupStatus || {};
      const a = s.aggregateSnapshot || {};
      io.line('<b>' + esc(s.name) + '</b> ' + uid(s.id));
      kv(io, [['in', a.input], ['out', a.output], ['read', a.read], ['written', a.written], ['queued', a.queued], ['sent', a.sent], ['received', a.received], ['threads', a.activeThreadCount], ['refreshed', s.statsLastRefreshed]]);
    });
  };

  async function pgRun(o, io, state) {
    const id = await pgid(o, true);
    await req('PUT', '/flow/process-groups/' + encodeURIComponent(id), { json: { id, state, disconnectedNodeAcknowledged: false } });
    io.line(badge(state) + ' ' + uid(id) + ' ' + esc(io.t('done')));
  }
  C['pg-start'] = (o, io) => pgRun(o, io, 'RUNNING');
  C['pg-stop'] = (o, io) => pgRun(o, io, 'STOPPED');

  C['pg-create'] = async (o, io) => {
    const name = o.pgn || o._[0];
    if (!name) throw needErr('-pgn');
    const parent = o.pgid ? await pgid(o, true) : await rootId();
    const r = await req('POST', '/process-groups/' + encodeURIComponent(parent) + '/process-groups', {
      json: { revision: { version: 0 }, component: { name, position: { x: Math.round(Math.random() * 600), y: Math.round(Math.random() * 400) } } }
    });
    io.line('<span class="ok">+</span> <b>' + esc(name) + '</b> ' + uid(r.data && r.data.id));
  };

  C['pg-delete'] = async (o, io) => {
    const id = await pgid(o, true);
    const g = await req('GET', '/process-groups/' + encodeURIComponent(id));
    const v = (g.data.revision || {}).version || 0;
    await req('DELETE', '/process-groups/' + encodeURIComponent(id) + '?version=' + v);
    io.line('<span class="bad">−</span> ' + esc((g.data.component || {}).name) + ' ' + uid(id) + ' ' + esc(io.t('done')));
  };

  function svcLine(s, i) {
    const c = s.component || {};
    return (i + 1) + '. <b>' + esc(c.name) + '</b> ' + badge(c.state || (s.status || {}).runStatus) + ' <span class="dim">' + esc(short(c.type)) + '</span>\n   ' + uid(s.id);
  }

  C['pg-get-services'] = async (o, io) => {
    const id = await pgid(o, false);
    const r = await req('GET', '/flow/process-groups/' + encodeURIComponent(id) + '/controller-services');
    out(io, o, r.data, () => list(io, r.data.controllerServices, svcLine));
  };

  async function pgSvc(o, io, state) {
    const id = await pgid(o, true);
    await req('PUT', '/flow/process-groups/' + encodeURIComponent(id) + '/controller-services', { json: { id, state, disconnectedNodeAcknowledged: false } });
    io.line(badge(state) + ' ' + uid(id) + ' ' + esc(io.t('done')));
  }
  C['pg-enable-services'] = (o, io) => pgSvc(o, io, 'ENABLED');
  C['pg-disable-services'] = (o, io) => pgSvc(o, io, 'DISABLED');

  C['pg-get-param-context'] = async (o, io) => {
    const id = await pgid(o, false);
    const r = await req('GET', '/process-groups/' + encodeURIComponent(id));
    const pc = (r.data.component || {}).parameterContext;
    out(io, o, pc || {}, () => {
      if (!pc) { io.line('<span class="dim">' + esc(io.t('no_items')) + '</span>'); return; }
      io.line('<b>' + esc((pc.component || {}).name || '') + '</b> ' + uid(pc.id));
    });
  };

  C['pg-get-version'] = async (o, io) => {
    const id = await pgid(o, true);
    const r = await req('GET', '/versions/process-groups/' + encodeURIComponent(id));
    out(io, o, r.data, () => {
      const v = r.data.versionControlInformation;
      if (!v) { io.line('<span class="dim">' + esc(io.t('no_items')) + '</span>'); return; }
      kv(io, [['registry', v.registryName], ['branch', v.branch], ['bucket', v.bucketName], ['flow', v.flowName], ['version', v.version], ['state', badge(v.state), true], ['explanation', v.stateExplanation]]);
    });
  };

  C['pg-export'] = async (o, io) => {
    const id = await pgid(o, true);
    const r = await req('GET', '/process-groups/' + encodeURIComponent(id) + '/download');
    const name = ((((r.data || {}).flowContents) || {}).name || 'flow').replace(/[^\w.-]+/g, '_');
    io.line(esc(io.t('export_ok', String(r.body.length))));
    io.save(name + '.json', 'application/json', r.body);
  };

  C.processors = async (o, io) => {
    const id = await pgid(o, false);
    const r = await req('GET', '/process-groups/' + encodeURIComponent(id) + '/processors');
    out(io, o, r.data, () => list(io, r.data.processors, (p, i) => {
      const c = p.component || {};
      const s = p.status || {};
      const a = s.aggregateSnapshot || {};
      return (i + 1) + '. <b>' + esc(c.name) + '</b> ' + badge(s.runStatus || c.state) + ' <span class="dim">' + esc(short(c.type)) + '</span>\n   ' + uid(p.id) + (a.input ? ' <span class="dim">in ' + esc(a.input) + ' · out ' + esc(a.output) + '</span>' : '');
    }));
  };

  async function procRun(o, io, state) {
    const id = o.pid || o._[0];
    if (!id) throw needErr('-pid');
    const p = await req('GET', '/processors/' + encodeURIComponent(id));
    await req('PUT', '/processors/' + encodeURIComponent(id) + '/run-status', { json: { revision: { version: (p.data.revision || {}).version || 0 }, state, disconnectedNodeAcknowledged: false } });
    io.line(badge(state) + ' ' + esc((p.data.component || {}).name) + ' ' + uid(id));
  }
  C['proc-start'] = (o, io) => procRun(o, io, 'RUNNING');
  C['proc-stop'] = (o, io) => procRun(o, io, 'STOPPED');

  C.connections = async (o, io) => {
    const id = await pgid(o, false);
    const r = await req('GET', '/process-groups/' + encodeURIComponent(id) + '/connections');
    out(io, o, r.data, () => list(io, r.data.connections, (c, i) => {
      const comp = c.component || {};
      const a = ((c.status || {}).aggregateSnapshot) || {};
      const nm = comp.name || ((comp.selectedRelationships || []).join(',')) || '—';
      return (i + 1) + '. ' + esc((comp.source || {}).name) + ' → ' + esc((comp.destination || {}).name) + ' <span class="dim">[' + esc(nm) + ']</span> <span class="' + ((a.flowFilesQueued || 0) > 0 ? 'warn' : 'dim') + '">q ' + esc(a.queued || '0') + '</span>\n   ' + uid(c.id);
    }));
  };

  C['queue-drop'] = async (o, io) => {
    const id = o.cid || o._[0];
    if (!id) throw needErr('-cid');
    const r = await req('POST', '/flowfile-queues/' + encodeURIComponent(id) + '/drop-requests');
    let d = r.data.dropRequest || {};
    for (let i = 0; i < 15 && !d.finished; i++) {
      await new Promise(res => setTimeout(res, 600));
      const p = await req('GET', '/flowfile-queues/' + encodeURIComponent(id) + '/drop-requests/' + encodeURIComponent(d.id), { allowFail: true });
      if (p.data && p.data.dropRequest) d = p.data.dropRequest;
    }
    if (d.id) await req('DELETE', '/flowfile-queues/' + encodeURIComponent(id) + '/drop-requests/' + encodeURIComponent(d.id), { allowFail: true });
    io.line(esc(io.t('drop_ok', (d.dropped || '') + (d.finished ? ' ✓' : ' …'))));
  };

  C.bulletins = async (o, io) => {
    const r = await req('GET', '/flow/bulletin-board?limit=30');
    out(io, o, r.data, () => list(io, ((r.data.bulletinBoard || {}).bulletins || []).slice().reverse(), b => {
      const x = b.bulletin || {};
      const lv = String(x.level || '').toUpperCase();
      return '<span class="' + (lv === 'ERROR' ? 'bad' : lv === 'WARNING' ? 'warn' : 'dim') + '">[' + esc(lv || '?') + ']</span> <span class="dim">' + esc(x.timestamp || b.timestamp || '') + '</span> <b>' + esc(x.sourceName || '') + '</b>\n   ' + esc(x.message || '(no access)');
    }));
  };

  C.search = async (o, io) => {
    const q = o.q || o._.join(' ');
    if (!q) throw needErr('-q');
    const r = await req('GET', '/flow/search-results?q=' + encodeURIComponent(q));
    out(io, o, r.data, () => {
      const d = r.data.searchResultsDTO || {};
      let n = 0;
      Object.keys(d).forEach(k => {
        const arr = d[k];
        if (!Array.isArray(arr) || !arr.length) return;
        io.line('<span class="k">' + esc(k.replace(/Results$/, '')) + '</span>');
        arr.forEach(x => { n++; io.line('  <b>' + esc(x.name || x.id) + '</b> ' + uid(x.id) + (x.groupId ? ' <span class="dim">pg ' + esc(x.groupId.slice(0, 8)) + '…</span>' : '')); });
      });
      if (!n) io.line('<span class="dim">' + esc(io.t('no_items')) + '</span>');
    });
  };

  C.history = async (o, io) => {
    const r = await req('GET', '/flow/history?offset=0&count=20');
    out(io, o, r.data, () => list(io, ((r.data.history || {}).actions || []), a => {
      const x = a.action || {};
      return '<span class="dim">' + esc(a.timestamp || x.timestamp || '') + '</span> <b>' + esc(x.operation || '?') + '</b> ' + esc(x.sourceType || '') + ' ' + esc(x.sourceName || '') + ' <span class="dim">· ' + esc(x.userIdentity || '') + '</span>';
    }));
  };

  C.diagnostics = async (o, io) => {
    const r = await req('GET', '/system-diagnostics');
    out(io, o, r.data, () => {
      const a = ((r.data.systemDiagnostics || {}).aggregateSnapshot) || {};
      const v = a.versionInfo || {};
      kv(io, [['nifi', v.niFiVersion], ['java', (v.javaVendor || '') + ' ' + (v.javaVersion || '')], ['os', (v.osName || '') + ' ' + (v.osVersion || '') + ' ' + (v.osArchitecture || '')],
        ['heap', (a.usedHeap || '?') + ' / ' + (a.maxHeap || '?') + ' (' + (a.heapUtilization || '?') + ')'], ['cpu', a.availableProcessors], ['load', a.processorLoadAverage],
        ['threads', a.totalThreads], ['uptime', a.uptime]]);
      const ff = a.flowFileRepositoryStorageUsage;
      if (ff) kv(io, [['flowfile repo', ff.usedSpace + ' / ' + ff.totalSpace + ' (' + ff.utilization + ')']]);
      (a.contentRepositoryStorageUsage || []).forEach(c => kv(io, [['content repo', c.usedSpace + ' / ' + c.totalSpace + ' (' + c.utilization + ')']]));
    });
  };

  C['get-services'] = async (o, io) => {
    const r = await req('GET', '/flow/controller/controller-services');
    out(io, o, r.data, () => list(io, r.data.controllerServices, svcLine));
  };

  C['get-service'] = async (o, io) => {
    const id = o.csid || o._[0];
    if (!id) throw needErr('-csid');
    const r = await req('GET', '/controller-services/' + encodeURIComponent(id));
    out(io, o, r.data, () => {
      const c = r.data.component || {};
      io.line('<b>' + esc(c.name) + '</b> ' + badge(c.state) + ' <span class="dim">' + esc(short(c.type)) + '</span>');
      kv(io, [['validation', c.validationStatus]]);
      (c.validationErrors || []).forEach(e => io.line('  <span class="warn">⚠ ' + esc(e) + '</span>'));
      Object.keys(c.properties || {}).forEach(k => io.line('  <span class="k">' + esc(k) + '</span> ' + esc(c.properties[k] == null ? '' : c.properties[k])));
    });
  };

  async function svcAll(o, io, state) {
    const r = await req('GET', '/flow/controller/controller-services');
    const want = state === 'ENABLED' ? 'DISABLED' : 'ENABLED';
    const items = (r.data.controllerServices || []).filter(s => (s.component || {}).state === want);
    if (!items.length) { io.line('<span class="dim">' + esc(io.t('no_items')) + '</span>'); return; }
    for (const s of items) {
      const x = await req('PUT', '/controller-services/' + encodeURIComponent(s.id) + '/run-status', { json: { revision: { version: (s.revision || {}).version || 0 }, state, disconnectedNodeAcknowledged: false }, allowFail: true });
      io.line((x.status < 300 ? badge(state) : '<span class="bad">HTTP ' + x.status + '</span>') + ' ' + esc((s.component || {}).name) + ' ' + uid(s.id));
    }
  }
  C['enable-services'] = (o, io) => svcAll(o, io, 'ENABLED');
  C['disable-services'] = (o, io) => svcAll(o, io, 'DISABLED');

  C['get-reporting-tasks'] = async (o, io) => {
    const r = await req('GET', '/flow/reporting-tasks');
    out(io, o, r.data, () => list(io, r.data.reportingTasks, svcLine));
  };
  C['get-reporting-task'] = async (o, io) => {
    const id = o.rtid || o._[0];
    if (!id) throw needErr('-rtid');
    const r = await req('GET', '/reporting-tasks/' + encodeURIComponent(id));
    io.json(r.data);
  };
  async function rtAll(o, io, state) {
    const r = await req('GET', '/flow/reporting-tasks');
    const items = r.data.reportingTasks || [];
    if (!items.length) { io.line('<span class="dim">' + esc(io.t('no_items')) + '</span>'); return; }
    for (const s of items) {
      const x = await req('PUT', '/reporting-tasks/' + encodeURIComponent(s.id) + '/run-status', { json: { revision: { version: (s.revision || {}).version || 0 }, state, disconnectedNodeAcknowledged: false }, allowFail: true });
      io.line((x.status < 300 ? badge(state) : '<span class="bad">HTTP ' + x.status + '</span>') + ' ' + esc((s.component || {}).name) + ' ' + uid(s.id));
    }
  }
  C['start-reporting-tasks'] = (o, io) => rtAll(o, io, 'RUNNING');
  C['stop-reporting-tasks'] = (o, io) => rtAll(o, io, 'STOPPED');

  C['list-param-contexts'] = async (o, io) => {
    const r = await req('GET', '/flow/parameter-contexts');
    out(io, o, r.data, () => list(io, r.data.parameterContexts, (p, i) => {
      const c = p.component || {};
      return (i + 1) + '. <b>' + esc(c.name) + '</b> <span class="dim">' + ((c.parameters || []).length) + ' param</span>\n   ' + uid(p.id);
    }));
  };
  C['get-param-context'] = async (o, io) => {
    const id = o.pcid || o._[0];
    if (!id) throw needErr('-pcid');
    const r = await req('GET', '/parameter-contexts/' + encodeURIComponent(id));
    out(io, o, r.data, () => {
      const c = r.data.component || {};
      io.line('<b>' + esc(c.name) + '</b> ' + uid(r.data.id));
      list(io, c.parameters, p => {
        const x = p.parameter || {};
        return '  <span class="k">' + esc(x.name) + '</span> = ' + (x.sensitive ? '<span class="dim">********</span>' : esc(x.value == null ? '' : x.value));
      });
    });
  };
  C['list-param-providers'] = async (o, io) => {
    const r = await req('GET', '/flow/parameter-providers');
    out(io, o, r.data, () => list(io, r.data.parameterProviders, svcLine));
  };

  C['list-reg-clients'] = async (o, io) => {
    const r = await req('GET', '/controller/registry-clients');
    out(io, o, r.data, () => list(io, r.data.registries, (g, i) => {
      const c = g.component || {};
      return (i + 1) + '. <b>' + esc(c.name) + '</b> <span class="dim">' + esc(short(c.type)) + '</span>\n   ' + uid(g.id);
    }));
  };
  C['get-reg-client-id'] = async (o, io) => {
    const name = o.rcn || o._[0];
    if (!name) throw needErr('-rcn');
    const r = await req('GET', '/controller/registry-clients');
    const f = (r.data.registries || []).find(g => ((g.component || {}).name || '') === name);
    io.line(f ? uid(f.id) : '<span class="dim">' + esc(io.t('no_items')) + '</span>');
  };

  C['list-users'] = async (o, io) => {
    const r = await req('GET', '/tenants/users');
    out(io, o, r.data, () => list(io, r.data.users, (u, i) => (i + 1) + '. <b>' + esc((u.component || {}).identity) + '</b>\n   ' + uid(u.id)));
  };
  C['list-user-groups'] = async (o, io) => {
    const r = await req('GET', '/tenants/user-groups');
    out(io, o, r.data, () => list(io, r.data.userGroups, (g, i) => {
      const c = g.component || {};
      return (i + 1) + '. <b>' + esc(c.identity) + '</b> <span class="dim">' + ((c.users || []).map(u => (u.component || {}).identity).join(', ')) + '</span>\n   ' + uid(g.id);
    }));
  };
  C['get-policy'] = async (o, io) => {
    const ac = o.action || o._[0] || 'read';
    let res = o.resource || o._[1];
    if (!res) throw needErr('-r');
    res = String(res).replace(/^\/+/, '');
    const r = await req('GET', '/policies/' + encodeURIComponent(ac) + '/' + res.split('/').map(encodeURIComponent).join('/'));
    out(io, o, r.data, () => {
      const c = r.data.component || {};
      kv(io, [['resource', c.resource], ['action', c.action], ['users', (c.users || []).map(u => (u.component || {}).identity).join(', ')], ['groups', (c.userGroups || []).map(u => (u.component || {}).identity).join(', ')]]);
    });
  };

  const NIFI_LIST = Object.keys(C).sort();
  C.help = async (o, io) => {
    io.line('<span class="k">nifi</span> ' + NIFI_LIST.filter(k => k !== 'help').map(esc).join('  '));
    io.line('<span class="dim">-pgid -pgn -csid -rtid -pcid -nid -rcn -pid -cid -q -ac -r -ot json · ./bin/cli.sh nifi … / -u URL</span>');
  };

  // ---------------------------------------------------------------- registry
  async function rreq(method, path, opt) {
    const b = regBase();
    if (!b) { const e = new Error('notconn'); e.code = 'notconn'; throw e; }
    const r = await raw(method, b + '/nifi-registry-api' + path, Object.assign({ noAuth: true }, opt || {}));
    if (r.status === 0 || r.status >= 400) throw httpError(r);
    return r;
  }
  const R = {};
  R['current-user'] = async (o, io) => { const r = await rreq('GET', '/access'); out(io, o, r.data, () => kv(io, [['identity', r.data.identity], ['anonymous', String(!!r.data.anonymous)]])); };
  R['list-buckets'] = async (o, io) => {
    const r = await rreq('GET', '/buckets');
    out(io, o, r.data, () => list(io, r.data, (b, i) => (i + 1) + '. <b>' + esc(b.name) + '</b> <span class="dim">' + esc(b.description || '') + '</span>\n   ' + uid(b.identifier)));
  };
  R['create-bucket'] = async (o, io) => {
    const name = o.bucketName || o._[0];
    if (!name) throw needErr('-bn');
    const r = await rreq('POST', '/buckets', { json: { name } });
    io.line('<span class="ok">+</span> <b>' + esc(name) + '</b> ' + uid((r.data || {}).identifier));
  };
  R['delete-bucket'] = async (o, io) => {
    const id = o.bucket || o._[0];
    if (!id) throw needErr('-b');
    const g = await rreq('GET', '/buckets/' + encodeURIComponent(id));
    const v = ((g.data || {}).revision || {}).version;
    await rreq('DELETE', '/buckets/' + encodeURIComponent(id) + (v !== undefined ? '?version=' + v : ''));
    io.line('<span class="bad">−</span> ' + uid(id) + ' ' + esc(io.t('done')));
  };
  R['list-flows'] = async (o, io) => {
    const b = o.bucket || o._[0];
    if (!b) throw needErr('-b');
    const r = await rreq('GET', '/buckets/' + encodeURIComponent(b) + '/flows');
    out(io, o, r.data, () => list(io, r.data, (f, i) => (i + 1) + '. <b>' + esc(f.name) + '</b> <span class="dim">v' + esc(f.versionCount || 0) + '</span>\n   ' + uid(f.identifier)));
  };
  R['list-flow-versions'] = async (o, io) => {
    const b = o.bucket;
    const f = o.flow || o._[0];
    if (!b) throw needErr('-b');
    if (!f) throw needErr('-f');
    const r = await rreq('GET', '/buckets/' + encodeURIComponent(b) + '/flows/' + encodeURIComponent(f) + '/versions');
    out(io, o, r.data, () => list(io, r.data, v => '<b>v' + esc(v.version) + '</b> <span class="dim">' + esc(new Date(v.timestamp || 0).toISOString().slice(0, 16)) + ' · ' + esc(v.author || '') + '</span> ' + esc(v.comments || '')));
  };
  R['list-users'] = async (o, io) => {
    const r = await rreq('GET', '/tenants/users');
    out(io, o, r.data, () => list(io, r.data, (u, i) => (i + 1) + '. <b>' + esc(u.identity) + '</b>\n   ' + uid(u.identifier)));
  };
  const REG_LIST = Object.keys(R).sort();
  R.help = async (o, io) => io.line('<span class="k">registry</span> ' + REG_LIST.map(esc).join('  ') + ' <span class="dim">· ' + esc(regBase() || 'http://IP:18080') + '</span>');

  // ---------------------------------------------------------------- dağıtıcılar
  async function dispatch(table, args, io, isReg) {
    const sub = args[0] || 'help';
    const fn = table[sub];
    if (!fn) { io.err(io.t('unk_nifi', (isReg ? 'registry ' : 'nifi ') + sub)); return; }
    const o = opts(args.slice(1));
    if (o.baseUrl) {
      if (isReg) cfg.reg = o.baseUrl; else if (normUrl(o.baseUrl) !== cfg.url) { cfg.url = normUrl(o.baseUrl); rootCache = ''; }
      save();
    }
    try {
      await fn(o, io);
    } catch (e) { report(e, io); }
  }

  function report(e, io) {
    if (e.code === 'notconn') { io.err(io.t('notconn')); return; }
    if (e.code === 'need') { io.err(io.t('need', e.message)); return; }
    io.err(io.t('conn_fail', e.message));
    if (e.hint) io.hint(io.t(e.hint));
  }

  function expandVars(s) {
    return String(s).replace(/\$\{?(NIFI_API|NIFI_HOME|NIFI_VER|NIFI|TOKEN)\}?(?![A-Za-z0-9_])/g, (m, k) => {
      if (k === 'NIFI') return cfg.url || m;
      if (k === 'NIFI_API') return cfg.url ? api() : m;
      if (k === 'TOKEN') return cfg.token || m;
      if (k === 'NIFI_VER') return cfg.ver || m;
      return m;
    });
  }

  async function curl(line, io) {
    const t = tokenize(expandVars(line)).slice(1);
    let method = '';
    const headers = {};
    const data = [];
    let url = '';
    let insecure = cfg.insecure;
    let include = false;
    let outFile = '';
    let getMode = false;
    let timeout = 0;
    for (let i = 0; i < t.length; i++) {
      const a = t[i];
      const nx = () => t[++i] || '';
      if (a === '-X' || a === '--request') method = nx().toUpperCase();
      else if (a === '-H' || a === '--header') { const h = nx(); const p = h.indexOf(':'); if (p > 0) headers[h.slice(0, p).trim()] = h.slice(p + 1).trim(); }
      else if (a === '-d' || a === '--data' || a === '--data-raw' || a === '--data-binary' || a === '--data-urlencode') data.push(nx());
      else if (a === '--json') { data.push(nx()); headers['Content-Type'] = headers['Content-Type'] || 'application/json'; headers.Accept = headers.Accept || 'application/json'; }
      else if (a === '-k' || a === '--insecure') insecure = true;
      else if (a === '-i' || a === '--include') include = true;
      else if (a === '-I' || a === '--head') { method = 'HEAD'; include = true; }
      else if (a === '-u' || a === '--user') headers.Authorization = 'Basic ' + btoa(unescape(encodeURIComponent(nx())));
      else if (a === '-o' || a === '--output') outFile = nx();
      else if (a === '-G' || a === '--get') getMode = true;
      else if (a === '-m' || a === '--max-time' || a === '--connect-timeout') timeout = (parseFloat(nx()) || 0) * 1000;
      else if (a === '-w' || a === '--write-out' || a === '-A' || a === '--user-agent' || a === '-e' || a === '--referer' || a === '-b' || a === '--cookie') nx();
      else if (/^-/.test(a)) { /* -s -S -L -v --compressed vb. yok sayılır */ }
      else if (!url) url = a;
    }
    if (!url) { io.err(io.t('need', 'URL')); return; }
    if (url[0] === '/') { if (!cfg.url) { io.err(io.t('notconn')); return; } url = (url.indexOf('/nifi-api') === 0 ? cfg.url : api()) + url; }
    if (!/^https?:\/\//i.test(url)) url = 'http://' + url;
    let body = data.join('&');
    if (getMode && body) { url += (url.indexOf('?') < 0 ? '?' : '&') + body; body = ''; }
    if (!method) method = body ? 'POST' : 'GET';
    if (body && !Object.keys(headers).some(k => k.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    const r = await http(method, url, headers, body, insecure, timeout || 30000);
    if (r.status === 0) { io.err('curl: ' + (r.error || 'error')); const h = hintFor(r); if (h) io.hint(io.t(h)); return; }
    if (include) {
      io.line('<span class="' + (r.status < 400 ? 'ok' : 'bad') + '">HTTP ' + r.status + '</span> <span class="dim">' + (r.ms || 0) + ' ms</span>');
      Object.keys(r.headers || {}).forEach(k => io.line('<span class="k">' + esc(k) + ':</span> ' + esc(r.headers[k])));
      io.line('');
    }
    if (/\/access\/token\/?$/.test(url.split('?')[0]) && r.status >= 200 && r.status < 300 && r.body) {
      cfg.token = String(r.body).trim();
      if (!cfg.url) { try { cfg.url = new URL(url).origin; } catch (e) { /* yok */ } }
      save();
      io.line(esc(cfg.token.slice(0, 40)) + '…');
      io.line('<span class="ok">' + esc(io.t('token_saved')) + '</span>');
      return;
    }
    if (outFile) { io.save(outFile.split('/').pop() || 'curl.out', 'application/octet-stream', r.body || ''); return; }
    printBody(io, r);
    if (r.status >= 400) { const h = hintFor(r); if (h) io.hint(io.t(h)); }
  }

  function printBody(io, r) {
    const d = parse(r.body);
    if (d) io.json(d);
    else if (r.body) io.text(r.body.length > 200000 ? r.body.slice(0, 200000) + '\n…' : r.body);
  }

  async function apiCmd(line, io) {
    const t = tokenize(expandVars(line)).slice(1);
    let method = 'GET';
    if (t[0] && /^(GET|POST|PUT|DELETE|HEAD)$/i.test(t[0])) method = t.shift().toUpperCase();
    let path = t.shift() || '/flow/about';
    const bodyStr = t.join(' ');
    if (!cfg.url) { io.err(io.t('notconn')); return; }
    if (path.indexOf('/nifi-api') === 0) path = path.slice(9);
    if (path[0] !== '/') path = '/' + path;
    try {
      const r = await req(method, path, Object.assign({ allowFail: true }, bodyStr ? { body: bodyStr, headers: { 'Content-Type': 'application/json' } } : {}));
      io.line('<span class="' + (r.status && r.status < 400 ? 'ok' : 'bad') + '">HTTP ' + (r.status || 0) + '</span> <span class="dim">' + esc(method + ' ' + path) + ' · ' + (r.ms || 0) + ' ms</span>');
      if (r.status === 0) { io.err(r.error || 'network'); const h = hintFor(r); if (h) io.hint(io.t(h)); return; }
      printBody(io, r);
      if (r.status >= 400) { const h = hintFor(r); if (h) io.hint(io.t(h)); }
    } catch (e) { report(e, io); }
  }

  function session(args, io) {
    const sub = args[0] || 'show';
    const KEYS = { 'nifi.url': 'url', 'nifi.user': 'user', 'nifi.pass': 'pass', 'nifi.reg.url': 'reg', 'nifi.insecure': 'insecure', 'nifi.ver': 'ver', 'nifi.token': 'token' };
    if (sub === 'keys') { io.line(Object.keys(KEYS).map(esc).join('  ')); return; }
    if (sub === 'clear') { const v = cfg.ver; cfg = Object.assign({}, DEF, { ver: v }); rootCache = ''; save(); io.line(esc(io.t('done'))); return; }
    if (sub === 'set' || sub === 'remove') {
      const k = KEYS[args[1]];
      if (!k) { io.err(io.t('need', Object.keys(KEYS).join(' | '))); return; }
      let v = sub === 'remove' ? DEF[k] : args.slice(2).join(' ');
      if (k === 'url') v = normUrl(v);
      if (k === 'insecure') v = sub === 'remove' ? DEF.insecure : /^(1|true|on|yes|evet)$/i.test(v);
      cfg[k] = v;
      rootCache = '';
      save();
      io.line(esc(io.t('done')));
      return;
    }
    const mask = s => s ? (s.length > 14 ? s.slice(0, 10) + '…(' + s.length + ')' : '****') : '';
    kv(io, [['nifi.url', cfg.url || '—'], ['nifi.user', cfg.user || '—'], ['nifi.pass', cfg.pass ? '****' : '—'], ['nifi.token', mask(cfg.token) || '—'],
      ['nifi.insecure', String(!!cfg.insecure)], ['nifi.reg.url', regBase() || '—'], ['nifi.ver', cfg.ver], ['identity', cfg.identity || '—']]);
  }

  window.NiFi = {
    get cfg() { return cfg; },
    save, normUrl, api, regBase, hostPort, tokenize, expandVars,
    raw, req, login, connect, logout, rootId, http, portCheck,
    nifi: (args, io) => dispatch(C, args, io, false),
    registry: (args, io) => dispatch(R, args, io, true),
    curl, apiCmd, session, report, esc, uid, badge,
    NIFI_LIST, REG_LIST,
    resetRoot() { rootCache = ''; },
    env() {
      return { NIFI: cfg.url || '', NIFI_API: cfg.url ? api() : '', TOKEN: cfg.token || '', NIFI_VER: cfg.ver || '' };
    }
  };
})();
