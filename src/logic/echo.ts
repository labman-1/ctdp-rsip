import type { AppState, ChainEvent } from '../types';
import { dayKey } from './day';
import { backfillTs, backfillWindowOpen, todayScore } from './score';
import { backfillCandidates, policyView } from './policy';

export interface Rating {
  score: number | null;
  note: string;
  winName: string;
  winTier: string;
}

export function echoContext(s: AppState, previous: boolean, now: number) {
  const when = previous ? backfillTs(now) : now;
  const key = dayKey(when);
  const stored = todayScore(s, when);
  const rating: Rating = {
    score: stored?.score ?? null, note: stored?.note ?? '',
    winName: stored?.winName ?? '', winTier: stored?.winTier ?? '',
  };
  const view = policyView(s, now);
  const eligible = Object.keys(s.policies).filter(id => s.policies[id].kind !== 'passive');
  const onTree = eligible.filter(id => view.nodes[id].alive && view.nodes[id].frozenSince === null);
  const hand = eligible.filter(id => !view.nodes[id].alive);
  const frozen = previous ? [] : eligible.filter(id => view.nodes[id].frozenSince !== null);
  const available = new Set(previous ? backfillCandidates(s, now) :
    eligible.filter(id => !view.nodes[id].doneToday));
  const winId = eligible.find(id => s.policies[id].name.includes('赢麻了'));
  const targets = eligible.filter(id => /评分|回响/.test(s.policies[id].name));
  const promptId = previous && targets.length === 1 && available.has(targets[0]) ? targets[0] : undefined;
  return { key, previous, rating, onTree, hand, frozen, available, winId, promptId,
    locked: previous && !!stored, overdue: view.freezeOverdue };
}

type Context = ReturnType<typeof echoContext>;

export function newDraft(context: Context) {
  return { initial: context.rating, rating: { ...context.rating }, selected: new Set<string>() };
}

export type Draft = ReturnType<typeof newDraft>;

export function sameRating(a: Rating, b: Rating) {
  return a.score === b.score && a.note === b.note && a.winName === b.winName && a.winTier === b.winTier;
}

// 显示和提交使用同一批新增凭证。联动只在本次保存评分时生效。
export function echoPlan(c: Context, draft: Draft) {
  const r = draft.rating;
  const changed = !c.locked && r.score !== null && !sameRating(c.rating, r);
  const incomplete = r.score === null && !!(r.note || r.winName || r.winTier);
  const ids = new Set([...draft.selected].filter(id => c.available.has(id)));
  const linked = changed && r.winTier && c.winId && c.available.has(c.winId) && !ids.has(c.winId)
    ? c.winId : undefined;
  if (linked) ids.add(linked);
  return { changed, incomplete, ids, linked, correction: changed && c.rating.score !== null };
}

/** 确认弹窗可能跨过日界或补录截止点。null 表示原页面的目标日期已失效。 */
export function echoEvents(c: Context, draft: Draft, includePrompt: boolean, now: number): ChainEvent[] | null {
  const ts = c.previous ? backfillTs(now) : now;
  if (c.key !== dayKey(ts) || (c.previous && !backfillWindowOpen(now))) return null;
  const { changed, ids } = echoPlan(c, draft);
  const { score, note, winName, winTier } = draft.rating;
  const events: ChainEvent[] = [];
  if (changed && score !== null) {
    events.push({ type: 'score', ts, score, scale: 10, note: note || undefined,
      winName: winName || undefined, winTier: winTier || undefined, backfill: c.previous || undefined });
    if (includePrompt && c.promptId) ids.add(c.promptId);
  }
  for (const policyId of ids) events.push({ type: 'policy_done', policyId, ts });
  return events;
}
