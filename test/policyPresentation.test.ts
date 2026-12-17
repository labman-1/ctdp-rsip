import { describe, expect, it } from 'vitest';
import type { AppState } from '../src/types';
import { policyProgress } from '../src/ui/policyPresentation';
import { policyDetail } from '../src/ui/policyDialogs';
import { policyView } from '../src/logic/policy';

describe('国策显示与存档解耦', () => {
  it('拆开动作与天数，保留原来的凭证单位', () => {
    const def = { kind: 'semi', unit: '入座天' } as const;
    expect(policyProgress(def, 8)).toEqual({ label: '累计入座', text: '8 天' });
    expect(def.unit).toBe('入座天');
    expect(policyProgress({ kind: 'passive' }, 8)).toEqual({ label: '累计在岗', text: '8 天' });
    expect(policyProgress({ kind: 'semi', unit: '晚' }, 8).text).toBe('8 晚');
    expect(policyProgress({ kind: 'active' }, 8).text).toBe('8 次');
  });

  it('同周两日、同日重复执行按两天显示，完整要求和多行备注分开', () => {
    const ts = new Date(2026, 11, 14, 12).getTime();
    const state: AppState = {
      version: 1, chains: {},
      policies: { P1: {
        name: '示例', kind: 'semi', level: 1, createdAt: ts, unit: '周',
        brief: '只在卡片上', requirement: '每周一次', detail: '第一行\n<第二行>',
      } },
      events: [ts, ts + 1, ts + 86400000].map(time => ({ type: 'policy_done', ts: time, policyId: 'P1' })),
    };
    const html = policyDetail(state, policyView(state, ts + 86400000), 'P1');
    expect(html).toContain('2 天');
    expect(html).not.toContain('2 周');
    expect(html).toContain('每周一次');
    expect(html).toContain('第一行<br>&lt;第二行&gt;');
    expect(html).not.toContain('只在卡片上');
    expect(html).toContain('data-act="join"');
    expect(html).not.toContain('data-act="collapse"');
  });
});
