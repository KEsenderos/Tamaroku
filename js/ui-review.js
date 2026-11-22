'use strict';
// ui-review.js（球録 v0.4）振り返りタブ：試合・打者を選び、「再生」（次の球ボタン）・一覧・ゾーン図・傾向で見る（11章）。
// 表示するだけで、「次はこの球」「待っている球」のような予想は出さない

const RV = {
  gameId: null, games: [], game: null, pas: [], pitches: [],
  batterId: 'ALL', filter: { count: 'ALL', type: 'ALL', result: 'ALL', side: 'ALL', paId: 'ALL' },
  view: 'play', idx: -1, list: [], play: null, loadErr: null
};

function rvPaOf(p) { for (const a of RV.pas) if (a.id === p.paId) return a; return null; }
function rvTypeName(code) { return typeInfo(code).name; }
function sideLabel(s) { return s === 'R' ? '右' : '左'; }
// 対戦の表示（v0.4）：投手（チーム）→ 打者（チーム）。チーム名は、いまの登録の名前（なければ、記録に残した名前）
function rvBatterTeam(pa) { const b = (RV.game && pa) ? RV.game.batters.find(function (x) { return x.id === pa.batterId; }) : null; return teamNameOf(b, prepTeamsById()); }
function rvPitcherTeam(p) { return RV.game ? teamNameOf(pitcherEntryOf(RV.game, p.pitcher), prepTeamsById()) : ''; }
function rvMatchText(p, pa) { return '投手 ' + withTeam(p.pitcher.name, rvPitcherTeam(p)) + '　→　打者 ' + (pa ? withTeam(pa.batterName, rvBatterTeam(pa)) + '（' + sideLabel(pa.side) + '）　第' + nthPaOf(pa, RV.pas) + '打席' : ''); }
function countKey(p) { return p.sit.balls + '-' + p.sit.strikes; }

// 選んだ範囲の球（時間順）。batterId・filter（カウント・球種・結果・打席の左右・打席）で絞る
function filterPitches(pitches, pas, batterId, f) {
  const paMap = new Map(pas.map(function (a) { return [a.id, a]; }));
  return pitches.filter(function (p) {
    const a = paMap.get(p.paId);
    if (!a) return false;
    if (batterId !== 'ALL' && a.batterId !== batterId) return false;
    if (f.side !== 'ALL' && a.side !== f.side) return false;
    if (f.paId !== 'ALL' && a.id !== f.paId) return false;
    if (f.type !== 'ALL' && p.pitchType !== f.type) return false;
    if (f.result !== 'ALL' && p.result !== f.result) return false;
    if (f.count !== 'ALL' && countKey(p) !== f.count) return false;
    return true;
  });
}

// 球の番号の表記。1球目は「初球」（太字）。打席の結果が出た球は、太字にして色を付ける（凡退＝赤・四球＝緑・安打＝明るい青）
const HIT_OUTCOMES = ['IH', 'H1', 'H2', 'H3', 'HR'], OUT_OUTCOMES = ['OUT', 'DP', 'SAC_BUNT', 'SAC_FLY'];
function pitchNo(p, pa) {
  const maxSeq = RV.pitches.filter(function (x) { return x.paId === p.paId; }).reduce(function (m, x) { return Math.max(m, x.paSeq); }, 0);
  const last = !!pa && pa.endType && pa.endType !== 'SKIPPED' && p.paSeq === maxSeq;
  let cls = 'pn' + (p.paSeq === 1 ? ' pn-first' : '');
  if (last) {
    cls += ' pn-end';
    if (pa.endType === 'K' || pa.endType === 'CAUGHT_FOUL') cls += ' pn-out';
    else if (pa.endType === 'BB') cls += ' pn-bb';
    else if (pa.endType === 'INPLAY') { if (HIT_OUTCOMES.indexOf(pa.outcome) >= 0) cls += ' pn-hit'; else if (OUT_OUTCOMES.indexOf(pa.outcome) >= 0) cls += ' pn-out'; }
  }
  return el('span', { class: cls, text: p.paSeq === 1 ? '初球' : p.paSeq + '球目' });
}
function rvBso(balls, strikes) { return el('span', { class: 'rv-bso', 'aria-label': 'ボール' + balls + ' ストライク' + strikes }, [bsoGroup('B', 'b', balls, 3), bsoGroup('S', 's', strikes, 2)]); }
function setKids(node, kids) { while (node.firstChild) node.removeChild(node.firstChild); kids.forEach(function (c) { if (c) node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); }); }

// 1球の説明（文字だけ。短く）
function reactionText(p) {
  if (p.result === 'TAKEN') return '見逃し（' + (p.takenCall === 'S' ? 'ストライク' : 'ボール') + '）' + reactSuffix(p);
  if (p.result === 'MISS') return '空振り（ストライク）' + reactSuffix(p);
  if (p.result === 'HBP') return '死球';
  if (p.result === 'FOUL') return 'ファウル（' + (p.foulType ? FOUL_LABEL[p.foulType] : '') + (p.foulDir ? '・' + FOULDIR_LABEL[p.foulDir] : '') + '）';
  if (p.result === 'INPLAY' && p.inplay) return '打った：' + kindText(p.inplay) + '・' + dirText(p.inplay) + '・' + OUTCOME_LABEL[p.inplay.outcome];
  return RESULT_LABEL[p.result];
}
function marksText(p) { return p.marks && p.marks.length ? '【' + p.marks.map(function (m) { return MARK_LABEL[m]; }).join('・') + '】' : ''; }
// 打席の最後の球の、結果の印（＜…＞）。結果の行の終わりに足す（下の行を増やさず、行数を変えないため）
function endMark(p, pa) {
  const lastInPa = RV.pitches.filter(function (x) { return x.paId === p.paId; }).reduce(function (m, x) { return Math.max(m, x.paSeq); }, 0) === p.paSeq;
  if (!lastInPa || !pa || !pa.endType) return '';
  if (pa.endType === 'SKIPPED') return '＜打席の終わりの球は未記録＞';
  if (pa.endType === 'INPLAY' || pa.endType === 'HBP') return '＜打席結果＞';
  return '＜' + END_LABEL[pa.endType] + '＞';
}

// ---- 読み込みと全体 ----
async function renderReview() {
  const panel = document.getElementById('panel-review');
  if (!panel) return;
  try {
    const lg = await listGames();
    RV.games = lg.games;
    const ro = await listRoster(); PREP.teams = ro.teams; PREP.players = ro.players;
    if (!RV.gameId || !RV.games.some(function (g) { return g.id === RV.gameId; })) {
      RV.gameId = (typeof R !== 'undefined' && R.game && RV.games.some(function (g) { return g.id === R.game.id; })) ? R.game.id : (RV.games[0] ? RV.games[0].id : null);
      RV.batterId = 'ALL'; resetFilter(); RV.idx = -1;
    }
    if (RV.gameId) {
      const data = await loadGame(RV.gameId);            // 選んだ試合だけを読む（8.6）
      RV.game = data ? data.game : null; RV.pas = data ? data.pas : []; RV.pitches = data ? data.pitches : [];
    } else { RV.game = null; RV.pas = []; RV.pitches = []; }
    RV.loadErr = null;
  } catch (e) { RV.loadErr = e; }
  drawReview();
}
function resetFilter() { RV.filter = { count: 'ALL', type: 'ALL', result: 'ALL', side: 'ALL', paId: 'ALL' }; }
function refilter() { RV.list = filterPitches(RV.pitches, RV.pas, RV.batterId, RV.filter); }

function selectEl(id, label, options, value, onchange) {
  const sel = el('select', { id: id, 'aria-label': label }, options.map(function (o) { return el('option', { value: o[0], text: o[1], selected: o[0] === value }); }));
  sel.value = value;
  sel.addEventListener('change', function () { onchange(sel.value); });
  return el('label', { class: 'field slim' }, [el('span', { text: label }), sel]);
}

function drawReview() {
  const panel = document.getElementById('panel-review');
  if (!panel) return;
  if (RV.play && RV.play.svg && RV.play.svg._raf) cancelAnimationFrame(RV.play.svg._raf);
  panel.textContent = '';
  const stack = el('div', { class: 'stack' });
  if (RV.loadErr) { stack.appendChild(el('p', { class: 'notice error', text: (RV.loadErr.code === 'NO_IDB') ? MSG.NO_DB : MSG.SAVE_FAIL(RV.loadErr.message || '不明') })); panel.appendChild(stack); return; }
  if (!RV.game) { stack.appendChild(el('p', { class: 'notice', text: 'まだ記録がありません。準備タブで対戦を設定して、記録タブで球を記録してください。' })); panel.appendChild(stack); return; }
  refilter();
  // 選ぶ：試合 → 打者（横に並べる）。絞り込みは、ふだんは閉じておく
  const gameOpts = RV.games.map(function (g) { const p = g.pitchers[g.pitchers.length - 1]; return [g.id, g.date.slice(5).replace('-', '/') + ' ' + withTeam(p.name, teamNameOf(p, prepTeamsById()))]; });
  const batters = []; const seen = new Set();
  RV.pas.forEach(function (a) { if (!seen.has(a.batterId)) { seen.add(a.batterId); batters.push([a.batterId, withTeam(a.batterName, rvBatterTeam(a))]); } });
  const paOpts = [['ALL', 'すべて']].concat(RV.pas.filter(function (a) { return RV.batterId === 'ALL' || a.batterId === RV.batterId; }).map(function (a) {
    return [a.id, '第' + nthPaOf(a, RV.pas) + '打席 ' + a.batterName + '（' + sideLabel(a.side) + '）' + (a.endType ? '：' + END_LABEL[a.endType] : '：途中')];
  }));
  const usedTypes = []; RV.pitches.forEach(function (p) { if (usedTypes.indexOf(p.pitchType) < 0) usedTypes.push(p.pitchType); });
  const sel = el('div', { class: 'sel-card' }, [
    el('div', { class: 'sel-row' }, [
      selectEl('rv-game', '試合', gameOpts, RV.gameId, function (v) { RV.gameId = v; RV.batterId = 'ALL'; resetFilter(); RV.idx = -1; renderReview(); }),
      selectEl('rv-batter', '打者', [['ALL', 'すべての打者']].concat(batters), RV.batterId, function (v) { RV.batterId = v; RV.filter.paId = 'ALL'; RV.idx = -1; drawReview(); })
    ]),
    el('details', { class: 'filters' }, [
      el('summary', { text: '絞り込み' + (filterActive() ? '（あり）' : '') + '　選んだ範囲：' + RV.list.length + '球' }),
      selectEl('rv-pa', '打席', paOpts, RV.filter.paId, function (v) { RV.filter.paId = v; RV.idx = -1; drawReview(); }),
      selectEl('rv-count', 'カウント（ボール-ストライク）', [['ALL', 'すべて']].concat(COUNT_LIST.map(function (c) { return [c, c]; })), RV.filter.count, function (v) { RV.filter.count = v; RV.idx = -1; drawReview(); }),
      selectEl('rv-type', '球種', [['ALL', 'すべて']].concat(usedTypes.map(function (c) { return [c, rvTypeName(c)]; })), RV.filter.type, function (v) { RV.filter.type = v; RV.idx = -1; drawReview(); }),
      selectEl('rv-result', '結果', [['ALL', 'すべて']].concat(RESULT_ORDER.map(function (r) { return [r, RESULT_LABEL[r]]; })), RV.filter.result, function (v) { RV.filter.result = v; RV.idx = -1; drawReview(); }),
      selectEl('rv-side', '打席の左右', [['ALL', 'すべて'], ['R', '右打席'], ['L', '左打席']], RV.filter.side, function (v) { RV.filter.side = v; RV.idx = -1; drawReview(); })
    ])
  ]);
  stack.appendChild(sel);
  stack.appendChild(el('div', { class: 'seg', role: 'tablist' }, REVIEW_VIEWS.map(function (v) {
    return el('button', { type: 'button', class: 'btn seg-btn' + (RV.view === v[0] ? ' on' : ''), 'data-view': v[0], role: 'tab', 'aria-selected': RV.view === v[0] ? 'true' : 'false', text: v[1], onclick: function () { RV.view = v[0]; drawReview(); } });
  })));
  if (RV.list.length === 0) stack.appendChild(el('p', { class: 'notice', text: '条件に合う球がありません。絞り込みを変えてください。' }));
  else if (RV.view === 'play') stack.appendChild(buildPlay());
  else if (RV.view === 'list') stack.appendChild(buildPitchList(RV.filter));
  else if (RV.view === 'zone') stack.appendChild(buildZoneView());
  else stack.appendChild(buildTendency(RV.list, RV.filter));
  panel.appendChild(stack);
}
function filterActive() { const f = RV.filter; return f.count !== 'ALL' || f.type !== 'ALL' || f.result !== 'ALL' || f.side !== 'ALL' || f.paId !== 'ALL'; }

// ---- 再生（次の球ボタン。シルエットの動き）----
// 画面：大きなシルエット（打球の行き先は、すみに小さく）→ 球種とコース → 結果 → 小さな補足 → 操作ボタン（画面の下に固定）
function buildPlay() {
  const svg = document.createElementNS(SVGNS, 'svg'); svg.setAttribute('class', 'sil-svg');
  const field = document.createElementNS(SVGNS, 'svg'); field.setAttribute('class', 'fd-svg');
  const fdWrap = el('div', { class: 'fd-wrap' }, field);
  const info = {
    type: el('p', { id: 'rv-type-line', class: 'rv-type' }), react: el('p', { id: 'rv-react', class: 'rv-react' }),
    match: el('p', { id: 'rv-match', class: 'sub tiny' }), who: el('p', { id: 'rv-who', class: 'sub tiny' })
  };
  const btn = function (id, label, fn) { return el('button', { type: 'button', class: 'btn small', id: id, text: label, onclick: fn }); };
  const next = el('button', { type: 'button', class: 'btn primary big-next', id: 'rv-next', text: '次の球', onclick: function () { rvStep(1); } });
  const prev = el('button', { type: 'button', class: 'btn prev-btn', id: 'rv-prev', text: '前の球', onclick: function () { rvStep(-1); } });
  const again = btn('rv-again', 'もう一度', function () { rvStep(0); });
  const first = btn('rv-first', '最初から', function () { rvGo(-1); });
  RV.play = { svg: svg, field: field, fdWrap: fdWrap, info: info, next: next, prev: prev, again: again, first: first };
  const firstPa = RV.list.length ? rvPaOf(RV.list[0]) : null;
  const curPaObj = RV.idx >= 0 && RV.list[RV.idx] ? rvPaOf(RV.list[RV.idx]) : null;
  drawSilhouette(svg, curPaObj ? curPaObj.side : (firstPa ? firstPa.side : 'R'), true);
  drawField(field);
  const box = el('div', { class: 'play' }, [
    el('div', { class: 'stage' }, [svg, fdWrap]),
    el('div', { class: 'card play-text' }, [info.type, info.react, info.match, info.who]),
    el('div', { class: 'play-ctl' }, [
      el('div', { class: 'btn-row' }, [prev, next]),
      el('div', { class: 'btn-row sub-row' }, [again, first])
    ])
  ]);
  rvShow(false);
  return box;
}
function rvGo(i) { RV.idx = Math.max(-1, Math.min(RV.list.length - 1, i)); rvShow(true); }
function rvStep(d) { if (d === 0) { if (RV.idx < 0) RV.idx = 0; rvShow(true); return; } rvGo(RV.idx + d); }
// いまの球の説明を出し、動きを再生する
function rvShow(animate) {
  const pl = RV.play; if (!pl) return;
  const i = RV.idx, n = RV.list.length;
  pl.prev.disabled = i <= 0; pl.next.disabled = i >= n - 1; pl.again.disabled = i < 0; pl.first.disabled = i < 0;
  pl.next.textContent = i >= n - 1 ? '最後の球です' : '次の球';
  const inf = pl.info;
  pl.fdWrap.className = 'fd-wrap off';
  if (i < 0) {
    inf.type.textContent = '「次の球」を押すと、1球ずつ再生します'; inf.react.textContent = ''; inf.react.className = 'rv-react';
    inf.who.textContent = '全 ' + n + ' 球';
    inf.match.textContent = rvMatchText(RV.list[0], rvPaOf(RV.list[0]));
    drawSilhouette(pl.svg, (RV.list[0] && rvPaOf(RV.list[0])) ? rvPaOf(RV.list[0]).side : 'R', true); drawField(pl.field);
    return;
  }
  const p = RV.list[i]; const pa = rvPaOf(p); const side = pa ? pa.side : 'R';
  inf.type.textContent = rvTypeName(p.pitchType) + '　' + zoneLabel(p.row, p.col, side);
  inf.react.textContent = reactionText(p) + endMark(p, pa) + ' ' + marksText(p) + (p.sitEdited ? '　※状況を修正' : '') + (p.memo ? '　メモ：' + p.memo : '');
  inf.react.className = 'rv-react rr-' + p.result;
  inf.match.textContent = rvMatchText(p, pa);
  setKids(inf.who, [pitchNo(p, pa), '　', rvBso(p.sit.balls, p.sit.strikes), '　' + (i + 1) + '/' + n + '球']);
  if (!pl.svg._parts || pl.svg._parts.side !== side) { drawSilhouette(pl.svg, side, true); }
  pl.fdWrap.className = 'fd-wrap ' + (fieldDest(p) ? (side === 'R' ? 'at-right' : 'at-left') : 'off');
  playMotion(pl.svg, p, { field: pl.field });
}

// ---- 一覧 ----
function buildPitchList(filter) {
  const rows = [];
  RV.list.forEach(function (p, i) {
    const pa = rvPaOf(p);
    let t = '　' + rvTypeName(p.pitchType) + '　' + zoneLabel(p.row, p.col, pa ? pa.side : 'R') + '　' + RESULT_LABEL[p.result];
    if (p.result === 'TAKEN') t += '（' + (p.takenCall === 'S' ? 'ストライク' : 'ボール') + '）';
    t += reactSuffix(p);
    if (p.result === 'FOUL' && p.foulType) t += '・' + FOUL_LABEL[p.foulType];
    if (p.inplay) t += '・' + kindText(p.inplay) + '・' + dirText(p.inplay) + '・' + OUTCOME_LABEL[p.inplay.outcome] + (Number.isInteger(p.inplay.outsAdded) ? '（アウト+' + p.inplay.outsAdded + '）' : '');
    t += ' ' + marksText(p);
    if (p.sitEdited) t += '　※状況を修正';
    if (p.memo) t += '　メモ：' + p.memo;
    const ti = typeInfo(p.pitchType);
    rows.push(el('button', { type: 'button', class: 'list-row', 'data-idx': i, onclick: function () { RV.view = 'play'; RV.idx = i; drawReview(); } }, [
      el('span', { class: 'dot', style: { background: ti.color }, text: ti.code }), el('span', { class: 'recent-text' }, ['#' + p.seq + '　第' + (pa ? nthPaOf(pa, RV.pas) : '?') + '打席 ', pitchNo(p, pa), '　', rvBso(p.sit.balls, p.sit.strikes), t])
    ]));
    const maxSeq = RV.pitches.filter(function (x) { return x.paId === p.paId; }).reduce(function (m, x) { return Math.max(m, x.paSeq); }, 0);
    if (pa && pa.endType === 'SKIPPED' && p.paSeq === maxSeq) rows.push(el('p', { class: 'skipped-note', text: '終わりの球の記録なし（第' + nthPaOf(pa, RV.pas) + '打席）' }));
  });
  return el('div', { class: 'card', id: 'rv-list' }, [el('h2', { text: '一覧（押すと、その球から再生します）' }), el('div', { class: 'recent-list' }, rows)]);
}

// ---- ゾーン図 ----
const RESULT_RING = { TAKEN: 'ring-taken', MISS: 'ring-miss', FOUL: 'ring-foul', INPLAY: 'ring-inplay', HBP: 'ring-hbp' };
// 25マスに、球を点で重ねる。球種の色と2文字、結果は点の外枠（見逃し＝細い実線／空振り＝二重線／ファウル＝点線／インプレー＝太い実線／死球＝破線）
function drawZoneChart(pitches, side, compact) {
  const byCell = {};
  pitches.forEach(function (p) { const k = p.row + '-' + p.col; (byCell[k] = byCell[k] || []).push(p); });
  const cells = [];
  for (let r = 1; r <= 5; r++) for (let cc = 1; cc <= 5; cc++) {
    const c = 6 - cc;                                  // 捕手から見た図：左右を反転して並べる
    const list = byCell[r + '-' + c] || [];
    const shown = list.slice(0, 6).map(function (p) {
      const ti = typeInfo(p.pitchType);
      return el('span', { class: 'zdot ' + RESULT_RING[p.result], style: { background: ti.color }, title: rvTypeName(p.pitchType) + '・' + RESULT_LABEL[p.result], text: ti.code });
    });
    if (list.length > 6) shown.push(el('span', { class: 'zmore', text: '×' + list.length }));
    cells.push(el('div', { class: 'zc ' + (isStrikeZone(r, c) ? 'in' : 'out') }, shown));
  }
  const cap = side ? el('p', { class: 'zone-cap ' + (side === 'R' ? 'left' : 'right'), text: side === 'R' ? '◀ 内角側' : '内角側 ▶' }) : null;
  return el('div', { class: 'zchart' + (compact ? ' compact' : '') }, [cap, el('div', { class: 'zgrid' }, cells)]);
}
function buildZoneView() {
  const sides = new Set(RV.list.map(function (p) { const a = rvPaOf(p); return a ? a.side : 'R'; }));
  const side = sides.size === 1 ? Array.from(sides)[0] : null;      // 左右が混ざるときは、内角側の表示を出さない
  return el('div', { class: 'card', id: 'rv-zone' }, [
    el('h2', { text: 'ゾーン図（捕手から見て）' }),
    side ? null : el('p', { class: 'sub', text: '右打席と左打席が混ざっています。絞り込みの「打席の左右」で分けられます。' }),
    drawZoneChart(RV.list, side, false),
    el('p', { class: 'sub', text: '点の色と文字は球種。外枠：見逃し＝細い実線／空振り＝二重線／ファウル＝点線／インプレー＝太い実線／死球＝破線' })
  ]);
}

// ---- 傾向（集計だけ。予想は出さない）----
function pct(n, total) { return total ? Math.round(n * 1000 / total) / 10 + '%' : '－'; }
function tableOf(headers, rows) {
  return el('table', { class: 'tbl' }, [
    el('thead', null, el('tr', null, headers.map(function (h) { return el('th', { text: h }); }))),
    el('tbody', null, rows.map(function (r) { return el('tr', null, r.map(function (c, i) { return el(i === 0 ? 'th' : 'td', { text: String(c) }); })); }))
  ]);
}
function buildTendency(pitches, filter) {
  const n = pitches.length;
  const box = el('div', { class: 'card', id: 'rv-trend' }, [el('h2', { text: '傾向（選んだ範囲の集計）' })]);
  if (needsReferenceNote(n)) box.appendChild(el('p', { class: 'notice warn', text: '球数が少ないので参考程度です（' + n + '球）' }));
  box.appendChild(el('p', { class: 'sub', text: '数えただけの表です。次の球を予想するものではありません。割合は、選んだ範囲の球数（' + n + '球）に対する値です。' }));
  // ① 球種
  const tc = {}; pitches.forEach(function (p) { tc[p.pitchType] = (tc[p.pitchType] || 0) + 1; });
  box.appendChild(el('h3', { text: '① 球種の回数' }));
  box.appendChild(tableOf(['球種', '回数', '割合'], Object.keys(tc).sort(function (a, b) { return tc[b] - tc[a]; }).map(function (c) { return [rvTypeName(c), tc[c], pct(tc[c], n)]; })));
  // ② 25マス
  const zc = {}; pitches.forEach(function (p) { const k = p.row + '-' + p.col; zc[k] = (zc[k] || 0) + 1; });
  const zrows = [];
  for (let r = 1; r <= 5; r++) { const row = [V_LABEL[r]]; for (let cc = 1; cc <= 5; cc++) row.push(zc[r + '-' + (6 - cc)] || 0); zrows.push(row); }
  box.appendChild(el('h3', { text: '② 25マスごとの回数（捕手から見て・左が1列目）' }));
  box.appendChild(tableOf(['', '1列', '2列', '3列', '4列', '5列'], zrows));
  // ③ 結果
  const rc = {}; pitches.forEach(function (p) { rc[p.result] = (rc[p.result] || 0) + 1; });
  box.appendChild(el('h3', { text: '③ 結果の回数' }));
  box.appendChild(tableOf(['結果', '回数', '割合'], RESULT_ORDER.filter(function (r) { return rc[r]; }).map(function (r) { return [RESULT_LABEL[r], rc[r], pct(rc[r], n)]; })));
  const oc = {}; pitches.forEach(function (p) { if (p.inplay) oc[p.inplay.outcome] = (oc[p.inplay.outcome] || 0) + 1; });
  const orows = OUTCOME_ORDER.filter(function (o) { return oc[o]; }).map(function (o) { return [OUTCOME_LABEL[o], oc[o]]; });
  if (orows.length) { box.appendChild(el('h3', { text: 'インプレーの結果' })); box.appendChild(tableOf(['結果', '回数'], orows)); }
  // ④ カウントごと（絞り込みでカウントを選んでいないとき）
  if (filter.count === 'ALL') {
    const types = Object.keys(tc);
    const rows = COUNT_LIST.map(function (ck) {
      const sub = pitches.filter(function (p) { return countKey(p) === ck; });
      return [ck].concat(types.map(function (t) { return sub.filter(function (p) { return p.pitchType === t; }).length; }), [sub.length]);
    }).filter(function (r) { return r[r.length - 1] > 0; });
    box.appendChild(el('h3', { text: '④ カウントごとの球種の回数（ボール-ストライク）' }));
    box.appendChild(el('div', { class: 'scroll-x' }, tableOf(['カウント'].concat(types.map(rvTypeName), ['計']), rows)));
  }
  return box;
}
