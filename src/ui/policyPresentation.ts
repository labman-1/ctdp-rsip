import type { PolicyDef } from '../types';
import { unitLabel } from '../logic/policy';

export const kindNames = { passive: '被动', semi: '半被动', active: '主动' };

// 旧定义把动作和量词放在同一个字段里。只拆分显示，不回写存档。
export function policyProgress(def: Pick<PolicyDef, 'kind' | 'unit'>, days: number) {
  const unit = unitLabel(def);
  const action = unit.match(/^(.+)天$/)?.[1];
  const label = def.kind === 'passive' ? '累计在岗' : '累计' + (action || '执行');
  // daysTotal 按日去重，没有按达标周数、月数汇总。
  const suffix = action || /^(周|星期|月|年)$/.test(unit) ? '天' : unit;
  return { label, text: `${days} ${suffix}` };
}

export function escapePolicyText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 快速结算与回响共用同一种勾选行。展开要求不能同时勾选。 */
export function settlementRow(id: string, def: PolicyDef, attr: 'id' | 'fid' | 'bfid' | 'policy', done: boolean) {
  const name = escapePolicyText(def.name);
  return `<div class="settle-item">
    <label><input type="checkbox" data-${attr}="${escapePolicyText(id)}" ${done ? 'checked disabled' : ''}>
      <span>${name}</span><small>${done ? '已记录' : ''}</small></label>
    <details><summary aria-label="${name}的执行要求">要求</summary>
      <div class="settle-rule">${escapePolicyText(def.requirement)}</div>
    </details></div>`;
}
