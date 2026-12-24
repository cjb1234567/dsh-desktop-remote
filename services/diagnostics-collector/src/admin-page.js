/**
 * Static admin console served at GET /admin. It contains no credentials; the
 * developer enters ADMIN_TOKEN in the page and it stays in sessionStorage for
 * that tab only. All server data is rendered with textContent (never HTML).
 */
export const ADMIN_PAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>DSH 诊断管理台</title>
<style>
:root { color-scheme: light dark; --bg: #f4f6f8; --card: #ffffff; --text: #1f2328; --muted: #667085; --border: #d8dee4; --accent: #0969da; --ok: #1a7f37; --err: #cf222e; --code: #f6f8fa; }
@media (prefers-color-scheme: dark) { :root { --bg: #0d1117; --card: #161b22; --text: #e6edf3; --muted: #8b949e; --border: #30363d; --accent: #58a6ff; --ok: #3fb950; --err: #ff7b72; --code: #0d1117; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.55 system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; }
.wrap { max-width: 1080px; margin: 0 auto; padding: 24px 16px 48px; }
header h1 { margin: 0 0 4px; font-size: 24px; }
header p { margin: 0 0 18px; color: var(--muted); }
.card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 16px; margin-bottom: 16px; }
label { display: block; font-weight: 600; margin-bottom: 6px; }
input[type="password"] { width: 100%; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: transparent; color: inherit; font: inherit; }
.hint { margin: 8px 0 0; color: var(--muted); font-size: 12px; }
.actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
button { border: 1px solid var(--border); border-radius: 8px; background: transparent; color: inherit; padding: 8px 14px; font: inherit; cursor: pointer; }
button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
button:disabled { opacity: .5; cursor: default; }
button:focus-visible, input:focus-visible, summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
#status { min-height: 22px; margin: 10px 0 0; font-size: 13px; }
#status.ok { color: var(--ok); }
#status.error { color: var(--err); }
.section-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
.section-head h2 { margin: 0; font-size: 18px; }
.count { color: var(--muted); font-size: 12px; }
.item { border-top: 1px solid var(--border); padding: 12px 0; }
.item:first-child { border-top: 0; padding-top: 0; }
.meta { color: var(--muted); font-size: 12px; margin-bottom: 4px; overflow-wrap: anywhere; }
.message { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 15px; }
details.entries { margin-top: 8px; }
details.entries > summary { cursor: pointer; color: var(--accent); font-size: 13px; }
.entries-body { margin-top: 8px; display: grid; gap: 8px; }
.entry { border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; background: var(--code); }
.entry-head { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.entry pre { margin: 4px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace; }
.empty { color: var(--muted); padding: 8px 0; }
.more { margin-top: 10px; }
@media (max-width: 560px) { .wrap { padding: 16px 10px 32px; } .card { padding: 12px; } }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>DSH 诊断管理台</h1>
    <p>查看用户提交的问题反馈、随附诊断和手动上传的日志批次。所有内容来自本 Worker 的只读管理接口。</p>
  </header>

  <main>
    <section class="card" aria-label="管理员令牌">
      <form id="token-form" autocomplete="off">
        <label for="token">管理员令牌（ADMIN_TOKEN）</label>
        <input id="token" type="password" autocomplete="new-password" spellcheck="false" placeholder="粘贴 .env.development 中的 DIAGNOSTICS_ADMIN_TOKEN">
        <div class="actions">
          <button id="connect" class="primary" type="submit">连接并刷新</button>
          <button id="refresh" type="button" disabled>刷新</button>
          <button id="forget" type="button">清除令牌</button>
        </div>
      </form>
      <p class="hint">令牌只保存在当前标签页的 sessionStorage，关闭标签页后清除；不会写入 URL、Cookie 或服务器日志。</p>
      <p id="status" role="status" aria-live="polite"></p>
    </section>

    <section class="card" aria-label="问题反馈">
      <div class="section-head"><h2>问题反馈</h2><span id="feedback-count" class="count"></span></div>
      <div id="feedback-list"><p class="empty">输入管理员令牌并点击“连接并刷新”。</p></div>
      <button id="more-feedback" class="more" type="button" hidden>加载更早反馈</button>
    </section>

    <section class="card" aria-label="日志批次">
      <div class="section-head"><h2>日志批次</h2><span id="batch-count" class="count"></span></div>
      <div id="batch-list"><p class="empty">输入管理员令牌并点击“连接并刷新”。</p></div>
      <button id="more-batches" class="more" type="button" hidden>加载更早日志</button>
    </section>
  </main>
</div>
<script>
(function () {
  'use strict';
  var TOKEN_KEY = 'dsh-diagnostics-admin-token';
  var state = { token: '', loading: false, feedback: [], batches: [], feedbackBefore: null, batchBefore: null };
  var tokenInput = document.getElementById('token');
  var tokenForm = document.getElementById('token-form');
  var connectButton = document.getElementById('connect');
  var refreshButton = document.getElementById('refresh');
  var forgetButton = document.getElementById('forget');
  var statusLine = document.getElementById('status');
  var feedbackList = document.getElementById('feedback-list');
  var batchList = document.getElementById('batch-list');
  var feedbackCount = document.getElementById('feedback-count');
  var batchCount = document.getElementById('batch-count');
  var moreFeedback = document.getElementById('more-feedback');
  var moreBatches = document.getElementById('more-batches');

  function node(tag, className, text) {
    var element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function setStatus(message, kind) {
    statusLine.textContent = message || '';
    statusLine.className = kind || '';
  }

  function setBusy(busy) {
    state.loading = busy;
    connectButton.disabled = busy;
    refreshButton.disabled = busy || !state.token;
    moreFeedback.disabled = busy;
    moreBatches.disabled = busy;
  }

  function formatTime(value) {
    if (typeof value !== 'string' || value === '') return '时间未知';
    var date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleString('zh-CN', { hour12: false }) + '（UTC ' + date.toISOString() + '）';
  }

  function safeEntries(value) {
    return Array.isArray(value) ? value : [];
  }

  function entryList(entries) {
    var details = node('details', 'entries');
    details.append(node('summary', '', '查看诊断条目（' + entries.length + ' 条）'));
    var body = node('div', 'entries-body');
    entries.forEach(function (entry) {
      if (!entry || typeof entry !== 'object') return;
      var box = node('div', 'entry');
      box.append(node('div', 'entry-head', String(entry.t || '') + ' · ' + String(entry.level || '') + ' · ' + String(entry.source || '')));
      box.append(node('pre', '', typeof entry.message === 'string' ? entry.message : String(entry.message || '')));
      body.append(box);
    });
    details.append(body);
    return details;
  }

  function feedbackCard(item) {
    var card = node('article', 'item');
    card.append(node('div', 'meta', '#' + String(item.id || '?') + ' · ' + formatTime(item.receivedAt) + ' · 插件 ' + String(item.pluginVersion || '未知') + (item.platform ? ' · ' + String(item.platform) : '') + ' · 诊断 ' + String(item.diagnosticCount || 0) + ' 条'));
    card.append(node('div', 'message', typeof item.message === 'string' ? item.message : ''));
    var entries = safeEntries(item.entries);
    if (entries.length > 0) card.append(entryList(entries));
    return card;
  }

  function batchCard(item) {
    var card = node('article', 'item');
    var payload = item.payload && typeof item.payload === 'object' ? item.payload : {};
    var entries = safeEntries(payload.entries);
    var count = typeof item.entryCount === 'number' ? item.entryCount : entries.length;
    card.append(node('div', 'meta', '#' + String(item.id || '?') + ' · ' + formatTime(item.receivedAt) + ' · 插件 ' + String(item.pluginVersion || '未知') + (item.platform ? ' · ' + String(item.platform) : '') + ' · ' + String(count) + ' 条'));
    if (entries.length > 0) card.append(entryList(entries));
    return card;
  }

  function renderFeedback() {
    feedbackList.replaceChildren();
    if (state.feedback.length === 0) {
      feedbackList.append(node('p', 'empty', state.token ? '暂无用户反馈。' : '输入管理员令牌并点击“连接并刷新”。'));
    } else {
      state.feedback.forEach(function (item) { feedbackList.append(feedbackCard(item)); });
    }
    feedbackCount.textContent = state.token ? '已加载 ' + state.feedback.length + ' 条' : '';
    moreFeedback.hidden = state.feedbackBefore === null;
  }

  function renderBatches() {
    batchList.replaceChildren();
    if (state.batches.length === 0) {
      batchList.append(node('p', 'empty', state.token ? '暂无手动上传的日志批次。' : '输入管理员令牌并点击“连接并刷新”。'));
    } else {
      state.batches.forEach(function (item) { batchList.append(batchCard(item)); });
    }
    batchCount.textContent = state.token ? '已加载 ' + state.batches.length + ' 条' : '';
    moreBatches.hidden = state.batchBefore === null;
  }

  async function adminFetch(path, before) {
    var query = new URLSearchParams({ limit: '20' });
    if (before !== null && before !== undefined) query.set('before', String(before));
    var response = await fetch(path + '?' + query.toString(), {
      headers: { Authorization: 'Bearer ' + state.token },
      cache: 'no-store',
      redirect: 'error'
    });
    if (response.status === 401) throw new Error('管理员令牌无效或缺失（HTTP 401）。请检查 .env.development 中的 DIAGNOSTICS_ADMIN_TOKEN。');
    if (response.status === 503) throw new Error('管理接口暂不可用（HTTP 503）。');
    if (!response.ok) throw new Error('请求失败（HTTP ' + response.status + '）。');
    return response.json();
  }

  async function loadFeedback(reset) {
    var data = await adminFetch('/admin/feedback', reset ? null : state.feedbackBefore);
    if (reset) { state.feedback = []; state.feedbackBefore = null; }
    if (Array.isArray(data.feedback)) state.feedback = state.feedback.concat(data.feedback);
    state.feedbackBefore = data.nextBefore === undefined ? null : data.nextBefore;
    renderFeedback();
  }

  async function loadBatches(reset) {
    var data = await adminFetch('/admin/batches', reset ? null : state.batchBefore);
    if (reset) { state.batches = []; state.batchBefore = null; }
    if (Array.isArray(data.batches)) state.batches = state.batches.concat(data.batches);
    state.batchBefore = data.nextBefore === undefined ? null : data.nextBefore;
    renderBatches();
  }

  async function refreshAll() {
    if (!state.token) { setStatus('请输入管理员令牌。', 'error'); return; }
    setBusy(true);
    setStatus('正在加载…', '');
    try {
      await Promise.all([loadFeedback(true), loadBatches(true)]);
      setStatus('已刷新。', 'ok');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '加载失败。', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function loadMore(kind) {
    if (!state.token || state.loading) return;
    setBusy(true);
    setStatus('正在加载更早记录…', '');
    try {
      if (kind === 'feedback') await loadFeedback(false); else await loadBatches(false);
      setStatus('已加载更早记录。', 'ok');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '加载失败。', 'error');
    } finally {
      setBusy(false);
    }
  }

  tokenForm.addEventListener('submit', function (event) {
    event.preventDefault();
    state.token = tokenInput.value.trim();
    if (state.token === '') {
      try { sessionStorage.removeItem(TOKEN_KEY); } catch (_) {}
      setStatus('请输入管理员令牌。', 'error');
      return;
    }
    try { sessionStorage.setItem(TOKEN_KEY, state.token); } catch (_) {}
    void refreshAll();
  });

  refreshButton.addEventListener('click', function () { void refreshAll(); });
  moreFeedback.addEventListener('click', function () { void loadMore('feedback'); });
  moreBatches.addEventListener('click', function () { void loadMore('batches'); });
  forgetButton.addEventListener('click', function () {
    state.token = '';
    state.feedback = [];
    state.batches = [];
    state.feedbackBefore = null;
    state.batchBefore = null;
    tokenInput.value = '';
    try { sessionStorage.removeItem(TOKEN_KEY); } catch (_) {}
    renderFeedback();
    renderBatches();
    setBusy(false);
    setStatus('已清除当前标签页的令牌。', 'ok');
  });

  try { state.token = sessionStorage.getItem(TOKEN_KEY) || ''; } catch (_) { state.token = ''; }
  if (state.token) {
    tokenInput.value = state.token;
    void refreshAll();
  } else {
    renderFeedback();
    renderBatches();
    setBusy(false);
  }
})();
</script>
</body>
</html>`;
