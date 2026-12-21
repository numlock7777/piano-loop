import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVideoInput, parseTime } from '../video-id.js';

const ID = 'M7lc1UVf-VE';

test('よくある URL の形から動画 ID を取り出す', () => {
  const urls = [
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?v=${ID}&list=PL123&index=2`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://music.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}`,
    `https://youtu.be/${ID}?si=abcdEFGH`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/live/${ID}?feature=share`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube-nocookie.com/embed/${ID}`,
    `www.youtube.com/watch?v=${ID}`,
    `youtu.be/${ID}`,
    ID,
  ];
  for (const u of urls) assert.deepEqual(parseVideoInput(u), { id: ID, start: 0 }, u);
});

test('共有メニューの文が付いていても URL を拾う', () => {
  const text = `ピアノの練習曲\nhttps://youtu.be/${ID}?si=xyz`;
  assert.equal(parseVideoInput(text)?.id, ID);
});

test('ほかの URL が先にあっても YouTube の URL を拾う', () => {
  const text = `https://example.com/foo練習曲 https://youtu.be/${ID}?t=30`;
  assert.deepEqual(parseVideoInput(text), { id: ID, start: 30 });
});

test('URL の直後のかぎかっこを含めない', () => {
  assert.equal(parseVideoInput(`「https://youtu.be/${ID}」を見る`)?.id, ID);
});

test('前後の空白を無視する', () => {
  assert.equal(parseVideoInput(`  https://youtu.be/${ID}  \n`)?.id, ID);
});

test('t= と start= を開始位置にする', () => {
  assert.equal(parseVideoInput(`https://youtu.be/${ID}?t=90`).start, 90);
  assert.equal(parseVideoInput(`https://www.youtube.com/watch?v=${ID}&t=1m30s`).start, 90);
  assert.equal(parseVideoInput(`https://www.youtube.com/embed/${ID}?start=42`).start, 42);
});

test('時刻の書き方', () => {
  assert.equal(parseTime('90'), 90);
  assert.equal(parseTime('90s'), 90);
  assert.equal(parseTime('12.7'), 12);
  assert.equal(parseTime('1m30s'), 90);
  assert.equal(parseTime('1h2m3s'), 3723);
  assert.equal(parseTime('2m'), 120);
  assert.equal(parseTime(''), 0);
  assert.equal(parseTime(null), 0);
  assert.equal(parseTime('abc'), 0);
});

test('YouTube の動画でないものは null', () => {
  const bad = [
    '',
    'こんにちは',
    'https://example.com/watch?v=' + ID,
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/@channel',
    'https://www.youtube.com/playlist?list=PL123',
    'https://youtu.be/',
    'https://notyoutube.com/watch?v=' + ID,
    null,
    undefined,
  ];
  for (const b of bad) assert.equal(parseVideoInput(b), null, String(b));
});
