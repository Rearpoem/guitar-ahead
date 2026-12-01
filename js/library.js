'use strict';

// Song library: built-in songs listed in songs/songs.json, plus songs imported in this browser (kept in localStorage).
// Every entry is parsed up front so the list can show capo / tempo / bar count, and switching songs is instant.

const IMPORTS_KEY = 'tabstand.imports.v1';

const library = {
  entries: [], // { id, source: 'builtin' | 'import', file, title, artist, song, error }
  builtinNote: '', // why the built-in songs could not be read, shown in the drawer
};

const songPath = (file) => `songs/${file.split('/').map(encodeURIComponent).join('/')}`;
const baseName = (file) => file.replace(/^.*\//, '').replace(/\.(md|markdown|txt)$/i, '');

function makeEntry(base, song) {
  const ok = song && song.bars.length > 0;
  return {
    ...base,
    title: base.title || song?.title || baseName(base.file),
    song: ok ? song : null,
    error: ok ? '' : base.error || '没读到六线谱小节',
  };
}

function entryMeta(entry) {
  const s = entry.song;
  if (!s) return entry.artist || '';
  return [entry.artist, s.capo != null ? `Capo ${s.capo}` : '', `${s.bpm} BPM`, `${s.bars.length} 小节`, s.hasLyrics ? '带歌词' : '']
    .filter(Boolean)
    .join(' · ');
}

/* ------------------------------------------------------------------ loading */

async function fetchText(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function loadBuiltinSongs() {
  let list;
  try {
    list = JSON.parse(await fetchText('songs/songs.json'));
    if (!Array.isArray(list)) throw new Error('songs.json 应该是一个数组');
  } catch (err) {
    library.builtinNote =
      location.protocol === 'file:'
        ? '直接双击打开网页时读不到内置曲目。用本地服务打开（README 里有命令），或者先导入 .md。'
        : `读不到 songs/songs.json（${err.message}）。`;
    return [];
  }
  library.builtinNote = '';
  return Promise.all(
    list.map(async (item) => {
      const info = typeof item === 'string' ? { file: item } : item;
      const base = { id: baseName(info.file), source: 'builtin', file: info.file, title: info.title || '', artist: info.artist || '' };
      try {
        return makeEntry(base, parseSong(await fetchText(songPath(info.file))));
      } catch (err) {
        return makeEntry({ ...base, error: `读取失败（${err.message}）` }, null);
      }
    }),
  );
}

function readImports() {
  try {
    const list = JSON.parse(localStorage.getItem(IMPORTS_KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeImports(list) {
  try {
    localStorage.setItem(IMPORTS_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false; // storage full: the song still works until the page is closed
  }
}

const importEntry = (rec, song = parseSong(rec.md)) =>
  makeEntry({ id: rec.id, source: 'import', file: rec.name, title: '', artist: '' }, song);

async function loadLibrary() {
  const builtin = await loadBuiltinSongs();
  library.entries = [...builtin, ...readImports().map((rec) => importEntry(rec))];
}

// Re-importing a file with the same name replaces the earlier copy.
function importSong(name, md) {
  const song = parseSong(md);
  if (!song.bars.length) {
    return { error: `「${name}」里没找到六线谱小节。需要 \`\`\`text 代码块，块里有 m. 行（小节号）和 e B G D A E 六行。` };
  }
  const list = readImports();
  const old = list.find((r) => r.name === name);
  const rec = { id: old ? old.id : `local-${Date.now().toString(36)}`, name, md, addedAt: Date.now() };
  const saved = writeImports([rec, ...list.filter((r) => r.name !== name)]);
  const entry = importEntry(rec, song);
  const builtin = library.entries.filter((e) => e.source === 'builtin');
  const imports = library.entries.filter((e) => e.source === 'import' && e.id !== rec.id);
  library.entries = [...builtin, entry, ...imports];
  return { entry, saved, replaced: Boolean(old) };
}

function removeImport(id) {
  writeImports(readImports().filter((r) => r.id !== id));
  library.entries = library.entries.filter((e) => e.id !== id);
}

/* ------------------------------------------------------------------ drawer */

let armedDelete = { id: '', timer: 0 };

function renderLibrary() {
  const q = $('library-search').value.trim().toLowerCase();
  const match = (e) => !q || [e.title, e.artist, e.file].some((t) => t && t.toLowerCase().includes(q));
  const playable = library.entries.filter((e) => e.song).length;
  $('library-count').textContent = playable;

  const group = (source, heading, emptyNote) => {
    const all = library.entries.filter((e) => e.source === source);
    const shown = all.filter(match);
    let body;
    if (shown.length) {
      body = `<ul class="lib-items">${shown.map(itemHtml).join('')}</ul>`;
    } else if (q && all.length) {
      body = '';
    } else {
      body = emptyNote ? `<p class="lib-note">${esc(emptyNote)}</p>` : '';
    }
    if (!body) return '';
    return `<section class="lib-group"><h3><span>${heading}</span><span class="mono">${all.length}</span></h3>${body}</section>`;
  };

  let html =
    group('builtin', '内置曲目', library.builtinNote || 'songs/songs.json 里还没有歌。') +
    group('import', '导入的谱子', '还没有导入的谱子。点下面「导入谱子」，或者直接把 .md 文件拖进页面。');
  if (q && !library.entries.some(match)) html = `<p class="lib-note">没有和「${esc(q)}」匹配的歌。</p>`;
  $('library-list').innerHTML = html;
}

function itemHtml(e) {
  const current = e.id === currentId;
  const del =
    e.source === 'import'
      ? `<button type="button" class="lib-del${armedDelete.id === e.id ? ' armed' : ''}" data-del="${esc(e.id)}"
          aria-label="从曲库删除「${esc(e.title)}」">${armedDelete.id === e.id ? '确认删除' : '删除'}</button>`
      : '';
  return `<li class="lib-item">
    <button type="button" class="lib-song" data-id="${esc(e.id)}"${current ? ' aria-current="true"' : ''}${e.song ? '' : ' disabled'}>
      <span class="lib-title">${esc(e.title)}</span>
      <span class="lib-meta mono">${esc(entryMeta(e))}</span>
      ${e.error ? `<span class="lib-error">${esc(e.file)}：${esc(e.error)}</span>` : ''}
      ${current ? '<span class="lib-now">正在看</span>' : ''}
    </button>${del}
  </li>`;
}

function openLibrary() {
  if (play.clock) {
    stopClock();
    renderControls();
    renderPosition();
  }
  $('library-msg').textContent = '';
  renderLibrary();
  $('library').showModal();
  ($('library-list').querySelector('[aria-current]') || $('library-search')).focus();
}

function closeLibrary() {
  $('library').close();
}

async function importFiles(files) {
  const list = [...(files || [])];
  if (!list.length) return;
  const errors = [];
  let first = null;
  let unsaved = 0;
  for (const file of list) {
    const result = importSong(file.name, await file.text());
    if (result.error) {
      errors.push(result.error);
      continue;
    }
    if (!result.saved) unsaved++;
    first = first || result.entry;
  }
  let msg = errors.join(' ');
  if (unsaved) msg += ' 浏览器存储满了，刚导入的谱子只在这次打开时能用，先删掉几首导入的再试。';
  if (first) {
    selectSong(first.id);
    if (!msg) msg = list.length > 1 ? `导入了 ${list.length - errors.length} 首，正在看「${first.title}」。` : `已导入「${first.title}」。`;
  }
  renderLibrary(); // also refreshes the song count on the header button
  if ($('library').open) {
    $('library-msg').textContent = msg.trim();
    if (first && !errors.length && !unsaved) closeLibrary();
  }
  if (msg) notify(msg.trim());
}

function onLibraryClick(e) {
  const del = e.target.closest('[data-del]');
  if (del) {
    const id = del.dataset.del;
    clearTimeout(armedDelete.timer);
    if (armedDelete.id !== id) {
      // First click arms the button; a second click within 3 s deletes.
      armedDelete = { id, timer: setTimeout(() => { armedDelete = { id: '', timer: 0 }; renderLibrary(); }, 3000) };
      renderLibrary();
      $('library-list').querySelector(`[data-del="${CSS.escape(id)}"]`)?.focus();
      return;
    }
    armedDelete = { id: '', timer: 0 };
    const title = library.entries.find((x) => x.id === id)?.title || '';
    removeImport(id);
    if (id === currentId) {
      const next = library.entries.find((x) => x.song);
      if (next) selectSong(next.id);
      else clearSong();
    }
    renderLibrary();
    $('library-msg').textContent = `已从曲库删除「${title}」。原文件不受影响。`;
    $('library-search').focus();
    return;
  }
  const item = e.target.closest('[data-id]');
  if (!item || item.disabled) return;
  if (item.dataset.id !== currentId) selectSong(item.dataset.id);
  closeLibrary();
}

function bindLibraryUI() {
  $('open-library').addEventListener('click', openLibrary);
  $('library').querySelector('[data-close]').addEventListener('click', closeLibrary);
  // A click on the dimmed backdrop lands on the <dialog> itself; the drawer content sits in .sheet-body.
  $('library').addEventListener('click', (e) => { if (e.target === $('library')) closeLibrary(); });
  $('library-list').addEventListener('click', onLibraryClick);
  $('library-search').addEventListener('input', renderLibrary);
  $('import-btn').addEventListener('click', () => $('file-input').click());
  $('file-input').addEventListener('change', async (e) => {
    await importFiles(e.target.files);
    e.target.value = '';
  });
}
