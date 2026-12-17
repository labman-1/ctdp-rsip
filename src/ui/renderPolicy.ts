import type { AppState } from '../types';
import { policyView, canUnfreeze, type PolicyView } from '../logic/policy';
import { bindPolicyDetail, policyDetail, type PolicyAction } from './policyDialogs';
import { escapePolicyText as esc, kindNames, policyProgress } from './policyPresentation';
export interface PolicyHandlers {
  onSwitchTab(tab: 'chain' | 'policy'): void;
  onNewPolicy(): void;
  onSettle(): void;
  onJoin(id: string): void;
  onCollapse(id: string): void;
  onFreeze(): void;
  onUnfreeze(id: string): void;
  onDetail(id: string, action?: PolicyAction): void;
}

function cardRow(s: AppState, v: PolicyView, id: string): string {
  const def = s.policies[id], n = v.nodes[id];
  const progress = policyProgress(def, n.daysTotal);
  const status = n.frozenSince !== null ? '舱内' : !n.alive ? '手牌'
    : def.kind === 'passive' ? '在岗' : n.doneToday ? '已记' : '未记';
  return `<button class="policy-card${n.alive ? '' : ' inhand'}" data-detail="${esc(id)}" aria-expanded="false">
    <span class="policy-main">
      <span class="policy-name"><i aria-hidden="true"></i>${esc(def.name)}</span>
      <span class="policy-meta" title="${kindNames[def.kind]}型 · ${esc(progress.label)}">
        Lv.${def.level} · ${esc(progress.text)} <span class="${status === '已记' ? 'done' : ''}">${status}</span>
      </span>
    </span>
    ${def.brief ? '<span class="policy-brief">'+esc(def.brief)+'</span>' : ''}
  </button>`;
}

// 每棵子树占用与叶子数相同的列，宽树只在图内横向滚动。
function treeOf(s: AppState, v: PolicyView): string {
  function branch(id: string): { html: string; width: number } {
    const kids = v.nodes[id].children.map(branch);
    const width = kids.reduce((sum, k) => sum + k.width, 0) || 1;
    const children = kids.length ? '<div class="subtrees">'+kids.map(k => k.html).join('')+'</div>' : '';
    return { width, html: `<div class="subtree" style="--leaves:${width}">${cardRow(s,v,id)}${children}</div>` };
  }
  const roots = v.roots.map(branch);
  const columns = Math.max(1, Math.min(3, roots.reduce((n, r) => n + r.width, 0)), ...roots.map(r => r.width));
  return `<div class="forest" style="--columns:${columns}">${roots.map(r => r.html).join('')}</div>`;
}
export function renderPolicy(root: HTMLElement, s: AppState, h: PolicyHandlers, tab: 'chain' | 'policy'): void {
  if (tab !== 'policy') return; // main 负责分发，此处只渲染国策 tab
  const v = policyView(s);

  // 状态条四字段：巡逻全局的全部 UI
  const alive = Object.values(v.nodes).filter((n) => n.alive);
  const dueToday = alive.filter((n) => n.kind !== 'passive' && n.frozenSince === null);
  const doneToday = dueToday.filter((n) => n.doneToday);
  const allDone = dueToday.length > 0 && doneToday.length === dueToday.length;

  // 舱（水密隔舱）作为整体展示：封舱是事件不是单卡属性——统一入口进入，逐条启封退出
  const fzBlock = v.frozen.length > 0 ? (() => {
    const newest = [...v.frozen].sort((a, b) => (v.nodes[b].frozenSince ?? 0) - (v.nodes[a].frozenSince ?? 0))[0];
    const head = v.nodes[newest];
    const until = head.frozenExpectedUntil;
    const rows = v.frozen.map((id) => {
      const n = v.nodes[id];
      const ok = canUnfreeze(v, id).ok;
      const state = n.kind === 'passive' ? '启封即在岗' : (n.doneToday ? '今日凭证✓' : '需当日凭证');
      return `<div class="fz-row">
        <span>${esc(s.policies[id]?.name ?? id)} · ${state}</span>
        <button class="mini${ok ? '' : ' dim'}" data-unfreeze="${esc(id)}">启封</button>
      </div>`;
    }).join('');
    return `
    <div class="fz-block">
      <div class="section-title">舱 · 水密隔舱（${v.frozen.length}）</div>
      <div class="policy-brief">理由：${esc(head.frozenReason ?? '（未填）')} · 预期：${until ? new Date(until).toLocaleDateString() : '未设'}${v.freezeOverdue.length > 0 ? '（<b>已逾期</b>——逾期不强制，恢复为准）' : ''}</div>
      ${rows}
    </div>`;
  })() : '';

  root.innerHTML = `
    <section class="policy-page">
      <header class="policy-header">
        <div><span>RSIP</span><h1>国策树</h1></div>
        <button id="btn-freeze">封舱</button>
        <button id="btn-new-policy">＋ 新建国策</button>
      </header>
      <div class="policy-layout">
      <div class="policy-board">
    <div class="status-strip">
      <span class="stat">在树 <b>${alive.length}</b></span>
      <span class="stat">战线 <b>${v.roots.length}</b></span>
      <button class="stat stat-click${allDone ? ' stat-done' : ''}" id="stat-today" title="点击打开今日结算">
        今日 <b>${doneToday.length}/${dueToday.length}</b>${allDone ? ' ✓' : ''}
      </button>
      <span class="stat${v.freezeOverdue.length > 0 ? ' stat-warn' : ''}">舱 <b>${v.frozen.length}</b>${v.freezeOverdue.length > 0 ? ' 已逾期' : ''}</span>
      <button id="btn-settle" class="primary">今日结算</button>
    </div>

    ${fzBlock}

    ${v.roots.length ? treeOf(s, v) : '<div class="empty">暂无在树国策。新建国策后，从手牌中选择上树。</div>'}
    <h2>手牌　${v.hand.length}</h2>
    <div class="policy-hand">
      ${v.hand.length ? v.hand.map(id => cardRow(s, v, id)).join('') : '<div class="empty">暂无手牌</div>'}
    </div>
    </div>
    <aside class="policy-detail" aria-label="国策详情" hidden></aside>
    </div>
    </section>
    <div class="footer">
      <span class="weekavg"><span class="ver">v${__APP_VERSION__}</span></span>
      <span></span>
    </div>
    <nav class="tabbar">
      <button class="tab" id="tab-chain">链</button>
      <button class="tab active" id="tab-policy">国策</button>
    </nav>
  `;

  root.querySelector('#tab-chain')?.addEventListener('click', () => h.onSwitchTab('chain'));
  root.querySelector('#btn-settle')?.addEventListener('click', () => h.onSettle());
  root.querySelector('#stat-today')?.addEventListener('click', () => h.onSettle());
  root.querySelector('#btn-freeze')?.addEventListener('click', () => h.onFreeze());
  root.querySelector('#btn-new-policy')?.addEventListener('click', () => h.onNewPolicy());
  root.querySelectorAll<HTMLButtonElement>('[data-unfreeze]').forEach((b) =>
    b.addEventListener('click', (e) => { e.stopPropagation(); h.onUnfreeze(b.dataset.unfreeze ?? ''); }));
  const page = root.querySelector<HTMLElement>('.policy-page')!;
  const panel = page.querySelector<HTMLElement>('aside')!;
  let selected: HTMLButtonElement | null = null;
  function dismiss() {
    panel.hidden = true;
    panel.replaceChildren();
    selected?.setAttribute('aria-expanded', 'false');
    selected?.focus({ preventScroll: true });
    selected = null;
  }
  page.addEventListener('keydown', event => {
    if (event.key === 'Escape' && selected) dismiss();
  });
  page.querySelectorAll<HTMLButtonElement>('[data-detail]').forEach(card => {
    card.onclick = () => {
      const id = card.dataset.detail!;
      if (selected === card) return dismiss();
      if (matchMedia('(max-width:930px)').matches) {
        if (selected) dismiss();
        h.onDetail(id);
        return;
      }
      selected?.setAttribute('aria-expanded', 'false');
      selected = card;
      card.setAttribute('aria-expanded', 'true');
      panel.innerHTML = policyDetail(s, v, id);
      panel.hidden = false;
      panel.scrollTop = 0;
      bindPolicyDetail(panel, action => action ? h.onDetail(id,action) : dismiss());
      panel.querySelector<HTMLButtonElement>('[data-act="cancel"]')!.focus({ preventScroll: true });
    };
  });
}
