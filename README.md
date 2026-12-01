# Guitar Ahead · 看谱台

A guitar tab reader made for playing along. Instead of one long page of tab, it shows the bar you are playing and the next one in large print, with the chords of the next four bars previewed above, so you can see changes coming.

## Features

- **Chord preview**: the current bar plus the next 4 bars, with where in the bar each chord starts.
- **Current + next bar**: tab with beat grid, right-hand marks, and a small fretboard diagram per chord segment, drawn from the frets actually played (not from a chord dictionary).
- **Play along**: synthesized plucked-string playback of the tab, metronome, count-in, tempo presets, and looping a bar range. Notes light up as they sound.
- **Song library**: built-in songs from `songs/`, plus songs imported in the browser. Search, switch, delete imports. The last song, per-song practice tempo and settings are remembered.
- **Hands-free**: `←` `→` / `PageUp` `PageDown` step bars (works with Bluetooth page-turner pedals), `Space` plays or pauses.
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

Songs are Markdown files with the tab in fenced code blocks, one row per line and **3 characters per beat-grid slot** (48 characters per 4/4 bar in sixteenths). The full spec of what can be imported is in **[docs/tab-format.md](docs/tab-format.md)**; [`songs/练习曲-分解和弦.md`](songs/练习曲-分解和弦.md) is a short template to copy.

Supported, in short:

- Song info: `# Title`, `80 BPM`, `夹第 2 品` / `Capo 2`, `拍号：4/4`.
- Sections: `### Name · description (01–08 小节)`.
- Rows: `m.` (bar numbers) and `e B G D A E` are required; `CH` (chords, inferred when empty) and `RH` (`>` `↓` `↑` `r`) are optional; other rows such as `Beat` are ignored.
- Notes: frets, `h5` hammer-on, `p0` pull-off, `/7` and `5/7` slides, `12*` harmonics.

Not supported yet: the "classic" tab-site layout (`e|-0---|`, 2 characters per slot, `[Bar 1]` labels), alternate tunings, tempo or meter changes within a song.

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
js/app.js         screen rendering, playback clock, controls
songs/            built-in songs and songs.json
docs/tab-format.md  the tab file format
```

Browser storage keys: `tabstand.v2` (sound / metronome / count-in), `tabstand.lastSong`, `tabstand.tempo.v1` (practice tempo per song), `tabstand.imports.v1` (imported songs).
