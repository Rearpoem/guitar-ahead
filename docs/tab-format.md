# Tab file format

Guitar Ahead reads Markdown files with the tab in fenced code blocks. Two tab layouts are understood, and can be mixed in one file:

- **Grid layout**: named rows (`m.`, `CH`, `RH`, `e B G D A E`) and a fixed 3-character beat grid. Exact timing, chords and strum marks per slot. Used by the built-in songs.
- **Classic layout**: the plain ASCII tab common on tab sites (`e|-0---|`), with optional bar labels, chord line and count line.

Lyrics can be added to either. The same rules apply to built-in songs (`songs/` + `songs/songs.json`) and to files imported in the browser (`.md`, `.markdown` or `.txt`, UTF-8).

Full examples: [`songs/练习曲-分解和弦.md`](../songs/练习曲-分解和弦.md) (8 bars with lyrics, a good template) and [`songs/反方向的钟.md`](../songs/反方向的钟.md) (99 bars, every grid feature).

## Minimal example

````markdown
# My Song

- Tempo ♩ = 80 BPM, 拍号：4/4, 夹第 2 品

### Verse · first verse (01–02 小节)

*First bar's lyric / second bar's lyric*

```text
m.  |01                                              |02                                              |
CH  |C                       G                       |Am                      Fmaj7                   |
Beat|1  e  &  a  2  e  &  a  3  e  &  a  4  e  &  a  |1  e  &  a  2  e  &  a  3  e  &  a  4  e  &  a  |
RH  |>-----------↓-----↑-----------↑-----↓-----↑-----|>-----------↓-----↑-----------↑-----↓-----↑-----|
e   |0-----------0-----0-----------3-----3-----3-----|0-----------0-----0-----------0-----0-----0-----|
B   |1-----------1-----1-----------0-----0-----0-----|1-----------1-----1-----------1-----1-----1-----|
G   |0-----------0-----0-----------0-----0-----0-----|2-----------2-----2-----------2-----2-----2-----|
D   |2-----------2-----------------------0-----------|2-----------2-----------------------3-----------|
A   |3-----------3-----------------------2-----------|0-----------0-----------------------------------|
E   |------------------------------------3-----------|------------------------------------------------|
```
````

## Song info

Written anywhere in the file, usually in a list under the title. When something is written more than once, the first one in the file wins.

| Item | How to write it | Default |
| --- | --- | --- |
| Title | the first `# ` heading | file name |
| Tempo | `80 BPM`, `BPM 80`, `BPM ≈ 80` or `♩ = 80` (two or three digits) | 90 |
| Capo | `夹第 2 品`, `夹 2 品` or `Capo 2` | no capo |
| Time signature | a line containing `拍号` followed by `3/4`, `4/4`, … | 4/4 |
| Tuning | — | standard `E A D G B e` only |

## Sections

- `### Name · description` starts a section. `Name` is used on the section buttons and the preview tag; `Name · description` is shown above the tab.
- A trailing range in brackets that mentions `小节` or `Bar` is dropped from the name, e.g. `（01–08 小节）` or `（0:00–0:22 · Bar 1–8）`. Text in backticks is dropped too.
- `#` and `##` headings end the current section. Tab blocks that come before any `###` go into a section called `全曲`.
- Sections without bars are skipped.

## Grid layout

### Rows

Each line in the code block is one row:

```text
ROW |bar|bar|bar|
```

- The row name is everything before the first `|`, trimmed. Names are case-sensitive: `e` is the high string, `E` the low one.
- Every row in a block lists the same bars in the same order. A block can hold as many bars as you like.
- A block with an `m.` row but without all six strings is skipped. Lines without `|` are ignored.

| Row | Required | Content |
| --- | --- | --- |
| `m.` | yes | bar number at the start of each cell; anything after it is ignored (`01 [B版]` → bar 1). Without a number, bars count on from the previous one. |
| `CH` | no | chord names, see [Chords](#chords-ch-row) |
| `RH` | no | right-hand marks, see [Right hand](#right-hand-rh-row) |
| `LY` | no | lyrics, one cell per bar; see [Lyrics](#lyrics) |
| `e` `B` `G` `D` `A` `E` | yes | notes, high e first |
| anything else, e.g. `Beat` | no | ignored; handy as a counting guide |

### The grid

- **Every 3 characters is one slot.** Slots per bar = cell width ÷ 3.
  - 4/4 in sixteenths: 16 slots = 48 characters per bar.
  - 3/4 in sixteenths: 12 slots = 36 characters.
  - 4/4 in eighth-note triplets: 12 slots, 3 per beat.
- A token belongs to the slot its first character falls in, so keep each token starting inside its own 3-character slot.
- Tokens are separated by `-` or spaces, so a token can't contain `-`.
- Bars in one song may have different widths; each bar is timed by its own width.

### Note tokens

| Token | Meaning | Playback |
| --- | --- | --- |
| `3`, `12` | fret number | plucked note |
| `h5` | hammer-on to 5 | note without pick attack, softer |
| `p0` | pull-off to 0 | same as hammer-on |
| `/7` | slide into 7 | same as hammer-on |
| `5/7` | slide from 5 to 7 | plays 7, same as hammer-on |
| `12*` | natural harmonic at 12 | bell-like harmonic tone |
| `~`, `x`, anything not ending in a number | sustain, dead note, other marks | drawn, not played |

- A token is played only if it **ends** with the fret number (optionally followed by `*`). `5~` is silent; write `5` and put `~` in a later slot.
- Frets are written relative to the capo, as you read them on the neck. Playback adds the capo.
- A new note on a string stops the previous one on that string.

### Chords (`CH` row)

- Write the chord name starting in the slot where the chord starts. A name may contain single spaces (`B7 fill`, `B/D# (D/F#)`); put at least two spaces between two chords. Words after the first space are shown smaller.
- If a bar has no chord at its very start, the previous chord is shown as still ringing (`延续`).
- Bars with an empty or missing `CH` cell get chords inferred from the notes, one per half bar at most. They are shown in italics. Names are in shape terms (relative to the capo), like hand-written ones.
- The small fretboard diagrams are drawn from the frets actually played in each chord's stretch of the bar, not from the chord name. So any name works.

### Right hand (`RH` row)

| Mark | Meaning |
| --- | --- |
| `>` | accent: louder, highlighted note |
| `↓` | downstroke: the column rolls from low string to high |
| `↑` | upstroke: the column rolls from high string to low |
| `r` | stop all ringing strings (rest / palm mute) |

Other characters are shown but don't change playback. Marks combine, e.g. `>↓`.

## Classic layout

The same two bars written the way tab sites usually do:

```text
   [Bar 1]                           [Bar 2]
   C               G                 Am              Fmaj7
 | >       ↓   ↑       ↑   ↓   ↑   | >       ↓   ↑       ↑   ↓   ↑   |
e|-0-------0---0-------3---3---3---|-0-------0---0-------0---0---0---|
B|-1-------1---1-------0---0---0---|-1-------1---1-------1---1---1---|
G|-0-------0---0-------0---0---0---|-2-------2---2-------2---2---2---|
D|-2-------2---------------0-------|-2-------2---------------3-------|
A|-3-------3---------------2-------|-0-------0-----------------------|
E|-------------------------3-------|---------------------------------|
 | 1 e & a 2 e & a 3 e & a 4 e & a | 1 e & a 2 e & a 3 e & a 4 e & a |
```

A block is read as classic layout when it has no `m.` row. Inside it:

- **Six string lines in a row** (`e|`, `B|`, `G|`, `D|`, `A|`, `E|`, any letters, top line = high e) make one system. The `|` in the top line mark the bars. Several systems can be stacked in one block; lines between them belong to the system below.
- **Count line** (optional), a line starting with `|` that holds only counts like `1 e & a 2 …` or `1 + 2 +`: each count is one slot, at that column. Without it, each bar is split evenly into 16 slots (4 per beat).
- **Strum line** (optional), any other line starting with `|`: `>`, `↓`, `↑`, `r` placed by column, same meaning as the `RH` row.
- **Chord line** (optional), a line above the strings where at least half the words look like chord names (start with `A`–`G`): each chord is placed by column. Words in brackets after a chord stay with it, e.g. `B/D# (D/F#)`.
- **Bar labels** (optional), a line with `[Bar 12]`, `[12]` or `Bar 12`: sets the bar numbers by column. Without labels, bars count on from the previous one.
- Notes: frets, `5h7` / `7p5` (hammer-on, pull-off), `5/7` / `7\5` (slides), `<12>` (harmonic), `7b9` (bend; only the 7 is played), `x` and other marks are drawn but not played.
- Everything else inside the block is ignored.

Timing is only as exact as the columns: a note is placed on the nearest count. Line the notes up under the count line and it plays as written.

## Lyrics

Two ways, for either layout:

1. **An italic line right above a tab block** (the usual way). ` / ` separates bars:

   ```markdown
   *first bar's words / second bar's words*
   ```

   - With as many parts as the block has bars, each bar gets one part.
   - With fewer parts, a part carries on over the following bars until the next part starts; those bars show the line dimmed. With more parts than bars, the extra parts are joined onto the bars.
   - Several italic lines above one block are read together.
   - Text in full-width brackets `（…）` is an arrangement note, not lyrics, and is removed. A line that is only a note, like `*（Bar 12 上行加花）*`, adds no lyrics.
   - Lyrics wait for the next tab block in the same section; a `#`, `##` or `###` heading drops lyrics that have no block yet.
2. **An `LY` row** in a grid-layout block, one cell per bar. It wins over an italic line for the same bar.

Lyrics appear under each bar in the chord preview, under the tab in the current and next bar, and under each bar of the full score (where a carried-on line is drawn as a short extender line). The **歌词** button switches them off; it only shows up for songs that have lyrics.

## Ignored

Prose, lists, tables, blockquotes, `##` chapters and code blocks without tab don't affect the reader.

## Not supported yet

- Classic tabs outside a code block (plain text without the ` ``` ` fence).
- Alternate tunings, 7-string guitar, bass.
- Tempo or time-signature changes within a song.
