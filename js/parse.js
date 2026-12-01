'use strict';

// Parses a Markdown tab file into bars, sections, inferred chords and note events.
// Shared globals: STRINGS, OPEN_PITCH, parseSong, parseFret, clamp.

const STRINGS = ['e', 'B', 'G', 'D', 'A', 'E']; // high to low, same order as the rows in the file
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/* ------------------------------------------------------------------ parsing */

function parseSong(md) {
  const lines = md.split(/\r?\n/);
  const h1 = lines.find((l) => /^#\s+/.test(l));
  const capo = md.match(/夹第\s*(\d+)\s*品/) || md.match(/capo\s*(\d+)/i);
  const tempo = md.match(/(\d{2,3})\s*BPM/i);
  const sig = md.match(/拍号[^\n]*?(\d{1,2})\s*\/\s*(\d{1,2})/);
  const song = {
    title: h1 ? h1.replace(/^#\s+/, '').trim() : '', // the library falls back to the file name
    capo: capo ? Number(capo[1]) : null,
    bpm: tempo ? Number(tempo[1]) : 90,
    beatsPerBar: sig ? Number(sig[1]) : 4,
    sigText: sig ? `${sig[1]}/${sig[2]}` : '4/4',
    shapes: new Map(), // chord name -> frets from string 6 to string 1
    sections: [],
    bars: [],
  };

  let section = null;
  let inCode = false;
  let block = [];
  for (const line of lines) {
    if (/^```/.test(line.trim())) {
      if (inCode) {
        parseBlock(block, section, song);
        inCode = false;
      } else {
        inCode = true;
        block = [];
        if (!section) section = addSection(song, '全曲');
      }
      continue;
    }
    if (inCode) {
      block.push(line);
      continue;
    }
    const shape = line.match(/^\|\s*([^|`]+?)\s*\|\s*`([xX\d\s]+)`\s*\|/);
    if (shape) {
      const frets = shape[2].trim().split(/\s+/);
      if (frets.length === 6) song.shapes.set(shape[1].trim(), frets);
      continue;
    }
    const h3 = line.match(/^###\s+(.+)$/);
    if (h3) {
      section = addSection(song, h3[1]);
      continue;
    }
    if (/^#{1,2}\s/.test(line)) {
      section = null;
      continue;
    }
    // Prose between a section heading and its first tab block becomes the section hint.
    if (section && !section.bars.length && line.trim()) {
      section.hint += (section.hint ? ' ' : '') + line.trim().replace(/`/g, '');
    }
  }

  inferMissingChords(song);

  // Which chord is still ringing at the start of each bar, and where each chord first appears.
  let held = null;
  const seen = new Set();
  for (const bar of song.bars) {
    // An inferred chord equal to the one already ringing adds nothing: drop it.
    bar.chords = bar.chords.filter((c, i) => !(c.inferred && (i === 0 ? c.text === held : c.text === bar.chords[i - 1].text)));
    bar.held = bar.chords.length && bar.chords[0].slot === 0 ? null : held;
    for (const c of bar.chords) {
      // "B7 fill" uses the B7 shape, so first appearance is tracked per shape name.
      const key = song.shapes.has(c.text) ? c.text : c.text.split(/\s+/)[0];
      c.first = !seen.has(key);
      seen.add(key);
      held = c.text;
    }
  }
  song.sections = song.sections.filter((s) => s.bars.length);
  song.sections.forEach((s, i) => {
    s.index = i;
    s.bars.forEach((bi) => { song.bars[bi].section = i; });
    s.inferred = s.bars.some((bi) => song.bars[bi].chords.some((c) => c.inferred));
  });
  song.events = buildNoteEvents(song);
  return song;
}

/* ------------------------------------------------------------------ chord inference for bars with an empty CH row */

const PC_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const OPEN_PITCH = [64, 59, 55, 50, 45, 40]; // MIDI pitch of open e B G D A E, standard tuning
const QUALITIES = [
  // [suffix, intervals, complexity penalty] — simpler names win ties
  ['', [0, 4, 7], 0],
  ['m', [0, 3, 7], 0],
  ['maj7', [0, 4, 7, 11], 0.4],
  ['7', [0, 4, 7, 10], 0.4],
  ['m7', [0, 3, 7, 10], 0.4],
  ['add9', [0, 2, 4, 7], 0.5],
  ['madd9', [0, 2, 3, 7], 0.5],
  ['dim', [0, 3, 6], 0.6],
  ['m7b5', [0, 3, 6, 10], 0.7],
  ['sus2', [0, 2, 7], 0.8],
  ['sus4', [0, 5, 7], 0.8],
];

function parseFret(text) {
  const m = text.match(/(\d+)(\*?)$/);
  if (!m) return null; // "~" and other marks carry no new note
  return { fret: Number(m[1]), harmonic: m[2] === '*', legato: /^[hp/]/.test(text) };
}

// Names are in shape terms (relative to the capo), like the CH rows in the file.
function inferChord(notes, profile) {
  if (!notes.length) return null;
  const weights = new Array(12).fill(0);
  let bass = notes[0];
  for (const n of notes) {
    weights[n.pc] += n.w;
    if (n.midi < bass.midi) bass = n;
  }
  let best = null;
  for (let root = 0; root < 12; root++) {
    for (const [suffix, intervals, penalty] of QUALITIES) {
      const tones = new Set(intervals.map((i) => (root + i) % 12));
      let inside = 0;
      let outside = 0;
      weights.forEach((w, pc) => { if (tones.has(pc)) inside += w; else outside += w; });
      // A chord tone that is missing here costs more if it is also rare in the whole song,
      // e.g. with no third in the bar, a key full of G picks Em7 over E7.
      let missing = 0;
      for (const i of intervals) {
        const pc = (root + i) % 12;
        if (!weights[pc]) missing += 0.25 + 0.6 * (1 - profile[pc]);
      }
      const score = inside - 0.8 * outside - missing - penalty + (root === bass.pc ? 2.5 : 0);
      if (!best || score > best.score + 1e-9) best = { score, name: PC_NAMES[root] + suffix };
    }
  }
  return best.name;
}

function inferMissingChords(song) {
  // How often each pitch class shows up in the whole song, scaled so the most common is 1.
  const profile = new Array(12).fill(0);
  for (const bar of song.bars) {
    bar.strings.forEach((toks, si) => toks.forEach((t) => {
      const f = parseFret(t.text);
      if (f) profile[(OPEN_PITCH[si] + f.fret) % 12] += 1;
    }));
  }
  const top = Math.max(1, ...profile);
  for (let i = 0; i < 12; i++) profile[i] /= top;

  for (const bar of song.bars) {
    if (bar.chords.length) continue;
    const perBeat = bar.slots / song.beatsPerBar;
    const half = Math.ceil(bar.slots / 2);
    for (const [from, to] of [[0, half], [half, bar.slots]]) {
      const notes = [];
      bar.strings.forEach((toks, si) => {
        for (const t of toks) {
          const f = parseFret(t.text);
          if (!f || t.slot < from || t.slot >= to) continue;
          const midi = OPEN_PITCH[si] + f.fret;
          // Notes on the beat and plucked notes say more about the harmony than passing notes.
          const w = (t.slot % perBeat === 0 ? 1.5 : 0.7) * (f.legato ? 0.6 : 1) * (f.harmonic ? 0.5 : 1);
          notes.push({ midi, pc: midi % 12, w, slot: t.slot });
        }
      });
      // In the second half, a couple of melody notes are not enough evidence for a chord change,
      // unless a low bass note lands right on the half-bar.
      if (from > 0 && notes.length) {
        const low = notes.reduce((a, b) => (b.midi < a.midi ? b : a));
        const newBass = low.slot === from && low.midi <= 52;
        if (!newBass && new Set(notes.map((n) => n.pc)).size < 3) continue;
      }
      const name = inferChord(notes, profile);
      if (name) bar.chords.push({ slot: from, text: name, inferred: true });
    }
  }
}

/* ------------------------------------------------------------------ note events for the tab sound */

function buildNoteEvents(song) {
  const bpb = song.beatsPerBar;
  const capo = song.capo || 0;
  const events = [];
  song.bars.forEach((bar, bi) => {
    const slotBeats = bpb / bar.slots;
    const rhAt = new Map(bar.rh.map((t) => [t.slot, t.text]));
    for (const t of bar.rh) {
      if (t.text.includes('r')) events.push({ beat: bi * bpb + t.slot * slotBeats, kind: 'rest', delay: 0 });
    }
    const bySlot = new Map();
    bar.strings.forEach((toks, si) => {
      for (const t of toks) {
        const f = parseFret(t.text);
        if (!f) continue;
        const rh = rhAt.get(t.slot) || '';
        const ev = {
          beat: bi * bpb + t.slot * slotBeats,
          kind: 'note',
          string: si,
          midi: OPEN_PITCH[si] + capo + f.fret,
          harmonic: f.harmonic,
          legato: f.legato,
          accent: rh.includes('>'),
          strum: rh.includes('↑') ? 'up' : rh.includes('↓') ? 'down' : null,
          delay: 0,
        };
        events.push(ev);
        if (!bySlot.has(t.slot)) bySlot.set(t.slot, []);
        bySlot.get(t.slot).push(ev);
      }
    });
    // Notes in one column are not perfectly simultaneous: strums roll across the strings.
    for (const group of bySlot.values()) {
      const up = group.some((e) => e.strum === 'up');
      const strum = group.some((e) => e.strum);
      group
        .sort((a, b) => (up ? a.string - b.string : b.string - a.string))
        .forEach((e, rank) => { e.delay = rank * (strum ? 0.014 : 0.004); });
    }
  });
  return events.sort((a, b) => a.beat - b.beat || a.delay - b.delay);
}

function addSection(song, heading) {
  // "Intro 1 · 旋律前奏 · `[B版]`（`0:00–0:22` · Bar 1–8）" or "Intro 1 · 旋律前奏（01–08 小节）" → "Intro 1 · 旋律前奏"
  const name = heading
    .replace(/[（(][^（()）]*(小节|Bar)[^（()）]*[）)]\s*$/, '')
    .replace(/`[^`]*`/g, '')
    .replace(/(\s*·\s*)+$/, '')
    .trim();
  const [short = name, long = ''] = name.split(/\s*·\s*/).filter(Boolean);
  const sec = { index: song.sections.length, name, short, long, hint: '', bars: [] };
  song.sections.push(sec);
  return sec;
}

function parseBlock(lines, section, song) {
  const rows = {};
  for (const line of lines) {
    const p = line.indexOf('|');
    if (p < 0) continue;
    const segs = line.slice(p + 1).split('|');
    if (segs.length && segs[segs.length - 1].trim() === '') segs.pop();
    rows[line.slice(0, p).trim()] = segs;
  }
  const nums = rows['m.'];
  if (!nums || !STRINGS.every((s) => rows[s])) return;
  nums.forEach((numText, k) => {
    const width = rows.e[k]?.length || 48;
    const bar = {
      index: song.bars.length,
      num: parseInt(numText, 10) || song.bars.length + 1,
      section: section.index,
      slots: Math.max(1, Math.round(width / 3)), // each grid slot is 3 characters wide
      chords: tokens(rows.CH?.[k], /\S+(?: \S+)*/g),
      rh: tokens(rows.RH?.[k], /[^-\s]+/g),
      strings: STRINGS.map((s) => tokens(rows[s][k], /[^-\s]+/g)),
    };
    song.bars.push(bar);
    section.bars.push(bar.index);
  });
}

function tokens(seg, re) {
  if (!seg) return [];
  return [...seg.matchAll(re)].map((m) => ({ slot: Math.floor(m.index / 3), text: m[0] }));
}
