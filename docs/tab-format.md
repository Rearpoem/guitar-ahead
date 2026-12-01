# Tab file format

Guitar Ahead reads one Markdown tab layout. The same layout works for built-in songs (`songs/` + `songs/songs.json`) and for files imported in the browser (`.md`, `.markdown` or `.txt`, UTF-8).

Full examples: [`songs/练习曲-分解和弦.md`](../songs/练习曲-分解和弦.md) (8 bars, a good template) and [`songs/反方向的钟.md`](../songs/反方向的钟.md) (99 bars, every feature).

## Minimal example

````markdown
# My Song

- Tempo ♩ = 80 BPM, 拍号：4/4, 夹第 2 品

### Verse · first verse (01–02 小节)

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

Written anywhere in the file, usually in a list under the title.

| Item | How to write it | Default |
| --- | --- | --- |
| Title | the first `# ` heading | file name |
| Tempo | `80 BPM` (two or three digits; the first one in the file wins) | 90 |
| Capo | `夹第 2 品` or `Capo 2` (first one wins) | no capo |
| Time signature | a line containing `拍号` followed by `3/4`, `4/4`, … | 4/4 |
| Tuning | — | standard `E A D G B e` only |

## Sections

- `### Name · description` starts a section. `Name` is used on the section buttons and the preview tag; `Name · description` is shown above the tab.
- A trailing range in brackets that mentions `小节` or `Bar` is dropped from the name, e.g. `（01–08 小节）` or `（0:00–0:22 · Bar 1–8）`. Text in backticks is dropped too.
- `#` and `##` headings end the current section. Tab blocks that come before any `###` go into a section called `全曲`.
- Sections without bars are skipped.

## Tab blocks

Tab lives in fenced code blocks (` ```text ` or plain ` ``` `). Each line is one row:

```text
ROW |bar|bar|bar|
```

- The row name is everything before the first `|`, trimmed. Names are case-sensitive: `e` is the high string, `E` the low one.
- Every row in a block lists the same bars in the same order. A block can hold as many bars as you like.
- A block missing `m.` or any of the six strings is skipped. Lines without `|` are ignored.

| Row | Required | Content |
| --- | --- | --- |
| `m.` | yes | bar number at the start of each cell; anything after it is ignored (`01 [B版]` → bar 1). Without a number, bars count on from the previous one. |
| `CH` | no | chord names, see [Chords](#chords-ch-row) |
| `RH` | no | right-hand marks, see [Right hand](#right-hand-rh-row) |
| `e` `B` `G` `D` `A` `E` | yes | notes, high e first |
| anything else, e.g. `Beat` | no | ignored; handy as a counting guide |

## The grid

- **Every 3 characters is one slot.** Slots per bar = cell width ÷ 3.
  - 4/4 in sixteenths: 16 slots = 48 characters per bar.
  - 3/4 in sixteenths: 12 slots = 36 characters.
  - 4/4 in eighth-note triplets: 12 slots, 3 per beat.
- A token belongs to the slot its first character falls in, so keep each token starting inside its own 3-character slot.
- Tokens are separated by `-` or spaces, so a token can't contain `-`.
- Bars in one song may have different widths; each bar is timed by its own width.

## Note tokens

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

## Chords (`CH` row)

- Write the chord name starting in the slot where the chord starts. A name may contain single spaces (`B7 fill`); put at least two spaces between two chords.
- If a bar has no chord at its very start, the previous chord is shown as still ringing (`延续`).
- Bars with an empty or missing `CH` cell get chords inferred from the notes, one per half bar at most. They are shown in italics. Names are in shape terms (relative to the capo), like hand-written ones.
- The small fretboard diagrams are drawn from the frets actually played in each chord's stretch of the bar, not from the chord name. So any name works, including `Em/D#` or `B7 fill`.

## Right hand (`RH` row)

| Mark | Meaning |
| --- | --- |
| `>` | accent: louder, highlighted note |
| `↓` | downstroke: the column rolls from low string to high |
| `↑` | upstroke: the column rolls from high string to low |
| `r` | stop all ringing strings (rest / palm mute) |

Other characters are shown but don't change playback. Marks combine, e.g. `>↓`.

## Ignored

Prose, lists, tables, blockquotes, `##` chapters, lyrics and any code block without the required rows don't affect the reader. Lyrics are never shown.

## Not supported yet

- The common "classic" ASCII layout used by many tab sites: bar labels like `[Bar 1]`, chord names on an unlabeled line, string lines like `e|-0---|` with **2** characters per slot. Convert it to this layout first (3 characters per slot, an `m.` row and a `CH` row).
- Alternate tunings, 7-string guitar, bass.
- Tempo or time-signature changes within a song.
