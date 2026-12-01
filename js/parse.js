'use strict';

// Parses a Markdown tab file into bars, sections, inferred chords and note events.
// Shared globals: STRINGS, OPEN_PITCH, parseSong, parseFret, clamp.

const STRINGS = ['e', 'B', 'G', 'D', 'A', 'E']; // high to low, same order as the rows in the file
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/* ------------------------------------------------------------------ parsing */

// The match that comes first in the text, among several ways of writing the same thing.
function firstMatch(text, patterns) {
  return patterns.map((re) => text.match(re)).filter(Boolean).sort((a, b) => a.index - b.index)[0] || null;
}

function parseSong(md) {
  const lines = md.split(/\r?\n/);
  const h1 = lines.find((l) => /^#\s+/.test(l));
  const capo = firstMatch(md, [/夹第?\s*(\d+)\s*品/, /capo\D{0,4}?(\d+)/i]);
  const tempo = firstMatch(md, [/(\d{2,3})\s*BPM/i, /BPM\s*[:：=≈约]*\s*\**\s*(\d{2,3})/i, /♩\s*=\s*\**\s*(\d{2,3})/]);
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
  let lyrics = []; // lyric parts read since the last tab block; they belong to the next one
  for (const line of lines) {
    if (/^```/.test(line.trim())) {
      if (inCode) {
        const added = parseBlock(block, section, song);
        if (added.length) {
          attachLyrics(song, added, lyrics);
          lyrics = [];
        }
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
      lyrics = [];
      continue;
    }
    if (/^#{1,2}\s/.test(line)) {
      section = null;
      lyrics = [];
      continue;
    }
    const lyric = lyricParts(line);
    if (lyric) lyrics.push(...lyric);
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
  song.hasLyrics = song.bars.some((b) => b.lyric);
  song.events = buildNoteEvents(song);
  return song;
}

/* ------------------------------------------------------------------ lyrics */

// An italic line outside the tab, "*first bar / second bar*", holds lyrics for the next tab block.
// Text in full-width brackets （…） is an arrangement note, not lyrics: "*（Bar 12 加花）*" has no lyrics at all.
function lyricParts(line) {
  const m = line.match(/^\s*\*(?!\*)(.+)\*\s*$/);
  if (!m) return null;
  const text = m[1].replace(/（[^（）]*）/g, '').trim();
  const parts = text.split(/\s+\/\s+|\s*／\s*/).map((p) => p.trim()).filter(Boolean);
  return parts.length ? parts : null;
}

// Spread lyric parts over a block's bars. With as many parts as bars it is one each; a part that has
// fewer bars than it needs carries over ("cont") into the following bars until the next part starts.
function attachLyrics(song, barIndexes, parts) {
  const bars = barIndexes.map((i) => song.bars[i]).filter((b) => !b.lyric); // an LY row wins
  const n = bars.length;
  const p = parts.length;
  if (!n || !p) return;
  bars.forEach((bar, k) => {
    if (p >= n) {
      bar.lyric = { text: parts.slice(Math.floor((k * p) / n), Math.floor(((k + 1) * p) / n)).join(' / '), cont: false };
    } else {
      let j = p - 1;
      while (Math.floor((j * n) / p) > k) j--;
      bar.lyric = { text: parts[j], cont: Math.floor((j * n) / p) !== k };
    }
  });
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
  const sec = { index: song.sections.length, name, short, long, bars: [] };
  song.sections.push(sec);
  return sec;
}

// One tab block → bars. Returns the indexes of the bars it added.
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
  if (!nums) return parseClassicBlock(lines, section, song);
  if (!STRINGS.every((s) => rows[s])) return [];
  return nums.map((numText, k) => {
    const width = rows.e[k]?.length || 48;
    const lyric = rows.LY?.[k]?.trim();
    const bar = {
      index: song.bars.length,
      num: parseInt(numText, 10) || song.bars.length + 1,
      section: section.index,
      slots: Math.max(1, Math.round(width / 3)), // each grid slot is 3 characters wide
      chords: tokens(rows.CH?.[k], /\S+(?: \S+)*/g),
      rh: tokens(rows.RH?.[k], /[^-\s]+/g),
      strings: STRINGS.map((s) => tokens(rows[s][k], /[^-\s]+/g)),
      lyric: lyric ? { text: lyric, cont: false } : null,
    };
    song.bars.push(bar);
    section.bars.push(bar.index);
    return bar.index;
  });
}

/* ------------------------------------------------------------------ classic tab-site layout
     [Bar 1]                 [Bar 2]           optional bar labels
     Cadd9       Dadd11      Em9               optional chord line, read by column
   | >           >         | >          |      optional strum / accent line
  e|-0-------------------|-------------|      six string lines, any spacing
   | 1 e & a 2 e & a 3 e & a 4 e & a |        optional count line: sets the beat grid
   Several systems can be stacked in one code block. Everything is read by column against the
   pipes of the first string line. */

const CLASSIC_STRING = /^\s*[eBGDAE]\s*\|/;

function parseClassicBlock(lines, section, song) {
  const added = [];
  let from = 0;
  for (let i = 0; i + 6 <= lines.length; i++) {
    if (!lines.slice(i, i + 6).every((l) => CLASSIC_STRING.test(l))) continue;
    let end = i + 6;
    while (end < lines.length && /^\s*\|/.test(lines[end])) end++; // count / strum lines right under the strings
    const system = { above: lines.slice(from, i), strings: lines.slice(i, i + 6), below: lines.slice(i + 6, end) };
    added.push(...parseClassicSystem(system, section, song));
    from = end;
    i = end - 1;
  }
  return added;
}

const isCountLine = (line) => {
  const toks = line.split(/[\s|]+/).filter(Boolean);
  return toks.length >= 2 && toks.includes('1') && toks.every((t) => /^(\d+|e|&|a|\+|and|ta|ti|·|\.)$/i.test(t));
};

const isChordLine = (line) => {
  const toks = line.trim().split(/\s+/).filter(Boolean);
  const chordish = toks.filter((t) => /^\(?[A-G][#b♯♭]?\S*$/.test(t) || /^N\.?C\.?$/i.test(t));
  return toks.length > 0 && chordish.length / toks.length >= 0.5;
};

// Tokens of a line with their absolute column.
const columnTokens = (line, re) => [...line.matchAll(re)].map((m) => ({ col: m.index, text: m[0] }));

// "5h7" is two notes; "<12>" is a harmonic; the number after b / r is a bend target, not a new note.
function classicNotes(tok) {
  if (/^<\d+>$/.test(tok)) return [{ at: 1, text: `${tok.slice(1, -1)}*` }];
  const notes = [];
  for (const m of tok.matchAll(/([^\d]*)(\d+)(\*?)/g)) {
    const [, pre, fret, star] = m;
    if (/[br]/i.test(pre)) continue;
    const mark = /[hp]/i.test(pre) ? pre.match(/[hp]/i)[0].toLowerCase() : /[/\\s]/.test(pre) ? '/' : '';
    notes.push({ at: m.index + pre.length, text: mark + fret + star });
  }
  return notes.length ? notes : [{ at: 0, text: tok }]; // x, ~ and other marks stay visible
}

function parseClassicSystem({ above, strings, below }, section, song) {
  const ref = strings[0];
  const pipes = [...ref.matchAll(/\|/g)].map((m) => m.index);
  const cells = [];
  for (let k = 0; k + 1 < pipes.length; k++) cells.push({ start: pipes[k] + 1, end: pipes[k + 1] });
  const last = pipes[pipes.length - 1];
  if (/\d/.test(ref.slice(last + 1))) cells.push({ start: last + 1, end: ref.length }); // last bar without a closing pipe
  if (!cells.length) return [];
  // Which bar a column falls in; columns left of the first bar count as its start when `clampLeft`.
  const cellOf = (col, clampLeft) => {
    if (col < cells[0].start) return clampLeft ? 0 : -1;
    const k = cells.findIndex((c) => col < c.end);
    return k < 0 ? cells.length - 1 : k;
  };

  const pipeLines = [...above, ...below].filter((l) => /^\s*\|/.test(l));
  const countLine = pipeLines.find(isCountLine);
  const textLines = above.filter((l) => l.trim() && !/^\s*\|/.test(l));
  const labelRe = /\[\s*(?:bar|小节|m\.?)?\s*(\d+)\s*\]|\bbar\s*(\d+)/gi;
  const labelLine = textLines.find((l) => l.search(labelRe) >= 0); // search() ignores the /g state
  const chordLine = textLines.filter((l) => l !== labelLine && isChordLine(l)).pop();

  // The beat grid of each bar: the columns of the count line, or 4 slots per beat spread evenly.
  for (const cell of cells) {
    const cols = countLine ? columnTokens(countLine, /[^\s|]+/g).filter((t) => t.col >= cell.start && t.col < cell.end).map((t) => t.col) : [];
    cell.cols = cols.length >= 2 ? cols : null;
    cell.slots = cell.cols ? cell.cols.length : song.beatsPerBar * 4;
  }
  const slotOf = (cell, col) => {
    if (!cell.cols) return clamp(Math.floor(((col - cell.start) * cell.slots) / (cell.end - cell.start)), 0, cell.slots - 1);
    let best = 0;
    cell.cols.forEach((c, j) => { if (Math.abs(c - col) < Math.abs(cell.cols[best] - col)) best = j; });
    return best;
  };
  const place = (into, col, text, clampLeft = false) => {
    const k = cellOf(col, clampLeft);
    if (k >= 0) into[k].push({ slot: slotOf(cells[k], Math.max(col, cells[k].start)), text });
  };
  const perBar = () => cells.map(() => []);

  const chords = perBar();
  if (chordLine) columnTokens(chordLine, /\S+(?: \S+)*/g).forEach((t) => place(chords, t.col, t.text, true));
  const rh = perBar();
  pipeLines.filter((l) => l !== countLine).forEach((l) => columnTokens(l, /[^\s|-]+/g).forEach((t) => place(rh, t.col, t.text)));
  const strs = strings.map((line) => {
    const notes = perBar();
    columnTokens(line, /[^-\s|]+/g).forEach((t) => {
      if (t.col < cells[0].start) return; // the string name
      classicNotes(t.text).forEach((n) => place(notes, t.col + n.at, n.text));
    });
    return notes;
  });

  const nums = [];
  if (labelLine) for (const m of labelLine.matchAll(labelRe)) nums[cellOf(m.index, true)] ??= Number(m[1] || m[2]);
  return cells.map((cell, k) => {
    const prev = song.bars[song.bars.length - 1];
    const bar = {
      index: song.bars.length,
      num: nums[k] || (prev ? prev.num + 1 : 1),
      section: section.index,
      slots: cell.slots,
      chords: chords[k].sort((a, b) => a.slot - b.slot),
      rh: rh[k].sort((a, b) => a.slot - b.slot),
      strings: strs.map((notes) => notes[k].sort((a, b) => a.slot - b.slot)),
      lyric: null,
    };
    song.bars.push(bar);
    section.bars.push(bar.index);
    return bar.index;
  });
}

function tokens(seg, re) {
  if (!seg) return [];
  return [...seg.matchAll(re)].map((m) => ({ slot: Math.floor(m.index / 3), text: m[0] }));
}
