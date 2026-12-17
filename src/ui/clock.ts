// ─────────────────────────────────────────────────────────────
// clock.ts — 倒计时驱动器（每秒副作用组件，从组合根拆出）
// 职责：预约倒计时文本、专注经过分钟数、相位跃迁检测（重渲染+通知）、标题状态机。
// 依赖全部注入（不读全局），便于将来单独测试。
// ─────────────────────────────────────────────────────────────

import { bookingState, computeChain, phaseAt, BOOKING_GRACE_MS } from '../logic/chain';
import type { BookingPhase } from '../logic/chain';
import type { AppState } from '../types';

export interface ClockDeps {
  getState(): AppState;
  getCurrentId(): string;
  rerender(): void;
  notify(title: string, body: string, chainId: string): void;
}

const BASE_TITLE = typeof document !== 'undefined' ? document.title : 'CTDP·RSIP';
const DUE_TITLE = '⚠ 预约到期 · 立即触发';
const OVERDUE_TITLE = '⚠ 预约失约 · 待裁决';
/** 报警突发时长：进入 due 的现场观察时刻起 30 秒 1Hz 闪（撞针时刻），其后转静态——
 *  无界闪烁=警报疲劳+违反"无动画"审美原则；加载进已到期态不突发（页面内状态行已在提示） */
const BURST_MS = 30_000;

/** 标题状态机（纯函数）：due 突发期 1Hz 闪（warn↔基名），其余 due/overdue 静态警示，无事项恢复基名 */
export function titleFor(phase: BookingPhase, burstActive: boolean, flashOn: boolean): string {
  if (phase === 'overdue') return OVERDUE_TITLE;
  if (phase === 'due') {
    if (!burstActive) return DUE_TITLE;
    return flashOn ? DUE_TITLE : BASE_TITLE;
  }
  return BASE_TITLE;
}

// 只有状态对象变化时才重新扫描事件，平时每秒只比较各主链的截止时间。
function deadlines(s: AppState): Map<string, number | null> {
  const result = new Map<string, number | null>();
  for (const id of Object.keys(s.chains)) {
    if (!id.endsWith('预约')) result.set(id, bookingState(s, id).deadline);
  }
  return result;
}

export function countdownText(deadline: number, now: number): string {
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

export function startClock(deps: ClockDeps): () => void {
  let state = deps.getState();
  let times = deadlines(state);
  const phases = new Map<string, BookingPhase>();
  const bursts = new Map<string, number>();
  for (const [id, end] of times) phases.set(id, phaseAt(end, Date.now()));

  const timer = setInterval(() => {
    const now = Date.now();
    const current = deps.getCurrentId();
    const next = deps.getState();
    if (next !== state) {
      state = next;
      times = deadlines(state);
      for (const id of phases.keys()) {
        if (!times.has(id)) { phases.delete(id); bursts.delete(id); }
      }
    }

    let warning: string | undefined;
    let redraw = false;
    for (const [id, end] of times) {
      const phase = phaseAt(end, now);
      if (phase !== phases.get(id)) {
        phases.set(id, phase);
        redraw = true;
        bursts.delete(id);
        if (phase === 'due') {
          bursts.set(id, now);
          deps.notify('预约到期 · ' + state.chains[id].name, '宽限 5 分钟内立即触发', id);
        } else if (phase === 'overdue') {
          deps.notify('预约失约 · ' + state.chains[id].name, '打开页面完成下必为例裁决', id);
        }
      }
      // 宽限中仍可兑现，优先于已失约。同一阶段优先截止时间更早的链。
      if (phase !== 'due' && phase !== 'overdue') continue;
      if (!warning || (phase === 'due' && phases.get(warning) === 'overdue') ||
          (phase === phases.get(warning) && end! < times.get(warning)!)) warning = id;
    }
    const age = warning ? now - (bursts.get(warning) ?? -Infinity) : Infinity;
    const title = titleFor(warning ? phases.get(warning)! : 'none', age < BURST_MS, Math.floor(age / 1000) % 2 === 0);
    const label = warning && warning !== current && title !== BASE_TITLE ? title + ' · ' + state.chains[warning].name : title;
    if (document.title !== label) document.title = label;
    if (redraw) deps.rerender();

    const deadline = times.get(current) ?? null;
    // 预约倒计时文本（局部更新）
    const el = document.getElementById('countdown');
    if (el && deadline !== null) {
      const grace = phases.get(current) === 'due' ? BOOKING_GRACE_MS : 0;
      el.textContent = countdownText(deadline + grace, now);
    }
    // 主链专注中的经过分钟数（局部更新）
    const elapsedEl = document.getElementById('elapsed');
    if (elapsedEl) {
      const v = computeChain(deps.getState(), deps.getCurrentId());
      if (v?.activeSince != null) {
        elapsedEl.textContent = String(Math.floor((Date.now() - v.activeSince) / 60000));
      }
    }
  }, 1000);
  return () => clearInterval(timer);
}
