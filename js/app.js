'use strict';

// Guitar Ahead (看谱台), view + playback. Parsing lives in parse.js, tone synthesis in synth.js, the song list in library.js.
// Screen: chord preview (current + next 4 bars) → current bar + next bar with fingering shapes → transport.

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const mod = (a, n) => ((a % n) + n) % n;
const pad = (n) => String(n).padStart(2, '0');
const LOOKAHEAD = 0.15; // seconds of audio scheduled ahead of the playhead
const PREVIEW_AHEAD = 4;

function readJson(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

const settings = Object.assign({ sound: true, metronome: false, countIn: true, lyrics: true, mode: 'follow', shapes: true }, readJson('tabstand.v2', {}));
const saveSettings = () => localStorage.setItem('tabstand.v2', JSON.stringify(settings));
const LAST_SONG_KEY = 'tabstand.lastSong';
const TEMPO_KEY = 'tabstand.tempo.v1'; // practice tempo per song, only kept when it differs from the original
const tempos = readJson(TEMPO_KEY, {});

let currentId = '';
let song = null;
let bpm = 90;
let pos = 0; // song position in beats (fractional)
let loop = null; // { first, last } bar indexes, inclusive
let ended = false;
let needsCount = true; // count-in only when starting fresh, not when resuming after a pause
let feedbackTimer = 0;

const play = { clock: null, raf: 0, timer: 0, audio: null, bus: null, voices: [], live: new Set(), countBeat: 0 };
let view = { bar: -1 };

const bpb = () => song.beatsPerBar;
const totalBeats = () => song.bars.length * bpb();
const barOf = (beat) => clamp(Math.floor(beat / bpb() + 1e-9), 0, song.bars.length - 1);
const secPerBeat = () => 60 / bpm;

/* ------------------------------------------------------------------ bar helpers */

// Chord segments of a bar: [{ text, from, to, held, inferred, none }]
function segmentsOf(bar) {
  const starts = [];
  if (bar.held) starts.push({ slot: 0, text: bar.held, held: true });
  starts.push(...bar.chords);
  if (!starts.length || starts[0].slot > 0) starts.unshift({ slot: 0, text: '', none: true });
  return starts.map((c, i) => ({ ...c, from: c.slot, to: i + 1 < starts.length ? starts[i + 1].slot : bar.slots }));
}

// What the fretting hand holds in a stretch of a bar, read from the frets actually played.
function shapeOf(bar, from, to) {
  return bar.strings.map((toks) => {
    const frets = [];
    for (const t of toks) {
      if (t.slot < from || t.slot >= to) continue;
      const f = parseFret(t.text);
      if (f && !f.harmonic && !frets.includes(f.fret)) frets.push(f.fret);
    }
    return { main: frets.length ? frets[0] : null, extra: frets.slice(1) };
  });
}

function beatLabel(slot, bar) {
  const perBeat = bar.slots / bpb();
  const beat = Math.floor(slot / perBeat) + 1;
  const sub = slot % perBeat;
  return sub === 0 ? `${beat} 拍` : `${beat} 拍${['', 'e', '&', 'a'][sub] || '+'}`;
}

// "D# bass" → "D#" + small "bass"
function chordLabel(text) {
  const [head, ...rest] = text.split(/\s+/);
  return esc(head) + (rest.length ? `<span class="chord-sfx">${esc(rest.join(' '))}</span>` : '');
}

function futureBars(bi) {
  const ahead = [];
  const limit = loop ? Math.min(PREVIEW_AHEAD, loop.last - loop.first + 1) : PREVIEW_AHEAD;
  for (let k = 0; k < limit; k++) {
    const wraps = Boolean(loop && bi === loop.last);
    bi = wraps ? loop.first : bi + 1;
    if (bi >= song.bars.length) break;
    ahead.push({ bar: bi, wraps });
  }
  return ahead;
}

/* ------------------------------------------------------------------ shape diagram (horizontal, e on top like the tab) */

// big: current bar; small: next bar and full score.
const SHAPE_SIZES = {
  big: { cw: 22, gap: 11, nutX: 18, top: 8, baseH: 11, dot: 5, open: 3.6, muteY: 3.5 },
  small: { cw: 15, gap: 8, nutX: 14, top: 6, baseH: 8, dot: 3.4, open: 2.7, muteY: 2.8 },
};

function shapeSvg(shape, segIndex, size) {
  if (!shape.some((s) => s.main !== null)) return '';
  const fretted = shape.flatMap((s) => (s.main === null ? [] : [s.main, ...s.extra])).filter((f) => f > 0);
  const max = Math.max(0, ...fretted);
  const base = max <= 4 ? 1 : Math.min(...fretted);
  const cols = clamp(max - base + 1, 4, 6);
  const { cw, gap, nutX, top, baseH, dot, open, muteY } = SHAPE_SIZES[size];
  const mx = nutX / 2 - 1; // open / muted markers sit left of the nut
  const W = nutX + cols * cw + 4;
  const H = top * 2 + 5 * gap + (base > 1 ? baseH : 0);
  const fx = (f) => nutX + (f - base + 0.5) * cw;
  let out = `<svg class="shape" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">`;
  for (let c = 0; c <= cols; c++) {
    const x = nutX + c * cw;
    out += `<line class="${c === 0 && base === 1 ? 'nut' : 'fw'}" x1="${x}" x2="${x}" y1="${top - 3}" y2="${top + 5 * gap + 3}"/>`;
  }
  shape.forEach((s, i) => {
    const y = top + i * gap;
    out += `<line class="st${i >= 3 ? ' thick' : ''}" x1="${nutX}" x2="${nutX + cols * cw}" y1="${y}" y2="${y}"/>`;
  });
  shape.forEach((s, i) => {
    const y = top + i * gap;
    if (s.main === null) {
      out += `<text class="mute" x="${mx}" y="${y + muteY}">×</text>`;
      return;
    }
    [s.main, ...s.extra].forEach((f, k) => {
      const extra = k > 0 ? ' extra' : '';
      const data = `data-seg="${segIndex}" data-s="${i}" data-f="${f}"`;
      if (f === 0) out += `<circle class="open${extra}" cx="${mx}" cy="${y}" r="${open}" ${data}/>`;
      else if (f >= base && f < base + cols) out += `<circle class="dot${extra}" cx="${fx(f)}" cy="${y}" r="${dot}" ${data}/>`;
    });
  });
  if (base > 1) out += `<text class="base" x="${fx(base)}" y="${H - 1}">${base}</text>`;
  return out + '</svg>';
}

/* ------------------------------------------------------------------ rendering */

// A bar's lyric. A line that carries over from the previous bar is dimmed: a ditto mark in the
// small preview cards, the full line again in the big score cards so it is still there to read.
function lyricHtml(bar, cls, compact) {
  if (!song.hasLyrics) return '';
  const ly = bar.lyric;
  if (!ly) return `<span class="${cls} none" aria-hidden="true">　</span>`;
  if (ly.cont) return `<span class="${cls} cont" title="${esc(ly.text)}">${compact ? '〃' : `…${esc(ly.text)}`}</span>`;
  return `<span class="${cls}">${esc(ly.text)}</span>`;
}

function previewCard(bi, { current = false, wraps = false } = {}) {
  const bar = song.bars[bi];
  const sec = song.sections[bar.section];
  const segs = segmentsOf(bar).filter((s) => !s.none);
  const flag = current ? '当前' : wraps ? '↻ 循环起点' : '';
  const secTag = sec.bars[0] === bi ? `<span class="sec-tag">${esc(sec.short)}</span>` : '';
  const chords = segs.length
    ? `<span class="pv-chords">${segs
        .map((s) => `<span class="pv-ch${s.held ? ' held' : ''}${s.inferred ? ' inferred' : ''}" data-from="${s.from}" data-to="${s.to}">
            <strong>${chordLabel(s.text)}</strong><small>${s.held ? '延续' : beatLabel(s.from, bar)}</small></span>`)
        .join('<span class="pv-arrow" aria-hidden="true">→</span>')}</span>`
    : '<span class="pv-empty">无和弦标注</span>';
  const label = `${wraps ? '循环起点，' : ''}跳到第 ${bar.num} 小节：${segs.map((s) => s.text).join('、') || '无和弦标注'}`;
  return `<button type="button" class="pv-card" data-bar="${bi}"${current ? ' aria-current="true"' : ''} aria-label="${esc(label)}">
    <span class="pv-top"><span><b>${pad(bar.num)}</b> 小节</span><span class="pv-flags">${secTag}<span class="pv-flag">${flag}</span></span></span>
    ${chords}
    ${lyricHtml(bar, 'pv-lyric', true)}
  </button>`;
}

// Shared by the score cards and the full score: where a slot sits across the bar, the right-hand
// marks, and the six string lines with their notes.
const slotX = (bar, slot) => `${((slot + 0.5) / bar.slots) * 100}%`;

function rhHtml(bar) {
  return bar.rh.map((t) => `<span class="rh${t.text.includes('r') ? ' rest' : ''}" style="--x:${slotX(bar, t.slot)}">${esc(t.text)}</span>`).join('');
}

function stringsHtml(bar) {
  const rhAt = new Map(bar.rh.map((t) => [t.slot, t.text]));
  const beatLines = Array.from({ length: bpb() - 1 }, (_, b) => `<span class="beat-line" style="left:${((b + 1) / bpb()) * 100}%"></span>`).join('');
  const strings = bar.strings
    .map((toks, si) => {
      const chips = toks
        .map((t) => {
          const f = parseFret(t.text);
          const cls = !f ? ' tie' : /\D/.test(t.text) ? ' tech' : (rhAt.get(t.slot) || '').includes('>') ? ' accent' : '';
          return `<span class="chip${cls}" style="--x:${slotX(bar, t.slot)}" data-slot="${t.slot}" data-s="${si}">${esc(t.text)}</span>`;
        })
        .join('');
      return `<div class="string${si >= 3 ? ' thick' : ''}">${chips}</div>`;
    })
    .join('');
  return `<div class="strings">${beatLines}${strings}</div>`;
}

function scoreCard(bi, role) {
  const bar = song.bars[bi];
  const now = role === 'now';
  const perBeat = bar.slots / bpb();
  const caption = now ? '当前小节' : role === 'wrap' ? '↻ 循环起点' : '下一小节';
  const segs = segmentsOf(bar);

  const segHtml = segs
    .map((s, i) => {
      const cls = s.none ? ' none' : `${s.held ? ' held' : ''}${s.inferred ? ' inferred' : ''}`;
      const name = s.none ? '无和弦标注' : chordLabel(s.text);
      return `<div class="seg" data-seg="${i}" data-from="${s.from}" data-to="${s.to}"
        style="left:${(s.from / bar.slots) * 100}%;width:${((s.to - s.from) / bar.slots) * 100}%">
        <span class="seg-chord${cls}">${name}</span>${shapeSvg(shapeOf(bar, s.from, s.to), i, now ? 'big' : 'small')}</div>`;
    })
    .join('');

  let beats = '';
  for (let b = 0; b < bpb(); b++) {
    const subs = Array.from({ length: perBeat }, (_, k) => `<span data-slot="${b * perBeat + k}">${k === 0 ? b + 1 : ['', 'e', '&', 'a'][k] || '·'}</span>`);
    beats += `<button type="button" class="beat" data-bar="${bi}" data-slot="${b * perBeat}" aria-label="从第 ${bar.num} 小节第 ${b + 1} 拍开始">${subs.join('')}</button>`;
  }

  return `<div class="bar-card${now ? ' is-now' : ''}" role="group" aria-label="${caption}：第 ${bar.num} 小节">
    <div class="card-head"><span>${caption}</span>
      <button type="button" class="bar-jump" data-bar="${bi}" aria-label="从第 ${bar.num} 小节开头开始">${pad(bar.num)}</button></div>
    <div class="staff">
      <div></div><div class="segs">${segHtml}</div>
      <div></div><div class="beats" style="--beats:${bpb()};--per-beat:${perBeat}">${beats}</div>
      <div></div><div class="rh-row">${rhHtml(bar)}</div>
      <div class="labels">${STRINGS.map((s) => `<span>${s}</span>`).join('')}</div>
      <div class="staff-body">${stringsHtml(bar)}${now ? '<span class="playhead"></span>' : ''}</div>
      ${song.hasLyrics ? `<div></div>${lyricHtml(bar, 'lyric-line', false)}` : ''}
    </div>
  </div>`;
}

function renderBar() {
  const bi = barOf(pos);
  const bar = song.bars[bi];
  const sec = song.sections[bar.section];
  const ahead = futureBars(bi);
  view = { bar: bi, slot: -1, beat: -1, seg: -1, lit: [] };

  let cards = previewCard(bi, { current: true }) + ahead.map((a) => previewCard(a.bar, a)).join('');
  if (ahead.length < PREVIEW_AHEAD) {
    const label = loop ? `循环 ${pad(song.bars[loop.first].num)}–${pad(song.bars[loop.last].num)}` : '全曲结束';
    cards += `<span class="pv-end" style="--missing:${PREVIEW_AHEAD - ahead.length}">${label}</span>`;
  }
  $('preview').innerHTML = cards;
  $('preview-count').textContent = ahead.length ? `当前 + 后 ${ahead.length} 小节` : '最后一小节';

  const next = ahead[0];
  $('score').innerHTML =
    scoreCard(bi, 'now') + (next ? scoreCard(next.bar, next.wraps ? 'wrap' : 'next') : '<div class="bar-card is-end">最后一小节</div>');

  const card = $('score').querySelector('.is-now');
  view.card = card;
  view.staff = card.querySelector('.staff-body');
  view.beats = [...card.querySelectorAll('.beat')];
  view.segs = [...card.querySelectorAll('.seg')];
  view.pvChords = [...$('preview').querySelectorAll('[aria-current] .pv-ch')];
  // Notes that start on each slot, with the chips and shape dots to light when that slot plays.
  view.targets = new Map();
  const segs = segmentsOf(bar);
  for (const chip of card.querySelectorAll('.chip:not(.tie)')) {
    const slot = Number(chip.dataset.slot);
    const s = chip.dataset.s;
    const segIndex = segs.findIndex((g) => slot >= g.from && slot < g.to);
    const f = parseFret(chip.textContent).fret;
    const dot = card.querySelector(`.shape [data-seg="${segIndex}"][data-s="${s}"][data-f="${f}"]`);
    if (!view.targets.has(slot)) view.targets.set(slot, []);
    view.targets.get(slot).push(chip, ...(dot ? [dot] : []));
  }

  $('score-section').textContent = `${sec.short}${sec.long ? ' · ' + sec.long : ''}`;

  for (const pill of $('sections').querySelectorAll('.sec-pill')) {
    if (Number(pill.dataset.sec) === sec.index) pill.setAttribute('aria-current', 'true');
    else pill.removeAttribute('aria-current');
  }
  updateTimeline(true);
  $('prev').disabled = bi === 0;
  $('next').disabled = bi === song.bars.length - 1;
}

function renderPosition() {
  if (!song || view.bar < 0) return;
  const bi = view.bar;
  const bar = song.bars[bi];
  const step = clamp(((pos - bi * bpb()) / bpb()) * bar.slots, 0, bar.slots - 0.001);
  const slot = Math.floor(step);
  const beat = Math.floor(slot / (bar.slots / bpb()));

  view.card.style.setProperty('--playhead', `${((step + 0.5) / bar.slots) * 100}%`);
  view.card.classList.toggle('is-counting', Boolean(play.countBeat));

  if (beat !== view.beat) {
    view.beats.forEach((b, i) => b.classList.toggle('is-live', i === beat));
    view.beat = beat;
  }
  if (slot !== view.slot) {
    view.lit.forEach((n) => n.classList.remove('lit'));
    view.lit = play.countBeat ? [] : view.targets.get(slot) || [];
    view.lit.forEach((n) => n.classList.add('lit'));
    view.card.querySelector('.now-slot')?.classList.remove('now-slot');
    view.card.querySelector(`.beat span[data-slot="${slot}"]`)?.classList.add('now-slot');
    const seg = view.segs.findIndex((s) => slot >= Number(s.dataset.from) && slot < Number(s.dataset.to));
    if (seg !== view.seg) {
      view.segs.forEach((s, i) => s.classList.toggle('is-live', i === seg));
      const from = view.segs[seg]?.dataset.from;
      view.pvChords.forEach((c) => c.classList.toggle('is-live', c.dataset.from === from));
      view.seg = seg;
    }
    view.slot = slot;
  }

  let text;
  let dot = '';
  if (play.countBeat) {
    text = `预备拍 ${play.countBeat} / ${bpb()}`;
    dot = 'countin';
  } else if (ended) {
    text = '全曲结束';
  } else {
    text = `第 ${bar.num} 小节 · 第 ${beat + 1} 拍`;
    if (play.clock) dot = 'playing';
  }
  if ($('status-text').textContent !== text) $('status-text').textContent = text;
  $('status-dot').className = `status-dot ${dot}`;
  updateTimeline(false);
}

function renderControls() {
  const running = Boolean(play.clock);
  $('play-icon').textContent = running ? '❚❚' : '▶';
  $('play-label').textContent = running ? '暂停跟拍' : ended ? '从头跟拍' : needsCount ? '开始跟拍' : '继续跟拍';
  $('sound').setAttribute('aria-pressed', String(settings.sound));
  $('metronome').setAttribute('aria-pressed', String(settings.metronome));
  $('countin').setAttribute('aria-pressed', String(settings.countIn));
  for (const id of ['lyrics', 'full-lyrics']) {
    $(id).hidden = !song?.hasLyrics;
    $(id).setAttribute('aria-pressed', String(settings.lyrics));
  }
  $('mode-full').disabled = !song;
  $('full-shapes').setAttribute('aria-pressed', String(settings.shapes));
  $('full-score').classList.toggle('no-shapes', !settings.shapes);
  document.body.classList.toggle('hide-lyrics', !settings.lyrics);
  $('loop').classList.toggle('active', Boolean(loop));
  $('loop-label').textContent = loop ? `循环 ${pad(song.bars[loop.first].num)}–${pad(song.bars[loop.last].num)}` : '循环';
  $('bpm').value = bpm;
  for (const b of $('presets').querySelectorAll('button')) b.classList.toggle('active', Number(b.dataset.bpm) === bpm);
}

function renderSections() {
  $('sections').innerHTML = song.sections
    .map((sec) => {
      const first = song.bars[sec.bars[0]].num;
      const last = song.bars[sec.bars[sec.bars.length - 1]].num;
      return `<button type="button" class="sec-pill" data-sec="${sec.index}" data-bar="${sec.bars[0]}" title="${esc(sec.name)}">
        ${esc(sec.short)}<span class="t">${pad(first)}–${pad(last)}</span></button>`;
    })
    .join('');
  $('timeline').innerHTML =
    song.sections.map((sec) => `<span class="tl-seg" data-sec="${sec.index}" style="flex:${sec.bars.length}"><span class="tl-fill"></span></span>`).join('') +
    '<span class="tl-loop" hidden></span>';
}

function updateTimeline(full) {
  const segs = $('timeline').querySelectorAll('.tl-seg');
  const cur = song.bars[view.bar].section;
  segs.forEach((seg, i) => {
    const sec = song.sections[i];
    if (!full && i !== cur) return;
    const start = sec.bars[0] * bpb();
    const len = sec.bars.length * bpb();
    seg.firstChild.style.width = `${clamp((pos - start) / len, 0, 1) * 100}%`;
    seg.classList.toggle('is-current', i === cur);
  });
  if (full) {
    const box = $('timeline').querySelector('.tl-loop');
    box.hidden = !loop;
    if (loop) {
      const n = song.bars.length;
      box.style.left = `${(loop.first / n) * 100}%`;
      box.style.width = `${((loop.last - loop.first + 1) / n) * 100}%`;
    }
  }
}

/* ------------------------------------------------------------------ full score
   Self-practice view: the whole song laid out section by section, rows of bars like a printed tab,
   scrolled freely. Each chord stretch gets a small fingering diagram; the 指型图 button hides them for a denser page. */

const FULL_BAR_MIN = 260; // px; below this a 16-slot bar gets cramped
const FULL_GUTTER = 22; // px left of each row for the string names
const full = { dirty: true, perRow: 0, spyRaf: 0, spySec: -1, drag: null };

const isFull = () => settings.mode === 'full' && Boolean(song);
const smooth = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

// A line carried on from an earlier bar gets an extender line, as lyrics do in printed music.
// Bars without words add nothing, so rows with no lyrics stay compact.
function fullLyric(bar) {
  const ly = bar.lyric;
  if (!ly) return '';
  if (ly.cont) return `<span class="fb-lyric cont" title="${esc(ly.text)}" aria-hidden="true"></span>`;
  return `<span class="fb-lyric">${esc(ly.text)}</span>`;
}

function fullBar(bi) {
  const bar = song.bars[bi];
  // Like the score cards: one stretch per chord, with the shape actually fretted there (also before the first chord).
  const segs = segmentsOf(bar)
    .map((s, i) => {
      const name = s.none ? '' : chordLabel(s.text);
      const cls = s.none ? '' : `${s.held ? ' held' : ''}${s.inferred ? ' inferred' : ''}`;
      return `<div class="fb-seg" style="left:${(s.from / bar.slots) * 100}%;width:${((s.to - s.from) / bar.slots) * 100}%">
        <span class="fb-ch${cls}"${s.none ? '' : ` title="${esc(s.text)}"`}>${name}</span>${shapeSvg(shapeOf(bar, s.from, s.to), i, 'small')}</div>`;
    })
    .join('');
  return `<div class="fb" data-bi="${bi}">
    <div class="fb-head"><button type="button" class="fb-num mono" data-follow="${bi}" aria-label="从第 ${bar.num} 小节开始跟练">${pad(bar.num)}</button></div>
    <div class="fb-segs">${segs}</div>
    <div class="fb-rh">${rhHtml(bar)}</div>
    <div class="fb-staff"><span class="fb-labels" aria-hidden="true">${STRINGS.map((s) => `<span>${s}</span>`).join('')}</span>${stringsHtml(bar)}</div>
    ${song.hasLyrics ? fullLyric(bar) : ''}
  </div>`;
}

function renderFull() {
  full.dirty = false;
  full.perRow = 0;
  full.spySec = -1;
  if (!song) {
    $('full-score').innerHTML = '';
    $('full-sections').innerHTML = '';
    return;
  }
  $('full-count').textContent = `${song.bars.length} 小节 · ${song.sections.length} 段`;
  $('full-sections').innerHTML = song.sections
    .map((sec) => {
      const range = `${pad(song.bars[sec.bars[0]].num)}–${pad(song.bars[sec.bars[sec.bars.length - 1]].num)}`;
      return `<button type="button" class="sec-pill" data-sec="${sec.index}" title="${esc(sec.name)} · ${range}">${esc(sec.short)}</button>`;
    })
    .join('');
  $('full-score').classList.toggle('no-rh', !song.bars.some((b) => b.rh.length));
  $('full-score').innerHTML = song.sections
    .map((sec) => {
      const first = song.bars[sec.bars[0]].num;
      const last = song.bars[sec.bars[sec.bars.length - 1]].num;
      return `<section class="fs" id="fs-${sec.index}" data-sec="${sec.index}" aria-labelledby="fs-h-${sec.index}">
        <header class="fs-head">
          <h3 id="fs-h-${sec.index}"><span class="fs-mark">${esc(sec.short)}</span>${sec.long ? `<span class="fs-long">${esc(sec.long)}</span>` : ''}</h3>
          <span class="fs-range mono">${pad(first)}–${pad(last)}</span>
        </header>
        <div class="fs-bars">${sec.bars.map(fullBar).join('')}</div>
      </section>`;
    })
    .join('');
  layoutFull();
  markHere();
  spyFull();
}

// Bars per row follow the width; string names show at the start of each row only.
function layoutFull() {
  const box = $('full-score');
  if (!box.clientWidth) return; // hidden
  const perRow = clamp(Math.floor((box.clientWidth - FULL_GUTTER) / FULL_BAR_MIN), 1, 6);
  if (perRow === full.perRow) return;
  full.perRow = perRow;
  box.style.setProperty('--per-row', perRow);
  for (const row of box.querySelectorAll('.fs-bars')) {
    [...row.children].forEach((el, i) => el.classList.toggle('row-start', i % perRow === 0));
  }
}

// The bar where follow mode stands, so it's easy to find again. Not marked before anything was played or picked.
function markHere() {
  $('full-score').querySelector('.is-here')?.classList.remove('is-here');
  if (view.bar >= 0 && pos > 0) $('full-score').querySelector(`.fb[data-bi="${view.bar}"]`)?.classList.add('is-here');
}

const fullOffset = () => $('full-panel').querySelector('.full-bar').offsetHeight + 10;

function scrollToTop(el, behavior = smooth()) {
  window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - fullOffset(), behavior });
}

// Highlight the section being read in the sticky bar.
function spyFull() {
  full.spyRaf = 0;
  if (!isFull()) return;
  const line = $('full-panel').querySelector('.full-bar').getBoundingClientRect().bottom + 40;
  // At the very bottom the last sections can't reach the top: count those that are on screen.
  const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
  let cur = 0;
  for (const el of $('full-score').children) {
    if (el.getBoundingClientRect().top > (atEnd ? innerHeight - 120 : line)) break;
    cur = Number(el.dataset.sec);
  }
  if (cur === full.spySec) return;
  full.spySec = cur;
  const strip = $('full-sections');
  for (const pill of strip.children) {
    if (Number(pill.dataset.sec) !== cur) {
      pill.removeAttribute('aria-current');
      continue;
    }
    pill.setAttribute('aria-current', 'true');
    // Keep the pill in view when the strip scrolls sideways (narrow screens).
    if (pill.offsetLeft < strip.scrollLeft) strip.scrollLeft = pill.offsetLeft - 8;
    else if (pill.offsetLeft + pill.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = pill.offsetLeft + pill.offsetWidth - strip.clientWidth + 8;
  }
}

// One entry per row of bars. A section's first row starts at the section heading.
function fullRows() {
  return [...$('full-score').querySelectorAll('.fb.row-start')].map((bar) => {
    const r = bar.getBoundingClientRect();
    const top = bar === bar.parentElement.firstElementChild ? bar.closest('.fs').getBoundingClientRect().top : r.top;
    return { top: top + scrollY, bottom: r.bottom + scrollY };
  });
}

// Pedal / arrow page turn: forward puts the first row not fully seen at the top; back shows what
// came before the first row on screen. Rows are never cut at the top. Instant, like turning a page.
function turnPage(dir) {
  const off = fullOffset();
  const page = innerHeight - off;
  const rows = fullRows();
  let target;
  if (dir > 0) {
    const next = rows.find((r) => r.bottom > scrollY + innerHeight + 1);
    if (!next) target = document.documentElement.scrollHeight;
    else target = next.top - off > scrollY + 1 ? next.top - off : scrollY + page * 0.9; // a row taller than the screen
  } else {
    const firstTop = rows.find((r) => r.top >= scrollY + off - 1)?.top ?? scrollY + off;
    const back = rows.find((r) => r.top - off >= firstTop - innerHeight);
    target = back && back.top - off < scrollY - 1 ? back.top - off : scrollY - page * 0.9;
    if (target < rows[0].top - off) target = 0;
  }
  window.scrollTo({ top: Math.max(0, target), behavior: 'auto' });
}

function applyMode({ scroll = false } = {}) {
  const on = isFull();
  document.body.classList.toggle('mode-full', on);
  $('mode-follow').setAttribute('aria-pressed', String(!on));
  $('mode-full').setAttribute('aria-pressed', String(on));
  if (!on) return;
  if (full.dirty) renderFull();
  else {
    layoutFull();
    markHere();
  }
  if (!scroll) return;
  const here = $('full-score').querySelector('.is-here');
  if (here && view.bar > 0) scrollToTop(here.closest('.fs-bars').firstElementChild === here ? here.closest('.fs') : here, 'auto');
  else window.scrollTo(0, 0);
  spyFull();
}

function setMode(mode) {
  if (mode === settings.mode) return;
  if (mode === 'full' && play.clock) {
    stopClock();
    renderControls();
    renderPosition();
  }
  settings.mode = mode;
  saveSettings();
  if (mode === 'full') applyMode({ scroll: true });
  else {
    applyMode();
    window.scrollTo(0, 0);
  }
}

function bindFullUI() {
  $('mode-follow').addEventListener('click', () => setMode('follow'));
  $('mode-full').addEventListener('click', () => song && setMode('full'));
  $('full-sections').addEventListener('click', (e) => {
    const pill = e.target.closest('[data-sec]');
    if (pill) scrollToTop($(`fs-${pill.dataset.sec}`));
  });
  $('full-score').addEventListener('click', (e) => {
    const num = e.target.closest('[data-follow]');
    if (!num) return;
    setMode('follow');
    seek(Number(num.dataset.follow));
  });
  window.addEventListener('scroll', () => {
    if (isFull() && !full.spyRaf) full.spyRaf = requestAnimationFrame(spyFull);
  }, { passive: true });
  new ResizeObserver(() => isFull() && layoutFull()).observe($('full-score'));

  // Hold the mouse button on the score and drag to scroll, like a hand tool. Touch scrolls natively.
  const box = $('full-score');
  box.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || e.target.closest('button')) return;
    full.drag = { id: e.pointerId, y: e.clientY, top: scrollY, moved: false };
  });
  box.addEventListener('pointermove', (e) => {
    const d = full.drag;
    if (!d || e.pointerId !== d.id) return;
    const dy = e.clientY - d.y;
    if (!d.moved) {
      if (Math.abs(dy) < 4) return;
      d.moved = true;
      box.setPointerCapture(d.id);
      document.body.classList.add('panning');
    }
    window.scrollTo(0, d.top - dy);
  });
  const endDrag = () => {
    if (!full.drag) return;
    full.drag = null;
    document.body.classList.remove('panning');
  };
  box.addEventListener('pointerup', endDrag);
  box.addEventListener('pointercancel', endDrag);
}

function notify(message) {
  clearTimeout(feedbackTimer);
  $('feedback').textContent = message;
  feedbackTimer = setTimeout(() => { $('feedback').textContent = ''; }, 2800);
}

/* ------------------------------------------------------------------ audio */

function ensureAudio() {
  if (!play.audio) {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    comp.connect(ctx.destination);
    play.bus = ctx.createGain();
    play.bus.connect(comp);
    play.audio = ctx;
  }
  if (play.audio.state === 'suspended') play.audio.resume();
  return play.audio;
}

function clickSound(accent, when) {
  const ctx = play.audio;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.value = accent ? 1180 : 760;
  gain.gain.setValueAtTime(0.001, when);
  gain.gain.exponentialRampToValueAtTime(accent ? 0.3 : 0.2, when + 0.003);
  gain.gain.exponentialRampToValueAtTime(0.001, when + 0.064);
  osc.connect(gain).connect(ctx.destination);
  osc.start(when);
  osc.stop(when + 0.07);
}

function stopVoice(v, when) {
  v.gain.gain.setTargetAtTime(0, when, 0.012);
  try { v.src.stop(when + 0.12); } catch { /* already stopping */ }
}

function silence(when) {
  for (const v of play.live) stopVoice(v, when);
  play.voices = [];
}

function playNote(ev, when) {
  const ctx = play.audio;
  const src = ctx.createBufferSource();
  src.buffer = toneBuffer(ctx, ev.midi, ev.harmonic);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime((ev.accent ? 0.34 : 0.24) * (ev.legato ? 0.6 : 1), when);
  src.connect(gain).connect(play.bus);
  const prev = play.voices[ev.string];
  if (prev) stopVoice(prev, when); // a new note on the same string cuts the old one
  src.start(when, ev.legato ? 0.03 : 0); // hammer-ons and slides skip the pick attack
  const voice = { src, gain };
  play.voices[ev.string] = voice;
  play.live.add(voice);
  src.onended = () => play.live.delete(voice);
}

function lowerBound(events, beat) {
  let lo = 0;
  let hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (events[mid].beat < beat - 1e-9) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/* ------------------------------------------------------------------ playback clock
   "raw" beats run on continuously (count-in and loop laps included); wrapBeat maps them back into the song. */

const rawAt = (t) => play.clock.rawStart + (t - play.clock.startTime) / secPerBeat();
const timeAt = (raw) => play.clock.startTime + (raw - play.clock.rawStart) * secPerBeat();

function wrapBeat(raw) {
  if (!loop) return raw;
  const a = loop.first * bpb();
  const b = (loop.last + 1) * bpb();
  return raw >= b ? a + mod(raw - a, b - a) : raw;
}

function startClock(fromBeat, withCount) {
  const ctx = ensureAudio();
  const pre = withCount ? bpb() : 0;
  play.clock = {
    rawStart: fromBeat - pre,
    countUntil: fromBeat,
    counting: withCount,
    startTime: ctx.currentTime + 0.06,
    nextClick: Math.ceil(fromBeat - pre - 1e-9),
    nextEvent: lowerBound(song.events, fromBeat),
    lapOffset: 0,
  };
}

// Runs on a timer (not animation frames) so the sound keeps going when the page is busy.
function schedule() {
  const c = play.clock;
  if (!c) return;
  const ctx = play.audio;
  const B = bpb();
  const horizon = rawAt(ctx.currentTime + LOOKAHEAD);

  while (c.nextClick <= horizon) {
    const r = c.nextClick++;
    const counting = c.counting && r < c.countUntil;
    if (counting ? settings.countIn : settings.metronome) {
      const accent = counting ? r === Math.ceil(c.rawStart - 1e-9) : mod(wrapBeat(r), B) < 1e-6;
      clickSound(accent, Math.max(ctx.currentTime, timeAt(r)));
    }
  }

  const evs = song.events;
  for (;;) {
    const lapEnd = loop ? (loop.last + 1) * B : totalBeats();
    const limit = Math.min(horizon - c.lapOffset, lapEnd);
    while (c.nextEvent < evs.length && evs[c.nextEvent].beat < limit) {
      const ev = evs[c.nextEvent++];
      if (!settings.sound) continue;
      const when = Math.max(ctx.currentTime, timeAt(ev.beat + c.lapOffset) + ev.delay);
      if (ev.kind === 'rest') silence(when);
      else playNote(ev, when);
    }
    if (loop && horizon - c.lapOffset >= lapEnd) {
      c.lapOffset += (loop.last - loop.first + 1) * B;
      c.nextEvent = lowerBound(evs, loop.first * B);
      continue;
    }
    break;
  }
}

function tick() {
  const c = play.clock;
  if (!c) return;
  const ctx = play.audio;
  const raw = rawAt(ctx.currentTime - (ctx.outputLatency || 0));
  if (c.counting && raw < c.countUntil) {
    play.countBeat = clamp(Math.floor(raw - c.rawStart) + 1, 1, bpb());
  } else if (raw >= c.countUntil) {
    play.countBeat = 0;
    needsCount = false;
    const beat = wrapBeat(raw);
    if (!loop && beat >= totalBeats()) {
      finish();
      return;
    }
    pos = beat;
    if (barOf(pos) !== view.bar) renderBar();
  }
  renderPosition();
  play.raf = requestAnimationFrame(tick);
}

function stopClock() {
  if (!play.clock) return;
  cancelAnimationFrame(play.raf);
  clearInterval(play.timer);
  silence(play.audio.currentTime);
  play.clock = null;
  play.countBeat = 0;
}

function finish() {
  stopClock();
  ended = true;
  pos = totalBeats() - 1e-6;
  renderControls();
  renderPosition();
}

function togglePlay() {
  if (!song) return;
  if (play.clock) {
    stopClock();
    renderControls();
    renderPosition();
    return;
  }
  if (ended) seek(0);
  startClock(pos, needsCount && settings.countIn);
  if (!settings.countIn) needsCount = false;
  schedule();
  play.timer = setInterval(schedule, 25);
  play.raf = requestAnimationFrame(tick);
  renderControls();
}

function seek(bi, slot = 0) {
  if (!song) return;
  bi = clamp(bi, 0, song.bars.length - 1);
  if (loop && (bi < loop.first || bi > loop.last)) {
    loop = null;
    notify('已离开循环范围，循环已关闭。');
  }
  pos = (bi + slot / song.bars[bi].slots) * bpb();
  ended = false;
  play.countBeat = 0;
  if (play.clock) {
    // Jumping while playing keeps playing from the new spot, without a count-in.
    silence(play.audio.currentTime);
    startClock(pos, false);
  } else {
    needsCount = true;
  }
  renderBar();
  renderControls();
  renderPosition();
}

function changeTempo(v) {
  const next = clamp(Math.round(v) || bpm, 30, 240);
  const c = play.clock;
  if (c && next !== bpm) {
    // Re-anchor so the position stays put when the tempo changes mid-song.
    const now = Math.max(play.audio.currentTime, c.startTime);
    c.rawStart = rawAt(now);
    c.startTime = now;
  }
  bpm = next;
  if (song && currentId) {
    if (bpm === song.bpm) delete tempos[currentId];
    else tempos[currentId] = bpm;
    localStorage.setItem(TEMPO_KEY, JSON.stringify(tempos));
  }
  renderControls();
}

/* ------------------------------------------------------------------ loop dialog */

function openLoopDialog() {
  if (play.clock) {
    stopClock();
    renderPosition();
  }
  const sec = song.sections[song.bars[view.bar].section];
  const range = loop || { first: sec.bars[0], last: sec.bars[sec.bars.length - 1] };
  $('loop-first').value = song.bars[range.first].num;
  $('loop-last').value = song.bars[range.last].num;
  $('loop-error').textContent = '';
  $('loop-clear').hidden = !loop;
  renderControls();
  $('loop-dialog').showModal();
}

function applyLoop(e) {
  e.preventDefault();
  const idx = (num) => song.bars.findIndex((b) => b.num === num);
  const first = idx(Number($('loop-first').value));
  const last = idx(Number($('loop-last').value));
  if (first < 0 || last < 0) {
    $('loop-error').textContent = `小节号要在 ${song.bars[0].num}–${song.bars[song.bars.length - 1].num} 之间。`;
    return;
  }
  if (first > last) {
    $('loop-error').textContent = '起点不能在终点后面。';
    return;
  }
  loop = { first, last };
  $('loop-dialog').close();
  const bi = barOf(pos);
  if (bi < first || bi > last) seek(first);
  else {
    renderBar();
    renderControls();
    renderPosition();
  }
}

/* ------------------------------------------------------------------ loading */

function selectSong(id) {
  const entry = library.entries.find((e) => e.id === id && e.song);
  if (!entry) return false;
  showSong(entry);
  return true;
}

function showSong(entry) {
  stopClock();
  song = entry.song;
  currentId = entry.id;
  pos = 0;
  loop = null;
  ended = false;
  needsCount = true;
  bpm = clamp(Number(tempos[entry.id]) || song.bpm, 30, 240);
  localStorage.setItem(LAST_SONG_KEY, entry.id);
  history.replaceState(null, '', `#${encodeURIComponent(entry.id)}`);

  $('empty').hidden = true;
  $('song-title').textContent = entry.title;
  document.title = `${entry.title} · 看谱台`;
  $('song-badge').hidden = false;
  $('song-badge').textContent = `${song.bars.length} 小节 · ${song.sections.length} 段`;
  // Subtitle: artist, plus the file's own heading when it says more than the list title (e.g. which arrangement).
  $('song-sub').textContent = [entry.artist, song.title !== entry.title ? song.title : ''].filter(Boolean).join(' · ');
  $('meta-chips').innerHTML = [
    song.capo != null ? `Capo ${song.capo}` : null,
    `${song.sigText} · ${song.bpm} BPM`,
    'E A D G B e',
  ]
    .filter(Boolean)
    .map((t) => `<span>${esc(t)}</span>`)
    .join('');
  $('file-name').textContent = entry.source === 'builtin' ? `songs/${entry.file}` : `导入：${entry.file}`;
  $('presets').innerHTML = [...new Set([65, 80, song.bpm])]
    .sort((a, b) => a - b)
    .map((v) => `<button type="button" data-bpm="${v}">${v === song.bpm ? `原速 ${v}` : v === 65 ? `慢练 ${v}` : v}</button>`)
    .join('');
  renderSections();
  renderBar();
  renderControls();
  renderPosition();
  full.dirty = true;
  if (isFull()) {
    applyMode();
    window.scrollTo(0, 0);
  }
  if (bpm !== song.bpm) notify(`用的是上次练习的速度 ${bpm} BPM，点「原速 ${song.bpm}」可以恢复。`);
}

// No song to show: the library is empty, or the current song was just deleted.
function clearSong(message) {
  stopClock();
  song = null;
  currentId = '';
  loop = null;
  view = { bar: -1 };
  localStorage.removeItem(LAST_SONG_KEY);
  history.replaceState(null, '', location.pathname + location.search);
  for (const id of ['preview', 'score', 'sections', 'timeline', 'presets', 'meta-chips']) $(id).innerHTML = '';
  $('preview-count').textContent = '';
  $('score-section').textContent = '';
  $('song-title').textContent = '看谱台';
  document.title = '看谱台';
  $('song-badge').hidden = true;
  $('song-sub').textContent = '';
  $('file-name').textContent = '';
  $('status-text').textContent = '就绪';
  $('empty').hidden = false;
  $('empty-msg').textContent = message || '点左上角「曲库」导入 .md 谱子，或者直接把文件拖进来。';
  renderFull();
  applyMode(); // nothing to lay out: back to the follow screen with its empty state, the chosen mode is kept
  renderControls();
}

/* ------------------------------------------------------------------ wiring */

function onBarClick(e) {
  const target = e.target.closest('[data-bar]');
  if (!target) return;
  seek(Number(target.dataset.bar), Number(target.dataset.slot || 0));
}

function bindUI() {
  for (const el of [$('preview'), $('score'), $('sections')]) el.addEventListener('click', onBarClick);
  $('timeline').addEventListener('click', (e) => {
    if (!song) return;
    const r = $('timeline').getBoundingClientRect();
    seek(Math.floor(((e.clientX - r.left) / r.width) * song.bars.length));
  });
  $('play').addEventListener('click', togglePlay);
  $('prev').addEventListener('click', () => seek(view.bar - 1));
  $('next').addEventListener('click', () => seek(view.bar + 1));

  const toggle = (id, key, after) =>
    $(id).addEventListener('click', () => {
      settings[key] = !settings[key];
      saveSettings();
      after?.();
      renderControls();
    });
  toggle('sound', 'sound', () => { if (play.clock && !settings.sound) silence(play.audio.currentTime); });
  toggle('metronome', 'metronome');
  toggle('countin', 'countIn');
  toggle('lyrics', 'lyrics');
  toggle('full-lyrics', 'lyrics');
  toggle('full-shapes', 'shapes');
  $('loop').addEventListener('click', () => song && openLoopDialog());

  $('presets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-bpm]');
    if (b) changeTempo(Number(b.dataset.bpm));
  });
  $('slower').addEventListener('click', () => changeTempo(bpm - 5));
  $('faster').addEventListener('click', () => changeTempo(bpm + 5));
  $('bpm').addEventListener('change', (e) => { changeTempo(e.target.valueAsNumber); e.target.blur(); });

  $('loop-form').addEventListener('submit', applyLoop);
  $('loop-section').addEventListener('click', () => {
    const sec = song.sections[song.bars[view.bar].section];
    $('loop-first').value = song.bars[sec.bars[0]].num;
    $('loop-last').value = song.bars[sec.bars[sec.bars.length - 1]].num;
  });
  $('loop-clear').addEventListener('click', () => {
    loop = null;
    $('loop-dialog').close();
    renderBar();
    renderControls();
    renderPosition();
  });
  $('loop-dialog').querySelector('[data-close]').addEventListener('click', () => $('loop-dialog').close());

  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
  window.addEventListener('dragleave', () => { if (--dragDepth <= 0) document.body.classList.remove('dragging'); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('dragging');
    importFiles(e.dataTransfer.files);
  });

  // Bluetooth page-turner pedals send arrow keys or PageUp/PageDown.
  // Follow mode: step bars. Full score: turn a screen; up/down arrows, Home and End scroll as usual.
  document.addEventListener('keydown', (e) => {
    if (!song || document.querySelector('dialog[open]')) return;
    if (e.target.matches?.('input, select, textarea')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (isFull()) {
      if (['ArrowRight', 'PageDown', ' '].includes(e.key)) turnPage(e.key === ' ' && e.shiftKey ? -1 : 1);
      else if (['ArrowLeft', 'PageUp'].includes(e.key)) turnPage(-1);
      else return;
      e.preventDefault();
      return;
    }
    switch (e.key) {
      case 'ArrowRight': case 'ArrowDown': case 'PageDown': seek(view.bar + 1); break;
      case 'ArrowLeft': case 'ArrowUp': case 'PageUp': seek(view.bar - 1); break;
      case ' ': togglePlay(); break;
      case 'Home': seek(0); break;
      default: return;
    }
    e.preventDefault();
  });
}

const hashId = () => decodeURIComponent(location.hash.slice(1));

async function init() {
  bindUI();
  bindFullUI();
  bindLibraryUI();
  await loadLibrary();
  renderLibrary();
  // Open the song named in the URL (#id), else the one from last time, else the first one that parses.
  const first = library.entries.find((e) => e.song);
  const ok = [hashId(), localStorage.getItem(LAST_SONG_KEY), first?.id].some((id) => id && selectSong(id));
  if (!ok) clearSong(library.builtinNote || undefined);
  window.addEventListener('hashchange', () => {
    const id = hashId();
    if (id && id !== currentId && selectSong(id)) renderLibrary();
  });
}

init();
