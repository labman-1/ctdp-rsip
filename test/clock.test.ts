import { afterEach, describe, expect, it, vi } from 'vitest';
import { countdownText, startClock, titleFor } from '../src/ui/clock';
import { BOOKING_WINDOW_MS, BOOKING_GRACE_MS } from '../src/logic/chain';
import type { AppState } from '../src/types';

const BASE = 'CTDP·RSIP';

it('预约和宽限倒计时向上取整，过期不显示负数', () => {
  expect(countdownText(BOOKING_WINDOW_MS, 0)).toBe('10:00');
  expect(countdownText(BOOKING_GRACE_MS, 1000)).toBe('4:59');
  expect(countdownText(1000, 999)).toBe('0:01');
  expect(countdownText(1000, 1001)).toBe('0:00');
});
const DUE = '⚠ 预约到期 · 立即触发';
const OVERDUE = '⚠ 预约失约 · 待裁决';

describe('多链预约提醒', () => {
  const start = 1_700_000_000_000;
  function run(second = false, offset = 0) {
    vi.useFakeTimers();
    vi.setSystemTime(start + offset);
    vi.stubGlobal('document', { title: BASE, getElementById: () => null });
    const events: AppState['events'] = [{ type: 'booking', chain: 'C1预约', ts: start }];
    const env = {
      current: 'C1',
      state: {
        version: 1, policies: {},
        chains: { C1: { name: '读书', createdAt: start }, C2: { name: '跑步', createdAt: start } },
        events: second ? [...events, { type: 'booking', chain: 'C2预约', ts: start }] : events,
      } as AppState,
      notify: vi.fn(),
    };
    startClock({ getState: () => env.state, getCurrentId: () => env.current, rerender: vi.fn(), notify: env.notify });
    return env;
  }
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('切到另一链后到期和失约各提醒一次，切回不重复', () => {
    const env = run();
    env.current = 'C2';
    vi.advanceTimersByTime(BOOKING_WINDOW_MS);
    expect(document.title).toContain('读书');
    expect(env.notify).toHaveBeenCalledWith('预约到期 · 读书', expect.any(String), 'C1');
    vi.advanceTimersByTime(BOOKING_GRACE_MS);
    expect(env.notify).toHaveBeenCalledWith('预约失约 · 读书', expect.any(String), 'C1');
    env.current = 'C1';
    vi.advanceTimersByTime(1000);
    expect(document.title).toBe(OVERDUE);
    expect(env.notify).toHaveBeenCalledTimes(2);
  });

  it('同时到期逐链通知，一条兑现后仍显示另一条，全部处理后恢复标题', () => {
    const env = run(true);
    vi.advanceTimersByTime(BOOKING_WINDOW_MS);
    expect(env.notify.mock.calls.map(c => c[2])).toEqual(['C1', 'C2']);
    for (const chain of ['C1', 'C2']) {
      env.state = { ...env.state, events: [...env.state.events, { type: 'trigger', ts: Date.now(), chain }] };
      vi.advanceTimersByTime(2000);
      expect(document.title).toBe(chain === 'C1' ? DUE + ' · 跑步' : BASE);
    }
    vi.advanceTimersByTime(BOOKING_GRACE_MS);
    expect(env.notify).toHaveBeenCalledTimes(2);
  });

  it('打开时已到期只显示静态警示，不重发通知', () => {
    const env = run(false, BOOKING_WINDOW_MS);
    vi.advanceTimersByTime(1000);
    expect(document.title).toBe(DUE);
    expect(env.notify).not.toHaveBeenCalled();
  });
});

describe('titleFor 标题状态机（预约到期报警）', () => {
  it('due 突发期（30 秒内）：1Hz 闪，警示与基名交替', () => {
    expect(titleFor('due', true, true)).toBe(DUE);
    expect(titleFor('due', true, false)).toBe(BASE);
  });

  it('due 突发期后：静态警示，不再闪烁', () => {
    expect(titleFor('due', false, true)).toBe(DUE);
    expect(titleFor('due', false, false)).toBe(DUE);
  });

  it('overdue：常驻静态（无界状态不闪烁——警报疲劳与无动画原则）', () => {
    expect(titleFor('overdue', true, true)).toBe(OVERDUE);
    expect(titleFor('overdue', false, false)).toBe(OVERDUE);
  });

  it('none / booked：恢复基名', () => {
    expect(titleFor('none', false, false)).toBe(BASE);
    expect(titleFor('booked', true, true)).toBe(BASE);
  });
});
