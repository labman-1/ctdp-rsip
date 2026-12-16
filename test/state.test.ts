import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { load, append, normalizeState, persist, addChain, nextChainId, updateChainName } from '../src/state';
import { policyView } from '../src/logic/policy';
import type { AppState } from '../src/types';

// node 环境没有 localStorage，用 Map 内存桩替代（接口与 Storage 兼容）
const store = new Map<string, string>();
const storageStub: Storage = {
  length: 0,
  clear: () => store.clear(),
  getItem: (k) => store.get(k) ?? null,
  key: () => null,
  setItem: (k, v) => { store.set(k, v); },
  removeItem: (k) => { store.delete(k); },
};
Object.defineProperty(globalThis, 'localStorage', { value: storageStub, configurable: true });

beforeEach(() => {
  Object.defineProperty(globalThis, 'indexedDB', { value: new IDBFactory(), configurable: true });
});
afterEach(() => store.clear());

describe('state 持久化', () => {
  it('无存档时返回默认档（含 C1 链）', async () => {
    const s = await load();
    expect(s.version).toBe(1);
    expect(s.chains.C1).toBeDefined();
    expect(s.events).toHaveLength(0);
  });

  it('损坏或未知版本拒绝加载，不生成可写空档', async () => {
    store.set('ctdp_v1', '{broken json');
    await expect(load()).rejects.toThrow();
    store.set('ctdp_v1', JSON.stringify({ version: 99 }));
    await expect(load()).rejects.toThrow();
  });

  it('append 不修改原状态，persist 一次写入整批事件', async () => {
    const s = await load();
    const next = append(s, { ts: 1, type: 'trigger', chain: 'C1' }, { ts: 2, type: 'done', chain: 'C1' });
    expect(s.events).toHaveLength(0);
    expect((await load()).events).toHaveLength(0);
    await persist(s, next);
    expect((await load()).events).toEqual(next.events);
    expect((await load()).events).toHaveLength(2);
  });

  it('仅保存结构合法的整体替换', async () => {
    const good: AppState = { version: 1, policies: {}, chains: {}, events: [{ ts: 1, type: 'score', score: 5 }] };
    const next = normalizeState(good)!;
    expect(next.events).toHaveLength(1);
    await persist(await load(), next);
    expect(normalizeState({ junk: true })).toBeNull();
    expect(normalizeState({ ...good, chains: null })).toBeNull();
    expect(normalizeState({ ...good, events: [null] })).toBeNull();
    expect((await load()).events).toHaveLength(1); // 替换成功后存档即新档
  });
});

describe('addChain 新建链', () => {
  it('id 顺延（排除预约链），并自动补齐预约链定义', async () => {
    const s = await load(); // 默认档 C1/C2（+各自预约链）
    expect(nextChainId(s)).toBe('C3');
    const r = addChain(s, '课程工程作业');
    expect(r.id).toBe('C3');
    expect(r.state.chains.C3.name).toBe('课程工程作业');
    expect(r.state.chains['C3预约'].name).toContain('预约');
    await persist(s, r.state);
    expect((await load()).chains.C3).toBeDefined(); // 已落盘
    // 再建一条 → C4
    expect(nextChainId(r.state)).toBe('C4');
  });
});

describe('updateChainName 链改名', () => {
  it('改显示名；预约链名恰为派生式时联动同步', async () => {
    const r = addChain(await load(), '备考刷题');
    const s2 = updateChainName(r.state, 'C3', '备考刷题（期末）');
    expect(s2.chains.C3.name).toBe('备考刷题（期末）');
    expect(s2.chains['C3预约'].name).toBe('备考刷题（期末） · 预约链'); // 派生式 → 跟随
    expect(s2.events).toBe(r.state.events); // 事件流零影响
  });

  it('预约链名被手动改过（非派生式）则不联动', async () => {
    const r = addChain(await load(), '备考刷题');
    const handRenamed: AppState = { ...r.state, chains: { ...r.state.chains, ['C3预约']: { ...r.state.chains['C3预约'], name: '我的预约' } } };
    const s2 = updateChainName(handRenamed, 'C3', '新名字');
    expect(s2.chains['C3预约'].name).toBe('我的预约'); // 不动
  });

  it('空名或同名返回原状态（不落盘无效变更）', async () => {
    const s = await load();
    expect(updateChainName(s, 'C1', '')).toBe(s);
    expect(updateChainName(s, 'C1', s.chains.C1.name)).toBe(s);
  });
});

describe('存档兼容与多页面写入', () => {
  it('首次保存继承旧版记录，保留旧原文，此后只读取新存档', async () => {
    const legacy = JSON.stringify({
      version: 1, chains: { C1: { name: '旧链', createdAt: 1 } },
      events: [{ ts: 2, type: 'scout', chain: 'C1' }],
    });
    store.set('ctdp_v1', legacy);
    const old = await load();
    expect(old.policies).toEqual({});
    const saved = await persist(old, append(old, { ts: 3, type: 'scout', chain: 'C2' }));
    expect(store.get('ctdp_v1')).toBe(legacy);
    expect(saved?.events.map(e => e.chain)).toEqual(['C1', 'C2']);
    store.set('ctdp_v1', '{broken');
    expect(await load()).toEqual(saved);
  });

  it('同时结算同一次预约只能成功一次', async () => {
    const before = await load();
    await persist(before, append(before, { ts: 1, type: 'booking', chain: 'C1预约' }));
    const tabs = await Promise.all([load(), load()]);
    const saved = await Promise.all(tabs.map(s => persist(s, append(s,
      { ts: 2, type: 'trigger', chain: 'C1' }, { ts: 2, type: 'done', chain: 'C1预约' }))));
    expect(saved.filter(Boolean)).toHaveLength(1);
    expect((await load()).events.map(e => e.type)).toEqual(['booking', 'trigger', 'done']);
  });

  it('导入无 policies 的旧档，立即可用，重新打开后内容一致', async () => {
    const legacy = { version: 1, chains: { C1: { name: '旧链', createdAt: 1 } }, events: [{ ts: 2, chain: 'C1', type: 'scout' }] };
    const next = normalizeState(legacy)!;
    expect(policyView(next).roots).toEqual([]);
    expect(next.chains.C1预约.name).toBe('旧链 · 预约链');
    expect(next.chains.C2预约).toBeDefined();
    await persist(await load(), next);
    expect(await load()).toEqual(next);
    expect(next.events).toEqual(legacy.events);
  });

  it('两个页面分别写不同链，保留全部记录和预约双事件', async () => {
    const a = await load(), b = await load();
    const [, merged] = await Promise.all([
      persist(a, append(a, { ts: 1, type: 'scout', chain: 'C1' })),
      persist(b, append(b, { ts: 2, type: 'trigger', chain: 'C2' }, { ts: 2, type: 'done', chain: 'C2预约' })),
    ]);
    expect(merged?.events.map(e => e.chain)).toEqual(['C1', 'C2', 'C2预约']);
    expect(await load()).toEqual(merged);
  });

  it('同一主链与预约链冲突拒绝旧写入，刷新重试可保存', async () => {
    const a = await load(), b = await load();
    await persist(a, append(a, { ts: 1, type: 'booking', chain: 'C1预约' }));
    expect(await persist(b, append(b, { ts: 2, type: 'trigger', chain: 'C1' }))).toBeNull();
    const fresh = await load();
    expect(fresh.events.map(e => e.type)).toEqual(['booking']);
    await persist(fresh, append(fresh, { ts: 3, type: 'fail', chain: 'C1预约' }));
    expect((await load()).events.map(e => e.type)).toEqual(['booking', 'fail']);
  });

  it('过期的改名、评分和导入不能覆盖新记录', async () => {
    const a = await load(), b = await load();
    await persist(a, append(a, { ts: 1, type: 'scout', chain: 'C1' }));
    expect(await persist(b, updateChainName(b, 'C2', '新名'))).toBeNull();
    expect(await persist(b, append(b, { ts: 2, type: 'score', score: 5 }))).toBeNull();
    expect(await persist(b, normalizeState(b)!)).toBeNull();
    expect((await load()).events).toHaveLength(1);
  });

  it('损坏的存档不会被默认状态覆盖', async () => {
    store.set('ctdp_v1', '{broken');
    await expect(load()).rejects.toThrow();
    expect(store.get('ctdp_v1')).toBe('{broken');
  });
});
