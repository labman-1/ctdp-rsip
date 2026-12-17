// 入口（组合根）：加载状态 → 绑定事件 → 全量渲染 → 启动驱动器与 PWA。
// 每次操作统一经 saveChange 保存成功后重渲染。

import { load, append, normalizeState, persist, loadUiChain, saveUiChain, addPolicy, updatePolicy, addChain, updateChainName } from './state';
import { bookingState } from './logic/chain';
import { policyView, canJoin, canFreeze, canUnfreeze, baseRequirement } from './logic/policy';
import { canBackfillYesterday, backfillTs, backfillWindowOpen, todayScore } from './logic/score';
import { dayKey } from './logic/day';
import { render } from './ui/render';
import { renderPolicy } from './ui/renderPolicy';
import { openVerdictDialog, openScoreDialog, openScoreLogDialog, openImportConfirm, openNewChainDialog, openRenameChainDialog } from './ui/dialogs';
import { toggle as toggleChainDrop, close as closeChainDrop } from './ui/chainDrop';
import {
  openNewPolicyDialog, openSettleDialog, openJoinDialog,
  openCollapseConfirm, openPolicyDetail, openUpgradeDialog, openAmendDialog, openEditPolicyDialog,
  openFreezeDialog, openUnfreezeConfirm, type PolicyAction,
} from './ui/policyDialogs';
import { startClock } from './ui/clock';
import { setupPwa } from './pwa';
import type { AppState, ChainEvent } from './types';
import './style.css';
import './ui/policy.css';

const root = document.getElementById('app') as HTMLElement;
let S: AppState;
const changes = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('ctdp-rsip') : null;
let currentId = loadUiChain('C1');
let tab: 'chain' | 'policy' = 'chain';

function selectValidChain(): void {
  if (!S.chains[currentId]) currentId = Object.keys(S.chains).find(id => !id.endsWith('预约')) ?? 'C1';
}
// 编辑时不替换弹窗的底稿，关闭后再读取。写入期间到达的旧读取结果直接丢弃。
let revision = 0;
async function refreshStorage(): Promise<void> {
  const dialog = document.querySelector('dialog[open]');
  if (dialog) {
    dialog.addEventListener('close', refreshStorage, { once: true });
    return;
  }
  const request = ++revision;
  try {
    const latest = await load();
    if (request !== revision) return;
    if (document.querySelector('dialog[open]')) return refreshStorage();
    closeChainDrop();
    S = latest;
    selectValidChain();
    rerender();
  } catch {
    alert('读取存档失败，已保留原数据。请检查浏览器存储权限后刷新。');
  }
}

async function saveChange(next: AppState, selectId?: string): Promise<boolean> {
  revision++;
  let saved;
  try {
    saved = await persist(S, next);
  } catch {
    alert('保存失败，未写入本次操作。请检查浏览器存储空间和原存档。');
    return false;
  }
  if (!saved) {
    await refreshStorage();
    alert('另一页面已修改存档。已加载最新记录，本次操作未保存，请核对后重试。');
    return false;
  }
  revision++;
  S = saved;
  changes?.postMessage('saved');
  if (selectId) {
    currentId = selectId;
    saveUiChain(currentId);
  }
  selectValidChain();
  rerender();
  return true;
}

function commit(...events: ChainEvent[]): Promise<boolean> {
  return saveChange(append(S, ...events));
}

function rerender(): void {
  if (tab === 'policy') renderPolicy(root, S, policyHandlers, tab);
  else render(root, S, handlers, currentId);
}

function notify(title: string, body: string, chainId: string): void {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification(title, { body, tag: 'ctdp-booking-' + chainId });
    }
  } catch { /* 无授权或环境不支持时静默 */ }
}

function exportJson(): void {
  const day = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const name = `ctdp_${day.getFullYear()}-${p(day.getMonth() + 1)}-${p(day.getDate())}.json`;
  const blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

function importJson(): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/json,.json';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data?.events)) { alert('文件结构不符'); return; }
      if (await openImportConfirm(data.events.length)) {
        const next = normalizeState(data);
        if (next) await saveChange(next);
        else alert('数据校验失败，未替换');
      }
    } catch {
      alert('无法解析该文件');
    }
  };
  input.click();
}

const handlers = {
  onSwitchChain: () => {
    // 原位下拉（v0.2.3）：光标原地滚轮/点击切换；点外部或 Esc 关闭
    const anchor = document.getElementById('btn-chain');
    if (!anchor) return;
    toggleChainDrop(anchor, S, currentId, (id) => {
      if (id !== currentId && S.chains[id]) {
        currentId = id;
        saveUiChain(currentId);
        rerender();
      }
    });
  },
  onNewChain: async () => {
    const name = await openNewChainDialog();
    if (!name) return;
    const r = addChain(S, name);
    await saveChange(r.state, r.id);
  },
  onRenameChain: async () => {
    // 改的是当前链（页面即上下文）；改名走 state 层，事件流零影响；预约链名联动见 updateChainName
    const cur = S.chains[currentId];
    if (!cur) return;
    const name = await openRenameChainDialog(cur.name);
    if (name && name !== cur.name) {
      await saveChange(updateChainName(S, currentId, name));
    }
  },
  onTrigger: () => {
    // 预约兑现：窗口内触发主链时，同批提交预约链的 done（原子化双事件）
    const ts = Date.now();
    const booking = bookingState(S, currentId, ts);
    if (booking.phase === 'overdue') { rerender(); return; }
    if (booking.phase === 'booked' || booking.phase === 'due') {
      void commit(
        { ts, type: 'trigger', chain: currentId },
        { ts, type: 'done', chain: currentId + '预约' },
      );
    } else {
      commit({ ts: Date.now(), type: 'trigger', chain: currentId });
    }
  },
  onBooking: () => {
    // 有上下文的授权时机：用户刚表达"我要预约"（默认态才询问，拒绝过不再骚扰）
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      void Notification.requestPermission();
    }
    commit({ ts: Date.now(), type: 'booking', chain: currentId + '预约' });
  },
  onBookingVerdict: async () => {
    const e = await openVerdictDialog(currentId + '预约');
    if (e) commit(e);
  },
  onDone: () => commit({ ts: Date.now(), type: 'done', chain: currentId }),
  onFail: async () => {
    const e = await openVerdictDialog(currentId);
    if (e) commit(e);
  },
  onScout: () => commit({ ts: Date.now(), type: 'scout', chain: currentId }),
  onAmend: async (chainId: string) => {
    if (!chainId) return;
    const e = await openVerdictDialog(chainId, 'amend');
    if (e) commit(e);
  },
  onScore: async () => {
    // 同日再评 = 显式修正（append-only：旧分留在事件流，显示与统计以最新为准）——确认前置，防误触双评
    const already = todayScore(S);
    if (already && !confirm(`今日已评 ${already.score} 分。再次评分视为修正（旧分保留在事件流，显示与统计以最新为准），继续？`)) return;
    // 赢麻了（G6）内嵌评分弹窗：存在该国策才显示喜报区；定级即自动记执行（supplyBy:'score' 首次落地）
    const winId = Object.keys(S.policies).find((id) => S.policies[id].name.includes('赢麻了'));
    const e = await openScoreDialog({ canBackfill: canBackfillYesterday(S), showWin: winId !== undefined });
    if (!e) return;
    const batch: ChainEvent[] = [e];
    if (e.winTier && winId) {
      const ts = e.backfill ? e.ts : Date.now();
      const k = dayKey(ts);
      const done = S.events.some((x) => x.type === 'policy_done' && x.policyId === winId && dayKey(x.ts) === k);
      if (!done) batch.push({ ts, type: 'policy_done', policyId: winId });
    }
    if (e.backfill) {
      // 补录路径：同步补记评分国策的昨日结算（按名匹配"评分/回响"的唯一非被动国策才询问，不做静默猜测；
      // 只看名不看要求全文——避免"赢麻了"等锚定评分的国策因要求文本含"评分"而误中）
      const target = Object.entries(S.policies).filter(([, d]) =>
        d.kind !== 'passive' && (d.name.includes('评分') || d.name.includes('回响')));
      if (target.length === 1) {
        const yk = dayKey(e.ts);
        const already = [...S.events, ...batch].some((x) => x.type === 'policy_done' && x.policyId === target[0][0] && dayKey(x.ts) === yk);
        if (!already && confirm('一并补记昨晚的「睡前评分」国策结算（时间记为昨晚）？')) {
          batch.push({ ts: e.ts, type: 'policy_done', policyId: target[0][0] });
        }
      }
      await commit(...batch);
      return; // 现在是早上，今日结算软引导不适用
    }
    if (!await commit(...batch)) return;
    // 评分后的软引导：国策结算了吗（两个睡前仪式合一；passive 免结算，不数）
    if (Object.keys(S.policies).length > 0) {
      const v = policyView(S);
      const unsettled = Object.values(v.nodes).filter((n) => n.alive && !n.doneToday && n.kind !== 'passive' && n.frozenSince == null).length;
      if (unsettled > 0) {
        setTimeout(() => {
          if (confirm(`还有 ${unsettled} 条在树国策今日未结算，现在结算吗？`)) {
            void policyHandlers.onSettle();
          }
        }, 200);
      }
    }
  },
  onExport: exportJson,
  onImport: importJson,
  onScoreLog: () => { void openScoreLogDialog(S); },
  onSwitchTab: (t: 'chain' | 'policy') => { tab = t; rerender(); },
};

const policyHandlers = {
  onSwitchTab: (t: 'chain' | 'policy') => { tab = t; rerender(); },
  onNewPolicy: async () => {
    const def = await openNewPolicyDialog();
    if (def) await saveChange(addPolicy(S, def));
  },
  onSettle: async () => {
    const day = dayKey(Date.now());
    const r = await openSettleDialog(S);
    if (!r) return;
    const ts = Date.now();
    if (dayKey(ts) !== day || (r.yesterday.length && !backfillWindowOpen(ts))) {
      alert('日期或补录窗口已变化，本次未保存，请重新核对。');
      rerender();
      return;
    }
    // 与当前 doneToday 对比：补记新增的 done（不支持撤销当日 done——如实记录）；
    // 补昨晚部分打昨日 23:30（日界归属正确，今日结算位不受影响）；
    // 舱内执行照记 done（计天，与手牌期执行计入原则一致，兼作启封门槛）
    const v = policyView(S, ts);
    const news = [
      ...r.today.filter((id) => !v.nodes[id]?.doneToday),
      ...r.frozen.filter((id) => !v.nodes[id]?.doneToday),
    ];
    const evs = [
      ...news.map((id) => ({ ts, type: 'policy_done' as const, policyId: id })),
      ...r.yesterday.map((id) => ({ ts: backfillTs(ts), type: 'policy_done' as const, policyId: id })),
    ];
    if (evs.length > 0) await commit(...evs);
  },
  onJoin: async (id: string) => {
    if (!id) return;
    const v = policyView(S);
    // 凭证/配额前置：不满足时点按钮直接说明原因（移动端无 hover，disabled 的 title 看不见）
    const joinable = canJoin(v, id);
    if (!joinable.ok) { alert(joinable.reason ?? '当前不可上树'); return; }
    const parent = await openJoinDialog(S, v, id);
    if (parent === undefined) return; // 取消
    const isRevive = v.nodes[id]?.onTreeSince != null; // 曾上过树 → 复活（末梢原则同适用）
    await commit({
      ts: Date.now(),
      type: isRevive ? 'policy_revive' : 'policy_join',
      policyId: id,
      parent,
    });
  },
  onCollapse: async (id: string) => {
    if (!id) return;
    const v = policyView(S);
    const r = await openCollapseConfirm(S, v, id);
    if (!r) return;
    const def = S.policies[id];
    if (!def) return;
    // v1.11 清级：定义恢复 lv.1 文本（有事件记录才自动恢复；无记录提示手动——宁可手动，不可错还原）
    let next = S;
    const base = baseRequirement(S, id);
    if (def.level > 1) {
      next = append(next, {
        ts: Date.now(), type: 'policy_upgrade', policyId: id, newLevel: 1,
        note: r.kind === 'fail' ? 'v1.11 失败清级回原始版' : 'v1.11 主动熄灭清级',
        requirement: base ?? undefined, prevReq: def.requirement,
      });
      next = updatePolicy(next, id, { level: 1, requirement: base ?? def.requirement });
    }
    if (r.kind !== 'fail' || def.level <= 1) {
      next = append(next, { ts: Date.now(), type: 'policy_fail', policyId: id });
    }
    if (await saveChange(next) && def.level > 1 && !base) {
      alert('该国策的 lv.1 文本无事件记录（存量数据），等级已清回 lv.1，请在编辑定义中手动调整要求文本。');
    }
  },
  onFreeze: async () => {
    const v = policyView(S);
    const gate = canFreeze(v);
    if (!gate.ok) { alert(gate.reason ?? '当前不可封舱'); return; }
    const r = await openFreezeDialog(S, v);
    if (!r) return;
    const ts = Date.now();
    await commit(...r.ids.map((pid) => ({
      ts, type: 'policy_freeze' as const, policyId: pid, note: r.reason, expectedUntil: r.expectedUntil,
    })));
  },
  onUnfreeze: async (id: string) => {
    const v = policyView(S);
    const gate = canUnfreeze(v, id);
    if (!gate.ok) { alert(gate.reason ?? '当前不可启封'); return; }
    if (await openUnfreezeConfirm(S, v, id)) {
      commit({ ts: Date.now(), type: 'policy_unfreeze', policyId: id });
    }
  },
  onDetail: async (id: string, requested?: PolicyAction) => {
    if (!id || !S.policies[id]) return;
    const action = requested ?? await openPolicyDetail(S, id);
    if (action === 'edit') {
      const patch = await openEditPolicyDialog(S, id);
      if (patch) await saveChange(updatePolicy(S, id, patch));
    } else if (action === 'unfreeze') {
      void policyHandlers.onUnfreeze(id);
    } else if (action === 'join') {
      void policyHandlers.onJoin(id);
    } else if (action === 'collapse') {
      void policyHandlers.onCollapse(id);
    } else if (action === 'upgrade') {
      const def = S.policies[id];
      if (!def) return;
      const up = await openUpgradeDialog(def.level, def.requirement);
      if (up) {
        // 双快照入事件（等级→条款台账）；定义与等级原子更新
        const next = append(S, {
          ts: Date.now(), type: 'policy_upgrade', policyId: id,
          newLevel: def.level + 1, note: up.note, requirement: up.requirement, prevReq: def.requirement,
        });
        await saveChange(updatePolicy(next, id, { level: def.level + 1, requirement: up.requirement }));
      }
    } else if (action === 'amend') {
      const text = await openAmendDialog();
      if (text) {
        const def = S.policies[id];
        const amendments = [...(def.amendments ?? []), { text, date: Date.now() }];
        await saveChange(updatePolicy(S, id, { amendments }));
      }
    }
  },
};

async function start(): Promise<void> {
  let pending = false;
  changes?.addEventListener('message', () => {
    if (S) void refreshStorage();
    else pending = true;
  });
  await refreshStorage();
  if (!S) {
    root.textContent = '无法加载存档。请保留浏览器数据，检查存储权限后刷新重试。';
    return;
  }
  if (pending) await refreshStorage();
  setupPwa();
  startClock({
    getState: () => S,
    getCurrentId: () => currentId,
    rerender,
    notify,
  });
}

void start();
