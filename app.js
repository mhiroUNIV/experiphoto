// Lab Pocket（もとの名前は ExperiPhoto。リポジトリ・URL・Dropbox のアプリ名はそのまま）：
// 実験中に撮った写真を、プロジェクトを選んで Dropbox の受け箱へ送る。Mac の Research Hub がその受け箱を読み、実験ノートに貼る。
// もう1つのタブで、今日の順番（タスクシュート式）の ▶・■ を押す（today.js）。
//   Dropbox（App folder）の中：
//     projects.json                     … Research Hub が置く、プロジェクトと最近の実験ノートの一覧
//     受け箱/<プロジェクト>/<撮った時刻> <メモ>.jpg  … この携帯が送る写真
//     受け箱/<プロジェクト>/<写真の名前>.json      … 実験ノートを選んだときだけ添える（どのノート向けか）
import { DROPBOX_APP_KEY } from './config.js';
import { createDropbox, createMockDropbox, OfflineError, AuthError } from './dropbox.js';
import * as queue from './queue.js';
import { exifDate } from './exif.js';
import { review } from './review.js';
import { createToday } from './today.js';

const VERSION = '0.3.0';
const INBOX = '/受け箱';
const UNSORTED = { id: '未分類', name: '未分類', color: '#8a8a85', experiments: [] };
const SHRINK_TO = 2048;

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem(k);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      // 容量がいっぱいなら、一覧の小さな絵を減らして保存し直す
      if (k === 'ep.app.log') {
        try {
          localStorage.setItem(k, JSON.stringify(v.map((e, i) => (i < 10 ? e : { ...e, thumb: null }))));
        } catch {
          // あきらめる（写真の送信には影響しない）
        }
      }
    }
  },
};

// ---- お試し（?demo=1 で入り、?demo=0 で出る） ----
const params = new URLSearchParams(location.search);
if (params.get('demo') === '1') localStorage.setItem('ep.demo', '1');
if (params.get('demo') === '0') localStorage.removeItem('ep.demo');
const REDIRECT_URI = location.origin + location.pathname.replace(/index\.html$/, '');
const dbx = localStorage.getItem('ep.demo') === '1' ? createMockDropbox() : createDropbox({ appKey: DROPBOX_APP_KEY, redirectUri: REDIRECT_URI });

const S = {
  list: store.get('ep.app.projects', null), // projects.json の中身（電波が無くても使えるように覚えておく）
  listMissing: false,
  project: store.get('ep.app.project', null),
  expByProject: store.get('ep.app.exp', {}),
  memo: store.get('ep.app.memo', ''),
  memos: store.get('ep.app.memos', []),
  log: store.get('ep.app.log', []),
  shrink: store.get('ep.app.shrink', false),
  review: store.get('ep.app.review', true), // 撮ったあとに確かめる（切り取り・回転・撮り直し）
  tab: store.get('ep.app.tab', 'photo'), // photo（写真）か today（今日の順番）
  sending: false,
  authLost: null,
  lastListLoad: 0,
};

// ---- 名前 ----
const pad = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
// Obsidian のリンクやファイル名で困る文字を空白にする
export const cleanMemo = (s) =>
  String(s || '')
    .normalize('NFC')
    .replace(/[\\/:*?"<>|#^[\]\n\r\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '')
    .trim()
    .slice(0, 40);
const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic', 'image/heif': '.heif', 'image/gif': '.gif' };
const extOf = (f) => EXT[f.type] || (/\.[a-z0-9]{2,5}$/i.exec(f.name || '')?.[0] || '.jpg').toLowerCase().replace('.jpeg', '.jpg');
const photoName = (d, memo, ext) => `${stamp(d)}${memo ? ` ${memo}` : ''}${ext}`;
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
// 撮った時刻。写真の中の記録（EXIF）を先に見る（Android は、選んだ写真のファイル日時を「選んだ時刻」にして渡すことがある）。
// 記録が無ければファイルの日時、それもおかしな値（0 や未来）なら今
async function takenAt(f) {
  if (/jpe?g/i.test(f.type) || /\.jpe?g$/i.test(f.name || '')) {
    try {
      const d = exifDate(await f.slice(0, 256 * 1024).arrayBuffer());
      if (d) return d;
    } catch {
      // 読めなければファイルの日時へ
    }
  }
  const t = Number(f.lastModified);
  return new Date(t > 946684800000 && t < Date.now() + 86400000 ? t : Date.now());
}

// ---- プロジェクトと実験ノート ----
function projects() {
  const list = (S.list?.projects || []).filter((p) => p && p.id);
  return list.some((p) => p.id === UNSORTED.id) ? list : [...list, UNSORTED];
}
function currentProject() {
  const ps = projects();
  return ps.find((p) => p.id === S.project) || ps[0];
}
function currentExperiment() {
  const p = currentProject();
  const path = S.expByProject[p.id];
  return (p.experiments || []).find((e) => e.path === path) || null;
}

// ---- 画像 ----
async function bitmap(file) {
  return createImageBitmap(file); // 向き（EXIF）は既定で反映される
}
async function drawScaled(file, maxSide, type, quality) {
  const bmp = await bitmap(file);
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return { canvas: c, type, quality };
}
async function makeThumb(file) {
  const { canvas } = await drawScaled(file, 160, 'image/jpeg', 0.7);
  return canvas.toDataURL('image/jpeg', 0.7);
}
async function shrink(file) {
  const { canvas } = await drawScaled(file, SHRINK_TO, 'image/jpeg', 0.9);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('縮小できませんでした'))), 'image/jpeg', 0.9));
}

// ---- 写真を受け取って、キューに入れる ----
// 受け取った写真を、すぐに携帯のメモリーへ読み込んでおく。
// Android の Chrome では、選んだ写真のファイルを時間がたってから読むと読めないことがあり、
// 送信待ち（IndexedDB）に入れるとき「Failed to write blobs」で失敗していた（確かめている間に時間がたつ 2 枚目以降）
async function toMemory(files) {
  const read = await Promise.allSettled(
    files.map(async (f) => new File([await f.arrayBuffer()], f.name, { type: f.type, lastModified: f.lastModified })),
  );
  const bad = read.filter((r) => r.status === 'rejected').length;
  if (bad) toast(`${bad} 枚の写真を読めませんでした。もう一度選んでください`, true);
  return read.filter((r) => r.status === 'fulfilled').map((r) => r.value);
}

// source は camera（撮る）か library（撮ってある写真から選ぶ）
async function onFiles(fileList, source = 'library') {
  const files = await toMemory([...(fileList || [])]);
  if (!files.length) return;
  // 行き先は、受け取ったときに選ばれていたもの（確かめている間に変えても、この写真たちは同じ所へ）
  const to = { p: currentProject(), exp: currentExperiment(), memo: cleanMemo(S.memo) };
  const target = `→ ${to.p.name || to.p.id}${to.exp ? ` ／ ${to.exp.title}` : ''}${to.memo ? ` ／ 「${to.memo}」` : ''}`;
  let check = S.review;
  let sent = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    let edited = null;
    if (check) {
      const r = await review(f, {
        index: i,
        total: files.length,
        source,
        target,
        maxSide: S.shrink ? SHRINK_TO : 0,
        onRetake: () => $('in-camera').click(),
      });
      if (r.action === 'skip') continue;
      if (r.action === 'retake') break;
      if (r.action === 'rest') check = false;
      if (r.error) toast(`${r.error}。元の写真を送ります`, true);
      edited = r.edited;
    }
    // 1 枚入れられなくても、残りの写真は続ける
    try {
      await enqueue(f, edited, to);
    } catch (ex) {
      toast(`${i + 1} 枚目を送信待ちに入れられませんでした（${ex.message || ex}）。もう一度選んでください`, true);
      continue;
    }
    sent++;
    // 1 枚ずつ送り始める（次の写真を確かめている間に送れる）
    saveLog();
    render();
    processQueue();
  }
  if (sent) rememberMemo(to.memo);
}

// 1 枚をキューに入れる。edited は切り取り・回転した写真（無ければ元の写真）
async function enqueue(f, edited, { p, exp, memo }) {
  const at = await takenAt(f); // 名前の時刻は、切り取る前の写真の記録から
  let blob = edited || f;
  let ext = edited ? '.jpg' : extOf(f);
  if (!edited && S.shrink && /^image\/(jpeg|png|webp)$/.test(f.type)) {
    try {
      blob = await shrink(f);
      ext = '.jpg';
    } catch {
      // 縮小できなければ原寸で送る
    }
  }
  const thumb = await makeThumb(blob).catch(() => null);
  const id = newId();
  const job = {
    id,
    addedAt: Date.now(),
    dir: `${INBOX}/${p.id}`,
    name: photoName(at, memo, ext),
    blob,
    uploadedName: null,
    // どの実験ノート向けか。ノートを選んだときだけ、写真の横に置く
    sidecar: exp ? { v: 1, project: p.id, experiment: { title: exp.title, path: exp.path }, memo, takenAt: at.toISOString() } : null,
  };
  await queue.put(job);
  S.log.unshift({ id, name: job.name, project: p.name, color: p.color, memo, experiment: exp?.title || null, at: at.toISOString(), status: 'waiting', thumb });
}

function rememberMemo(memo) {
  if (!memo) return;
  S.memos = [memo, ...S.memos.filter((m) => m !== memo)].slice(0, 8);
  store.set('ep.app.memos', S.memos);
}

// 「送った写真」は直近 LOG_KEEP 枚だけ残す。送信待ち・送信中のものは数えずに全部残す（送る前に一覧から消えないように）
const LOG_KEEP = 30;
function saveLog() {
  let n = 0;
  S.log = S.log.filter((e) => e.status === 'waiting' || e.status === 'sending' || ++n <= LOG_KEEP);
  store.set('ep.app.log', S.log);
}

function setStatus(id, status, extra = {}) {
  const e = S.log.find((x) => x.id === id);
  if (!e) return;
  Object.assign(e, { status, error: null }, extra);
  saveLog();
  renderSent();
}

// ---- 送る（1枚ずつ、古い順に） ----
let retryTimer = null;
async function processQueue() {
  if (!dbx.connected()) return;
  // 送っている間に入った写真は、いまの回が終わってから、もう一回りして送る
  if (S.sending) {
    S.sendAgain = true;
    return;
  }
  S.sending = true;
  S.sendAgain = false;
  clearTimeout(retryTimer);
  renderQueueState();
  let offline = false;
  try {
    for (const job of await queue.all()) {
      setStatus(job.id, 'sending');
      try {
        if (!job.uploadedName) {
          const r = await dbx.upload(`${job.dir}/${job.name}`, job.blob);
          job.uploadedName = r.name || job.name;
          await queue.put(job); // 写真は届いた。添え書きで失敗しても、写真を二重に送らない
        }
        if (job.sidecar) {
          const meta = new Blob([JSON.stringify({ ...job.sidecar, name: job.uploadedName }, null, 2)], { type: 'application/json' });
          await dbx.upload(`${job.dir}/${job.uploadedName}.json`, meta);
        }
        await queue.remove(job.id);
        setStatus(job.id, 'done', { name: job.uploadedName });
      } catch (e) {
        if (e instanceof AuthError) {
          setStatus(job.id, 'waiting', { error: e.message });
          S.authLost = e.message;
          break;
        }
        if (e instanceof OfflineError) {
          setStatus(job.id, 'waiting', { error: e.message });
          offline = true;
          break;
        }
        setStatus(job.id, 'error', { error: e.message });
      }
    }
  } finally {
    S.sending = false;
    render();
  }
  if (offline) retryTimer = setTimeout(processQueue, 30_000);
  else if (S.sendAgain && !S.authLost) processQueue();
}

async function retry(id) {
  setStatus(id, 'waiting');
  processQueue();
}

async function cancel(id) {
  if (!confirm('この写真を送るのをやめますか？（この携帯の中の送信待ちから消します。カメラのアルバムの写真は消えません）')) return;
  await queue.remove(id);
  S.log = S.log.filter((e) => e.id !== id);
  saveLog();
  render();
}

// 開き直したとき：送信中のまま閉じたものは送信待ちへ戻す。キューに無いのに未完了のものは確かめられない
async function reconcile() {
  const ids = new Set((await queue.all()).map((j) => j.id));
  for (const e of S.log) {
    if (ids.has(e.id)) {
      if (e.status === 'sending') e.status = 'waiting';
    } else if (e.status === 'waiting' || e.status === 'sending') {
      e.status = 'error';
      e.error = '送れたか確かめられません。Mac の受け箱を見てください';
    }
  }
  saveLog();
}

// ---- プロジェクトの一覧（Mac の Research Hub が置く） ----
async function loadProjects(manual = false) {
  if (!dbx.connected()) return;
  S.lastListLoad = Date.now();
  try {
    const text = await dbx.download('/projects.json');
    if (text == null) S.listMissing = true;
    else {
      S.list = JSON.parse(text);
      S.listMissing = false;
      store.set('ep.app.projects', S.list);
    }
    render();
    if (manual) toast(S.listMissing ? '一覧はまだありません' : 'プロジェクトの一覧を読み直しました');
  } catch (e) {
    if (e instanceof AuthError) {
      S.authLost = e.message;
      render();
    } else if (manual) toast(e.message, true);
  }
}

// ---- 今日の順番（today.js） ----
const today = createToday({ dbx, store, el: (...a) => el(...a), toast: (...a) => toast(...a), $ });
async function loadToday(manual = false) {
  try {
    await today.load(manual);
  } catch (e) {
    if (e instanceof AuthError) {
      S.authLost = e.message;
      render();
    }
  }
}

// ---- 画面 ----
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k === 'style') Object.assign(n.style, v);
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) n.append(c);
  return n;
}

function render() {
  const connected = dbx.connected() && !S.authLost;
  $('view-connect').hidden = connected;
  $('tabs').hidden = !connected;
  $('view-main').hidden = !connected || S.tab !== 'photo';
  $('view-today').hidden = !connected || S.tab !== 'today';
  $('tab-photo').classList.toggle('on', S.tab === 'photo');
  $('tab-today').classList.toggle('on', S.tab === 'today');
  $('btn-refresh').hidden = !connected;
  $('demo-badge').hidden = !dbx.demo;
  if (!connected) return renderConnect();
  if (S.tab === 'today') return today.render();
  renderProjects();
  renderExperiment();
  renderMemo();
  renderTarget();
  renderSent();
  renderQueueState();
}

function renderConnect() {
  const note = $('connect-note');
  const btn = $('btn-connect');
  btn.disabled = !dbx.configured;
  if (S.authLost) note.textContent = S.authLost;
  else if (!dbx.configured) note.textContent = 'Dropbox の App key がまだ設定されていません（config.js）。お試しは、URL の最後に ?demo=1 を付けて開きます。';
  else note.textContent = '';
}

function renderProjects() {
  const box = $('projects');
  const cur = currentProject();
  box.replaceChildren(
    ...projects().map((p) =>
      el(
        'button',
        {
          class: `chip${p.id === cur.id ? ' on' : ''}`,
          style: p.id === cur.id ? { background: p.color || '#0F6E56', borderColor: p.color || '#0F6E56' } : { borderColor: p.color || '' },
          onclick: () => {
            S.project = p.id;
            store.set('ep.app.project', p.id);
            render();
          },
        },
        p.name || p.id,
      ),
    ),
  );
  const note = $('projects-note');
  note.textContent = S.listMissing
    ? 'プロジェクトと実験ノートの一覧が、まだ Mac から届いていません。Mac で Research Hub を開き直すと届きます（届いたら ↻ を押す）。いまは「未分類」に送れて、Mac で振り分けられます。'
    : !S.list
      ? 'プロジェクトの一覧を読んでいます…'
      : '';
}

function renderExperiment() {
  const sel = $('experiment');
  const p = currentProject();
  const exps = p.experiments || [];
  const cur = currentExperiment();
  const empty = S.listMissing ? '一覧が Mac から届くと選べます' : 'このプロジェクトには最近の実験ノートがありません';
  sel.replaceChildren(
    el('option', { value: '' }, exps.length ? '選ばない（プロジェクトの写真として送る）' : empty),
    ...exps.map((e) => el('option', { value: e.path, selected: cur?.path === e.path }, e.title)),
  );
  sel.value = cur?.path || '';
  sel.disabled = !exps.length;
}

function renderMemo() {
  const input = $('memo');
  if (document.activeElement !== input) input.value = S.memo;
  $('btn-memo-clear').hidden = !S.memo;
  $('memo-recent').replaceChildren(
    ...S.memos.map((m) =>
      el(
        'button',
        {
          class: `chip${cleanMemo(S.memo) === m ? ' on' : ''}`,
          onclick: () => {
            S.memo = cleanMemo(S.memo) === m ? '' : m;
            store.set('ep.app.memo', S.memo);
            render();
          },
        },
        m,
      ),
    ),
  );
}

function renderTarget() {
  const p = currentProject();
  const exp = currentExperiment();
  const memo = cleanMemo(S.memo);
  $('shoot-target').textContent = `→ ${p.name || p.id}${exp ? ` ／ ${exp.title}` : ''}${memo ? ` ／ 「${memo}」` : ''}`;
}

const STATUS = {
  waiting: ['⏳', '送信待ち'],
  sending: ['⇡', '送信中…'],
  done: ['✓', '送りました'],
  error: ['⚠', '送れませんでした'],
};

function renderSent() {
  const ul = $('sent');
  $('sent-empty').hidden = S.log.length > 0;
  ul.replaceChildren(
    ...S.log.map((e) => {
      const d = new Date(e.at);
      const [icon, label] = STATUS[e.status] || STATUS.waiting;
      return el(
        'li',
        { class: `sent-item ${e.status}` },
        e.thumb ? el('img', { src: e.thumb, alt: '' }) : el('div', { class: 'nothumb' }, '📷'),
        el(
          'div',
          { class: 'sent-text' },
          el('div', { class: 'sent-line' }, el('span', { class: 'dot', style: { background: e.color || '#888' } }), `${d.getMonth() + 1}/${d.getDate()} ${hm(d)}　${e.project}${e.memo ? `　${e.memo}` : ''}`),
          e.experiment ? el('div', { class: 'muted small ellipsis' }, `📓 ${e.experiment}`) : null,
          el('div', { class: `status small ${e.status}` }, `${icon} ${label}`, e.error && e.status !== 'done' ? el('span', { class: 'muted' }, `　${e.error}`) : null),
          e.status === 'error' || (e.status === 'waiting' && e.error)
            ? el(
                'div',
                { class: 'sent-actions' },
                el('button', { class: 'small', onclick: () => retry(e.id) }, '送り直す'),
                el('button', { class: 'small', onclick: () => cancel(e.id) }, 'やめる'),
              )
            : null,
        ),
      );
    }),
  );
}

async function renderQueueState() {
  const n = (await queue.all().catch(() => [])).length;
  $('queue-state').textContent = n ? (S.sending ? `送信中（残り ${n} 枚）` : `送信待ち ${n} 枚`) : '';
}

let toastTimer = null;
function toast(msg, isError = false) {
  const t = $('toast');
  t.textContent = msg;
  t.className = `toast${isError ? ' error' : ''}`;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), isError ? 6000 : 2500);
}

// ---- 操作 ----
function wire() {
  $('btn-connect').addEventListener('click', async () => {
    S.authLost = null;
    try {
      await dbx.startLogin();
    } catch (e) {
      toast(e.message, true);
    }
  });
  $('btn-refresh').addEventListener('click', () => {
    if (S.tab === 'today') return loadToday(true), today.flush();
    loadProjects(true);
    processQueue();
  });
  for (const tab of ['photo', 'today']) {
    $(`tab-${tab}`).addEventListener('click', () => {
      S.tab = tab;
      store.set('ep.app.tab', tab);
      render();
      if (tab === 'today') loadToday();
    });
  }
  $('today-sheet').addEventListener('close', () => today.onSheetClosed());
  $('experiment').addEventListener('change', (e) => {
    S.expByProject[currentProject().id] = e.target.value || null;
    store.set('ep.app.exp', S.expByProject);
    renderTarget();
  });
  $('memo').addEventListener('input', (e) => {
    S.memo = e.target.value;
    store.set('ep.app.memo', S.memo);
    $('btn-memo-clear').hidden = !S.memo;
    renderTarget();
  });
  // 打ち終わったら、名前に使えない文字を空白にした形を見せる（送る名前と同じ）
  $('memo').addEventListener('change', (e) => {
    S.memo = cleanMemo(e.target.value);
    store.set('ep.app.memo', S.memo);
    e.target.value = S.memo;
    render();
  });
  $('btn-memo-clear').addEventListener('click', () => {
    S.memo = '';
    store.set('ep.app.memo', '');
    render();
  });
  for (const id of ['in-camera', 'in-library']) {
    $(id).addEventListener('change', async (e) => {
      const files = [...e.target.files]; // 撮り直しで同じ入力欄が使われるので、先に写す
      e.target.value = ''; // 同じ写真をもう一度選んでも動くように
      try {
        await onFiles(files, id === 'in-camera' ? 'camera' : 'library');
      } catch (ex) {
        toast(ex.message || '写真を受け取れませんでした', true);
      }
    });
  }

  const dlg = $('settings');
  $('btn-settings').addEventListener('click', async () => {
    $('opt-shrink').checked = S.shrink;
    $('opt-review').checked = S.review;
    $('version').textContent = `Lab Pocket ${VERSION}${dbx.demo ? '（お試し：Dropbox には送りません。?demo=0 で終わる）' : ''}`;
    $('btn-disconnect').hidden = !dbx.connected();
    $('account').textContent = dbx.connected() ? 'Dropbox：確かめています…' : 'Dropbox：つながっていません';
    dlg.showModal();
    if (dbx.connected()) {
      const name = await dbx.account().catch(() => null);
      $('account').textContent = name ? `Dropbox：${name} でつながっています` : 'Dropbox：つながっています（名前は読めませんでした）';
    }
  });
  $('opt-shrink').addEventListener('change', (e) => {
    S.shrink = e.target.checked;
    store.set('ep.app.shrink', S.shrink);
  });
  $('opt-review').addEventListener('change', (e) => {
    S.review = e.target.checked;
    store.set('ep.app.review', S.review);
  });
  $('btn-disconnect').addEventListener('click', async () => {
    const n = (await queue.all()).length;
    if (!confirm(`Dropbox との接続を外しますか？${n ? `\n送っていない写真 ${n} 枚は、この携帯に残ります（つなぎ直すと送ります）。` : ''}`)) return;
    await dbx.disconnect();
    dlg.close();
    render();
  });
  $('btn-clear-log').addEventListener('click', async () => {
    const pending = new Set((await queue.all()).map((j) => j.id));
    S.log = S.log.filter((e) => pending.has(e.id));
    saveLog();
    render();
  });

  window.addEventListener('online', () => (processQueue(), today.flush()));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    newDay();
    render();
    processQueue();
    today.flush();
    if (S.tab === 'today') loadToday();
    if (Date.now() - S.lastListLoad > 60_000) loadProjects();
  });
}

// 日が変わったらメモを空にする（前の日の「WBサンプル」が今日の写真に付かないように）。プロジェクトと実験ノートは残す
function newDay() {
  const today = new Date().toDateString();
  if (store.get('ep.app.day', null) === today) return;
  store.set('ep.app.day', today);
  S.memo = '';
  store.set('ep.app.memo', '');
}

async function init() {
  newDay();
  wire();
  // Dropbox から戻ってきた（?code=…）
  if (params.has('code') || params.has('error')) {
    try {
      if (await dbx.finishLogin(params)) toast('Dropbox につなぎました');
    } catch (e) {
      toast(e.message, true);
    }
  }
  if ([...params.keys()].length) history.replaceState(null, '', location.pathname);
  await reconcile().catch(() => {});
  render();
  if (dbx.connected()) {
    loadProjects();
    processQueue();
    loadToday();
    today.flush();
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

init();
