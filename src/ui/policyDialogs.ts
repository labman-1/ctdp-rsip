// 国策相关弹窗族：新建/结算/上树选父/熄灭确认/详情/升级/修正。
// 统一走 wireLifecycle（Esc 兜底，见 dialogs.ts）。

import type { AppState, PolicyDef, PolicyKind } from '../types';
import { policyView, collapseList, backfillCandidates, baseRequirement, type PolicyView } from '../logic/policy';
import { policyProgress, kindNames, escapePolicyText as esc2 } from './policyPresentation';
import { wireLifecycle } from './lifecycle';

function el(html: string): HTMLDialogElement {
  const tpl = document.createElement('template');
  tpl.innerHTML = html.trim();
  return tpl.content.firstElementChild as HTMLDialogElement;
}

function show(dlg: HTMLDialogElement): void {
  dlg.classList.add('policy-dialog');
  document.body.appendChild(dlg);
  dlg.showModal();
}

/** 新建国策（入手牌）。resolve：定义草稿或 null */
export function openNewPolicyDialog(): Promise<Omit<PolicyDef, 'createdAt'> | null> {
  return new Promise((resolve) => {
    const dlg = el(`
      <dialog>
        <h3>新建国策（入手牌）</h3>
        <div class="hint">三道筛自查：是被动/半被动吗？最摆烂的一天能活吗？判定标准一句话说得清吗？</div>
        <div class="form">
          <input id="np-name" placeholder="名称（如：夜幕降临）" maxlength="30" />
          <select id="np-kind">
            <option value="passive">被动型（系统/环境自动执行，想失败都难）</option>
            <option value="semi" selected>半被动型（锚定必然事件，如"躺上床后…"）</option>
            <option value="active">主动型（to-do 式，慎用）</option>
          </select>
          <label>简略说明（选填）<input id="np-brief" placeholder="显示在卡片上，最多 60 字" maxlength="60" /></label>
          <label>执行要求<textarea id="np-req" placeholder="写清判定标准"></textarea></label>
          <label>备注（选填）<textarea id="np-detail" placeholder="只在详情中显示，支持换行和图片链接"></textarea></label>
          <label>凭证单位（选填）<input id="np-unit" placeholder="如天、晚、次" maxlength="6" /></label>
        </div>
        <div class="dlg-actions">
          <button data-act="ok">入手牌</button>
          <button class="cancel" data-act="cancel">取消</button>
        </div>
      </dialog>`);

    const finish = wireLifecycle<Omit<PolicyDef, 'createdAt'> | null>(dlg, resolve);
    const val = (sel: string) => (dlg.querySelector(sel) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value;

    dlg.querySelector('[data-act="ok"]')?.addEventListener('click', () => {
      const name = val('#np-name').trim();
      const requirement = val('#np-req').trim();
      if (!name || !requirement) return;
      finish({
        name,
        kind: val('#np-kind') as PolicyKind,
        requirement,
        level: 1,
        unit: val('#np-unit').trim() || undefined,
        brief: val('#np-brief').trim() || undefined,
        detail: val('#np-detail').trim() || undefined,
      });
    });
    dlg.querySelector('[data-act="cancel"]')?.addEventListener('click', () => finish(null));
    show(dlg);
  });
}

/** 今日结算：列出全部需日判定的国策勾选"今天做到了"（passive 不参与——存续自动计；舱内不参与——无义务，
 *  另设舱内区块记执行凭证兼作启封门槛）。
 *  窗口内（4:00–12:00）附带"补昨晚"区块：昨日漏结算的国策可补记（ts 由调用方打昨日 23:30）。
 *  resolve：{ today, yesterday, frozen } 三组 id 或 null */
export function openSettleDialog(s: AppState): Promise<{ today: string[]; yesterday: string[]; frozen: string[] } | null> {
  return new Promise((resolve) => {
    const v = policyView(s);
    const eligible = Object.keys(s.policies).filter(id => v.nodes[id].kind !== 'passive');
    const active = eligible.filter(id => v.nodes[id].alive && v.nodes[id].frozenSince === null);
    const hand = eligible.filter(id => !v.nodes[id].alive);
    const frozen = eligible.filter(id => v.nodes[id].frozenSince !== null);
    const yesterday = backfillCandidates(s);
    function rows(ids: string[], attr: 'id' | 'fid' | 'bfid') {
      return ids.map(id => {
        const def = s.policies[id];
        const done = attr !== 'bfid' && v.nodes[id].doneToday;
        return `<div class="settle-item">
          <label><input type="checkbox" data-${attr}="${esc2(id)}" ${done ? 'checked disabled' : ''}>
            <span>${esc2(def.name)}</span>${done ? '<small>已记录</small>' : ''}</label>
          <details><summary aria-label="${esc2(def.name)}的执行要求">要求</summary>
            <div class="settle-rule">${esc2(def.requirement)}</div>
          </details>
        </div>`;
      }).join('');
    }
    const dlg = el(`
      <dialog class="settle-dialog">
        <h3>今日结算</h3>
        <div class="hint">只勾选已做到的，留空不作判定。被动国策自动计天。</div>
        ${rows(active, 'id') || '<div class="empty">今天没有需要结算的在树国策。</div>'}
        ${hand.length ? `<details class="optional-group"><summary>手牌 · 可选记录　${hand.length}</summary>${rows(hand,'id')}</details>` : ''}
        ${v.frozen.length ? `<details class="optional-group" ${v.freezeOverdue.length ? 'open' : ''}>
          <summary>舱内 · 无结算义务　${v.frozen.length}</summary>
          ${v.freezeOverdue.length ? '<p>已过预期期限　'+esc2(v.freezeOverdue.map(id => s.policies[id].name).join('、'))+'</p>' : ''}
          ${frozen.length ? '<p>可记录今日执行，作为启封凭证。</p>' : ''}
          ${rows(frozen,'fid')}</details>` : ''}
        ${yesterday.length ? `<details class="optional-group"><summary>补昨晚 · 中午 12 点前</summary>${rows(yesterday,'bfid')}</details>` : ''}
        <div class="dlg-actions">
          <button data-act="ok" disabled>保存记录</button>
          <button class="cancel" data-act="cancel">取消</button>
        </div>
      </dialog>`);

    const finish = wireLifecycle<{ today: string[]; yesterday: string[]; frozen: string[] } | null>(dlg, resolve);
    const save = dlg.querySelector<HTMLButtonElement>('[data-act="ok"]')!;
    dlg.addEventListener('change', () => {
      const count = dlg.querySelectorAll('input:checked:enabled').length;
      save.disabled = !count;
      save.textContent = count ? `保存 ${count} 条记录` : '保存记录';
    });
    dlg.querySelector('[data-act="ok"]')?.addEventListener('click', () => {
      const today = Array.from(dlg.querySelectorAll<HTMLInputElement>('input[data-id]:checked'))
        .map((c) => c.dataset.id as string);
      const yesterday = Array.from(dlg.querySelectorAll<HTMLInputElement>('input[data-bfid]:checked'))
        .map((c) => c.dataset.bfid as string);
      const frozen = Array.from(dlg.querySelectorAll<HTMLInputElement>('input[data-fid]:checked'))
        .map((c) => c.dataset.fid as string);
      finish({ today, yesterday, frozen });
    });
    dlg.querySelector('[data-act="cancel"]')?.addEventListener('click', () => finish(null));
    show(dlg);
  });
}

/** 上树选父：任意在树节点均可（分叉合法，父倒子灭连坐照旧）或独立根；新上节点自然为末梢（无子）。
 *  resolve：parent id 或 null（独立根） */
export function openJoinDialog(s: AppState, v: PolicyView, id: string): Promise<string | null | undefined> {
  return new Promise((resolve) => {
    // 候选父 = 全部在树节点（≠自身）。注意 id 自身不在树上（canJoin 已保证）
    const cand = Object.values(v.nodes).filter((n) => n.alive && n.id !== id);
    const options = [
      `<label class="settle-row"><input type="radio" name="parent" value="" checked /><span>独立根</span></label>`,
      ...cand.map((n) =>
        `<label class="settle-row"><input type="radio" name="parent" value="${esc2(n.id)}" /><span>挂在 ${esc2(s.policies[n.id]?.name ?? n.id)} 之下</span></label>`),
    ].join('');
    const dlg = el(`
      <dialog>
        <h3>上树 · ${esc2(s.policies[id]?.name ?? id)}</h3>
        <div class="hint">可挂任意在树节点之下或独立根；新上节点自然为末梢（无子）。父倒子灭，子孙连坐照旧。</div>
        <div class="settle-list">${options}</div>
        <div class="dlg-actions">
          <button data-act="ok">上树</button>
          <button class="cancel" data-act="cancel">取消</button>
        </div>
      </dialog>`);

    const finish = wireLifecycle<string | null | undefined>(dlg, resolve);
    dlg.querySelector('[data-act="ok"]')?.addEventListener('click', () => {
      const sel = dlg.querySelector<HTMLInputElement>('input[name="parent"]:checked');
      finish(sel?.value === '' ? null : sel?.value);
    });
    dlg.querySelector('[data-act="cancel"]')?.addEventListener('click', () => finish(undefined));
    show(dlg);
  });
}

/** 熄灭裁决（v1.11 释放退回）：判失败=确定性处置（有等级自动清级回原始版并留树；原始版失败熄灭下树）；
 *  结构性下树=清级+熄灭（重上从原始版开始）。连坐清单威慑可视化。resolve：{ kind } 或 null */
export function openCollapseConfirm(s: AppState, v: PolicyView, id: string): Promise<{ kind: 'fail' | 'structural' } | null> {
  return new Promise((resolve) => {
    const list = collapseList(v, id);
    const def = s.policies[id];
    const upgraded = def.level > 1;
    const scope = list.length > 1 ? `本条和 ${list.length - 1} 条下级一起回到手牌。` : '本条回到手牌。';
    const warning = upgraded && !baseRequirement(s, id)
      ? '缺少原始要求快照，清级后需手动核对并编辑要求。' : '';
    const dlg = el(`
      <dialog class="policy-decision">
        <h3>${esc2(def.name)} · Lv.${def.level}</h3>
        <div class="hint">${upgraded ? '' : '两种处理的结果相同。'+scope}两种处理都保留内化进度。</div>
        ${list.length > 1 ? '<p>下树时受影响的下级 · '+esc2(list.slice(1).map(pid => s.policies[pid].name).join('、'))+'</p>' : ''}
        ${warning ? '<p>'+warning+'</p>' : ''}
        <div class="dlg-actions">
          <button class="danger" data-act="fail"><b>判失败</b><small>违反执行要求。${upgraded ? '本条回到 Lv.1，留在树上，下级不受影响。' : ''}</small></button>
          <button data-act="struct"><b>主动撤下</b><small>调整或退役，不算违例。${upgraded ? '本条回到 Lv.1。'+scope : ''}</small></button>
          <button class="cancel" data-act="cancel" autofocus>取消</button>
        </div>
      </dialog>`);
    const finish = wireLifecycle<{ kind: 'fail' | 'structural' } | null>(dlg, resolve);
    dlg.querySelector('[data-act="fail"]')?.addEventListener('click', () => finish({ kind: 'fail' }));
    dlg.querySelector('[data-act="struct"]')?.addEventListener('click', () => finish({ kind: 'structural' }));
    dlg.querySelector('[data-act="cancel"]')?.addEventListener('click', () => finish(null));
    show(dlg);
  });
}

export type PolicyAction = 'edit' | 'upgrade' | 'amend' | 'join' | 'collapse' | 'unfreeze';

/** 桌面侧栏和窄屏弹窗共用同一份定义、记录及操作。 */
export function policyDetail(s: AppState, v: PolicyView, id: string): string {
  const def = s.policies[id], n = v.nodes[id];
  const progress = policyProgress(def, n.daysTotal);
  const position = !n.alive ? '手牌' : n.parent ? '上级 · '+s.policies[n.parent].name : '独立根';
  const lower = collapseList(v, id).slice(1);
  const upgrades = s.events.filter(e => e.type === 'policy_upgrade' && e.policyId === id)
    .map(e => `<div class="row"><span class="t">${new Date(e.ts).toLocaleDateString()}</span><span>Lv.${e.newLevel}${e.note ? ' · '+esc2(e.note) : ''}</span></div>`).join('');
  const amends = (def.amendments ?? []).map(a =>
    `<div class="row"><span class="t">${new Date(a.date).toLocaleDateString()}</span><span>${esc2(a.text)}</span></div>`).join('');
  const lifeAction = !n.alive ? '<button data-act="join">上树</button>'
    : n.frozenSince !== null ? '<button data-act="unfreeze">启封</button>'
    : '<button class="danger" data-act="collapse">处理违例或撤下</button>';
  return `<div class="detail-title"><span>${esc2(id)}　Lv.${def.level}</span>
      <button data-act="cancel" aria-label="关闭详情">×</button></div>
    <h3>${esc2(def.name)}</h3>
    <div class="hint">${kindNames[def.kind]}型 · ${esc2(position)} · 建于 ${new Date(def.createdAt).toLocaleDateString()}</div>
    <div class="detail-block"><b>执行要求</b><p class="requirement">${esc2(def.requirement)}</p></div>
    ${def.detail?.trim() ? '<div class="detail-deco" aria-label="备注">'+renderDetail(def.detail)+'</div>' : ''}
    ${amends ? '<div class="detail-block"><b>修正条款</b>'+amends+'</div>' : ''}
    <div class="detail-block progress"><span>${esc2(progress.label)}</span><strong>${esc2(progress.text)}</strong></div>
    ${n.alive ? '<div class="detail-block"><b>连坐范围 · 下级 '+lower.length+' 条</b><p>'+ (lower.length ? esc2(lower.map(pid => s.policies[pid].name).join('、')) : '没有下级国策')+'</p></div>' : ''}
    ${n.frozenSince !== null ? '<p class="hint">封舱 · '+esc2(n.frozenReason || '暂停结算')+'</p>' : ''}
    ${upgrades ? '<details class="detail-block"><summary>等级变更</summary>'+upgrades+'</details>' : ''}
    <div class="policy-actions">
      <button data-act="edit">编辑定义</button><button data-act="upgrade">升级</button>
      <button data-act="amend">追加修正条款</button>${lifeAction}
    </div>`;
}

export function bindPolicyDetail(panel: HTMLElement, finish: (action: PolicyAction | null) => void) {
  panel.querySelectorAll<HTMLButtonElement>('[data-act]').forEach(button => {
    const action = button.dataset.act as PolicyAction | 'cancel';
    button.onclick = () => finish(action === 'cancel' ? null : action);
  });
}

export function openPolicyDetail(s: AppState, id: string): Promise<PolicyAction | null> {
  return new Promise(resolve => {
    if (!s.policies[id]) return resolve(null);
    const dlg = el(`<dialog class="policy-detail" aria-label="国策详情">${policyDetail(s,policyView(s),id)}</dialog>`);
    bindPolicyDetail(dlg, wireLifecycle<PolicyAction | null>(dlg, resolve));
    show(dlg);
  });
}
/** 编辑定义：改名/类型/要求/要点/装饰（不改 lv、修正史、创建时间）。
 *  升级与修正走各自入口（凭据留痕）；定义文本的笔误修订直接生效。resolve：更新字段或 null */
export function openEditPolicyDialog(s: AppState, id: string): Promise<Partial<PolicyDef> | null> {
  return new Promise((resolve) => {
    const def = s.policies[id];
    if (!def) return resolve(null);
    const opt = (k: PolicyKind) => (def.kind === k ? ' selected' : '');
    const dlg = el(`
      <dialog>
        <h3>编辑定义 · ${esc2(def.name)}</h3>
        <div class="form">
          <input id="ep-name" value="${esc2(def.name)}" maxlength="30" />
          <select id="ep-kind">
            <option value="passive"${opt('passive')}>被动型（系统/环境自动执行）</option>
            <option value="semi"${opt('semi')}>半被动型（锚定必然事件）</option>
            <option value="active"${opt('active')}>主动型（to-do 式，慎用）</option>
          </select>
          <label>简略说明（选填）<input id="ep-brief" value="${esc2(def.brief ?? '')}" maxlength="60" placeholder="显示在卡片上，最多 60 字" /></label>
          <label>执行要求<textarea id="ep-req">${esc2(def.requirement)}</textarea></label>
          <label>备注（选填）<textarea id="ep-detail" placeholder="只在详情中显示，支持换行和图片链接">${esc2(def.detail ?? '')}</textarea></label>
          <label>凭证单位（选填）<input id="ep-unit" value="${esc2(def.unit ?? '')}" maxlength="6" placeholder="如天、晚、次" /></label>
        </div>
        <div class="dlg-actions">
          <button data-act="ok">保存</button>
          <button class="cancel" data-act="cancel">取消</button>
        </div>
      </dialog>`);

    const finish = wireLifecycle<Partial<PolicyDef> | null>(dlg, resolve);
    const val = (sel: string) => (dlg.querySelector(sel) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value;
    dlg.querySelector('[data-act="ok"]')?.addEventListener('click', () => {
      const name = val('#ep-name').trim();
      const requirement = val('#ep-req').trim();
      if (!name || !requirement) return;
      finish({
        name,
        kind: val('#ep-kind') as PolicyKind,
        requirement,
        unit: val('#ep-unit').trim() || undefined,
        brief: val('#ep-brief').trim() || undefined,
        detail: val('#ep-detail').trim() || undefined,
      });
    });
    dlg.querySelector('[data-act="cancel"]')?.addEventListener('click', () => finish(null));
    show(dlg);
  });
}

/** 升级：固定 lv.N → lv.N+1（禁跳级——跳级走下必为例特批）；依据必填；
 *  该级要求全文预填现行文本（只改需变处），提交即成为新定义。
 *  改前文本由调用方自动快照入事件。resolve：{ note, requirement } 或 null */
export function openUpgradeDialog(curLevel: number, curRequirement: string): Promise<{ note: string; requirement: string } | null> {
  return new Promise((resolve) => {
    const dlg = el(`
      <dialog>
        <h3>升级（lv.${curLevel} → lv.${curLevel + 1}）</h3>
        <div class="hint">升级凭证据不凭雄心。提交后国策定义自动更新为该级要求；失败按 v1.11 自动清级回 lv.1（原始版）。</div>
        <div class="form">
          <input id="up-note" placeholder="依据（必填）：如 lv.2 在岗 21 天零违例" maxlength="60" />
          <div class="bf-hint">lv.${curLevel + 1} 要求全文（已预填现行文本，只改需变处）</div>
          <textarea id="up-req">${esc2(curRequirement)}</textarea>
        </div>
        <div class="dlg-actions">
          <button data-act="ok">记下</button>
          <button class="cancel" data-act="cancel">取消</button>
        </div>
      </dialog>`);

    const finish = wireLifecycle<{ note: string; requirement: string } | null>(dlg, resolve);
    dlg.querySelector('[data-act="ok"]')?.addEventListener('click', () => {
      const note = (dlg.querySelector('#up-note') as HTMLInputElement).value.trim();
      const requirement = (dlg.querySelector('#up-req') as HTMLTextAreaElement).value.trim();
      if (!note || !requirement) return;
      finish({ note, requirement });
    });
    dlg.querySelector('[data-act="cancel"]')?.addEventListener('click', () => finish(null));
    show(dlg);
  });
}

/** 追加修正条款。resolve：条款文本或 null */
export function openAmendDialog(): Promise<string | null> {
  return new Promise((resolve) => {
    const dlg = el(`
      <dialog>
        <h3>追加修正条款</h3>
        <div class="hint">判例的成文法化：只写修正后的规则，不写判例原文——但每条修正背后必须对应一个真实裁决。</div>
        <textarea id="am-text" placeholder="如：23:00 后接工作电话属允许（永久）"></textarea>
        <div class="dlg-actions">
          <button data-act="ok">记下</button>
          <button class="cancel" data-act="cancel">取消</button>
        </div>
      </dialog>`);

    const finish = wireLifecycle<string | null>(dlg, resolve);
    dlg.querySelector('[data-act="ok"]')?.addEventListener('click', () => {
      const text = (dlg.querySelector('#am-text') as HTMLTextAreaElement).value.trim();
      if (text) finish(text);
    });
    dlg.querySelector('[data-act="cancel"]')?.addEventListener('click', () => finish(null));
    show(dlg);
  });
}

/** 封舱（水密隔舱）：一次事件封多条——多选在树国策 + 统一理由（必填）+ 统一预期解封日（软约束，逾期仅提醒）。
 *  资格判定走协议层（目前仅判例#1 医学豁免类），App 不裁；启封逐条进行（舱区块内操作）。
 *  resolve：{ ids, reason, expectedUntil? } 或 null */
export function openFreezeDialog(s: AppState, v: PolicyView): Promise<{ ids: string[]; reason: string; expectedUntil?: number } | null> {
  return new Promise((resolve) => {
    const cand = Object.keys(v.nodes).filter((id) => v.nodes[id].alive && v.nodes[id].frozenSince === null);
    const rows = cand.map((id) => `<label class="settle-row">
      <input type="checkbox" data-fid="${esc2(id)}" />
      <span>${esc2(s.policies[id]?.name ?? id)}</span>
    </label>`).join('');
    const dlg = el(`
      <dialog>
        <h3>封舱（水密隔舱）</h3>
        <div class="hint">不可抗力豁免：舱内结算义务暂停、等级与进度全保留；全局同时仅一舱。理由必填；预期解封日为软约束，逾期仅在每日结算时提醒。</div>
        <div class="settle-list">${rows}</div>
        <div class="form">
          <input id="fz-reason" placeholder="理由（必填，如：手术住院）" maxlength="60" />
          <input id="fz-until" type="date" title="预期解封日（可选，软约束）" />
        </div>
        <div class="dlg-actions">
          <button data-act="ok">封舱</button>
          <button class="cancel" data-act="cancel">取消</button>
        </div>
      </dialog>`);

    const finish = wireLifecycle<{ ids: string[]; reason: string; expectedUntil?: number } | null>(dlg, resolve);
    dlg.querySelector('[data-act="ok"]')?.addEventListener('click', () => {
      const ids = Array.from(dlg.querySelectorAll<HTMLInputElement>('input[data-fid]:checked'))
        .map((c) => c.dataset.fid as string);
      const reason = (dlg.querySelector('#fz-reason') as HTMLInputElement).value.trim();
      if (!ids.length || !reason) return;
      const dv = (dlg.querySelector('#fz-until') as HTMLInputElement).value;
      finish({ ids, reason, expectedUntil: dv ? new Date(dv + 'T12:00:00').getTime() : undefined });
    });
    dlg.querySelector('[data-act="cancel"]')?.addEventListener('click', () => finish(null));
    show(dlg);
  });
}

/** 启封确认：逐条解封，互不等待。semi/active 无当日执行凭证时按钮禁用。resolve：true=启封 */
export function openUnfreezeConfirm(s: AppState, v: PolicyView, id: string): Promise<boolean> {
  return new Promise((resolve) => {
    const n = v.nodes[id];
    const def = s.policies[id];
    const gate = !!n && n.kind !== 'passive' && !n.doneToday;
    const dlg = el(`
      <dialog>
        <h3>启封 · ${esc2(def?.name ?? id)}</h3>
        <div class="hint">舱内进度保留，启封后恢复计数${n?.kind === 'passive' ? '（被动型启封即在岗）' : '（当日执行凭证已计天）'}。${gate ? '<br><b>今日尚无执行凭证：请先在今日结算的「舱内」区块记执行。</b>' : ''}</div>
        <div class="dlg-actions">
          <button data-act="ok"${gate ? ' disabled' : ''}>启封</button>
          <button class="cancel" data-act="cancel">再想想</button>
        </div>
      </dialog>`);

    const finish = wireLifecycle<boolean>(dlg, resolve);
    dlg.querySelector('[data-act="ok"]')?.addEventListener('click', () => finish(true));
    dlg.querySelector('[data-act="cancel"]')?.addEventListener('click', () => finish(false));
    show(dlg);
  });
}

// ── 工具 ──
/** 装饰字段的安全渲染：图片 URL 转 <img>，其余转义后保留换行 */
function renderDetail(text: string): string {
  return esc2(text)
    .replace(/(https?:\/\/\S+\.(png|jpe?g|gif|webp))/gi, '<img src="$1" alt="" loading="lazy" />')
    .replace(/\n/g, '<br>');
}
