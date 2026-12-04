# Guitar Ahead · 看谱台

A guitar tab reader made for playing along. Instead of one long page of tab, it shows the bar you are playing and the next one in large print, with the chords of the next four bars previewed above, so you can see changes coming. For practising on your own, a **全谱** (full score) view lays out the whole song to scroll through.

## Features

- **Chord preview**: the current bar plus the next 4 bars, with where in the bar each chord starts.
- **Current + next bar**: tab with beat grid, right-hand marks, and a small fretboard diagram per chord segment, drawn from the frets actually played (not from a chord dictionary).
- **Play along**: synthesized plucked-string playback of the tab, metronome, count-in, tempo presets, and looping a bar range. Notes light up as they sound.
- **Full score** (**全谱**, top right): the whole song as rows of bars, section by section, with chords, a fingering diagram per chord (the **指型图** button hides them), strum marks and lyrics. Scroll, drag with the mouse, or turn a screen with `←` `→` / pedals; rows are never cut at the top. Section buttons in the sticky bar jump around; clicking a bar number goes back to follow mode at that bar. The bar where follow mode stopped is marked.
- **Lyrics**: lyrics written in the tab file show under each bar, in the preview, under the tab and in the full score; one button hides them.
- **Song library**: built-in songs from `songs/`, plus songs imported in the browser. Search, switch, delete imports. The last song, per-song practice tempo and settings are remembered.
- **Hands-free**: `←` `→` / `PageUp` `PageDown` step bars (works with Bluetooth page-turner pedals), `Space` plays or pauses. In the full score the same keys turn a screen.
- **No build step, no dependencies**: plain HTML, CSS and JavaScript.

## Run locally

From the project folder:

```bash
python3 -m http.server 8790
```

Then open <http://localhost:8790>. Opening `index.html` by double-clicking (a `file://` URL) can't read the built-in songs, though importing still works.

## Add a song

1. Put the `.md` file in `songs/`.
2. List it in `songs/songs.json`:

   ```json
   [
     { "file": "反方向的钟.md", "title": "反方向的钟", "artist": "周杰伦" },
     { "file": "my-new-song.md", "title": "My New Song", "artist": "Someone" }
   ]
   ```

   `title` and `artist` are optional. Without a `title`, the list uses the file's first `#` heading, then the file name.
3. Refresh the page.

Or, without touching files: open **曲库** (top left) → **导入谱子**, or drag `.md` files onto the page. Imported songs are kept in this browser's `localStorage` only; importing a file with the same name again replaces the earlier copy.

## Tab format

Songs are Markdown files with the tab in fenced code blocks. The full spec of what can be imported is in **[docs/tab-format.md](docs/tab-format.md)**; [`songs/练习曲-分解和弦.md`](songs/练习曲-分解和弦.md) is a short template to copy.

Supported, in short:

- **Song info**: `# Title`, `80 BPM` / `♩ = 80`, `夹第 2 品` / `Capo 2`, `拍号：4/4`.
- **Sections**: `### Name · description (01–08 小节)`.
- **Grid layout** (exact timing): named rows, **3 characters per slot** (48 per 4/4 bar in sixteenths). `m.` and `e B G D A E` are required; `CH` (chords, inferred when empty), `RH` (`>` `↓` `↑` `r`) and `LY` (lyrics) are optional.
- **Classic layout** (as on tab sites): six `e|-0---|` string lines, with optional `[Bar 1]` labels, a chord line, a strum line and a `| 1 e & a …` count line, all read by column.
- **Notes**: frets, hammer-ons, pull-offs, slides, harmonics.
- **Lyrics**: an italic line above a tab block, `*first bar / second bar*`, or an `LY` row.

Not supported yet: classic tabs outside a code block, alternate tunings, tempo or meter changes within a song.

## Songs

- `songs/反方向的钟.md`: a personal fingerstyle/strumming arrangement of 周杰伦's 反方向的钟 (Capo 3, 99 bars). Lyrics are not included. The song's copyright belongs to its owners.
- `songs/练习曲-分解和弦.md`: an original 8-bar exercise (C–Am–Fmaj7–G), also the format template.

## Deploy to GitHub Pages

Settings → Pages → Build and deployment → Source: **Deploy from a branch**, branch `main`, folder `/ (root)`. The site then appears at <https://rearpoem.github.io/guitar-ahead/>. Pages sites are public, even when the repository is private.

## Project layout

```
index.html
css/style.css     dark theme, layout
js/parse.js       tab markdown → sections, bars, chords (incl. inference), note events
js/synth.js       plucked-string tones (Karplus–Strong), cached per pitch
js/library.js     song list: songs/songs.json + imported songs, library drawer
js/app.js         screen rendering (follow mode and full score), playback clock, controls
songs/            built-in songs and songs.json
docs/tab-format.md  the tab file format
```

Browser storage keys: `tabstand.v2` (sound / metronome / count-in / lyrics / diagrams / follow or full-score view), `tabstand.lastSong`, `tabstand.tempo.v1` (practice tempo per song), `tabstand.imports.v1` (imported songs).
