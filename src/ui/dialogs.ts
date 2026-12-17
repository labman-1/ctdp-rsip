// 原生 <dialog> 模态：判例、评分日志和存档操作。
// 零依赖、移动端友好、showModal 自带焦点陷阱。
// 所有弹窗统一生命周期：按钮路径与 Esc/外部关闭路径都经 settled 防重入收口。

import type { AppState, ChainEvent } from '../types';
import { SCORE_ANCHORS, scoreHistory } from '../logic/score';
import { wireLifecycle } from './lifecycle';
import { fmtTime } from './render';

function el(html: string): HTMLDialogElement {
  const tpl = document.createElement('template');
  tpl.innerHTML = html.trim();
  return tpl.content.firstElementChild as HTMLDialogElement;
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 裁决弹窗 — 协议核心：疑似违规只允许二选一，不允许"这次算了"。
 *  mode='amend' 为补判（结算后追加裁决），其余为当庭裁决。
 *  resolve：fail 事件 / verdict 事件 / null（用户关闭，稍后再裁决） */
export function openVerdictDialog(chainId: string, mode: 'now' | 'amend' = 'now'): Promise<ChainEvent | null> {
  return new Promise((resolve) => {
    const amend = mode === 'amend';
    const dlg = el(`
      <dialog>
        <h3>下必为例 · ${amend ? '补判' : '裁决'}</h3>
        <div class="hint">${amend ? '结算后发现问题，向该链<b>追加</b>一条裁决事件，链状态自动更正，历史不变。<br>' : ''}描述本次疑似违规，然后二选一。<br>
        判失败：链条清零，从 #1 重来。<br>
        判允许：写入判例，同类情况从此永久适用。<br>
        <b>不允许"这次先算了"。</b></div>
        <textarea placeholder="发生了什么？例如：专注中刷了约 10 分钟手机"></textarea>
        <div class="dlg-actions">
          <button class="danger" data-act="fail">判失败（链清零）</button>
          <button data-act="verdict">判允许（登记判例，链不断）</button>
          <button class="cancel" data-act="cancel">${amend ? '不改了' : '稍后再裁决'}</button>
        </div>
      </dialog>`);

    const finish = wireLifecycle(dlg, resolve);
    const text = () => (dlg.querySelector('textarea') as HTMLTextAreaElement).value.trim();
    const base = () => ({ ts: Date.now(), chain: chainId });

    dlg.querySelector('[data-act="fail"]')?.addEventListener('click', () =>
      finish({ ...base(), type: 'fail', note: text() || undefined }));
    dlg.querySelector('[data-act="verdict"]')?.addEventListener('click', () => {
      const t = text();
      if (!t) { (dlg.querySelector('textarea') as HTMLTextAreaElement).focus(); return; }
      finish({ ...base(), type: 'verdict', verdictText: t });
    });
    dlg.querySelector('[data-act="cancel"]')?.addEventListener('click', () => finish(null));

    document.body.appendChild(dlg);
    dlg.showModal();
  });
}

/** 评分日志（只读回看）：日期时间 + 分数 + 一句话。旧 5 分制已按语义映射显示 */
export function openScoreLogDialog(s: AppState): Promise<void> {
  return new Promise((resolve) => {
    const hist = [...scoreHistory(s)].reverse(); // 最新在上
    const rows = hist.length === 0
      ? '<div class="empty">（还没有评分记录）</div>'
      : hist.map((e) =>
          `<div class="row"><span class="t">${fmtTime(e.ts)}</span><span>${e.backfill ? '<span class="bfmark" title="次日补录（回忆分）">补</span> ' : ''}<b>${e.score.toFixed(1)}</b>${e.note ? ` · ${esc(e.note)}` : ''}${e.winTier ? ` · 赢麻了${e.winName ? `「${esc(e.winName)}」` : ''}（${esc(e.winTier)}）` : ''}</span></div>`).join('');
    const dlg = el(`
      <dialog>
        <h3>评分日志</h3>
        <div class="hint">${Object.entries(SCORE_ANCHORS).map(([k, v]) => `${k} ${v}`).join(' / ')}<br>同日多次取最后一次；凌晨 4:00 前的评分算前一天。</div>
        <div class="itemlist">${rows}</div>
        <div class="dlg-actions">
          <button class="cancel" data-act="cancel">关闭</button>
        </div>
      </dialog>`);

    const finish = wireLifecycle<void>(dlg, resolve);
    dlg.querySelector('[data-act="cancel"]')?.addEventListener('click', () => finish());
    document.body.appendChild(dlg);
    dlg.showModal();
  });
}

/** 链改名（当前链；入口在链页右上角管理区 ✎——管理动作不放导航层）。resolve：新名或 null */
export function openRenameChainDialog(current: string): Promise<string | null> {
  return new Promise((resolve) => {
    const dlg = el(`
      <dialog>
        <h3>重命名链</h3>
        <div class="hint">仅改显示名——链 id（C1/C2…）是稳定键，历史事件与链长不受影响。预约链名自动同步。</div>
        <div class="form">
          <input id="rn-name" value="${esc(current)}" maxlength="30" />
        </div>
        <div class="dlg-actions">
          <button data-act="ok">记下</button>
          <button class="cancel" data-act="cancel">取消</button>
        </div>
      </dialog>`);

    const finish = wireLifecycle<string | null>(dlg, resolve);
    dlg.querySelector('[data-act="ok"]')?.addEventListener('click', () => {
      const name = (dlg.querySelector('#rn-name') as HTMLInputElement).value.trim();
      if (name) finish(name);
    });
    dlg.querySelector('[data-act="cancel"]')?.addEventListener('click', () => finish(null));
    document.body.appendChild(dlg);
    dlg.showModal();
  });
}

/** 新建链（命名弹窗）。resolve：链名或 null */export function openNewChainDialog(): Promise<string | null> {
  return new Promise((resolve) => {
    const dlg = el(`
      <dialog>
        <h3>新建链</h3>
        <div class="hint">链按行为类型分（如：算法输出 / 课程工程 / 锻炼）。链 id 自动分配，各自计数互不连坐。</div>
        <div class="form">
          <input id="nc-name" placeholder="链名（如：课程工程作业）" maxlength="30" />
        </div>
        <div class="dlg-actions">
          <button data-act="ok">建立</button>
          <button class="cancel" data-act="cancel">取消</button>
        </div>
      </dialog>`);

    const finish = wireLifecycle<string | null>(dlg, resolve);
    dlg.querySelector('[data-act="ok"]')?.addEventListener('click', () => {
      const name = (dlg.querySelector('#nc-name') as HTMLInputElement).value.trim();
      if (name) finish(name);
    });
    dlg.querySelector('[data-act="cancel"]')?.addEventListener('click', () => finish(null));
    document.body.appendChild(dlg);
    dlg.showModal();
  });
}

/** 导入二次确认（覆盖是破坏性操作）。resolve：true=替换 / false=取消（含 Esc） */
export function openImportConfirm(count: number): Promise<boolean> {
  return new Promise((resolve) => {
    const dlg = el(`
      <dialog>
        <h3>导入备份</h3>
        <div class="hint">将用备份文件（${count} 条事件）<b>整体替换</b>当前全部数据，此操作不可撤销。继续？</div>
        <div class="dlg-actions">
          <button data-act="ok">替换</button>
          <button class="cancel" data-act="cancel">取消</button>
        </div>
      </dialog>`);
    let settled = false;
    const done = (v: boolean) => { if (settled) return; settled = true; dlg.close(); dlg.remove(); resolve(v); };
    dlg.addEventListener('close', () => done(false));
    dlg.querySelector('[data-act="ok"]')?.addEventListener('click', () => done(true));
    dlg.querySelector('[data-act="cancel"]')?.addEventListener('click', () => done(false));
    document.body.appendChild(dlg);
    dlg.showModal();
  });
}
