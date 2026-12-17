import type { AppState, ChainEvent } from '../types';
import { SCORE_ANCHORS, backfillWindowOpen } from '../logic/score';
import { echoContext, echoEvents, echoPlan, newDraft, sameRating, type Draft } from '../logic/echo';
import { escapePolicyText as esc, settlementRow } from './policyPresentation';

interface EchoHandlers {
  onLog(): void;
  refresh(): void;
  save(events: ChainEvent[], done: () => void): Promise<boolean>;
}

const tiers = ['平', '小赢', '中赢', '大赢', '赢麻了'];
const drafts = new Map<string, Draft>();
let previous = false;
let saving = false;
let message = '';

export function resetEcho() {
  drafts.clear();
  previous = false;
  message = '';
}

export function renderEcho(root: HTMLElement, state: AppState, h: EchoHandlers) {
  const now = Date.now();
  const windowOpen = backfillWindowOpen(now);
  if (!windowOpen) previous = false;
  const c = echoContext(state, previous, now);
  for (const key of drafts.keys()) {
    if (key < c.key && !windowOpen) drafts.delete(key);
  }
  const draft = drafts.get(c.key) ?? newDraft(c);
  const notice = message;
  message = '';
  let warning = '';
  if (!sameRating(draft.initial, c.rating)) {
    const edited = !sameRating(draft.initial, draft.rating);
    if (!edited || c.locked) draft.rating = { ...c.rating };
    if (edited) warning = c.locked ? '昨晚已在其他页面补评，已显示保存的评分。' : '评分已在其他页面更新，请核对草稿后再保存。';
    draft.initial = c.rating;
  }
  for (const id of draft.selected) if (!c.available.has(id)) draft.selected.delete(id);
  const r = draft.rating;
  const period = previous ? '昨晚' : '今日';
  const day = new Date(c.key + 'T12:00:00');
  const date = `${day.getMonth()+1} 月 ${day.getDate()} 日 · 星期${'日一二三四五六'[day.getDay()]}`;
  const groups = (ids: string[]) => ids.map(id =>
    settlementRow(id, state.policies[id], 'policy', !c.available.has(id))).join('');
  const optional = (title: string, ids: string[]) => ids.length ? `
    <details class="optional-group"${ids.some(id => draft.selected.has(id)) ? ' open' : ''}>
      <summary>${title}　${ids.length}</summary>${groups(ids)}
    </details>` : '';

  root.innerHTML = `<section class="echo-page">
    <header class="policy-header">
      <div><span>REFLECTION</span><h1>时光的回响</h1></div>
      ${windowOpen ? `<div class="date-switch">
        <button id="echo-prev" aria-pressed="${previous}">补昨晚</button>
        <button id="echo-today" aria-pressed="${!previous}">今天</button></div>` : ''}
      <button id="echo-log">评分日志</button>
    </header>
    <div class="echo-panes">
      <fieldset class="rating" ${c.locked ? 'disabled' : ''}>
        <div class="echo-title"><h2>${period}评分</h2><time datetime="${c.key}">${date}</time></div>
        <div class="scale">
          <output id="score-value" for="score-input"></output>
          <button id="undo-score" hidden>${c.rating.score === null ? '清除选分' : '还原分数'}</button>
          <div class="track"></div>
          <input type="range" id="score-input" aria-label="评分" min="0" max="10" step="0.5" value="${r.score ?? 5}">
          <div class="marks"><span style="--pos:0%">0</span>
            ${Object.entries(SCORE_ANCHORS).map(([n,label]) => `<button data-anchor="${n}" style="--pos:${Number(n)*10}%"><span>${n}</span><span>${label}</span></button>`).join('')}
            <span style="--pos:100%">10</span></div>
        </div>
        <label>一句话<textarea id="score-note" placeholder="记下一个具体的瞬间"></textarea></label>
        ${c.winId ? `<div class="report">
          <label>${esc(state.policies[c.winId].name)} · 最大喜报（选填）
            <input id="win-name" placeholder="给这一天起个名字" value="${esc(r.winName)}"></label>
          <div class="tiers">${tiers.map(t => `<button data-tier="${t}">${t}</button>`).join('')}</div>
          ${!c.locked && c.available.has(c.winId) ? '<p>定级后，保存评分会一并记录「'+esc(state.policies[c.winId].name)+'」。</p>' : ''}
        </div>` : ''}
      </fieldset>
      <section class="patrol">
        <div class="echo-title"><h2>${previous ? '补昨晚' : '睡前巡逻'}</h2><span id="echo-count"></span></div>
        <p>${previous ? '中午 12 点前可补记。' : ''}${c.locked ? '昨晚已有评分，可继续补记执行。' : '只勾选已做到的，留空不作判定。'}</p>
        ${groups(c.onTree)}
        ${optional('手牌 · 可选记录',c.hand)}
        ${!previous && c.overdue.length ? '<p>已过预期启封日 · '+esc(c.overdue.map(id=>state.policies[id].name).join('、'))+'</p>' : ''}
        ${optional('舱内 · 无结算义务',c.frozen)}
        <div class="echo-save">
          <button id="save-echo"></button>
          <p id="echo-status" role="status"></p>
          ${warning ? '<p>'+warning+'</p>' : ''}
        </div>
      </section>
    </div></section>`;

  const $ = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const slider = $<HTMLInputElement>('#score-input');
  const undo = $<HTMLButtonElement>('#undo-score');
  const save = $<HTMLButtonElement>('#save-echo');
  const note = $<HTMLTextAreaElement>('#score-note');
  const win = root.querySelector<HTMLInputElement>('#win-name');
  const boxes = root.querySelectorAll<HTMLInputElement>('[data-policy]');
  const grades = root.querySelectorAll<HTMLButtonElement>('[data-tier]');
  const anchors = root.querySelectorAll<HTMLButtonElement>('[data-anchor]');
  note.value = r.note;
  function update(feedback = '') {
    const plan = echoPlan(c, draft);
    const value = r.score === null ? '—' : r.score.toFixed(1);
    $('#score-value').textContent = value;
    undo.hidden = r.score === c.rating.score;
    $('.scale').classList.toggle('empty-score', r.score === null);
    $('.scale').style.setProperty('--fill', (r.score ?? 0)*10 + '%');
    slider.setAttribute('aria-valuetext', r.score === null ? '尚未评分' : value+' 分');
    for (const a of anchors) a.setAttribute('aria-pressed', String(r.score === Number(a.dataset.anchor)));
    for (const b of grades) b.setAttribute('aria-pressed', String(r.winTier === b.dataset.tier));
    for (const box of boxes) {
      const id = box.dataset.policy!;
      const done = !c.available.has(id);
      box.checked = done || plan.ids.has(id);
      box.disabled = done || plan.linked === id;
      box.parentElement!.querySelector('small')!.textContent = done ? '已记录' : plan.linked === id ? '随评分' : '';
    }
    const count = c.onTree.filter(id => !c.available.has(id) || plan.ids.has(id)).length;
    $('#echo-count').textContent = c.onTree.length ? count+' / '+c.onTree.length : '无在树待办';
    const total = plan.ids.size;
    const pending = [plan.changed ? (plan.correction ? '修正评分' : '评分') : '',total ? total+' 条国策' : ''].filter(Boolean);
    save.disabled = saving || !pending.length;
    save.textContent = plan.incomplete && total ? '仅保存国策（'+total+' 条）' : '保存'+period+'记录';
    $('#echo-status').textContent = feedback || (plan.incomplete ? (total ? '未选分，评分草稿仍会留在本页。' : '选好分数后可保存评分。')
      : pending.length ? '待保存 · '+pending.join('、') : '评分和国策可分开保存。');
    if (pending.length || plan.incomplete) drafts.set(c.key, draft);
    else drafts.delete(c.key);
  }

  slider.oninput = slider.onclick = () => { r.score = Number(slider.value); update(); };
  undo.onclick = () => {
    r.score = c.rating.score;
    slider.value = String(r.score ?? 5);
    update();
    slider.focus({ preventScroll: true });
  };
  for (const a of anchors) a.onclick = () => { slider.value = a.dataset.anchor!; r.score = Number(slider.value); update(); };
  for (const b of grades) b.onclick = () => { r.winTier = r.winTier === b.dataset.tier ? '' : b.dataset.tier!; update(); };
  note.oninput = () => { r.note = note.value; update(); };
  if (win) win.oninput = () => { r.winName = win.value; update(); };
  for (const box of boxes) box.onchange = () => {
    if (box.checked) draft.selected.add(box.dataset.policy!);
    else draft.selected.delete(box.dataset.policy!);
    update();
  };
  $('#echo-log').onclick = h.onLog;
  if (windowOpen) {
    $('#echo-prev').onclick = () => { previous = true; h.refresh(); };
    $('#echo-today').onclick = () => { previous = false; h.refresh(); };
  }
  save.onclick = async () => {
    if (saving) return;
    const plan = echoPlan(c, draft);
    const change = c.rating.score === r.score ? '更新今日评分的文字或喜报' : '将今日评分从 '+c.rating.score+' 分改为 '+r.score+' 分';
    if (plan.correction && !confirm('确认'+change+'？原记录将保留在日志中。')) return;
    const include = !!(plan.changed && c.promptId && !plan.ids.has(c.promptId)
      && confirm('一并补记昨晚的「'+state.policies[c.promptId].name+'」？'));
    const events = echoEvents(c, draft, include, Date.now());
    if (!events) {
      message = '日期或补录窗口已变化，尚未保存，请核对日期。';
      h.refresh();
      return;
    }
    if (!events.length) return;
    saving = true;
    $('.echo-page').inert = true;
    save.disabled = true;
    let committed = false;
    try {
      committed = await h.save(events, () => {
        draft.selected.clear();
        if (!plan.incomplete) drafts.delete(c.key);
        saving = false;
        message = plan.incomplete ? '国策已记录，评分草稿保留在本页。' : period+'记录已保存。';
      });
    } finally {
      saving = false;
      if (save.isConnected) { $('.echo-page').inert = false; update(); }
      else if (!committed) h.refresh();
    }
  };
  update(notice);
}
