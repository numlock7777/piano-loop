// ピアノ練習ループ: YouTube IFrame Player API で動画を再生し、A〜B の区間を繰り返す。
// https://developers.google.com/youtube/iframe_api_reference
import { parseVideoInput, isVideoId } from './video-id.js';

const KEY = 'piano-loop:v1'; // localStorage のキー
const LEN = 5;               // 「ここから」で終了（B）を開始（A）の何秒後にするか
const STEP = 0.5;            // ±ボタンでずらす秒数
const GAP = 0.5;             // A と B のあいだの最小の長さ（秒）
const TICK = 50;             // 再生位置を見る間隔（ミリ秒）
const RATES = [0.25, 0.5, 0.75, 1];
const MAX_RECENT = 10;

const $ = (id) => document.getElementById(id);
const num = (v) => (Number.isFinite(v) ? v : null);
const r1 = (t) => Math.round(t * 10) / 10;

// ---- 状態 ----
const st = { id: null, a: null, b: null, rate: 1, loop: false };
let player = null;
let apiReady = false;
let ready = false;      // プレーヤーの onReady が来たか
let played = false;     // 読み込んでから 1 回でも再生したか
let pendingStart = 0;   // プレーヤーの準備ができる前に頼まれた開始位置
let seekGuard = 0;      // seek 直後は位置が古いことがあるので、この時刻までループの判定をしない
let rateGuard = 0;      // cueVideoById などは速度を 1 に戻す（公式リファレンス）。その直後の変化は受け入れずにかけ直す
let msgTimer = 0;

// ---- 保存（この端末のブラウザの中だけ） ----
function loadDb() {
  let d = null;
  try {
    d = JSON.parse(localStorage.getItem(KEY));
  } catch {
    d = null;
  }
  const db = d && typeof d === 'object' ? d : {};
  if (!Array.isArray(db.recent)) db.recent = [];
  db.recent = db.recent.filter((v) => v && isVideoId(v.id));
  if (!db.sections || typeof db.sections !== 'object') db.sections = {};
  return db;
}
const db = loadDb();

// 保存できたら true。保存できない設定のブラウザでも、再生とループは動かす
function persist() {
  db.last = st.id ? { id: st.id, a: st.a, b: st.b, rate: st.rate, loop: st.loop } : null;
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
    return true;
  } catch {
    return false;
  }
}

// ---- 表示の補助 ----
function fmt(t) {
  if (!Number.isFinite(t)) return '--:--.-';
  const d = Math.max(0, Math.round(t * 10));
  const m = Math.floor(d / 600);
  const s = Math.floor(d / 10) % 60;
  return `${m}:${String(s).padStart(2, '0')}.${d % 10}`;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function say(text) {
  const m = $('msg');
  m.textContent = text;
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => { m.textContent = ''; }, 4000);
}

function showError(text) {
  const box = $('error');
  box.textContent = text;
  if (st.id) {
    const a = el('a', '', 'YouTube で開く');
    a.href = `https://www.youtube.com/watch?v=${st.id}`;
    a.target = '_blank';
    a.rel = 'noopener';
    box.append(' ', a);
  }
  box.hidden = false;
  $('hint').hidden = true;
}

const hasRange = () => st.a != null && st.b != null;

// ---- プレーヤー ----
const cur = () => (ready ? Number(player.getCurrentTime()) || 0 : 0);
const dur = () => (ready ? Number(player.getDuration()) || 0 : 0);

function seek(t) {
  if (!ready) return;
  player.seekTo(t, true);
  seekGuard = performance.now() + 300;
}

function applyRate() {
  if (ready && player.getPlaybackRate() !== st.rate) player.setPlaybackRate(st.rate);
}

function createPlayer(start) {
  const vars = { playsinline: 1, rel: 0, fs: 0 };
  if (start > 0) vars.start = Math.floor(start);
  if (location.protocol.startsWith('http')) vars.origin = location.origin;
  player = new YT.Player('player', {
    videoId: st.id,
    playerVars: vars,
    events: { onReady, onStateChange, onPlaybackRateChange, onError },
  });
}

function openVideo(id, start = 0, restore = null) {
  st.id = id;
  const a = num(restore?.a);
  const b = num(restore?.b);
  const ok = a != null && b != null && b - a >= GAP;
  st.a = ok ? a : null;
  st.b = ok ? b : null;
  st.loop = ok && !!restore?.loop;
  if (RATES.includes(restore?.rate)) st.rate = restore.rate;

  played = false;
  pendingStart = start;
  rateGuard = performance.now() + 2000;
  $('placeholder').hidden = true;
  $('error').hidden = true;
  $('hint').hidden = false;

  if (apiReady && !player) createPlayer(start);
  else if (ready) player.cueVideoById({ videoId: id, startSeconds: start });
  // それ以外（API かプレーヤーの準備中）は、onYouTubeIframeAPIReady か onReady で読み込む

  remember(id, '');
  persist();
  renderAll();
}

function onReady() {
  ready = true;
  const vid = player.getVideoData?.()?.video_id;
  if (vid && vid !== st.id) player.cueVideoById({ videoId: st.id, startSeconds: pendingStart });
  applyRate();
  renderAll();
}

function onStateChange(e) {
  const s = e.data;
  if (s === YT.PlayerState.PLAYING) {
    if (!played) {
      played = true;
      $('hint').hidden = true;
    }
    applyRate();
  }
  if (s === YT.PlayerState.PLAYING || s === YT.PlayerState.CUED) {
    remember(st.id, player.getVideoData?.()?.title || '');
  }
  // B を動画の終わりにしたときは、ここで A へ戻す
  if (s === YT.PlayerState.ENDED && st.loop && hasRange()) {
    seek(st.a);
    player.playVideo();
  }
}

function onPlaybackRateChange(e) {
  const r = Number(e.data);
  if (r === st.rate) return;
  if (!played || performance.now() < rateGuard) {
    applyRate(); // 読み込みで 1 倍に戻されたとみなし、選んでいた速度をかけ直す
    return;
  }
  st.rate = r; // YouTube の歯車のメニューで変えたときも、こちらに合わせる
  persist();
  renderRates();
}

function onError(e) {
  const c = Number(e.data);
  const text =
    // 存在しない ID でもこの分岐に入った（2026-12-21 の手元の確認）ので、理由を言い切らない
    c === 101 || c === 150 ? 'この動画はここでは再生できません。投稿者が埋め込みでの再生を許可していないか、非公開か削除された動画です。'
    : c === 100 ? '動画が見つかりません。削除されたか、非公開になっている可能性があります。'
    : c === 2 ? 'URL から動画を読み取れませんでした。'
    : `この動画はここでは再生できませんでした（エラー ${c}）。`;
  showError(text);
}

// 再生位置を見て、B を越えたら A へ戻す
setInterval(() => {
  if (!ready || !st.id) return;
  const t = cur();
  if (st.loop && hasRange() && player.getPlayerState() === YT.PlayerState.PLAYING
      && performance.now() > seekGuard && (t >= st.b || t < st.a - 0.3)) {
    seek(st.a);
  }
  drawBar(t);
}, TICK);

// ---- 最近の動画 ----
function remember(id, title) {
  if (!isVideoId(id)) return;
  const old = db.recent.find((v) => v.id === id);
  const entry = { id, title: title || old?.title || '' };
  if (db.recent[0]?.id === id && db.recent[0].title === entry.title) return;
  db.recent = [entry, ...db.recent.filter((v) => v.id !== id)].slice(0, MAX_RECENT);
  persist();
  renderRecent();
}

// ---- 操作 ----
function changed() {
  persist();
  renderAll();
}

$('open-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = parseVideoInput($('url').value);
  if (!v) {
    say('YouTube の動画の URL を貼ってください。');
    return;
  }
  $('url').value = '';
  $('url').blur();
  openVideo(v.id, v.start);
});

$('set-a').addEventListener('click', () => {
  const t = r1(cur());
  const d = dur();
  let a = t;
  let b = st.b;
  if (b == null || b < a + GAP) b = r1(d > 0 ? Math.min(a + LEN, d) : a + LEN);
  if (b - a < GAP) a = r1(Math.max(0, b - LEN)); // 動画の終わりぎりぎりで押したとき
  st.a = a;
  st.b = b;
  changed();
});

$('set-b').addEventListener('click', () => {
  const t = r1(cur());
  const a = st.a ?? r1(Math.max(0, t - LEN));
  if (t < a + GAP) {
    say('終了は開始より後ろにしてください。');
    return;
  }
  st.a = a;
  st.b = t;
  changed();
});

document.querySelectorAll('.nudge button').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!hasRange()) return;
    const step = Number(btn.dataset.d) * STEP;
    if (btn.dataset.w === 'a') {
      st.a = r1(Math.min(Math.max(0, st.a + step), st.b - GAP));
      seek(st.a); // ずらした A の位置の映像を見せる
    } else {
      const d = dur() || Infinity;
      st.b = r1(Math.max(Math.min(d, st.b + step), st.a + GAP));
    }
    changed();
  });
});

$('loop').addEventListener('click', () => {
  if (!hasRange()) {
    say('先に「ここから」で区間を決めてください。');
    return;
  }
  st.loop = !st.loop;
  if (st.loop) {
    const t = cur();
    if (t < st.a || t >= st.b) seek(st.a);
  }
  changed();
});

$('to-a').addEventListener('click', () => {
  if (!hasRange()) return;
  seek(st.a);
  player.playVideo();
});

$('save-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!st.id || !hasRange()) {
    say('先に区間を決めてください。');
    return;
  }
  const list = Array.isArray(db.sections[st.id]) ? db.sections[st.id] : [];
  const name = $('name').value.trim() || `区間 ${list.length + 1}`;
  list.push({ name, a: st.a, b: st.b, rate: st.rate });
  db.sections[st.id] = list;
  $('name').value = '';
  $('name').blur();
  const ok = persist();
  renderAll();
  say(ok ? `「${name}」を保存しました。` : `「${name}」を一覧に足しましたが、この端末に保存できませんでした。ページを閉じると消えます。`);
});

function recall(s) {
  st.a = s.a;
  st.b = s.b;
  if (RATES.includes(s.rate)) {
    st.rate = s.rate;
    applyRate();
  }
  st.loop = true;
  changed();
  seek(st.a);
  if (ready) player.playVideo();
}

// ---- 描画 ----
function buildRates() {
  const box = $('rates');
  for (const r of RATES) {
    const b = el('button', '', `${r}倍`);
    b.type = 'button';
    b.dataset.rate = String(r);
    b.addEventListener('click', () => {
      st.rate = r;
      applyRate();
      changed();
    });
    box.append(b);
  }
}

function renderRates() {
  for (const b of $('rates').children) {
    b.disabled = !ready;
    b.setAttribute('aria-pressed', String(Number(b.dataset.rate) === st.rate));
  }
}

function drawBar(t) {
  const on = hasRange();
  $('bar').classList.toggle('off', !on);
  const p = on ? Math.min(1, Math.max(0, (t - st.a) / (st.b - st.a))) * 100 : 0;
  $('fill').style.width = `${p}%`;
  $('head').style.left = `${p}%`;
  const len = on ? `・区間 ${(st.b - st.a).toFixed(1)} 秒` : '';
  $('now').textContent = `いま ${ready && st.id ? fmt(t) : '--:--.-'}${len}`;
}

function renderControls() {
  const on = hasRange();
  $('a-time').textContent = fmt(st.a);
  $('b-time').textContent = fmt(st.b);
  $('set-a').disabled = !ready;
  $('set-b').disabled = !ready;
  document.querySelectorAll('.nudge button').forEach((b) => { b.disabled = !ready || !on; });
  const loop = $('loop');
  loop.disabled = !ready;
  loop.setAttribute('aria-pressed', String(st.loop));
  loop.textContent = st.loop ? 'ループ ON' : 'ループ OFF';
  $('to-a').disabled = !ready || !on;
  $('save').disabled = !st.id || !on;
  drawBar(cur());
}

function renderSections() {
  const ul = $('sections');
  ul.replaceChildren();
  const list = (st.id && Array.isArray(db.sections[st.id]) && db.sections[st.id]) || [];
  list.forEach((s, i) => {
    const li = el('li');
    const info = el('div', 'info');
    const rate = RATES.includes(s.rate) ? `・${s.rate}倍` : '';
    info.append(el('strong', '', String(s.name ?? '')), el('span', 'sub', `${fmt(s.a)}〜${fmt(s.b)}${rate}`));
    const go = el('button', '', '呼び出す');
    go.type = 'button';
    go.disabled = !Number.isFinite(s.a) || !Number.isFinite(s.b);
    go.addEventListener('click', () => recall(s));
    const del = el('button', 'quiet', '削除');
    del.type = 'button';
    del.addEventListener('click', () => {
      if (!confirm(`「${s.name}」を削除しますか？`)) return;
      list.splice(i, 1);
      if (!list.length) delete db.sections[st.id];
      changed();
    });
    li.append(info, go, del);
    ul.append(li);
  });
  $('no-sections').hidden = list.length > 0;
}

function renderRecent() {
  const ul = $('recent');
  ul.replaceChildren();
  for (const v of db.recent) {
    const li = el('li', v.id === st.id ? 'current' : '');
    const info = el('div', 'info');
    info.append(el('strong', '', v.title || v.id));
    if (v.id === st.id) info.append(el('span', 'sub', '開いている動画'));
    const open = el('button', '', '開く');
    open.type = 'button';
    open.disabled = v.id === st.id;
    open.addEventListener('click', () => openVideo(v.id));
    li.append(info, open);
    ul.append(li);
  }
  $('no-recent').hidden = db.recent.length > 0;
}

function renderAll() {
  renderControls();
  renderRates();
  renderSections();
  renderRecent();
}

// ---- 起動 ----
buildRates();

window.onYouTubeIframeAPIReady = () => {
  apiReady = true;
  if (st.id && !player) createPlayer(pendingStart);
};
const api = document.createElement('script');
api.src = 'https://www.youtube.com/iframe_api';
api.onerror = () => showError('YouTube のプレーヤーを読み込めませんでした。通信を確かめて、ページを開き直してください。');
document.head.append(api);

const last = db.last;
if (last && isVideoId(last.id)) {
  openVideo(last.id, num(last.a) ?? 0, last);
} else {
  renderAll();
}
