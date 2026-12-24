// 今日の順番（タスクシュート式）を携帯から回す。Mac の Research Hub が今日の行の一覧を置き、携帯は ▶・■ を押した記録を置く。
//   Dropbox（App folder）の中：
//     今日の順番.json        … Research Hub が置く。{ date, rows: [{ i, raw, title, est, start, end, status, linked, rest }], results, updatedAt }
//     押した記録/<名前>.json  … この携帯が置く。1回押すごとに1つ。{ v, id, date, i, raw, title, action, mode?, at, start?, end?, tappedAt }
//       action：start（▶）・stop（■）・edit（時刻を直す）・interrupt（⚡ 割り込み・☕ 休憩。kind・title・est。i・raw は無し）
//       reflect（一日の振り返り。text。Mac が md の「## 振り返り」に「時刻 📱 文」で足す）・memo（行のメモ。memo、空で消す）
//       ⏸ 一時停止は stop の mode: resume（続きの行をすぐ下に）。動いている行があるときの ▶ は、一時停止なら start に pause: true（続きは始めた行の下）
//       fixed（🕘 時刻を固定した行、会議など）は Mac で決める。携帯は札を出し、時刻の5分前から知らせ、▶ は聞かずに pause: true
//       続きの行の名前には ②③… が付く（Mac の dayplan.mjs の nextTitle と同じ）
//       undo（■ の取り消し。end は取り消す行の終えた時刻。済んだ行の ✓ を押す。Mac が途中に戻し、元のタスクも戻す）
//       task（＋ タスク。text・projectId・scheduled・due・taskId（🆔 を携帯で決める。2台の Mac で読んでも1つにするため）・today・est。i・raw は無し）
//       プロジェクトの一覧は 今日の順番.json の projects（{ id, name, pillar, color }）
// 記録には携帯で押した時刻を入れるので、Mac に届くのが遅れても（電波が無い、Mac が閉じている）時刻はずれない。
// Mac が読んで md に書くまでは、押したものをこの携帯の中で一覧に重ねて見せる。
import { OfflineError, AuthError } from './dropbox.js';

const PLAN = '/今日の順番.json';
const TAPS = '/押した記録';
const pad = (n) => String(n).padStart(2, '0');
const hm = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toMin = (t) => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : null);
const spent = (a, b) => (a == null || b == null ? null : (b - a + 1440) % 1440);
const nowMin = () => toMin(hm());
// null や false は出さない（el() の子と同じ扱い）
const fill = (node, ...kids) => node.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
// タスクの 🆔（Research Hub と同じ [a-z0-9]{6}）
const newTaskId = () => {
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const buf = new Uint8Array(6);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => abc[b % abc.length]).join('');
};
const stamp = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

// 続きの行の名前：「論文の修正」→「論文の修正 ②」→「③」（Research Hub の dayplan.mjs と同じ）
const CIRCLED = [...'①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳㉑㉒㉓㉔㉕㉖㉗㉘㉙㉚㉛㉜㉝㉞㉟'];
const SUFFIX_RE = /\s+([①-⑳㉑-㉟])$/u;
export const baseTitle = (t) => String(t || '').replace(SUFFIX_RE, '').trim();
export function nextTitle(t) {
  const m = SUFFIX_RE.exec(String(t || '').trim());
  const n = Math.min(CIRCLED.length, m ? CIRCLED.indexOf(m[1]) + 2 : 2);
  return `${baseTitle(t) || t} ${CIRCLED[n - 1]}`;
}
const cont = (o, used) => ({ ...o, raw: null, title: nextTitle(o.title), est: o.est ? Math.max(5, o.est - (used || 0)) : null, start: null, end: null, memo: null, fixed: null, status: 'todo', waiting: true });

// 記録が指す行を探す（Research Hub の server/daypocket.mjs と同じ決まり）
export function findRow(rows, ev) {
  if (ev.raw && rows[ev.i] && rows[ev.i].raw === ev.raw) return rows[ev.i];
  if (ev.raw) {
    const same = rows.filter((r) => r.raw === ev.raw);
    if (same.length === 1) return same[0];
  }
  const fits = (r) => (ev.action === 'start' ? r.status === 'todo' || (r.status !== 'later' && r.start === ev.at) : ev.action === 'stop' ? r.status === 'doing' || (r.status === 'done' && r.end === ev.at) : true);
  let cands = rows.filter((r) => r.title === ev.title && fits(r));
  if (!cands.length) cands = rows.filter((r) => baseTitle(r.title) === baseTitle(ev.title) && fits(r));
  if (!cands.length) return null;
  return cands.sort((a, b) => Math.abs(a.i - ev.i) - Math.abs(b.i - ev.i))[0];
}

// Mac の一覧に、まだ届いていない押した記録を重ねる
export const BREAK_EST = 15;
export function overlay(rows, pending) {
  let list = rows.map((r) => ({ ...r, waiting: false }));
  const renumber = () => list.forEach((r, k) => (r.i = k));
  renumber();
  for (const ev of pending) {
    if (ev.action === 'reflect') continue; // 振り返りは行ではない（下の欄に重ねる）
    // 携帯で足したタスク：「今日の順番にも入れる」なら、終わりにまだの行として見せる
    if (ev.action === 'task') {
      if (!ev.today || ev.date !== ymd()) continue;
      if (list.some((o) => o.title === ev.text && o.linked)) continue;
      list.push({ i: list.length, raw: null, title: ev.text, est: ev.est || null, start: null, end: null, status: 'todo', kind: null, routine: null, linked: true, rest: 0, waiting: true });
      continue;
    }
    // 割り込み・休憩：動いている行を閉じて続きを残し（休憩の続きは作らない）、新しい行を ▶（Research Hub の dayplan.mjs の interrupt と同じ）
    if (ev.action === 'interrupt') {
      const kind = ev.kind === 'break' ? 'break' : 'interrupt';
      const title = ev.title || (kind === 'break' ? '休憩' : '');
      if (list.some((o) => o.kind === kind && o.title === title && o.start === ev.at)) continue;
      const fresh = { i: 0, raw: null, title, est: ev.est === undefined ? (kind === 'break' ? BREAK_EST : null) : ev.est || null, start: ev.at, end: null, status: 'doing', kind, routine: null, linked: false, rest: 0, waiting: true };
      const doing = list.find((o) => o.status === 'doing');
      if (doing) {
        const used = spent(toMin(doing.start), toMin(ev.at)) || 0;
        Object.assign(doing, { status: 'done', end: ev.at, waiting: true });
        const add = [fresh];
        if (doing.kind !== 'break') add.push(cont(doing, used));
        list.splice(doing.i + 1, 0, ...add);
      } else {
        const k = list.findIndex((o) => o.status === 'todo');
        list.splice(k < 0 ? list.length : k, 0, fresh);
      }
      renumber();
      continue;
    }
    const r = findRow(list, ev);
    if (!r) continue;
    if (ev.action === 'start') {
      if (r.status === 'doing' && r.start === ev.at) continue;
      // pause：動いていた行は止めて、続きを始めた行のすぐ下に残す（休憩の続きは作らない）。時刻を固定した行はいつも pause
      const adds = [];
      for (const o of list) {
        if (o === r || o.status !== 'doing') continue;
        const used = spent(toMin(o.start), toMin(ev.at)) || 0;
        Object.assign(o, { status: 'done', end: ev.at, waiting: true });
        if ((ev.pause || r.fixed) && o.kind !== 'break') adds.push(cont(o, used));
      }
      list.splice(list.indexOf(r) + 1, 0, ...adds);
      renumber();
      Object.assign(r, { status: 'doing', start: ev.at, end: null, waiting: true });
    } else if (ev.action === 'stop') {
      if (r.status !== 'doing') continue;
      Object.assign(r, { status: 'done', end: ev.at, waiting: true });
      if (ev.mode === 'resume' || ev.mode === 'tomorrow') {
        const used = spent(toMin(r.start), toMin(ev.at)) || 0;
        const est = r.est ? Math.max(5, r.est - used) : null;
        list.splice(r.i + 1, 0, { ...cont(r, used), est, status: ev.mode === 'tomorrow' ? 'later' : 'todo' });
        renumber();
      }
    } else if (ev.action === 'undo') {
      // ■ の取り消し（Research Hub の dayplan.mjs の undo と同じ）：途中に戻す（ほかが動いていれば「まだ」）。すぐ下の未着手の続き（②）は消す
      if (r.status !== 'done' || (ev.end && r.end !== ev.end)) continue;
      const next = list[r.i + 1];
      if (next && (next.status === 'todo' || next.status === 'later') && !next.start && next.title === nextTitle(r.title)) list.splice(r.i + 1, 1);
      const busy = list.some((o) => o !== r && o.status === 'doing');
      Object.assign(r, busy ? { status: 'todo', start: null, end: null, endGuess: false, waiting: true } : { status: 'doing', end: null, endGuess: false, waiting: true });
      renumber();
    } else if (ev.action === 'memo') {
      r.memo = (ev.memo || '').trim() || null;
      r.waiting = true;
    } else if (ev.action === 'edit') {
      if ('start' in ev) r.start = ev.start || null;
      if ('end' in ev) r.end = ev.end || null;
      r.status = r.end ? 'done' : r.start ? 'doing' : r.status === 'later' ? 'later' : 'todo';
      r.waiting = true;
    }
  }
  return list;
}

export function createToday({ dbx, store, el, toast, $ }) {
  const S = {
    snap: store.get('ep.today.snap', null), // 今日の順番.json の中身（電波が無くても見られるように覚えておく）
    pending: store.get('ep.today.pending', []), // [{ ev, sent }]：Mac にまだ入っていない押した記録
    failed: store.get('ep.today.failed', []), // Mac で入れられなかった記録 [{ id, title, error }]
    missing: false,
    loading: false,
    lastLoad: 0,
    sheet: null, // 開いている下の窓：{ kind: 'stop' | 'time' | 'interrupt' | 'start' | 'memo' | 'reflect' | 'task', row, doing? }
  };
  const DRAFT = 'ep.today.reflectDraft'; // 振り返りの書きかけ { date, text }
  const TASK_PROJECT = 'ep.today.taskProject'; // 前にタスクを足したプロジェクト（次も同じものを選んでおく）
  const save = () => {
    store.set('ep.today.snap', S.snap);
    store.set('ep.today.pending', S.pending);
    store.set('ep.today.failed', S.failed);
  };

  // Mac の一覧を読み直す。Mac が入れた記録は、待ちから外す（入れられなかったものは知らせる）
  async function load(manual = false) {
    if (!dbx.connected() || S.loading) return;
    S.loading = true;
    S.lastLoad = Date.now();
    try {
      const text = await dbx.download(PLAN);
      if (text == null) S.missing = true;
      else {
        S.snap = JSON.parse(text);
        S.missing = false;
        const results = new Map((S.snap.results || []).map((x) => [x.id, x]));
        const done = S.pending.filter((p) => p.sent && results.has(p.ev.id));
        for (const p of done) {
          const r = results.get(p.ev.id);
          if (!r.ok) S.failed.unshift({ id: p.ev.id, title: p.ev.title || p.ev.text, error: r.error });
        }
        if (done.some((p) => !results.get(p.ev.id).ok)) toast('Mac で入れられなかったものがあります', true);
        S.pending = S.pending.filter((p) => !done.includes(p));
        S.failed = S.failed.slice(0, 10);
      }
      save();
      render();
      if (manual) toast(S.missing ? '今日の順番は、まだ Mac から届いていません' : '今日の順番を読み直しました');
    } catch (e) {
      if (e instanceof AuthError) throw e;
      if (manual) toast(e.message, true);
    } finally {
      S.loading = false;
    }
  }

  // 押した記録を Dropbox へ。電波が無ければ携帯の中に残し、あとで送る
  let retryTimer = null;
  let flushing = false;
  async function flush() {
    if (!dbx.connected() || flushing) return;
    flushing = true;
    clearTimeout(retryTimer);
    try {
      for (const p of S.pending) {
        if (p.sent) continue;
        const blob = new Blob([JSON.stringify(p.ev)], { type: 'application/json' });
        await dbx.upload(`${TAPS}/${stamp(new Date(p.ev.tappedAt))}-${p.ev.id.slice(0, 8)}.json`, blob);
        p.sent = true;
        save();
      }
    } catch (e) {
      if (e instanceof OfflineError) retryTimer = setTimeout(flush, 30_000);
      else if (!(e instanceof AuthError)) toast(e.message, true);
    } finally {
      flushing = false;
      render();
    }
  }

  function tap(action, row, extra = {}) {
    const now = new Date();
    const ev = { v: 1, id: newId(), date: S.snap.date, i: row.i, raw: row.raw || null, title: row.title, action, at: hm(now), tappedAt: now.toISOString(), ...extra };
    S.pending.push({ ev, sent: false });
    save();
    render();
    flush();
  }

  // 一日の振り返り。行は指さない
  function tapReflect(text) {
    const now = new Date();
    const ev = { v: 1, id: newId(), date: S.snap.date, action: 'reflect', text, at: hm(now), tappedAt: now.toISOString() };
    S.pending.push({ ev, sent: false });
    save();
    render();
    flush();
  }

  // タスクを足す。日付は携帯の今日（Mac は、今日の順番に入れるのをその日のときだけにする）
  function tapTask(fields) {
    const now = new Date();
    const ev = { v: 1, id: newId(), date: ymd(now), action: 'task', taskId: newTaskId(), ...fields, at: hm(now), tappedAt: now.toISOString() };
    S.pending.push({ ev, sent: false });
    save();
    render();
    flush();
    toast(fields.today ? 'タスクを足しました（今日の順番にも入ります）' : 'タスクを足しました。Mac の Research Hub が開いているときに入ります');
  }

  // 割り込み・休憩。どの行かは指さない（Mac が、その時に動いている行を止める）
  function tapInterrupt(kind, title = null, est) {
    const now = new Date();
    const ev = { v: 1, id: newId(), date: S.snap.date, action: 'interrupt', kind, title: title || (kind === 'break' ? '休憩' : ''), at: hm(now), tappedAt: now.toISOString() };
    if (est !== undefined) ev.est = est;
    S.pending.push({ ev, sent: false });
    save();
    render();
    flush();
  }

  // ---- 画面 ----
  // Mac の振り返りに、まだ届いていない分を重ねる（Mac と同じく「時刻 📱 文」）
  const reflectionNow = () => {
    const mine = S.pending.filter((p) => p.ev.action === 'reflect').map((p) => `${p.ev.at} 📱 ${p.ev.text}（⇡ Mac へ）`);
    return [S.snap?.reflection || '', ...mine].filter(Boolean).join('\n\n');
  };
  const rowsNow = () => (S.snap?.rows ? overlay(S.snap.rows, S.pending.map((p) => p.ev)) : []);
  const isOld = () => S.snap && S.snap.date !== ymd();

  function render() {
    const box = $('today');
    if (!box) return;
    if (!S.snap) {
      fill(box,
        el('p', { class: 'muted small' }, S.missing ? '今日の順番が、まだ Mac から届いていません。Mac で Research Hub を開くと届きます（届いたら ↻ を押す）。' : '今日の順番を読んでいます…'),
      );
      return;
    }
    const rows = rowsNow();
    const doing = rows.find((r) => r.status === 'doing');
    const next = rows.find((r) => r.status === 'todo');
    const left = rows.filter((r) => r.status === 'todo' || r.status === 'doing');
    const remain = left.reduce((a, r) => a + (r.status === 'doing' ? Math.max(0, (r.est || 0) - (spent(toMin(r.start), nowMin()) || 0)) : r.est || 0), 0);
    const endAt = left.length ? hmOf(nowMin() + remain) : null;
    const done = rows.filter((r) => r.status === 'done').reduce((a, r) => a + (spent(toMin(r.start), toMin(r.end)) || 0), 0);
    const waiting = S.pending.length;
    const updated = S.snap.updatedAt ? new Date(S.snap.updatedAt) : null;
    const kindMark = (r) => (r.kind === 'break' ? '☕ ' : r.kind === 'interrupt' ? '⚡ ' : '');
    // ⏸ 一時停止・⚡ 割り込み・☕ 休憩（昨日の一覧のままのときは出さない）
    // ＋ タスクは昨日の一覧のままでも出す（タスクは日に結びつかない）
    const quick = el(
      'div',
      { class: 'today-quick' },
      !isOld() && doing && doing.kind !== 'break' ? el('button', { class: 'today-quick-btn', onclick: () => tap('stop', doing, { mode: 'resume' }) }, '⏸ 一時停止') : null,
      !isOld() ? el('button', { class: 'today-quick-btn', onclick: () => openInterrupt() }, '⚡ 割り込み') : null,
      !isOld() && doing?.kind !== 'break' ? el('button', { class: 'today-quick-btn', onclick: () => tapInterrupt('break') }, '☕ 休憩') : null,
      el('button', { class: 'today-quick-btn task', onclick: () => openTask() }, '＋ タスク'),
    );
    // 足したタスクのうち、まだ Mac に入っていないもの（今日の順番に入れたものは行に出る）
    const projName = (id) => (S.snap.projects || []).find((p) => p.id === id)?.name || id || '事務';
    const newTasks = S.pending.filter((p) => p.ev.action === 'task' && !(p.ev.today && p.ev.date === ymd()));

    // 時刻を固定した行（会議など）：5分前から知らせる
    const due = isOld() ? null : rows.find((r) => r.status === 'todo' && r.fixed && nowMin() >= toMin(r.fixed) - 5);
    const dueLeft = due ? toMin(due.fixed) - nowMin() : 0;
    fill(box,
      isOld() ? el('p', { class: 'today-warn small' }, `これは ${S.snap.date} の順番です。Mac で今日の順番を作ると、ここに出ます。`) : null,
      !S.snap.exists ? el('p', { class: 'muted small' }, 'この日の順番は、まだ Mac で作られていません。') : null,
      // いま動いている行（無ければ次の行）
      doing
        ? el(
            'div',
            { class: 'today-now doing' },
            el('div', { class: 'small muted' }, 'いま'),
            el('div', { class: 'today-now-title' }, kindMark(doing) + doing.title),
            el('div', { class: 'small' }, `▶ ${doing.start} から ${spent(toMin(doing.start), nowMin())}分${doing.est ? `／見積 ${doing.est}分` : ''}`),
            el('button', { class: 'today-big stop', onclick: () => openStop(doing) }, '■ 終える'),
          )
        : next
          ? el(
              'div',
              { class: 'today-now' },
              el('div', { class: 'small muted' }, '次'),
              el('div', { class: 'today-now-title' }, next.title + (next.fixed ? `（🕘 ${next.fixed}）` : '')),
              el('div', { class: 'small muted' }, next.est ? `見積 ${next.est}分` : ''),
              el('button', { class: 'today-big play', onclick: () => play(next) }, '▶ 始める'),
            )
          : S.snap.exists
            ? el('div', { class: 'today-now' }, el('div', { class: 'small muted' }, '今日の分は終わりました'))
            : null,
      due && due !== next
        ? el(
            'div',
            { class: 'today-now fixed' },
            el('div', { class: 'small muted' }, `🕘 ${due.fixed}${dueLeft > 0 ? ` まであと${dueLeft}分` : dueLeft === 0 ? ' の時刻です' : ` を${-dueLeft}分過ぎました`}`),
            el('div', { class: 'today-now-title' }, due.title),
            el('button', { class: 'today-big play', onclick: () => play(due) }, '▶ 始める'),
          )
        : null,
      quick,
      newTasks.length
        ? el(
            'div',
            { class: 'today-newtasks small' },
            ...newTasks.map((p) => el('div', {}, `＋ ${p.ev.text}`, el('span', { class: 'muted' }, `（${projName(p.ev.projectId)}${p.ev.scheduled ? `・⏳${p.ev.scheduled.slice(5)}` : ''}）`), el('span', { class: 'today-tag wait' }, '⇡ Mac へ'))),
          )
        : null,
      el(
        'div',
        { class: 'today-sum small' },
        el('span', {}, '終了予定 ', el('b', {}, endAt || '—')),
        el('span', {}, `残り ${label(remain)}`),
        el('span', {}, `実績 ${label(done)}`),
      ),
      el(
        'ul',
        { class: 'today-rows' },
        ...rows.map((r) =>
          el(
            'li',
            { class: `today-row ${r.status}${r.waiting ? ' waiting' : ''}` },
            el(
              'button',
              { class: 'today-time', onclick: () => openTime(r), title: '時刻を直す' },
              r.start ? `${r.start}–${r.endGuess ? '≈' : ''}${r.end || ''}` : '＋時刻',
            ),
            el(
              'div',
              { class: 'today-name', onclick: () => openMemo(r), title: 'メモを書く' },
              el('span', {}, kindMark(r) + r.title),
              r.fixed ? el('span', { class: 'today-tag', title: 'この時刻に始める（Mac で固定）' }, `🕘 ${r.fixed}`) : null,
              r.routine ? el('span', { class: 'today-tag' }, 'ルーチン') : null,
              r.status === 'later' ? el('span', { class: 'today-tag' }, '明日へ') : null,
              r.status === 'cancelled' ? el('span', { class: 'today-tag' }, 'キャンセル') : null,
              r.waiting ? el('span', { class: 'today-tag wait' }, '⇡ Mac へ') : null,
              r.memo ? el('div', { class: 'today-memo small muted' }, `💬 ${r.memo}`) : null,
            ),
            el('span', { class: 'today-est small muted' }, r.status === 'done' && r.start && r.end ? `${spent(toMin(r.start), toMin(r.end))}分` : r.est ? `${r.est}分` : ''),
            r.status === 'doing'
              ? el('button', { class: 'today-btn stop', onclick: () => openStop(r), 'aria-label': '終える' }, '■')
              : r.status === 'todo'
                ? el('button', { class: 'today-btn play', onclick: () => play(r), 'aria-label': '始める' }, '▶')
                : r.status === 'done'
                  ? el('button', { class: 'today-btn done', title: '押すと終了を取り消します', 'aria-label': '終了を取り消す', onclick: () => undoStop(r) }, '✓')
                  : r.status === 'cancelled'
                    ? el('span', { class: 'today-btn done', title: '元のタスクをキャンセル・削除しました' }, '✕')
                    : el('span', { class: 'today-btn' }),
          ),
        ),
      ),
      rows.length === 0 && S.snap.exists ? el('p', { class: 'muted small' }, 'まだ何もありません。「＋ タスク」で「今日の順番にも入れる」を選ぶと、ここに入ります。') : null,
      rows.length ? el('p', { class: 'muted small' }, '行の名前を押すと、その行にメモを書けます。') : null,
      isOld()
        ? null
        : el(
            'div',
            { class: 'today-reflect' },
            el('div', { class: 'today-reflect-head' }, '📝 今日の振り返り'),
            reflectionNow() ? el('div', { class: 'today-reflect-text small' }, reflectionNow()) : el('div', { class: 'small muted' }, 'まだ書いていません。'),
            el('button', { class: 'today-quick-btn', onclick: () => openReflect() }, '📝 振り返りを書く'),
          ),
      S.failed.length
        ? el(
            'div',
            { class: 'today-failed small' },
            el('div', {}, '⚠ Mac で入れられなかったもの'),
            ...S.failed.map((f) => el('div', { class: 'muted' }, `「${f.title || '？'}」：${f.error}`)),
            el(
              'button',
              {
                class: 'small',
                onclick: () => {
                  S.failed = [];
                  save();
                  render();
                },
              },
              '消す',
            ),
          )
        : null,
      el(
        'p',
        { class: 'muted small' },
        waiting ? `Mac に届くのを待っているもの ${waiting} 件（${S.pending.filter((p) => !p.sent).length ? '送っています' : '届いたら Mac が入れます'}）。` : '',
        updated ? ` Mac が最後に書いた時刻 ${updated.getMonth() + 1}/${updated.getDate()} ${hm(updated)}。` : '',
        ' 並べ替えるのは Mac で。',
      ),
    );
    renderSheet();
  }

  const hmOf = (m) => `${pad(Math.floor((m % 1440) / 60))}:${pad(m % 60)}`;
  const label = (m) => (m >= 60 ? `${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ''}` : `${m || 0}分`);

  // ---- 下の窓：■ の選び方、時刻を直す ----
  // ■ の取り消し（間違えて終えたとき）。済んだ行の ✓ から
  function undoStop(row) {
    if (isOld() || !row.start) return;
    if (!confirm(`「${row.title}」の終了を取り消して、途中に戻しますか？\n元のタスクが完了になっていれば進行中に戻し、中断でできた続きの行は消します。`)) return;
    tap('undo', row, { end: row.end || null });
  }
  function openStop(row) {
    S.sheet = { kind: 'stop', row };
    renderSheet();
  }
  function openTime(row) {
    S.sheet = { kind: 'time', row };
    renderSheet();
  }
  // ▶。ほかに動いている行があれば（休憩でなければ）、一時停止にするか済みにするかを聞く
  function play(row) {
    const doing = rowsNow().find((o) => o.status === 'doing' && o.i !== row.i);
    // 時刻を固定した行は聞かずに一時停止（続きはこの行の下に）
    if (row.fixed) return tap('start', row, doing && doing.kind !== 'break' ? { pause: true } : {});
    if (!doing || doing.kind === 'break') return tap('start', row);
    S.sheet = { kind: 'start', row, doing };
    renderSheet();
  }
  function openMemo(row) {
    if (isOld()) return;
    S.sheet = { kind: 'memo', row };
    renderSheet();
  }
  function openReflect() {
    S.sheet = { kind: 'reflect', row: null };
    renderSheet();
  }
  function openTask() {
    S.sheet = { kind: 'task', row: null };
    renderSheet();
  }
  function openInterrupt() {
    S.sheet = { kind: 'interrupt', row: null };
    renderSheet();
  }
  function closeSheet() {
    S.sheet = null;
    renderSheet();
  }

  // 開いている窓は、読み直し（60秒・15秒おき）で画面を描き直しても作り直さない。作り直すと書きかけが消える（0.3.6）
  let shownSheet = null;
  function renderSheet() {
    const dlg = $('today-sheet');
    if (!dlg) return;
    if (!S.sheet) {
      shownSheet = null;
      if (dlg.open) dlg.close();
      return;
    }
    if (dlg.open && shownSheet === S.sheet) return;
    shownSheet = S.sheet;
    const { kind, row } = S.sheet;
    const body = $('today-sheet-body');
    if (kind === 'stop') {
      const choice = (mode, text, sub, primary) =>
        el(
          'button',
          {
            class: `sheet-choice${primary ? ' primary' : ''}`,
            onclick: () => {
              closeSheet();
              tap('stop', row, { mode });
            },
          },
          el('span', {}, text),
          sub ? el('span', { class: 'small muted' }, sub) : null,
        );
      const preferToday = row.linked && row.rest > 0;
      fill(body,
        el('h2', {}, `■ ${row.title}`),
        el('p', { class: 'small muted' }, `▶ ${row.start} から ${spent(toMin(row.start), nowMin())}分。終えた時刻は今（${hm()}）で入れます。違えば、あとで時刻を押して直せます。`),
        row.linked ? choice('done', '終わり（タスクも完了）', null, !preferToday) : choice('done', '終わり', null, true),
        row.linked ? choice('today', 'この行だけ終わり', 'タスクは進行中のまま', preferToday) : null,
        choice('resume', '中断（続きを下に）', '続きの行をすぐ下に足す'),
        choice('tomorrow', '中断（続きは明日）', '続きの行を明日に回す'),
        preferToday ? el('p', { class: 'small muted' }, `同じタスクの行がまだ ${row.rest} つあります。`) : null,
        el('button', { class: 'sheet-cancel', onclick: closeSheet }, 'やめる'),
      );
    } else if (kind === 'memo') {
      const input = el('textarea', { rows: '3', placeholder: 'やったこと・気づいたこと' });
      input.value = row.memo || '';
      const go = () => {
        const v = input.value.replace(/\s+/g, ' ').trim();
        if (v === (row.memo || '')) return closeSheet();
        closeSheet();
        tap('memo', row, { memo: v });
      };
      fill(body,
        el('h2', {}, `💬 ${row.title}`),
        el('p', { class: 'small muted' }, 'この行のメモです（1行になります）。空にして入れると消えます。Mac の md の行に 💬 で残ります。'),
        input,
        el('button', { class: 'sheet-choice primary', onclick: go }, '入れる'),
        el('button', { class: 'sheet-cancel', onclick: closeSheet }, 'やめる'),
      );
      if (!dlg.open) dlg.showModal();
      setTimeout(() => input.focus(), 50);
      return;
    } else if (kind === 'reflect') {
      const input = el('textarea', { rows: '6', placeholder: 'うまくいったこと・次に直すこと' });
      // 書きかけは携帯の中に残す（アプリを閉じても、次に開くと続きから。入れたら消す）
      const draft = store.get(DRAFT, null);
      if (draft && draft.date === S.snap?.date) input.value = draft.text || '';
      input.addEventListener('input', () => store.set(DRAFT, { date: S.snap?.date, text: input.value }));
      const go = () => {
        const v = input.value.trim();
        if (!v) return toast('振り返りを書いてください', true);
        store.set(DRAFT, null);
        closeSheet();
        tapReflect(v);
      };
      fill(body,
        el('h2', {}, '📝 今日の振り返り'),
        el('p', { class: 'small muted' }, `今（${hm()}）の時刻を付けて、今日の振り返りの下に足します。前に書いた分は消えません。直すときは Mac で。`),
        input,
        el('button', { class: 'sheet-choice primary', onclick: go }, '入れる'),
        el('button', { class: 'sheet-cancel', onclick: closeSheet }, 'やめる'),
      );
      if (!dlg.open) dlg.showModal();
      setTimeout(() => input.focus(), 50);
      return;
    } else if (kind === 'start') {
      const pick = (pause) => {
        closeSheet();
        tap('start', row, pause ? { pause: true } : {});
      };
      fill(body,
        el('h2', {}, `▶ ${row.title}`),
        el('p', { class: 'small muted' }, `「${S.sheet.doing.title}」が動いています。どうしますか？`),
        el('button', { class: 'sheet-choice primary', onclick: () => pick(true) }, el('span', {}, '⏸ 今の行は一時停止'), el('span', { class: 'small muted' }, '続きの行をすぐ下に残す')),
        el('button', { class: 'sheet-choice', onclick: () => pick(false) }, el('span', {}, '今の行は済み')),
        el('button', { class: 'sheet-cancel', onclick: closeSheet }, 'やめる'),
      );
    } else if (kind === 'task') {
      const projects = S.snap?.projects || [];
      const text = el('input', { type: 'text', placeholder: 'やること', enterkeyhint: 'done' });
      const proj = el('select', {}, ...(projects.length ? projects : [{ id: '', name: '事務' }]).map((p) => el('option', { value: p.id }, p.name)));
      const last = store.get(TASK_PROJECT, null);
      if (last && projects.some((p) => p.id === last)) proj.value = last;
      const sched = el('input', { type: 'date' });
      const due = el('input', { type: 'date' });
      const dayBtn = (input, label, d) => el('button', { type: 'button', class: 'small', onclick: () => (input.value = d) }, label);
      const tomorrow = ymd(new Date(Date.now() + 86_400_000));
      const today = el('input', { type: 'checkbox' });
      const est = el('input', { type: 'number', min: '1', inputmode: 'numeric', placeholder: '分' });
      const estRow = el('label', { class: 'sheet-field wide' }, el('span', {}, '見積'), est);
      estRow.hidden = true;
      today.addEventListener('change', () => (estRow.hidden = !today.checked));
      const go = () => {
        const t = text.value.replace(/\s+/g, ' ').trim();
        if (!t) return toast('タスクの内容を入れてください', true);
        if (due.value && sched.value && due.value < sched.value) return toast('期限が予定日より前です', true);
        store.set(TASK_PROJECT, proj.value || null);
        closeSheet();
        const fields = { text: t, projectId: proj.value || null, scheduled: sched.value || null, due: due.value || null };
        if (today.checked) Object.assign(fields, { today: true, est: Number(est.value) || null });
        tapTask(fields);
      };
      fill(body,
        el('h2', {}, '＋ タスク'),
        el('p', { class: 'small muted' }, 'Research Hub のタスクに足します。入る場所は Mac の「＋タスク」と同じ（そのプロジェクトの Hub、事務は Tasksまとめ）。Issue・実験ノートへは Mac で移します。'),
        el('label', { class: 'sheet-field wide' }, el('span', {}, '内容'), text),
        el('label', { class: 'sheet-field wide' }, el('span', {}, 'プロジェクト'), proj),
        projects.length ? null : el('p', { class: 'small muted' }, 'Mac の Research Hub を新しい版にすると、プロジェクトを選べます（今は事務に入ります）。'),
        el('div', { class: 'sheet-field wide' }, el('span', {}, '予定日'), sched, dayBtn(sched, '今日', ymd()), dayBtn(sched, '明日', tomorrow)),
        el('div', { class: 'sheet-field wide' }, el('span', {}, '期限'), due, dayBtn(due, '×', '')),
        el('label', { class: 'sheet-check' }, today, el('span', {}, '今日の順番にも入れる')),
        estRow,
        el('button', { class: 'sheet-choice primary', onclick: go }, '足す'),
        el('button', { class: 'sheet-cancel', onclick: closeSheet }, 'やめる'),
      );
      if (!dlg.open) dlg.showModal();
      setTimeout(() => text.focus(), 50);
      return;
    } else if (kind === 'interrupt') {
      const title = el('input', { type: 'text', placeholder: '電話・来客・急ぎのメールなど', enterkeyhint: 'go' });
      const est = el('input', { type: 'number', min: '1', inputmode: 'numeric', placeholder: '分' });
      const go = () => {
        const t = title.value.trim();
        if (!t) return toast('割り込みの内容を入れてください', true);
        closeSheet();
        tapInterrupt('interrupt', t, Number(est.value) || null);
      };
      title.addEventListener('keydown', (e) => e.key === 'Enter' && go());
      const doingNow = rowsNow().find((r) => r.status === 'doing');
      fill(body,
        el('h2', {}, '⚡ 割り込み'),
        el('p', { class: 'small muted' }, doingNow ? `「${doingNow.title}」を今（${hm()}）止めて続きを残し、割り込みをすぐ始めます。` : `割り込みを今（${hm()}）から始めます。`),
        el('label', { class: 'sheet-field' }, el('span', {}, '内容'), title),
        el('label', { class: 'sheet-field' }, el('span', {}, '見積'), est),
        el('button', { class: 'sheet-choice primary', onclick: go }, '始める'),
        el('button', { class: 'sheet-cancel', onclick: closeSheet }, 'やめる'),
      );
      if (!dlg.open) dlg.showModal();
      setTimeout(() => title.focus(), 50);
      return;
    } else {
      const start = el('input', { type: 'time', value: row.start || '' });
      const end = el('input', { type: 'time', value: row.end || '' });
      const nowBtn = (input) => el('button', { type: 'button', class: 'small', onclick: () => (input.value = hm()) }, '今');
      fill(body,
        el('h2', {}, row.title),
        el('p', { class: 'small muted' }, '▶ ■ を押せなかったときに、始めた・終えた時刻を入れます。始めただけ入れると途中、両方入れると終わりになります。'),
        el('label', { class: 'sheet-field' }, el('span', {}, '始めた'), start, nowBtn(start)),
        el('label', { class: 'sheet-field' }, el('span', {}, '終えた'), end, nowBtn(end)),
        el(
          'button',
          {
            class: 'sheet-choice primary',
            onclick: () => {
              if (end.value && !start.value) return toast('始めた時刻も入れてください', true);
              closeSheet();
              tap('edit', row, { start: start.value || null, end: end.value || null });
            },
          },
          '入れる',
        ),
        el('button', { class: 'sheet-cancel', onclick: closeSheet }, 'やめる'),
      );
    }
    if (!dlg.open) dlg.showModal();
  }

  // 開いている間は、待ちがあれば早めに、無ければゆっくり読み直す。動いている行の経過時間も進める
  setInterval(() => {
    if (document.visibilityState !== 'visible' || !dbx.connected()) return;
    const due = S.pending.length ? 15_000 : 60_000;
    if (Date.now() - S.lastLoad > due) load();
    else if (!S.sheet) render();
  }, 15_000);

  return {
    load,
    flush,
    render,
    hasPending: () => S.pending.length > 0,
    onSheetClosed: () => (S.sheet = null),
  };
}
