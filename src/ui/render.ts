// 全量重渲染：DOM 永远从 AppState 重算，无双向绑定、无增量同步。
// 事件量级（每天几条）下 innerHTML 重建完全够用。
// tab 分发：链视图渲染整个页面并挂 tabbar；国策 tab 的切换由 main 拦截（见 renderPolicy）。

import type { AppState } from '../types';
import { computeChain, verdictList, bookingState, BOOKING_GRACE_MS } from '../logic/chain';
import { addTerrain, dialFrame } from './dial';
import { countdownText } from './clock';
import { todayScore, averageLast7, canBackfillYesterday } from '../logic/score';

export interface Handlers {
  onSwitchTab(tab: 'chain' | 'policy'): void;
  onSwitchChain(): void;
  onNewChain(): void;
  onRenameChain(): void;
  onTrigger(): void;
  onBooking(): void;
  onBookingVerdict(): void;
  onDone(): void;
  onFail(): void;
  onScout(): void;
  onAmend(chainId: string): void;
  onScore(): void;
  onScoreLog(): void;
  onExport(): void;
  onImport(): void;
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const EVENT_LABEL: Record<string, string> = {
  trigger: '触发', done: '完成 +1', fail: '判失败 · 清零', verdict: '判例登记',
  score: '评分', booking: '预约', scout: '侦查',
};

export function render(root: HTMLElement, s: AppState, h: Handlers, currentId: string): void {
  // UI 状态外置：记录展开中的 details 位置，重建后恢复（全量重渲染不携带 UI 状态）
  const openIndexes = Array.from(root.querySelectorAll('details.section'))
    .map((d, i) => (d as HTMLDetailsElement).open ? i : -1)
    .filter((i) => i >= 0);
  const chain = computeChain(s, currentId);
  if (!chain) { root.innerHTML = '<p>状态损坏</p>'; return; }
  const booking = bookingState(s, currentId);
  const bookingChain = computeChain(s, currentId + '预约');
  const active = chain.activeSince !== null;
  const mins = active ? Math.max(0, Math.floor((Date.now() - (chain.activeSince as number)) / 60000)) : 0;

  const phase = booking.phase;
  const booked = phase === 'booked' || phase === 'due';
  const status = active ? '专注中' : phase === 'booked' ? '预约中' : phase === 'due' ? '宽限中' : phase === 'overdue' ? '失约待裁决' : '待触发';
  const end = (booking.deadline ?? 0) + (phase === 'due' ? BOOKING_GRACE_MS : 0);
  const readout = active ? `已专注 <span id="elapsed">${mins}</span> 分钟`
    : booked ? `剩余 <span id="countdown">${countdownText(end, Date.now())}</span>`
    : `预约链　${bookingChain?.length ?? 0}`;
  const scout = `<button id="btn-scout" title="侦查不计入链长">侦查 +1 <span>${chain.scoutCount}</span></button>`;
  // 预约和立即触发始终在第二排左侧。完成与裁决只在进入对应状态后出现。
  const actionsHtml = active
    ? `<button id="btn-done" class="primary wide">完成</button>
       <button id="btn-fail" class="danger wide">疑似违规 · 裁决</button>`
    : phase === 'overdue'
      ? `<button id="btn-booking-verdict" class="danger wide">失约裁决</button>
         <small class="wide">裁决仅影响本条预约链</small>`
      : booked
        ? `<div class="booking-line wide"><span>${phase === 'due' ? '宽限内仍可兑现' : '预约链　'+(bookingChain?.length ?? 0)}</span>
             <button id="btn-booking-verdict" class="danger">失约裁决</button></div>
           <button id="btn-trigger" class="primary">立即触发</button>${scout}`
        : `<button id="btn-trigger" class="primary wide">触发</button>
           <button id="btn-booking">预约</button>${scout}`;
  const today = todayScore(s);
  const avg = averageLast7(s);
  const verdicts = verdictList(s, currentId);
  // 评分与国策有独立的查看入口，此处只展示本链及对应预约链。
  const chainEvents = [...s.events].reverse().filter((e) =>
    e.chain !== undefined && (e.chain === currentId || e.chain === currentId + '预约'));
  const recent = chainEvents.slice(0, 60);

  root.innerHTML = `
    <div class="topbar">
      <button id="btn-chain" class="chain-switch" title="点击选择链">
        <span>${esc(currentId)}</span><strong>${esc(chain.name)}</strong>⌄
      </button>
      <span class="topbar-right">
        <button id="btn-rename-chain" class="mini" title="重命名当前链" aria-label="重命名当前链">✎</button>
        <button id="btn-new-chain" class="mini" title="新建链">＋链</button>
      </span>
    </div>
    <div class="hero${active ? ' focused' : ''}">
      ${dialFrame}
      <div class="status${!active && phase === 'overdue' ? ' overdue' : ''}">${status}</div>
      <div class="num" aria-label="当前链长 ${chain.length}" style="--digits:${Math.max(2, String(chain.length).length)}">${chain.length}</div>
      <div class="readout">${readout}</div>
    </div>
    <div class="actions">${actionsHtml}</div>
    ${!active && phase === 'booked' ? '<p class="lock-hint">锁屏时网页提醒可能延迟，可另设 10 分钟系统倒计时。</p>' : ''}
    <div class="toolrow">
      <span>${today ? '今日已评分 ✓' : '今日未评分'}${canBackfillYesterday(s) ? ' <span class="bf-hint">昨晚漏评 · 中午 12 点前可补</span>' : ''}</span>
      <div class="toolbtns">
        <button id="btn-score">评分</button>
        <button id="btn-score-log">日志</button>
      </div>
    </div>

    <details class="section">
      <summary><span>判例库 · ${esc(chain.name)}</span><span>${verdicts.length} 条</span></summary>
      <div class="itemlist">${
        verdicts.length === 0
          ? '<div class="row">（尚无判例 — 疑似违规时当场裁决登记）</div>'
          : verdicts.map((v) => `<div class="row"><span class="t">${fmtTime(v.ts)}</span><span>${esc(v.text)}</span></div>`).join('')
      }</div>
    </details>

    <details class="section">
      <summary><span>事件历史 · 本链</span><span>${chainEvents.length} 条</span></summary>
      <div class="itemlist">${
        recent.map((e) => {
          const extra = e.type === 'verdict' && e.verdictText ? `：${e.verdictText}`
            : e.note ? `：${e.note}` : '';
          const amend = e.type === 'done' && e.chain
            ? `<span class="amend" data-chain="${esc(e.chain)}">补判</span>` : '';
          const chainTag = e.chain
            ? ` <span class="chain-tag" title="${esc(s.chains[e.chain]?.name ?? e.chain)}">${esc(e.chain)}</span>` : '';
          return `<div class="row"><span class="t">${fmtTime(e.ts)}</span><span>${EVENT_LABEL[e.type] ?? e.type}${esc(extra)}${chainTag}</span>${amend}</div>`;
        }).join('')
      }</div>
    </details>

    <div class="footer">
      <span class="weekavg">${avg !== null ? `近 7 天均分 ${avg.toFixed(1)}` : ''} <span class="ver">v${__APP_VERSION__}</span></span>
      <div>
        <button id="btn-export">导出</button>
        <button id="btn-import">导入</button>
      </div>
    </div>
    <nav class="tabbar">
      <button class="tab active" id="tab-chain">链</button>
      <button class="tab" id="tab-policy">国策</button>
    </nav>
  `;

  addTerrain(root.querySelector<HTMLElement>('.hero')!);
  root.querySelector('#tab-policy')?.addEventListener('click', () => h.onSwitchTab('policy'));
  root.querySelector('#btn-chain')?.addEventListener('click', h.onSwitchChain);
  root.querySelector('#btn-new-chain')?.addEventListener('click', h.onNewChain);
  root.querySelector('#btn-rename-chain')?.addEventListener('click', h.onRenameChain);
  root.querySelector('#btn-trigger')?.addEventListener('click', h.onTrigger);
  root.querySelector('#btn-booking')?.addEventListener('click', h.onBooking);
  root.querySelector('#btn-booking-verdict')?.addEventListener('click', h.onBookingVerdict);
  root.querySelectorAll<HTMLElement>('.amend').forEach((a) =>
    a.addEventListener('click', () => h.onAmend(a.dataset.chain ?? '')));
  // 防止触发后鼠标连点误落到刚出现的完成或裁决按钮。键盘操作不受影响。
  const afterTrigger = (action: () => void) => (event: MouseEvent) => {
    if (event.detail && (event.detail > 1 || Date.now() - (chain.activeSince ?? 0) < 350)) return;
    action();
  };
  root.querySelector<HTMLButtonElement>('#btn-done')?.addEventListener('click', afterTrigger(h.onDone));
  root.querySelector<HTMLButtonElement>('#btn-fail')?.addEventListener('click', afterTrigger(h.onFail));
  root.querySelector('#btn-scout')?.addEventListener('click', h.onScout);
  root.querySelector('#btn-score')?.addEventListener('click', h.onScore);
  root.querySelector('#btn-score-log')?.addEventListener('click', h.onScoreLog);
  root.querySelector('#btn-export')?.addEventListener('click', h.onExport);
  root.querySelector('#btn-import')?.addEventListener('click', h.onImport);

  // 恢复展开状态（details 顺序固定，按索引对应）
  root.querySelectorAll('details').forEach((d, i) => {
    if (openIndexes.includes(i)) (d as HTMLDetailsElement).open = true;
  });
}

export { fmtTime };
