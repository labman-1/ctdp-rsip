import { describe, expect, it } from 'vitest';
import type { AppState, ChainEvent, PolicyDef } from '../src/types';
import { echoContext, echoEvents, echoPlan, newDraft } from '../src/logic/echo';
import { backfillTs, todayScore } from '../src/logic/score';
import { policyView } from '../src/logic/policy';

const at = (hour: number) => new Date(2026, 11, 17, hour).getTime();
const now = at(9);
const last = backfillTs(now);
function setup(events: ChainEvent[] = []): AppState {
  const policy = (name: string): PolicyDef => ({ name, requirement: '示例', level: 1, kind: 'semi', createdAt: last });
  return {
    version: 1, chains: {}, policies: {
      P1: policy('时光的回响'), P2: policy('赢麻了'), P3: policy('手牌'),
      P4: policy('封舱'), P5: { ...policy('被动'), kind: 'passive' },
    },
    events: [
      ...['P1','P2','P4','P5'].map(policyId => ({ type: 'policy_join' as const, policyId, ts: last - 1 })),
      { type: 'policy_freeze', ts: last, policyId: 'P4' }, ...events,
    ],
  };
}

describe('回响与巡逻', () => {
  it('默认未选分，空白不记事件，零分有效，也允许只记国策', () => {
    const c = echoContext(setup(), false, now);
    const d = newDraft(c);
    expect(echoEvents(c,d,false,now)).toEqual([]);
    d.rating.note = '草稿';
    d.rating.winTier = '平';
    d.selected.add('P1');
    expect(echoEvents(c,d,false,now)).toEqual([{ type: 'policy_done', policyId: 'P1', ts: now }]);
    d.rating.score = 0;
    expect(echoEvents(c,d,false,now)?.[0]).toMatchObject({ type: 'score', score: 0, scale: 10, note: '草稿' });
  });

  it('定级联动和手动勾选只记一条，撤销定级保留手动选择', () => {
    const c = echoContext(setup(), false, now);
    const d = newDraft(c);
    d.rating.score = 8.5;
    d.rating.winTier = '小赢';
    expect(echoPlan(c,d).linked).toBe('P2');
    d.selected.add('P2');
    expect(echoEvents(c,d,false,now)).toHaveLength(2);
    d.rating.winTier = '';
    expect(echoEvents(c,d,false,now)?.[1].policyId).toBe('P2');
    d.selected.clear();
    expect(echoEvents(c,d,false,now)).toHaveLength(1);
  });

  it('兼容旧评分，未修改不重记，修正不重复发放凭证', () => {
    const s = setup([{ type: 'score', ts: now, score: 3 }, { type: 'policy_done', ts: now, policyId: 'P2' }]);
    const c = echoContext(s,false,now);
    const d = newDraft(c);
    expect(d.rating.score).toBe(5);
    expect(echoEvents(c,d,false,now)).toEqual([]);
    d.rating.score = 7;
    d.rating.winTier = '大赢';
    expect(echoPlan(c,d).correction).toBe(true);
    const added = echoEvents(c,d,false,now)!;
    expect(added).toHaveLength(1);
    expect(todayScore({ ...s, events: [...s.events,...added] }, now)?.score).toBe(7);
    expect(todayScore(s,now)?.score).toBe(5);
  });

  it('补昨晚同时记入确认的评分国策，手牌可选，封舱与被动不补，不影响今天', () => {
    const s = setup();
    const c = echoContext(s,true,now);
    const d = newDraft(c);
    d.rating.score = 8;
    for (const id of ['P3','P4','P5']) d.selected.add(id);
    expect(echoEvents(c,d,false,now)).toHaveLength(2);
    const batch = echoEvents(c,d,true,now)!;
    expect(batch.map(e=>e.policyId)).toEqual([undefined,'P3','P1']);
    expect(batch[0].backfill).toBe(true);
    expect(batch.every(e=>e.ts===last)).toBe(true);
    const updated = { ...s, events: [...s.events, ...batch] };
    expect(policyView(updated,now).nodes.P1.doneToday).toBe(false);
    const again = echoContext(updated,true,now);
    expect(again.locked).toBe(true);
    expect(again.available.has('P1')).toBe(false);
    const next = newDraft(again);
    next.rating.score = 9;
    next.selected.add('P2');
    expect(echoEvents(again,next,false,now)).toEqual([{ type: 'policy_done', policyId: 'P2', ts: last }]);
  });

  it('今日可记舱内执行，排除被动，已有凭证不再写入', () => {
    const c = echoContext(setup([{ type: 'policy_done', policyId: 'P1', ts: now }]),false,now);
    const d = newDraft(c);
    for (const id of ['P1','P4','P5']) d.selected.add(id);
    expect(echoEvents(c,d,false,now)).toEqual([{ type: 'policy_done', policyId: 'P4', ts: now }]);
  });

  it('跨 4 点日界或补录超过中午 12 点时拒绝整批保存', () => {
    for (const [previous,start,end] of [[false,3,4],[true,11,12]] as const) {
      const c = echoContext(setup(),previous,at(start));
      const d = newDraft(c);
      d.rating.score = 5;
      d.selected.add('P3');
      expect(echoEvents(c,d,false,at(end))).toBeNull();
    }
  });
});
