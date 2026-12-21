// YouTube の URL（または動画 ID）から、動画 ID と開始位置（秒）を取り出す。
// 画面に依存しないので、test/video-id.test.mjs で単体テストする。

const ID = /^[A-Za-z0-9_-]{11}$/;

export function isVideoId(text) {
  return typeof text === 'string' && ID.test(text);
}

// t=90 / t=90s / t=1m30s / t=1h2m3s を秒にする。読めなければ 0。
export function parseTime(value) {
  if (value == null) return 0;
  const s = String(value).trim();
  if (/^\d+(\.\d+)?s?$/.test(s)) return Math.floor(parseFloat(s));
  const m = s.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!s || !m) return 0;
  return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
}

// 共有メニューから貼ると「タイトル https://youtu.be/...」のように文が付くので、
// 文の中の URL を前から順に試し、最初に読めた YouTube の URL を使う。
export function parseVideoInput(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim();
  if (isVideoId(t)) return { id: t, start: 0 };

  const found = t.match(/https?:\/\/[^\s<>"'「」]+/gi);
  for (const raw of found || [t]) {
    const v = parseUrl(raw);
    if (v) return v;
  }
  return null;
}

function parseUrl(text) {
  let raw = text;
  if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw;

  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }

  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  const parts = u.pathname.split('/').filter(Boolean);
  let id = null;
  if (host === 'youtu.be') {
    id = parts[0];
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (parts[0] === 'watch') id = u.searchParams.get('v');
    else if (['shorts', 'live', 'embed', 'v'].includes(parts[0])) id = parts[1];
  }
  if (!isVideoId(id)) return null;

  const start = parseTime(u.searchParams.get('t') ?? u.searchParams.get('start'));
  return { id, start };
}
