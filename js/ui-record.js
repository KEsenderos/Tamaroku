'use strict';
// ui-record.js（球録 v0.5）記録タブ。利用者が入れた文字は、すべて textContent で出す

// 画面の部品を作る小さな関数（ほかのファイルからも使う）
function el(tag, attrs, kids) {
  const e = document.createElement(tag);
  if (attrs) {
    Object.keys(attrs).forEach(function (k) {
      const v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') e.textContent = v;
      else if (k === 'class') e.className = v;
      else if (k === 'value') e.value = v;
      else if (k === 'checked') e.checked = true;
      else if (k === 'disabled') e.disabled = true;
      else if (k === 'hidden') e.hidden = true;
      else if (k === 'style') Object.assign(e.style, v);
      else if (k.indexOf('on') === 0 && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : String(v));
    });
  }
  if (kids !== undefined && kids !== null) {
    (Array.isArray(kids) ? kids : [kids]).forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
  }
  return e;
}

// ---- 記録タブの状態 ----
const R = {
  ready: false, dbError: null,
  state: 'NO_GAME',          // 9.1の状態
  game: null, pas: [], pitches: [],
  types: [],                 // 球種の一覧（meta）
  draft: null,               // 入力の途中の内容（保存前）
  isSaving: false,
  selectedPitchId: null,
  editing: null,             // 帯の修正：null | 'inning' | 'count' | 'outs'
  sitOpen: false,            // 入力画面で、状況の帯（回・カウント・アウト・走者）を開いているか（v0.5）
  emphasize: false,          // 打席を閉じた直後：アウトと走者を強調
  lastPitchType: null,
  banners: [],               // 記録タブの上に出す文
  notice: { text: '', error: false }
};
let _flashTimer = null;

function typeInfo(code) {
  for (const t of R.types) if (t.code === code) return t;
  return { code: code, name: code, color: '#E5E7EB' };
}
function curPa() {
  if (!R.game || !R.game.liveSit.openPaId) return null;
  const id = R.game.liveSit.openPaId;
  for (const a of R.pas) if (a.id === id) return a;
  return null;
}
function curPitcher() { return R.game.pitchers[R.game.pitchers.length - 1]; }
function paPitchCount(paId) { return R.pitches.filter(function (p) { return p.paId === paId; }).length; }
// ボール（黄）・ストライク（緑）・アウト（赤）を、丸で出す。ついている数だけ塗りつぶす
function bsoGroup(letter, kind, n, max) {
  const kids = [el('span', { class: 'bso-l', text: letter })];
  for (let i = 0; i < max; i++) kids.push(el('span', { class: 'bso-dot bso-' + kind + (i < n ? ' on' : '') }));
  return el('span', { class: 'bso-g' }, kids);
}
function sitText(s) {
  return { inning: s.inning + '回' + (s.half === 'T' ? '表' : '裏'), count: 'B' + s.balls + ' S' + s.strikes, outs: s.outs + 'アウト' };
}

// ---- 通知（入力欄を作り直さずに、1か所だけ書き換える）----
function showNotice(text, isError) {
  R.notice = { text: text || '', error: !!isError };
  const n = document.getElementById('record-notice');
  if (n) { n.textContent = R.notice.text; n.hidden = !R.notice.text; n.className = 'notice' + (isError ? ' error' : ''); }
}

// ---- 起動・読み込み ----
async function recordInit() {
  try {
    R.types = await getPitchTypes();
    const lg = await listGames();
    const ro = await listRoster();                       // チーム名を、記録タブ・振り返りに出すため（v0.4）
    PREP.teams = ro.teams; PREP.players = ro.players;
    R.banners = [];
    if (lg.unreadable > 0) R.banners.push(MSG.UNREADABLE(lg.unreadable));
    let lastId = null;
    try { lastId = localStorage.getItem(LS_LAST_GAME); } catch (e) { lastId = null; }
    if (lastId) { await openGameById(lastId); }
    await refreshReminders();
    R.ready = true;
  } catch (e) {
    R.dbError = e;
  }
  renderRecord();
}
async function openGameById(gameId) {
  const data = await loadGame(gameId);
  if (!data || !isReadableGame(data.game)) { R.game = null; R.pas = []; R.pitches = []; R.state = 'NO_GAME'; return false; }
  R.game = data.game; R.pas = data.pas; R.pitches = data.pitches;
  R.draft = null; R.editing = null; R.selectedPitchId = null; R.emphasize = false;
  if (R.game.liveSit.openPaId && !curPa()) { R.game.liveSit.openPaId = null; }
  R.state = R.game.liveSit.openPaId ? 'AWAIT_ZONE' : 'IDLE';
  const last = R.pitches[R.pitches.length - 1];
  R.lastPitchType = last ? last.pitchType : null;
  try { localStorage.setItem(LS_LAST_GAME, gameId); } catch (e) { /* 何もしない */ }
  return true;
}
async function reloadGame() {
  const data = await loadGame(R.game.id);
  R.game = data.game; R.pas = data.pas; R.pitches = data.pitches;
  R.state = R.game.liveSit.openPaId ? 'AWAIT_ZONE' : 'IDLE';
  R.draft = null; R.editing = null;
}
async function refreshReminders() {
  const msgs = [];
  try {
    const lastAt = await getMeta('lastExportAt');
    const lastCount = await getMeta('lastExportPitchCount');
    const total = await countPitches();
    if (typeof lastAt !== 'number') {
      if (total >= 1) msgs.push(MSG.EXPORT_REMIND_NEVER);
    } else {
      const days = Math.floor((Date.now() - lastAt) / 86400000);
      if (days >= EXPORT_REMIND_DAYS) msgs.push(MSG.EXPORT_REMIND(days));
      else if (typeof lastCount === 'number' && total - lastCount >= EXPORT_REMIND_PITCHES) msgs.push(MSG.EXPORT_REMIND_PITCHES(total - lastCount));
    }
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      if (est && est.quota && est.usage / est.quota > STORAGE_WARN_RATIO) msgs.push(MSG.STORAGE_WARN);
    }
  } catch (e) { /* 催促が出せなくても、記録は続ける */ }
  const keep = R.banners.filter(function (b) { return b.indexOf('読めない記録') === 0; });
  R.banners = keep.concat(msgs);
}

// ---- 保存中の二度押し防止（8.4）----
function setBusy(on) {
  R.isSaving = on;
  const p = document.getElementById('panel-record');
  if (!p) return;
  p.classList.toggle('busy', on);
  p.querySelectorAll('button, input, select').forEach(function (b) {
    if (on) { if (b.disabled && !b.hasAttribute('data-busy')) b.setAttribute('data-keep-disabled', '1'); b.setAttribute('data-busy', '1'); b.disabled = true; }
    else if (b.hasAttribute('data-busy')) { b.disabled = b.hasAttribute('data-keep-disabled'); b.removeAttribute('data-busy'); b.removeAttribute('data-keep-disabled'); }
  });
}
// 保存などの処理を、二重に走らせずに行う。失敗したら理由を出す
async function runSaving(fn) {
  if (R.isSaving) return false;
  setBusy(true);
  try {
    await fn();
    setBusy(false);
    return true;
  } catch (e) {
    setBusy(false);
    showNotice(MSG.SAVE_FAIL(e && e.message ? e.message : String(e)), true);
    return false;
  }
}

// ---- 描画 ----
// 記録タブの画面（v0.5）：① 打席のあいだ（IDLE：対戦と状況）／ ② 1球の入力（コース → 球種 → 結果を、1画面に並べる）／ ③ くわしく（ファウル・インプレー）
function recordScreen() {
  if (R.state === 'IDLE') return 1;
  if (R.state === 'AWAIT_ZONE' || R.state === 'AWAIT_TYPE' || R.state === 'AWAIT_RESULT') return 2;
  return 3;
}
function inputOn() { return R.state === 'AWAIT_ZONE' || R.state === 'AWAIT_TYPE' || R.state === 'AWAIT_RESULT'; }
function runnersText(s) {
  return [[1, '一'], [2, '二'], [4, '三']].filter(function (d) { return (s.runners & d[0]) !== 0; }).map(function (d) { return d[1]; }).join('・');
}
// ②の画面の上に出す、いまの状況（1行。押すと開いて直せる）と、対戦の1行
function buildSitCompact() {
  const s = R.game.liveSit, t = sitText(s), pa = curPa(), p = curPitcher(), tm = prepTeamsById();
  const open = R.sitOpen;
  const kids = [
    el('button', { type: 'button', class: 'sit-compact', id: 'sit-compact', 'aria-expanded': open ? 'true' : 'false', onclick: function () { R.sitOpen = !R.sitOpen; R.editing = null; renderRecord(); } }, [
      el('strong', { class: 'sc-inning', text: t.inning }), bsoGroup('B', 'b', s.balls, 3), bsoGroup('S', 's', s.strikes, 2), bsoGroup('O', 'o', s.outs, 2),
      el('span', { class: 'sc-run', text: runnersText(s) ? '走者 ' + runnersText(s) : '走者なし' }),
      el('span', { class: 'sc-fix', 'aria-label': '状況を直す', text: open ? '▲' : '▼' })
    ]),
    el('p', { class: 'sum-line sub', id: 'sum-matchup', text: withTeam(p.name, teamNameOf(p, tm)) + '（' + (p.hand === 'R' ? '右' : '左') + '）→ ' + (pa ? withTeam(pa.batterName, teamNameOf(batterEntryOf(pa), tm)) + '（' + (pa.side === 'R' ? '右' : '左') + '）　' + nthPaOf(pa, R.pas) + '打席目' : '') })
  ];
  if (open) kids.push(buildSituationBar());
  return el('div', { id: 'sit-summary', class: 'card sum-card' }, kids);
}
// 「入力中の1球」の札：コース・球種・結果が、どこまで入ったかと、次に押す場所を見せる
const SLIP_HINT = {
  AWAIT_FOUL: 'ファウルの種類を押してください（押すと記録します）',
  AWAIT_FOUL_DIR: 'ファウルの方向を押してください（押すと記録します）',
  AWAIT_INPLAY: '打球のA・Bを先に押し（省いてもよい）、最後にCを押すと記録します',
  AWAIT_OUTS: 'アウトはいくつ増えましたか（押すと記録します）'
};
function buildSlip() {
  const d = R.draft || {}, pa = curPa(), side = pa ? pa.side : 'R', st = R.state;
  const zoneV = d.row ? zoneLabel(d.row, d.col, side) : null;
  const typeV = d.pitchType ? typeInfo(d.pitchType).name : null;
  const resV = d.result ? RESULT_LABEL[d.result] : null;
  const nextKey = st === 'AWAIT_ZONE' ? 'zone' : (st === 'AWAIT_TYPE' ? 'type' : (st === 'AWAIT_RESULT' ? 'result' : null));
  const cell = function (key, no, name, val) {
    const isNext = nextKey === key;
    return el('div', { class: 'slip-cell' + (isNext ? ' next' : '') + (val ? ' done' : ''), 'data-slip': key }, [
      el('span', { class: 'slip-l', text: no + ' ' + name }),
      el('span', { class: 'slip-v', text: val || (isNext ? '▶ 押す' : '―') })
    ]);
  };
  const kids = [el('div', { class: 'slip-row' }, [cell('zone', '①', 'コース', zoneV), cell('type', '②', '球種', typeV), cell('result', '③', '結果', resV)])];
  if (SLIP_HINT[st]) kids.push(el('p', { class: 'slip-hint', id: 'slip-hint', text: SLIP_HINT[st] }));
  return el('div', { id: 'pitch-slip', class: 'card slip', role: 'status', 'aria-label': '入力中の1球' }, kids);
}
// ファウル・インプレーのくわしい入力から、結果の選び直しへ戻る（コースと球種は残す）
function backToResult() {
  if (R.isSaving) return;
  const d = R.draft;
  if (d) { d.result = undefined; d.takenCall = undefined; d.callAuto = false; d.reaction = undefined; d.foulType = undefined; d.foulDir = undefined; d.kind = null; d.dir = null; d.outcome = null; d.outsAdded = null; }
  R.state = d && d.pitchType ? 'AWAIT_RESULT' : (d && d.row ? 'AWAIT_TYPE' : 'AWAIT_ZONE'); renderRecord();
}
function renderRecord() {
  const panel = document.getElementById('panel-record');
  if (!panel) return;
  panel.textContent = '';
  const kids = [];
  if (R.dbError) {
    const noDb = R.dbError.code === 'NO_IDB';
    const newer = R.dbError.code === 'VERSION';
    kids.push(el('p', { class: 'notice error', text: noDb ? MSG.NO_DB : (newer ? MSG.NEWER_DB : MSG.SAVE_FAIL(R.dbError.message || '不明')) }));
    panel.appendChild(el('div', { class: 'stack' }, kids));
    return;
  }
  R.banners.forEach(function (b) { kids.push(el('p', { class: 'banner', text: b })); });
  kids.push(el('p', { id: 'awake-status', class: 'awake', hidden: true }));
  kids.push(el('p', { id: 'record-notice', class: 'notice' + (R.notice.error ? ' error' : ''), text: R.notice.text, hidden: !R.notice.text, role: 'status' }));
  if (!R.game) {
    kids.push(buildNoGame());
  } else {
    const scr = recordScreen();
    if (scr === 1) {                                                   // ① 打席のあいだ：対戦と状況
      kids.push(buildMatchupCard());
      kids.push(buildSituationBar());
    } else {
      kids.push(buildSitCompact());
      kids.push(buildSlip());
      if (scr === 2) {                                                 // ② 1球の入力：① コース → ② 球種 → ③ 結果
        kids.push(buildZone());
        kids.push(buildTypeBar());
        kids.push(buildResultBar());
      } else {                                                         // ③ ファウル・インプレーのくわしい結果
        kids.push(el('button', { type: 'button', class: 'btn back-btn', id: 'back-result-btn', text: '← 結果を選び直す', onclick: backToResult }));
        kids.push(buildStepArea());
      }
    }
    kids.push(buildUndoRow());
    if (scr <= 2) kids.push(buildRecentList());
  }
  panel.appendChild(el('div', { class: 'stack' }, kids));
  if (typeof awakeShow === 'function') awakeShow();
  if (R.isSaving) setBusy(true);
  const nx = panel.querySelector('.sec.next');                      // 次に押す場所が画面の外なら、見える所までずらす
  if (nx && nx.scrollIntoView) { try { nx.scrollIntoView({ block: 'nearest' }); } catch (e) { /* 何もしない */ } }
}

// ---- 試合の開始（5.2）----
function typeCheckboxes(prefix, selected) {
  return R.types.map(function (t) {
    return el('label', { class: 'chk' }, [
      el('input', { type: 'checkbox', 'data-code': t.code, checked: selected.indexOf(t.code) >= 0 }),
      el('span', { class: 'dot', style: { background: t.color }, text: t.code }),
      el('span', { text: t.name })
    ]);
  });
}
// 過去の試合から名前の候補を作り、入力欄に付ける（5.2）。option は createElement と .value で作る
function readChecked(container) {
  const out = [];
  container.querySelectorAll('input[type="checkbox"]').forEach(function (c) { if (c.checked) out.push(c.getAttribute('data-code')); });
  return out;
}
// 試合を閉じて、別の試合を始める画面に戻る（記録は残る）

// ---- 状況の帯（5.6）----
function canEditSit() { return R.state === 'IDLE' || inputOn(); }
function buildSituationBar() {
  const s = R.game.liveSit;
  const t = sitText(s);
  const can = canEditSit();
  const emph = R.emphasize ? ' emph' : '';
  const toggle = function (field) { return function () { R.editing = (R.editing === field) ? null : field; renderRecord(); }; };
  const diamond = el('div', { class: 'diamond' + emph, role: 'group', 'aria-label': '走者' }, [
    [2, '二', 'r2'], [4, '三', 'r3'], [1, '一', 'r1']
  ].map(function (d) {
    const on = (s.runners & d[0]) !== 0;
    return el('button', { type: 'button', class: 'base ' + d[2] + (on ? ' on' : ''), 'aria-pressed': on ? 'true' : 'false', 'aria-label': d[1] + '塁の走者', disabled: !can, text: d[1], onclick: function () { editSituation('runnerToggle', d[0]); } });
  }));
  const items = el('div', { class: 'sit-items' }, [
    el('button', { type: 'button', class: 'sit-item', id: 'sit-inning', disabled: !can, text: t.inning, onclick: toggle('inning') }),
    el('button', { type: 'button', class: 'sit-item', id: 'sit-count', 'aria-label': 'ボール' + s.balls + '　ストライク' + s.strikes, disabled: !(can && R.state !== 'IDLE'), onclick: toggle('count') }, [bsoGroup('B', 'b', s.balls, 3), bsoGroup('S', 's', s.strikes, 2)]),
    el('button', { type: 'button', class: 'sit-item' + emph, id: 'sit-outs', 'aria-label': s.outs + 'アウト', disabled: !can, onclick: toggle('outs') }, [bsoGroup('O', 'o', s.outs, 2)])
  ]);
  const bar = el('div', { id: 'situation-bar', class: 'card sit' }, [items, diamond]);
  const wrap = [bar];
  if (R.emphasize) wrap.push(el('p', { class: 'notice warn', text: MSG.CHECK_SITUATION }));
  if (R.editing && can) {
    const opt = function (label, active, fn) { return el('button', { type: 'button', class: 'btn small' + (active ? ' on' : ''), text: label, onclick: fn }); };
    let box = null;
    if (R.editing === 'inning') {
      box = el('div', { class: 'edit-box' }, [
        opt('回 －', false, function () { editSituation('inning', s.inning - 1); }),
        opt('回 ＋', false, function () { editSituation('inning', s.inning + 1); }),
        opt('表', s.half === 'T', function () { editSituation('half', 'T'); }),
        opt('裏', s.half === 'B', function () { editSituation('half', 'B'); })
      ]);
    } else if (R.editing === 'count') {
      box = el('div', { class: 'edit-box' }, [
        el('span', { text: 'ボール' })].concat([0, 1, 2, 3].map(function (n) { return opt(String(n), s.balls === n, function () { editSituation('balls', n); }); }),
        [el('span', { text: 'ストライク' })], [0, 1, 2].map(function (n) { return opt(String(n), s.strikes === n, function () { editSituation('strikes', n); }); })));
    } else if (R.editing === 'outs') {
      box = el('div', { class: 'edit-box' }, [0, 1, 2].map(function (n) { return opt(n + 'アウト', s.outs === n, function () { editSituation('outs', n); }); }));
    }
    if (box) wrap.push(box);
  }
  return el('div', { class: 'sit-wrap' }, wrap);
}
function clampInt(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
// 帯を直したら、すぐ保存する（保存に失敗したら、表示は直す前に戻す）
async function editSituation(field, value) {
  if (R.isSaving || !R.game || !canEditSit()) return;
  if (typeof awakeTouch === 'function') awakeTouch();
  const live = R.game.liveSit;
  const nl = Object.assign({}, live);
  if (field === 'inning') nl.inning = clampInt(value, 1, 30);
  else if (field === 'half') nl.half = (value === 'B') ? 'B' : 'T';
  else if (field === 'outs') nl.outs = clampInt(value, 0, 2);
  else if (field === 'balls') nl.balls = clampInt(value, 0, 3);
  else if (field === 'strikes') nl.strikes = clampInt(value, 0, 2);
  else if (field === 'runnerToggle') nl.runners = live.runners ^ value;
  else return;
  if (JSON.stringify(nl) === JSON.stringify(live)) return;
  nl.edited = true;
  const ok = await runSaving(function () { return saveLiveSitTx(R.game.id, nl); });
  if (!ok) { renderRecord(); return; }
  R.game.liveSit = nl;
  R.emphasize = false;
  renderRecord();
}

// ---- 試合の1行・投手交代・打者の入れ替え（5.2）----

// ---- 対戦の表示と、次の打席（5.11・5.12。v0.4：試合・投手・打者を決めるのは準備タブ）----
function batterEntryOf(pa) { return pa ? (R.game.batters.find(function (b) { return b.id === pa.batterId; }) || null) : null; }
// いまの対戦の打者：打席の途中ならその打席の打者、なければ最後の打席の打者、打席がまだなければ試合の最後の打者
function curBatterEntry() {
  const pa = curPa() || (R.pas.length ? R.pas[R.pas.length - 1] : null);
  return batterEntryOf(pa) || R.game.batters[R.game.batters.length - 1] || null;
}
function buildNoGame() {
  return el('div', { class: 'card', id: 'no-game' }, [
    el('h2', { text: '対戦が決まっていません' }),
    el('p', { class: 'sub', text: '「準備」タブで、投手・打者・日付などを設定して、［記録へ進む］を押してください。' }),
    el('button', { type: 'button', class: 'btn primary wide', id: 'go-prep-btn', text: '準備タブへ', onclick: function () { switchTab('prep'); } })
  ]);
}
// 投手・打者・何打席目の表示。打席が終わっているとき（IDLE）は、［次の打席を始める］と［対戦を変える（準備へ）］
function buildMatchupCard() {
  const p = curPitcher(), b = curBatterEntry(), pa = curPa(), tm = prepTeamsById();
  const idle = R.state === 'IDLE';
  const nth = pa ? nthPaOf(pa, R.pas) : (b ? nextNthFor(b.id, R.pas) : 1);
  const lines = [
    el('p', { class: 'gl-main' }, [el('span', { text: R.game.date + '　' }), el('strong', { id: 'pitch-total', text: 'この試合：' + R.pitches.length + '球' })]),
    el('p', { class: 'gl-main', id: 'mu-pitcher', text: '投手：' + withTeam(p.name, teamNameOf(p, tm)) + '（' + (p.hand === 'R' ? '右投' : '左投') + '）' }),
    el('p', { class: 'gl-main', id: 'mu-batter', text: '打者：' + (b ? withTeam(b.name, teamNameOf(b, tm)) : '') + '　' + (pa ? nth + '打席目（記録中）' : '次は ' + nth + '打席目') })
  ];
  const btns = [];
  if (idle && b) btns.push(el('button', { type: 'button', class: 'btn primary', id: 'next-pa-btn', text: '次の打席を始める（' + nth + '打席目）', onclick: startNextPa }));
  if (idle) btns.push(el('button', { type: 'button', class: 'btn', id: 'to-prep-btn', text: '対戦を変える（準備へ）', onclick: function () { switchTab('prep'); } }));
  return el('div', { class: 'card gameline', id: 'matchup-card' }, lines.concat(btns.length ? [el('div', { class: 'btn-row wrap' }, btns)] : []));
}
// 同じ打者の、次の打席を始める（番号は、前の記録から自動。左右は、前の打席のまま）
async function startNextPa() {
  if (R.isSaving || R.state !== 'IDLE') return;
  if (typeof awakeTouch === 'function') awakeTouch();
  const b = curBatterEntry();
  if (!b) return;
  const lastOfBatter = R.pas.filter(function (a) { return a.batterId === b.id; }).pop();
  const paNo = R.pas.reduce(function (m, a) { return Math.max(m, a.paNo); }, 0) + 1;
  const pa = { id: newId('a', Date.now(), Math.random()), gameId: R.game.id, paNo: paNo, batterId: b.id, batterName: b.name, side: lastOfBatter ? lastOfBatter.side : b.side,
    endType: null, outcome: null, startedAt: Date.now(), batterPaNo: nextNthFor(b.id, R.pas) };
  const nl = Object.assign({}, R.game.liveSit, { balls: 0, strikes: 0, openPaId: pa.id });
  const ok = await runSaving(function () { return startPaTx(pa, nl); });
  if (!ok) return;
  R.pas.push(pa); R.game.liveSit = nl; R.state = 'AWAIT_ZONE'; R.draft = null; R.emphasize = false; R.selectedPitchId = null; R.sitOpen = false;
  renderRecord();
}

// ---- 結果・コース・球種（v0.5：① コース → ② 球種 → ③ 結果）----
function resultRows() {
  const live = R.game ? R.game.liveSit : null;
  const b = live ? live.balls : 0;
  return [
    { cap: null, items: [
      { result: 'TAKEN', call: 'B', reaction: 'NONE', label: b >= 3 ? '四球' : 'ボール', sub: null, cls: 'res-TAKEN' },
      { result: 'FOUL', call: null, reaction: null, label: 'ファウル', sub: null, cls: 'res-FOUL' },
      { result: 'HBP', call: null, reaction: null, label: '死球', sub: null, cls: 'res-HBP' },
      { result: 'INPLAY', call: null, reaction: null, label: 'インプレー', sub: null, cls: 'res-INPLAY' }] },
    { cap: null, items: [
      { result: 'TAKEN', call: 'S', reaction: 'NONE', label: '見逃', sub: '無反', cls: 'res-LOOK' },
      { result: 'TAKEN', call: 'S', reaction: 'BAT_OUT', label: '見逃', sub: '反有', cls: 'res-LOOK' },
      { result: 'TAKEN', call: 'B', reaction: 'CHECK', label: '見逃', sub: 'バ止', cls: 'res-LOOK' },
      { result: 'MISS', call: null, reaction: 'TIMED', label: '空振', sub: null, cls: 'res-MISS' },
      { result: 'MISS', call: null, reaction: 'NO_TIMING', label: '空振', sub: '全無', cls: 'res-MISS' }] }
  ];
}
function oppCall(c) { return c === 'S' ? 'B' : 'S'; }
// ［見逃しの判定］の表示：押したコースの位置から決まる判定（［逆にする］で入れ替え）
function judgeNow(d) {
  if (!d || !d.row) return null;
  const z = takenCallFromZone(d.row, d.col);
  return d.flip ? oppCall(z) : z;
}
function buildResultBar() {
  const on = R.state === 'AWAIT_RESULT';
  const d = R.draft || {};
  const j = judgeNow(d);
  const judgeOn = (R.state === 'AWAIT_TYPE' || R.state === 'AWAIT_RESULT') && !!j;
  const head = el('div', { class: 'sec-head' }, [
    el('span', { class: 'sec-t', text: '③ 結果' }),
    el('button', { type: 'button', class: 'btn small judge', id: 'taken-flip', disabled: !judgeOn, 'aria-label': '見逃しの判定を逆にする',
      text: j ? '見逃しの判定：' + (j === 'S' ? 'ストライク' : 'ボール') + (d.flip ? '（逆）' : '') + ' ⇄' : '見逃しの判定：―',
      onclick: function () { if (R.isSaving || !R.draft) return; R.draft.flip = !R.draft.flip; renderRecord(); } })
  ]);
  const rows = [head];
  resultRows().forEach(function (row) {
    rows.push(el('div', { class: 'btn-row res-row' }, row.items.map(function (c) {
      const full = c.label + (c.sub ? '(' + c.sub + ')' : '');
      return el('button', { type: 'button', class: 'btn res ' + c.cls, 'data-result': c.result, 'data-call': c.call || '', 'data-react': c.reaction || '', disabled: !on, 'aria-label': full, onclick: function () { onResultTap(c.result, c.call, c.reaction); } },
        c.sub ? [el('span', { class: 'rl-main', text: c.label }), el('span', { class: 'rl-sub', text: c.sub })] : [el('span', { class: 'rl-main', text: c.label })]);
    })));
  });
  return el('div', { id: 'result-bar', class: 'card sec' + (R.state === 'AWAIT_RESULT' ? ' next' : '') }, rows);
}
function onResultTap(r, call, reaction) {
  if (R.isSaving) return;
  if (R.state !== 'AWAIT_RESULT' || !R.draft) return;
  if (typeof awakeTouch === 'function') awakeTouch();
  const d = R.draft;
  d.result = r;
  d.reaction = reaction || undefined;                                                // 見逃し・空振りの反応
  if (r === 'TAKEN') {
    d.callAuto = !(call === 'B' && reaction === 'NONE');                             // ［ボール］以外の見逃しは、押したコースの位置で判定する（［判定を逆にする］で入れ替え。v0.3.4）
    d.takenCall = d.callAuto ? judgeNow(d) : 'B';
  } else { d.callAuto = false; d.takenCall = undefined; }
  if (r === 'TAKEN' || r === 'MISS' || r === 'HBP') { commitPitch(); return; }
  if (r === 'FOUL') { R.state = 'AWAIT_FOUL'; renderRecord(); return; }
  d.kind = null; d.dir = null; d.outcome = null; d.outsAdded = null;
  R.state = 'AWAIT_INPLAY'; renderRecord();
}
// ゾーンのとなりに出す、対戦打者の絵（動かない。左右どちらの打席かが分かる）
function batterFigure(side) {
  if (!side) return null;
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('class', 'zone-batter ' + (side === 'L' ? 'l' : 'r'));
  drawBatterOnly(svg, side);
  return svg;
}
function buildZone() {
  const pa = curPa();
  const side = pa ? pa.side : null;
  const on = inputOn();
  const d = R.draft;
  const rows = [];
  for (let r = 1; r <= 5; r++) {
    for (let c = 1; c <= 5; c++) {
      const sel = d && d.row === r && d.col === c;
      rows.push(el('button', { type: 'button', class: 'cell ' + (isStrikeZone(r, c) ? 'in' : 'out') + (sel ? ' sel' : ''), 'data-row': r, 'data-col': c, disabled: !on,
        'aria-label': (side ? zoneLabel(r, c, side) : '行' + r + '列' + c), 'aria-pressed': sel ? 'true' : 'false', text: sel ? '●' : '', onclick: function () { onZoneTap(r, c); } }));
    }
  }
  const cap = el('p', { class: 'zone-cap ' + (side === 'L' ? 'left' : 'right') }, [
    el('span', { class: 'sec-t', text: '① コース（投手視点）' }),
    side ? el('span', { class: 'zone-in-note', text: side === 'R' ? '内角側 ▶' : '◀ 内角側' }) : null
  ]);
  return el('div', { id: 'sec-zone', class: 'card sec' + (R.state === 'AWAIT_ZONE' ? ' next' : '') }, [
    el('div', { class: 'zone-row' + (side === 'L' ? ' left' : '') }, [el('div', { class: 'zone-col' }, [cap, el('div', { id: 'zone-grid', class: 'zone' }, rows)]), batterFigure(side)])
  ]);
}
function onZoneTap(row, col) {
  if (R.isSaving) return;
  if (!inputOn()) return;
  if (typeof awakeTouch === 'function') awakeTouch();
  if (!R.draft) R.draft = { pitchId: newId('p', Date.now(), Math.random()) };         // 球のIDは、入力を始めた時点で1つ作る
  R.draft.row = row; R.draft.col = col;
  R.state = R.draft.pitchType ? 'AWAIT_RESULT' : 'AWAIT_TYPE';                       // 球種が入っていれば、結果へ。選び直しでも、先へ進める
  renderRecord();
}
function buildTypeBar() {
  const st = R.state;
  const on = st === 'AWAIT_TYPE' || st === 'AWAIT_RESULT';
  const sel = R.draft ? R.draft.pitchType : null;
  return el('div', { id: 'sec-type', class: 'card sec' + (st === 'AWAIT_TYPE' ? ' next' : '') }, [
    el('div', { class: 'btn-row wrap type-row' }, curPitcher().pitchTypes.map(function (code) {
      const t = typeInfo(code);
      const prev = !sel && R.lastPitchType === code;
      return el('button', { type: 'button', class: 'btn ptype' + (sel === code ? ' on' : '') + (prev ? ' prev' : ''), 'data-type': code, disabled: !on, 'aria-pressed': sel === code ? 'true' : 'false', 'aria-label': '② 球種：' + t.name, style: { borderTopColor: t.color }, onclick: function () { onPitchTypeTap(code); } }, [
        el('span', { class: 'pt-name', text: t.name })
      ]);
    }))
  ]);
}

// ---- 球種・ファウル・インプレー ----
function buildStepArea() {
  const st = R.state;
  const box = el('div', { id: 'step-area', class: 'card' });
  const d = R.draft;
  if (st === 'AWAIT_FOUL') {
    box.appendChild(el('h2', { text: 'ファウルの種類' }));
    box.appendChild(el('div', { class: 'btn-row wrap' }, FOUL_ORDER.map(function (f) {
      return el('button', { type: 'button', class: 'btn', 'data-foul': f, text: FOUL_LABEL[f], onclick: function () { onFoulTypeTap(f); } });
    })));
  } else if (st === 'AWAIT_FOUL_DIR') {
    box.appendChild(el('h2', { text: 'ファウルの方向' }));
    box.appendChild(el('div', { class: 'btn-row wrap' }, FOULDIR_ORDER.map(function (f) {
      return el('button', { type: 'button', class: 'btn', 'data-fouldir': f, text: FOULDIR_LABEL[f], onclick: function () { onFoulDirTap(f); } });
    })));
  } else if (st === 'AWAIT_INPLAY') {
    box.appendChild(buildInplayPanel());
  } else if (st === 'AWAIT_OUTS') {
    box.appendChild(el('h2', { text: MSG.ASK_OUTS }));
    box.appendChild(el('div', { class: 'btn-row' }, [0, 1, 2].map(function (n) {
      return el('button', { type: 'button', class: 'btn big', 'data-outs': n, text: String(n), onclick: function () { onOutsAddedTap(n); } });
    })));
    box.appendChild(el('p', { class: 'sub', text: '結果：' + OUTCOME_LABEL[d.outcome] }));
    box.appendChild(el('div', { class: 'btn-row' }, [el('button', { type: 'button', class: 'btn small', text: '結果を選び直す', onclick: function () { R.draft.outcome = null; R.state = 'AWAIT_INPLAY'; renderRecord(); } })]));
  }
  return box;
}
function onPitchTypeTap(code) {
  if (R.isSaving) return;
  if (R.state !== 'AWAIT_TYPE' && R.state !== 'AWAIT_RESULT') return;
  if (typeof awakeTouch === 'function') awakeTouch();
  R.draft.pitchType = code;
  R.state = 'AWAIT_RESULT';
  renderRecord();
}
function onFoulTypeTap(t) {
  if (R.isSaving || R.state !== 'AWAIT_FOUL') return;
  if (typeof awakeTouch === 'function') awakeTouch();
  const pa = curPa();
  R.draft.foulType = t;
  if (t === 'OTHER') { R.state = 'AWAIT_FOUL_DIR'; renderRecord(); return; }
  R.draft.foulDir = foulDirAuto(t, pa.side);
  commitPitch();
}
function onFoulDirTap(dir) {
  if (R.isSaving || R.state !== 'AWAIT_FOUL_DIR') return;
  if (typeof awakeTouch === 'function') awakeTouch();
  R.draft.foulDir = dir;
  commitPitch();
}
function buildInplayPanel() {
  const d = R.draft;
  const pa = curPa();
  const hints = d.kind ? (OUTCOME_HINT[d.kind] || []) : [];
  const field = el('div', { id: 'field-diagram', class: 'field-grid', role: 'group', 'aria-label': '打球の方向' });
  FIELD_ROWS.forEach(function (row) {
    row.forEach(function (dir) {
      if (!dir) { field.appendChild(el('span', { class: 'field-gap' })); return; }
      field.appendChild(el('button', { type: 'button', class: 'fd' + (d.dir === dir ? ' on' : ''), 'data-dir': dir, 'aria-pressed': d.dir === dir ? 'true' : 'false', text: DIR_LABEL[dir], onclick: function () { onInplayTap('dir', dir); } }));
    });
  });
  const po = (d.dir && pa) ? pullOppo(d.dir, pa.side) : null;
  return el('div', { class: 'inplay' }, [
    el('h2', { text: 'A．打球の種類' }),
    el('div', { class: 'btn-row wrap' }, KIND_ORDER.map(function (k) { return el('button', { type: 'button', class: 'btn' + (d.kind === k ? ' on' : ''), 'data-kind': k, 'aria-pressed': d.kind === k ? 'true' : 'false', text: KIND_LABEL[k], onclick: function () { onInplayTap('kind', k); } }); })),
    el('h2', { text: 'B．方向（下が本塁・上が中堅）' }),
    field,
    po ? el('p', { class: 'sub', text: '→ ' + (po === 'PULL' ? '引っ張り' : (po === 'OPPO' ? '流し' : '中央')) }) : null,
    el('h2', { text: 'C．結果（押すと記録して終わり）' }),
    el('div', { class: 'btn-row wrap' }, OUTCOME_ORDER.map(function (o) {
      return el('button', { type: 'button', class: 'btn' + (d.outcome === o ? ' on' : '') + (hints.indexOf(o) >= 0 ? ' hint' : ''), 'data-outcome': o, 'aria-pressed': d.outcome === o ? 'true' : 'false', text: OUTCOME_LABEL[o], onclick: function () { onInplayTap('outcome', o); } });
    }))
  ]);
}
// 打球のA（種類）・B（方向）は先に押す。C（結果）を押した時点で、Cが失策・野選・打撃妨害なら「アウトの数」へ、ほかは保存
function onInplayTap(part, value) {
  if (R.isSaving || R.state !== 'AWAIT_INPLAY') return;
  if (typeof awakeTouch === 'function') awakeTouch();
  R.draft[part] = value;
  if (part === 'outcome') { onInplayCommit(); return; }          // C（結果）を押したら、その打席の記録を終える。A・Bを押していなければ「不明」で残す
  renderRecord();
}
function onInplayCommit() {
  const d = R.draft;
  if (d.outcome === 'ERR' || d.outcome === 'FC' || d.outcome === 'INTERF') { R.state = 'AWAIT_OUTS'; renderRecord(); return; }
  d.outsAdded = null;
  commitPitch();
}
function onOutsAddedTap(n) {
  if (R.isSaving || R.state !== 'AWAIT_OUTS') return;
  if (typeof awakeTouch === 'function') awakeTouch();
  R.draft.outsAdded = n;
  commitPitch();
}

// ---- 1球の保存 ----
async function commitPitch() {
  if (R.isSaving) return;
  const d = R.draft; const pa = curPa(); const live = R.game.liveSit;
  if (!d || !pa) return;
  const seq = R.pitches.reduce(function (m, p) { return Math.max(m, p.seq); }, 0) + 1;
  const isInplay = d.result === 'INPLAY';
  const pitch = {
    id: d.pitchId, gameId: R.game.id, paId: pa.id, seq: seq, paSeq: paPitchCount(pa.id) + 1,
    pitcher: { name: curPitcher().name, hand: curPitcher().hand },
    row: d.row, col: d.col, pitchType: d.pitchType, result: d.result,
    takenCall: d.result === 'TAKEN' ? d.takenCall : null,
    reaction: (d.result === 'TAKEN' || d.result === 'MISS') ? (d.reaction || (d.result === 'TAKEN' ? 'NONE' : 'TIMED')) : null,
    foulType: d.result === 'FOUL' ? d.foulType : null,
    foulDir: d.result === 'FOUL' ? (d.foulDir === undefined ? null : d.foulDir) : null,
    inplay: isInplay ? { kind: d.kind, dir: d.dir, outcome: d.outcome, outsAdded: (d.outcome === 'ERR' || d.outcome === 'FC' || d.outcome === 'INTERF') ? d.outsAdded : null } : null,
    marks: [],
    sit: { inning: live.inning, half: live.half, outs: live.outs, runners: live.runners, balls: live.balls, strikes: live.strikes },
    sitEdited: !!live.edited, memo: '', createdAt: Date.now()
  };
  const cnt = applyPitchToCount(live.balls, live.strikes, { result: d.result, takenCall: pitch.takenCall, caught: false });
  const newPa = Object.assign({}, pa, { endType: cnt.paEnd, outcome: isInplay ? d.outcome : null });
  let nl;
  if (cnt.paEnd) {
    const adv = advanceSituation({ inning: live.inning, half: live.half, outs: live.outs, runners: live.runners }, cnt.paEnd, newPa.outcome, pitch.inplay ? pitch.inplay.outsAdded : null);
    nl = { inning: adv.inning, half: adv.half, outs: adv.outs, runners: adv.runners, balls: 0, strikes: 0, openPaId: null, edited: false };
  } else {
    nl = Object.assign({}, live, { balls: cnt.balls, strikes: cnt.strikes, edited: false });
  }
  const ok = await runSaving(function () { return savePitchTx(pitch, newPa, nl); });
  if (!ok) return;                                  // 失敗：入力（R.draft）と帯は、そのまま残す
  R.pitches.push(pitch);
  R.pas = R.pas.map(function (a) { return a.id === newPa.id ? newPa : a; });
  R.game.liveSit = nl;
  R.lastPitchType = d.pitchType;
  R.draft = null; R.editing = null; R.emphasize = false; R.sitOpen = false;
  R.state = cnt.paEnd ? 'IDLE' : 'AWAIT_ZONE';
  R.selectedPitchId = pitch.id;
  showNotice('', false);
  renderRecord();
  const bar = document.getElementById('situation-bar');
  if (bar) { bar.classList.add('flash'); if (_flashTimer) clearTimeout(_flashTimer); _flashTimer = setTimeout(function () { const b = document.getElementById('situation-bar'); if (b) b.classList.remove('flash'); }, 700); }
}

// ---- 取り消し・打席を閉じる（5.10）----
function buildUndoRow() {
  const hasPitch = R.pitches.length > 0;
  const pa = curPa();
  const emptyOpen = pa && paPitchCount(pa.id) === 0;
  const lastPa = R.pas[R.pas.length - 1];
  const canReopen = !pa && lastPa && lastPa.endType === 'SKIPPED';
  const canUndo = !!R.draft || emptyOpen || canReopen || hasPitch;
  const canClose = R.state === 'AWAIT_ZONE' && !R.draft && pa && paPitchCount(pa.id) >= 1;
  return el('div', { class: 'btn-row undo-row' }, [
    el('button', { type: 'button', class: 'btn undo', id: 'undo-btn', text: '直前の1球を取り消す', disabled: !canUndo, onclick: undoLastPitch }),
    canClose ? el('button', { type: 'button', class: 'btn', id: 'close-pa-btn', text: '打席を閉じる', onclick: closePa }) : null
  ]);
}
// 上から見て、当てはまる最初の1つだけ行う
async function undoLastPitch() {
  if (R.isSaving || !R.game) return;
  if (typeof awakeTouch === 'function') awakeTouch();
  if (R.draft) {                                                      // ① 入力の途中を捨てる
    R.draft = null; R.state = R.game.liveSit.openPaId ? 'AWAIT_ZONE' : 'IDLE'; renderRecord(); return;
  }
  const pa = curPa();
  const lastPa = R.pas[R.pas.length - 1];
  let op = null;
  if (pa && paPitchCount(pa.id) === 0) op = function () { return deleteEmptyPaTx(R.game.id); };           // ② 球のない打席を消す
  else if (!pa && lastPa && lastPa.endType === 'SKIPPED') op = function () { return reopenPaTx(R.game.id); };   // ③ 閉じた打席を開き直す
  else if (R.pitches.length > 0) op = function () { return deleteLastPitchTx(R.game.id); };               // ④ 最後の1球を消す
  if (!op) return;
  const ok = await runSaving(op);
  if (!ok) return;
  try { await reloadGame(); } catch (e) { showNotice(MSG.SAVE_FAIL(e.message), true); return; }
  R.selectedPitchId = null; R.emphasize = false;
  showNotice('', false);
  renderRecord();
}
async function closePa() {
  if (R.isSaving || R.state !== 'AWAIT_ZONE' || R.draft) return;
  if (typeof awakeTouch === 'function') awakeTouch();
  const pa = curPa();
  if (!pa || paPitchCount(pa.id) < 1) return;
  let res = null;
  const ok = await runSaving(async function () { res = await closePaTx(R.game.id); });
  if (!ok) return;
  R.pas = R.pas.map(function (a) { return a.id === pa.id ? Object.assign({}, a, { endType: 'SKIPPED' }) : a; });
  R.game.liveSit = res.liveSit; R.state = 'IDLE'; R.draft = null; R.emphasize = true;
  renderRecord();
}

// ---- 直近の球と印（5.5のD）----
function pitchSummary(p) {
  const pa = R.pas.find(function (a) { return a.id === p.paId; });
  const side = pa ? pa.side : 'R';
  let s = '#' + p.seq + ' ' + (pa ? pa.batterName : '') + ' ' + RESULT_LABEL[p.result] + reactSuffix(p) + '・' + zoneLabel(p.row, p.col, side);
  if (p.result === 'TAKEN') s += '（' + (p.takenCall === 'S' ? 'ストライク' : 'ボール') + '）';
  if (p.result === 'FOUL' && p.foulType) s += '・' + FOUL_LABEL[p.foulType];
  if (p.inplay) {
    s += '・' + kindText(p.inplay) + '・' + dirText(p.inplay) + '・' + OUTCOME_LABEL[p.inplay.outcome];
    if (Number.isInteger(p.inplay.outsAdded)) s += '（アウト+' + p.inplay.outsAdded + '）';
  }
  if (p.sitEdited) s += '　※帯を直した';
  return s;
}
function buildRecentList() {
  const rows = R.pitches.slice(-RECENT_PITCH_ROWS).reverse();
  const box = el('div', { class: 'card', id: 'recent' }, [el('h2', { text: '直近の球（押すと印を付けられます）' })]);
  if (rows.length === 0) { box.appendChild(el('p', { class: 'sub', text: 'まだ球がありません' })); return box; }
  const list = el('div', { class: 'recent-list' });
  rows.forEach(function (p) {
    const t = typeInfo(p.pitchType);
    const sel = R.selectedPitchId === p.id;
    const item = el('div', { class: 'recent-item' + (sel ? ' sel' : '') }, [
      el('button', { type: 'button', class: 'recent-row', 'data-pitch': p.id, onclick: function () { R.selectedPitchId = sel ? null : p.id; renderRecord(); } }, [
        el('span', { class: 'dot', style: { background: t.color }, text: t.code }),
        el('span', { class: 'recent-text', text: pitchSummary(p) + (p.marks.length ? '　【' + p.marks.map(function (m) { return MARK_LABEL[m]; }).join('・') + '】' : '') })
      ])
    ]);
    if (sel) item.appendChild(buildMarkButtons(p));
    list.appendChild(item);
  });
  box.appendChild(list);
  return box;
}
function buildMarkButtons(p) {
  const lastSeq = R.pitches.length ? R.pitches[R.pitches.length - 1].seq : 0;
  const pa = R.pas.find(function (a) { return a.id === p.paId; });
  const paMax = R.pitches.filter(function (x) { return x.paId === p.paId; }).reduce(function (m, x) { return Math.max(m, x.paSeq); }, 0);
  const avail = MARK_ORDER.filter(function (m) {
    if (p.marks.indexOf(m) >= 0) return true;                                      // すでに付いている印は、外せるように出す
    if (m === 'CAUGHT_OUT') return p.result === 'FOUL' && p.paSeq === paMax && pa && (pa.endType === null || pa.endType === 'CAUGHT_FOUL') && (p.seq === lastSeq);
    if (m === 'NICE_PLAY') return p.result === 'INPLAY' || p.result === 'FOUL';       // 好守：打球があった球だけ
    if (BUNT_MARKS.indexOf(m) >= 0) return p.result === 'INPLAY' && !!p.inplay && p.inplay.kind === 'BUNT';   // バントの種類：バントで転がした球だけ
    if (m === 'DROPPED_K') return pa && pa.endType === 'K' && p.paSeq === paMax && (p.result === 'MISS' || (p.result === 'TAKEN' && p.takenCall === 'S'));   // 振り逃げ：三振の球だけ
    if (m === 'IBB') return pa && pa.endType === 'BB' && p.paSeq === paMax && p.result === 'TAKEN';                                        // 敬遠：四球の球だけ
    return true;
  });
  if (avail.length === 0) return el('p', { class: 'sub tiny', text: 'この球に付けられる印はありません' });
  return el('div', { class: 'btn-row wrap marks' }, avail.map(function (m) {
    const on = p.marks.indexOf(m) >= 0;
    return el('button', { type: 'button', class: 'btn small' + (on ? ' on' : ''), 'data-mark': m, 'aria-pressed': on ? 'true' : 'false', text: MARK_LABEL[m], onclick: function () { addMark(p.id, m); } });
  }));
}
// 印を付ける・外す（もう一度押すと外れる）
async function addMark(pitchId, mark) {
  if (R.isSaving) return;
  if (typeof awakeTouch === 'function') awakeTouch();
  const p = R.pitches.find(function (x) { return x.id === pitchId; });
  if (!p) return;
  let marks = p.marks.slice();
  const i = marks.indexOf(mark);
  if (i >= 0) marks.splice(i, 1);
  else {
    if (BUNT_MARKS.indexOf(mark) >= 0) marks = marks.filter(function (m) { return BUNT_MARKS.indexOf(m) < 0; });
    marks.push(mark);
  }
  let res = null;
  const ok = await runSaving(async function () { res = await updatePitchMarksTx(pitchId, marks); });
  if (!ok) return;
  try { await reloadGame(); } catch (e) { showNotice(MSG.SAVE_FAIL(e.message), true); return; }
  showNotice('', false);
  renderRecord();
}
