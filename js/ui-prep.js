'use strict';
// ui-prep.js（球録 v0.4）準備タブ：チーム・選手（投手の球種つき）の登録と、対戦（日付・投手・打者・何打席目）の設定。
// ［記録へ進む］で、試合と打席を作り、記録タブへ移る（5.12）。利用者が入れた文字は、すべて textContent で出す

const PREP = {
  teams: [], players: [], games: [],
  loadErr: null,
  sel: { gameId: 'NEW', date: '', pitcherId: '', batterId: '', side: 'R', nth: 1, nthTouched: false },   // 対戦の設定の、いまの選び
  selData: null,                       // 選んだ試合の { game, pas }（新しい試合のときは null）
  open: { teams: false, players: false },
  editing: null,                       // 選手の入力欄：null（閉じている）| 'NEW'（追加）| 選手のID（直す）
  filterTeam: 'ALL',                   // 選手の一覧の絞り込み：'ALL' | 'NONE'（所属なし）| チームのID
  msg: { text: '', error: false }
};

function prepTeamsById() { const m = {}; PREP.teams.forEach(function (t) { m[t.id] = t; }); return m; }
function prepPlayer(id) { for (const p of PREP.players) if (p.id === id) return p; return null; }
function prepTeamName(teamId) { const t = teamId ? prepTeamsById()[teamId] : null; return t ? t.name : ''; }
function handLabel(h, kind) { return kind === 'throw' ? (h === 'R' ? '右投' : '左投') : (h === 'R' ? '右打席' : '左打席'); }
function typeNames(codes) { return codes.map(function (c) { return typeInfo(c).name; }).join('・'); }

function prepNotice(text, isError) {
  PREP.msg = { text: text || '', error: !!isError };
  const n = document.getElementById('prep-notice');
  if (n) { n.textContent = PREP.msg.text; n.hidden = !PREP.msg.text; n.className = 'notice' + (isError ? ' error' : ''); }
}
// 保存などを、二重に走らせずに行う（記録タブの runSaving と同じ。R.isSaving を共有する）
async function prepSaving(fn) {
  if (R.isSaving) return false;
  R.isSaving = true;
  const p = document.getElementById('panel-prep');
  if (p) p.classList.add('busy');
  try { await fn(); return true; }
  catch (e) { prepNotice(MSG.SAVE_FAIL(e && e.message ? e.message : String(e)), true); return false; }
  finally { R.isSaving = false; const q = document.getElementById('panel-prep'); if (q) q.classList.remove('busy'); }
}

// ---- 読み込み ----
async function prepLoad() {
  const r = await listRoster();
  PREP.teams = r.teams; PREP.players = r.players;
  const lg = await listGames();
  PREP.games = lg.games.slice(0, PREP_GAME_LIST_MAX);
  if (R.game && !PREP.games.some(function (g) { return g.id === R.game.id; })) PREP.games.unshift(R.game);
  R.types = await getPitchTypes();
}
// 対戦の設定の選びを、いまの記録タブの試合から作り直す（タブを開いたとき）
function prepResetSel() {
  const g = R.game;
  PREP.sel = { gameId: g ? g.id : 'NEW', date: g ? g.date : dayStr(new Date()), pitcherId: '', batterId: '', side: 'R', nth: 1, nthTouched: false };
  PREP.selData = g ? { game: g, pas: R.pas } : null;
  if (g) {
    const lp = g.pitchers[g.pitchers.length - 1];
    const py = lp ? (prepPlayer(lp.playerId) || prepFindByName(lp.name, 'P')) : null;
    if (py && py.isPitcher) PREP.sel.pitcherId = py.id;
    const lastPa = R.pas.length ? R.pas[R.pas.length - 1] : null;
    const be = lastPa ? g.batters.find(function (b) { return b.id === lastPa.batterId; }) : g.batters[g.batters.length - 1];
    const by = be ? (prepPlayer(be.playerId) || prepFindByName(be.name, 'B')) : null;
    if (by && by.isBatter) { PREP.sel.batterId = by.id; PREP.sel.side = by.side; }
  }
  PREP.sel.nth = prepDefaultNth();
}
function prepFindByName(name, role) {      // 名前が1人にしか合わないときだけ、その選手
  const hit = PREP.players.filter(function (p) { return p.name === name && (role === 'P' ? p.isPitcher : p.isBatter); });
  return hit.length === 1 ? hit[0] : null;
}
// 選んだ打者の、次の打席の番号（その試合に、その打者がまだいなければ 1）
function prepDefaultNth() {
  const by = prepPlayer(PREP.sel.batterId);
  if (!by || !PREP.selData) return 1;
  const entry = findGameBatter(PREP.selData.game, by);
  return entry ? nextNthFor(entry.id, PREP.selData.pas) : 1;
}

async function renderPrep(reset) {
  const panel = document.getElementById('panel-prep');
  if (!panel) return;
  try {
    await prepLoad();
    PREP.loadErr = null;
    if (reset) prepResetSel();
    else {                                                   // 登録が変わったあと：消えた選手を、選びから外す
      if (PREP.sel.pitcherId && !prepPlayer(PREP.sel.pitcherId)) PREP.sel.pitcherId = '';
      if (PREP.sel.batterId && !prepPlayer(PREP.sel.batterId)) PREP.sel.batterId = '';
    }
  } catch (e) { PREP.loadErr = e; }
  drawPrep();
}

// ---- 画面 ----
function drawPrep() {
  const panel = document.getElementById('panel-prep');
  if (!panel) return;
  panel.textContent = '';
  const stack = el('div', { class: 'stack' });
  if (PREP.loadErr) {
    stack.appendChild(el('p', { class: 'notice error', text: (PREP.loadErr.code === 'NO_IDB') ? MSG.NO_DB : (PREP.loadErr.code === 'VERSION' ? MSG.NEWER_DB : MSG.SAVE_FAIL(PREP.loadErr.message || '不明')) }));
    panel.appendChild(stack); return;
  }
  stack.appendChild(el('p', { id: 'prep-notice', class: 'notice' + (PREP.msg.error ? ' error' : ''), text: PREP.msg.text, hidden: !PREP.msg.text, role: 'status' }));
  stack.appendChild(buildMatchupForm());
  stack.appendChild(buildTeamsCard());
  stack.appendChild(buildPlayersCard());
  panel.appendChild(stack);
}

// 選手の選び（チームごとにまとめる。optgroup）。role：'P'（投手）| 'B'（打者）
function playerSelect(id, role, value, label) {
  const sel = el('select', { id: id, 'aria-label': label });
  sel.appendChild(el('option', { value: '', text: '（選んでください）' }));
  const mine = PREP.players.filter(function (p) { return role === 'P' ? p.isPitcher : p.isBatter; });
  const groups = PREP.teams.map(function (t) { return { name: t.name, list: mine.filter(function (p) { return p.teamId === t.id; }) }; });
  groups.push({ name: '所属なし', list: mine.filter(function (p) { return p.teamId === null || !prepTeamsById()[p.teamId]; }) });
  groups.forEach(function (g) {
    if (g.list.length === 0) return;
    sel.appendChild(el('optgroup', { label: g.name }, g.list.map(function (p) {
      return el('option', { value: p.id, text: p.name + '（' + (role === 'P' ? handLabel(p.throwHand, 'throw') : handLabel(p.side, 'side')) + '）' });
    })));
  });
  sel.value = value;
  return sel;
}
function pitcherInfoText(id) {
  const p = prepPlayer(id);
  if (!p) return '';
  return withTeam(p.name, prepTeamName(p.teamId)) + '　' + handLabel(p.throwHand, 'throw') + '　球種：' + typeNames(p.pitchTypes);
}
function batterInfoText(id) {
  const p = prepPlayer(id);
  return p ? withTeam(p.name, prepTeamName(p.teamId)) : '';
}
function gameOptionText(g) {
  const p = g.pitchers[g.pitchers.length - 1];
  return g.date.slice(5).replace('-', '/') + '　' + withTeam(p.name, teamNameOf(p, prepTeamsById()));
}

function buildMatchupForm() {
  const locked = !!(R.game && R.game.liveSit.openPaId);
  const noP = PREP.players.filter(function (p) { return p.isPitcher; }).length === 0;
  const noB = PREP.players.filter(function (p) { return p.isBatter; }).length === 0;
  if (locked) {
    return el('div', { class: 'card', id: 'matchup-form' }, [
      el('h2', { text: '対戦の設定' }),
      el('p', { class: 'notice warn', id: 'prep-locked', text: '打席の途中です。記録タブで、打席を終えてから、対戦を変えられます。' }),
      el('button', { type: 'button', class: 'btn primary wide', id: 'pp-back-record', text: '記録タブへ戻る', onclick: function () { switchTab('record'); } })
    ]);
  }
  const s = PREP.sel;
  const gameSel = el('select', { id: 'pp-game', 'aria-label': '試合' }, [el('option', { value: 'NEW', text: '新しい試合を始める' })].concat(PREP.games.map(function (g) { return el('option', { value: g.id, text: gameOptionText(g) }); })));
  gameSel.value = s.gameId;
  const dateIn = el('input', { type: 'date', id: 'pp-date', value: s.date });
  const pSel = playerSelect('pp-pitcher', 'P', s.pitcherId, '投手');
  const bSel = playerSelect('pp-batter', 'B', s.batterId, '打者');
  const pInfo = el('p', { id: 'pp-pitcher-info', class: 'sub tiny', text: pitcherInfoText(s.pitcherId) });
  const nthIn = el('input', { type: 'number', id: 'pp-nth', min: 1, max: PA_NO_MAX, step: 1, inputmode: 'numeric', value: String(s.nth), 'aria-label': '何打席目' });
  const hint = [];
  if (noP) hint.push('投手が登録されていません。下の「選手の登録」で、投手を登録してください。');
  if (noB) hint.push('打者が登録されていません。下の「選手の登録」で、打者を登録してください。');
  gameSel.addEventListener('change', function () { onPrepGameChange(gameSel.value); });
  dateIn.addEventListener('change', function () { PREP.sel.date = dateIn.value; });
  pSel.addEventListener('change', function () { PREP.sel.pitcherId = pSel.value; pInfo.textContent = pitcherInfoText(pSel.value); });
  bSel.addEventListener('change', function () {
    PREP.sel.batterId = bSel.value;
    const by = prepPlayer(bSel.value);
    if (by) { PREP.sel.side = by.side; const r = document.querySelector('input[name="ppSide"][value="' + by.side + '"]'); if (r) r.checked = true; }
    if (!PREP.sel.nthTouched) { PREP.sel.nth = prepDefaultNth(); nthIn.value = String(PREP.sel.nth); }
  });
  nthIn.addEventListener('input', function () { const n = parseInt(nthIn.value, 10); if (Number.isInteger(n)) { PREP.sel.nth = n; PREP.sel.nthTouched = true; } });
  const sideRadios = el('span', { class: 'radios' }, ['R', 'L'].map(function (v) {
    const r = el('input', { type: 'radio', name: 'ppSide', value: v, checked: s.side === v });
    r.addEventListener('change', function () { if (r.checked) PREP.sel.side = v; });
    return el('label', { class: 'rad' }, [r, el('span', { text: handLabel(v, 'side') })]);
  }));
  return el('div', { class: 'card', id: 'matchup-form' }, [
    el('h2', { text: '対戦の設定' }),
    hint.length ? el('p', { class: 'notice warn', id: 'prep-hint', text: hint.join(' ') }) : null,
    el('label', { class: 'field' }, [el('span', { text: '試合' }), gameSel]),
    el('label', { class: 'field' }, [el('span', { text: '日付' }), dateIn]),
    el('label', { class: 'field' }, [el('span', { text: '投手' }), pSel]),
    pInfo,
    el('label', { class: 'field' }, [el('span', { text: '打者' }), bSel]),
    el('div', { class: 'field' }, [el('span', { text: 'この打席の左右（両打ちは、ここで直す）' }), sideRadios]),
    el('label', { class: 'field' }, [el('span', { text: '何打席目' }), nthIn]),
    el('p', { class: 'sub tiny', text: '同じ打者の次の打席は、前の記録から自動で「N+1打席目」になります。数字は直せます。' }),
    el('button', { type: 'button', class: 'btn primary wide', id: 'pp-go', text: '記録へ進む', onclick: prepGo })
  ]);
}

async function onPrepGameChange(gameId) {
  PREP.sel.gameId = gameId;
  PREP.sel.nthTouched = false;
  try {
    if (gameId === 'NEW') { PREP.selData = null; PREP.sel.date = dayStr(new Date()); }
    else if (R.game && R.game.id === gameId) { PREP.selData = { game: R.game, pas: R.pas }; PREP.sel.date = R.game.date; }
    else {
      const d = await loadGame(gameId);
      if (!d || !isReadableGame(d.game)) { PREP.selData = null; prepNotice('その試合が読めません', true); return; }
      PREP.selData = { game: d.game, pas: d.pas }; PREP.sel.date = d.game.date;
    }
  } catch (e) { prepNotice(MSG.SAVE_FAIL(e.message || '不明'), true); return; }
  PREP.sel.nth = prepDefaultNth();
  const di = document.getElementById('pp-date'); if (di) di.value = PREP.sel.date;
  const ni = document.getElementById('pp-nth'); if (ni) ni.value = String(PREP.sel.nth);
}

// ［記録へ進む］：試合（なければ作る）・投手・打者を決め、打席を作って、記録タブへ移る
async function prepGo() {
  if (R.isSaving) return;
  const s = PREP.sel;
  const pitcher = prepPlayer(s.pitcherId), batter = prepPlayer(s.batterId);
  if (!pitcher) { prepNotice('投手を選んでください', true); return; }
  if (!batter) { prepNotice('打者を選んでください', true); return; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s.date || '')) { prepNotice('日付を入れてください', true); return; }
  const nth = parseInt(String(s.nth), 10);
  if (!Number.isInteger(nth) || nth < 1 || nth > PA_NO_MAX) { prepNotice('何打席目かは、1〜' + PA_NO_MAX + ' の数で入れてください', true); return; }
  let game, pas, pitches;
  try {
    if (s.gameId === 'NEW') {
      game = { id: newId('g', Date.now(), Math.random()), date: s.date, pitchers: [], batters: [],
        liveSit: { inning: 1, half: 'T', outs: 0, runners: 0, balls: 0, strikes: 0, openPaId: null, edited: false }, batterSeq: 0, createdAt: Date.now(), note: '' };
      pas = []; pitches = [];
    } else if (R.game && R.game.id === s.gameId) {
      game = JSON.parse(JSON.stringify(R.game)); pas = R.pas.slice(); pitches = R.pitches;
    } else {
      const d = await loadGame(s.gameId);
      if (!d || !isReadableGame(d.game)) { prepNotice('その試合が読めません', true); return; }
      game = d.game; pas = d.pas; pitches = d.pitches;
    }
  } catch (e) { prepNotice(MSG.SAVE_FAIL(e.message || '不明'), true); return; }
  if (game.liveSit.openPaId) {                     // 別の試合に、途中の打席が残っているとき：その試合を開いて、記録タブで続ける
    await openGameById(game.id); await recordRefreshAfterPrep();
    switchTab('record'); showNotice('その試合には、途中の打席があります。続きを記録してください', false);
    return;
  }
  game.date = s.date;
  const tName = function (p) { return prepTeamName(p.teamId); };
  if (pitcherNeedsEntry(game, pitcher)) {
    game.pitchers.push({ name: pitcher.name, hand: pitcher.throwHand, pitchTypes: pitcher.pitchTypes.slice(), playerId: pitcher.id, teamId: pitcher.teamId, teamName: tName(pitcher) });
  }
  let entry = findGameBatter(game, batter);
  if (!entry) {
    if (game.batters.length >= GAME_BATTER_MAX) { prepNotice('1試合に出せる打者は ' + GAME_BATTER_MAX + ' 人までです。新しい試合にしてください', true); return; }
    game.batterSeq += 1;                                                    // 前のIDは使い回さない
    entry = { id: 'b' + game.batterSeq, name: batter.name, side: batter.side, playerId: batter.id, teamId: batter.teamId, teamName: tName(batter) };
    game.batters.push(entry);
  } else {                                                                  // 同じ打者：選手との結び付き・チームを、いまの登録に合わせる
    entry.playerId = batter.id; entry.teamId = batter.teamId; entry.teamName = tName(batter);
  }
  const paNo = pas.reduce(function (m, a) { return Math.max(m, a.paNo); }, 0) + 1;
  const pa = { id: newId('a', Date.now(), Math.random()), gameId: game.id, paNo: paNo, batterId: entry.id, batterName: entry.name, side: s.side === 'L' ? 'L' : 'R',
    endType: null, outcome: null, startedAt: Date.now(), batterPaNo: nth };
  game.liveSit = Object.assign({}, game.liveSit, { balls: 0, strikes: 0, openPaId: pa.id });
  const ok = await prepSaving(function () { return startMatchupTx(game, pa); });
  if (!ok) return;
  R.game = game; R.pas = pas.concat([pa]); R.pitches = pitches;
  R.state = 'AWAIT_RESULT'; R.draft = null; R.editing = null; R.emphasize = false; R.selectedPitchId = null; R.showSit = false;
  const last = pitches[pitches.length - 1];
  R.lastPitchType = last ? last.pitchType : pitcher.pitchTypes[0];
  try { localStorage.setItem(LS_LAST_GAME, game.id); } catch (e) { /* 何もしない */ }
  prepNotice('', false);
  showNotice('', false);
  renderRecord();
  switchTab('record');
  if (typeof awakeRefresh === 'function') awakeRefresh();
}
async function recordRefreshAfterPrep() { try { await refreshReminders(); } catch (e) { /* 催促が出せなくても続ける */ } renderRecord(); }

// ---- チームの登録 ----
function buildTeamsCard() {
  const rows = PREP.teams.map(function (t) {
    const input = el('input', { type: 'text', value: t.name, maxlength: NAME_MAX, 'aria-label': 'チーム名', 'data-team': t.id });
    const n = PREP.players.filter(function (p) { return p.teamId === t.id; }).length;
    return el('div', { class: 'row-form team-row', 'data-team-row': t.id }, [
      input,
      el('span', { class: 'sub tiny', text: n + '人' }),
      el('button', { type: 'button', class: 'btn small', text: '名前を保存', onclick: function () { renameTeam(t, input.value); } }),
      el('button', { type: 'button', class: 'btn small danger', text: '削除', onclick: function () { onDeleteTeam(t); } })
    ]);
  });
  const addIn = el('input', { type: 'text', id: 'pt-new', maxlength: NAME_MAX, placeholder: 'チーム名（1〜' + NAME_MAX + '字）', autocomplete: 'off', 'aria-label': '新しいチームの名前' });
  const det = el('details', { class: 'prep-sec', id: 'card-teams' }, [
    el('summary', { text: 'チームの登録（' + PREP.teams.length + '）' }),
    PREP.teams.length ? el('div', null, rows) : el('p', { class: 'sub', text: 'まだチームがありません。チームは、なくても使えます（選手は「所属なし」になります）。' }),
    el('div', { class: 'row-form' }, [addIn, el('button', { type: 'button', class: 'btn small primary', id: 'pt-add', text: 'チームを追加', onclick: function () { addTeam(addIn.value); } })])
  ]);
  if (PREP.open.teams) det.open = true;
  det.addEventListener('toggle', function () { PREP.open.teams = det.open; });
  return det;
}
async function addTeam(name) {
  name = (name || '').trim();
  const team = { id: newId('t', Date.now(), Math.random()), name: name, createdAt: Date.now() };
  PREP.open.teams = true;
  const ok = await prepSaving(function () { return saveTeamTx(team); });
  if (!ok) return;
  prepNotice('チームを追加しました', false);
  await renderPrep(false);
}
async function renameTeam(t, name) {
  name = (name || '').trim();
  PREP.open.teams = true;
  const ok = await prepSaving(function () { return saveTeamTx(Object.assign({}, t, { name: name })); });
  if (!ok) return;
  prepNotice('チーム名を保存しました', false);
  await renderPrep(false);
}
async function onDeleteTeam(t) {
  const n = PREP.players.filter(function (p) { return p.teamId === t.id; }).length;
  const yes = await kyrDialog({ title: 'チームの削除', message: '「' + t.name + '」を削除します。所属の選手 ' + n + ' 人は「所属なし」になります。過去の記録は変わりません。', buttons: [{ label: '削除する', value: true, primary: true }, { label: 'やめる', value: false }] });
  if (!yes) return;
  PREP.open.teams = true;
  const ok = await prepSaving(function () { return deleteTeamTx(t.id); });
  if (!ok) return;
  if (PREP.filterTeam === t.id) PREP.filterTeam = 'ALL';
  prepNotice('チームを削除しました', false);
  await renderPrep(false);
}

// ---- 選手の登録 ----
function buildPlayersCard() {
  const shown = PREP.players.filter(function (p) {
    if (PREP.filterTeam === 'ALL') return true;
    if (PREP.filterTeam === 'NONE') return p.teamId === null || !prepTeamsById()[p.teamId];
    return p.teamId === PREP.filterTeam;
  });
  const filt = el('select', { id: 'py-filter', 'aria-label': 'チームで絞り込む' }, [el('option', { value: 'ALL', text: 'すべてのチーム' }), el('option', { value: 'NONE', text: '所属なし' })].concat(PREP.teams.map(function (t) { return el('option', { value: t.id, text: t.name }); })));
  filt.value = PREP.filterTeam;
  filt.addEventListener('change', function () { PREP.filterTeam = filt.value; PREP.open.players = true; drawPrep(); });
  const rows = shown.map(function (p) {
    const role = [p.isPitcher ? '投手・' + handLabel(p.throwHand, 'throw') : null, p.isBatter ? '打者・' + handLabel(p.side, 'side') : null].filter(Boolean).join('　');
    const team = prepTeamName(p.teamId);
    return el('button', { type: 'button', class: 'list-row py-row', 'data-player': p.id, onclick: function () { PREP.editing = p.id; PREP.open.players = true; drawPrep(); } }, [
      el('span', { class: 'recent-text', text: withTeam(p.name, team) + '　' + role + (p.isPitcher ? '　球種：' + typeNames(p.pitchTypes) : '') })
    ]);
  });
  const det = el('details', { class: 'prep-sec', id: 'card-players' }, [
    el('summary', { text: '選手の登録（' + PREP.players.length + '）' }),
    PREP.editing !== null ? buildPlayerForm() : el('button', { type: 'button', class: 'btn small primary', id: 'py-add', text: '選手を追加', onclick: function () { PREP.editing = 'NEW'; PREP.open.players = true; drawPrep(); } }),
    el('label', { class: 'field slim' }, [el('span', { text: 'チームで絞り込む' }), filt]),
    shown.length ? el('div', { class: 'recent-list' }, rows) : el('p', { class: 'sub', text: PREP.players.length ? 'このチームの選手はいません' : 'まだ選手がいません。［選手を追加］で、投手・打者を登録してください。' })
  ]);
  if (PREP.open.players) det.open = true;
  det.addEventListener('toggle', function () { PREP.open.players = det.open; });
  return det;
}
function buildPlayerForm() {
  const cur = PREP.editing === 'NEW' ? null : prepPlayer(PREP.editing);
  const v = cur || { name: '', teamId: PREP.filterTeam !== 'ALL' && PREP.filterTeam !== 'NONE' ? PREP.filterTeam : null, isPitcher: true, isBatter: false, throwHand: 'R', side: 'R', pitchTypes: DEFAULT_START_TYPES.slice() };
  const teamSel = el('select', { id: 'py-team', 'aria-label': '所属チーム' }, [el('option', { value: '', text: '所属なし' })].concat(PREP.teams.map(function (t) { return el('option', { value: t.id, text: t.name }); })));
  teamSel.value = v.teamId || '';
  const chk = function (id, label, on) { return el('label', { class: 'chk' }, [el('input', { type: 'checkbox', id: id, checked: on }), el('span', { text: label })]); };
  const radios = function (name, val, labels) {
    return el('span', { class: 'radios' }, ['R', 'L'].map(function (h, i) { return el('label', { class: 'rad' }, [el('input', { type: 'radio', name: name, value: h, checked: val === h }), el('span', { text: labels[i] })]); }));
  };
  return el('div', { class: 'card', id: 'player-form' }, [
    el('h2', { text: cur ? '選手を直す' : '選手を追加' }),
    el('label', { class: 'field' }, [el('span', { text: '名前（1〜' + NAME_MAX + '字）' }), el('input', { type: 'text', id: 'py-name', value: v.name, maxlength: NAME_MAX, autocomplete: 'off' })]),
    el('label', { class: 'field' }, [el('span', { text: '所属チーム' }), teamSel]),
    el('div', { class: 'field' }, [el('span', { text: '役目（両方でもよい）' }), el('div', { class: 'chips' }, [chk('py-isP', '投手', v.isPitcher), chk('py-isB', '打者', v.isBatter)])]),
    el('div', { class: 'field' }, [el('span', { text: '右投・左投（投手のとき）' }), radios('pyHand', v.throwHand, ['右投', '左投'])]),
    el('div', { class: 'field' }, [el('span', { text: '右打席・左打席（打者のとき）' }), radios('pySide', v.side, ['右打席', '左打席'])]),
    el('div', { class: 'field' }, [el('span', { text: '投げる球種（投手のとき。1つ以上）' }), el('div', { class: 'chips', id: 'py-types' }, typeCheckboxes('py', v.pitchTypes))]),
    el('div', { class: 'btn-row wrap' }, [
      el('button', { type: 'button', class: 'btn primary', id: 'py-save', text: '保存', onclick: savePlayerForm }),
      el('button', { type: 'button', class: 'btn', text: 'やめる', onclick: function () { PREP.editing = null; drawPrep(); } }),
      cur ? el('button', { type: 'button', class: 'btn danger', id: 'py-delete', text: '削除', onclick: function () { onDeletePlayer(cur); } }) : null
    ]),
    cur ? el('p', { class: 'sub tiny', text: '名前・所属を直しても、過去の記録の表示は変わりません（記録した時点の名前が残ります）。' }) : null
  ]);
}
async function savePlayerForm() {
  const cur = PREP.editing === 'NEW' ? null : prepPlayer(PREP.editing);
  const name = document.getElementById('py-name').value.trim();
  if (name.length < 1 || name.length > NAME_MAX) { prepNotice('名前を1〜' + NAME_MAX + '字で入れてください', true); return; }
  const rv = function (n) { const r = document.querySelector('input[name="' + n + '"]:checked'); return r && r.value === 'L' ? 'L' : 'R'; };
  const player = {
    id: cur ? cur.id : newId('y', Date.now(), Math.random()), name: name, teamId: document.getElementById('py-team').value || null,
    isPitcher: document.getElementById('py-isP').checked, isBatter: document.getElementById('py-isB').checked,
    throwHand: rv('pyHand'), side: rv('pySide'), pitchTypes: readChecked(document.getElementById('py-types')), createdAt: cur ? cur.createdAt : Date.now()
  };
  PREP.open.players = true;
  const ok = await prepSaving(function () { return savePlayerTx(player); });
  if (!ok) return;
  PREP.editing = null;
  prepNotice('選手を保存しました', false);
  await renderPrep(false);
}
async function onDeletePlayer(p) {
  const yes = await kyrDialog({ title: '選手の削除', message: '「' + p.name + '」を登録から削除します。過去の記録は変わりません。', buttons: [{ label: '削除する', value: true, primary: true }, { label: 'やめる', value: false }] });
  if (!yes) return;
  PREP.open.players = true;
  const ok = await prepSaving(function () { return deletePlayerTx(p.id); });
  if (!ok) return;
  PREP.editing = null;
  prepNotice('選手を削除しました', false);
  await renderPrep(false);
}
