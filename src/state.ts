// 状态变更先在内存中组合，每次操作只通过 persist 写入一次。
import type { AppState, ChainEvent, PolicyDef } from './types';

// v0.3.4 及更早的本地数据只读。首次成功保存后，以 IndexedDB 为准。
const STORAGE_KEY = 'ctdp_v1';
const TABLE = 'snapshots';

/** 同一个读写事务内完成读取、比对与写入。事务失败时不发布任何新状态。 */
async function transaction(update?: (raw: string | null) => string | null): Promise<string | null> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('ctdp-rsip', 1);
    open.onupgradeneeded = () => open.result.createObjectStore(TABLE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
  try {
    return await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction(TABLE, update ? 'readwrite' : 'readonly');
      const store = tx.objectStore(TABLE);
      const read = store.get(STORAGE_KEY);
      let result: string | null;
      read.onsuccess = () => {
        try {
          const raw = read.result ?? localStorage.getItem(STORAGE_KEY);
          result = update ? update(raw) : raw;
          if (update && result !== null) store.put(result, STORAGE_KEY);
        } catch (err) {
          tx.abort();
          reject(err);
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

let policySeq = 0;

/** 新建国策 id：P1、P2……（进程内自增，持久化后以 state.policies 现有 id 为准） */
export function nextPolicyId(s: AppState): string {
  const nums = Object.keys(s.policies).map((id) => Number(id.slice(1)) || 0);
  return `P${Math.max(policySeq, ...nums) + 1}`;
}

/** 新建国策定义（入手牌库：定义存在即手牌，无需事件） */
export function addPolicy(s: AppState, def: Omit<PolicyDef, 'createdAt'>): AppState {
  const id = nextPolicyId(s);
  const next: AppState = {
    ...s,
    policies: { ...s.policies, [id]: { ...def, createdAt: Date.now() } },
  };
  return next;
}

/** 修正国策定义（改名/改要求/lv/装饰/追加修正条款）——定义在 state，返回新状态 */
export function updatePolicy(
  s: AppState,
  id: string,
  patch: Partial<Omit<PolicyDef, 'createdAt'>>,
): AppState {
  if (!s.policies[id]) return s;
  const next: AppState = {
    ...s,
    policies: { ...s.policies, [id]: { ...s.policies[id], ...patch } },
  };
  return next;
}

/** 新建主链 id：现有 C<n>（不含 "C1预约" 类派生链）最大编号 +1 */
export function nextChainId(s: AppState): string {
  const nums = Object.keys(s.chains)
    .filter((id) => /^C\d+$/.test(id))
    .map((id) => Number(id.slice(1)));
  return `C${(nums.length > 0 ? Math.max(...nums) : 0) + 1}`;
}

/** 新建主链（预约链定义由 ensureDerivedChains 自动补齐）。返回新状态与新链 id。 */
export function addChain(s: AppState, name: string): { state: AppState; id: string } {
  const id = nextChainId(s);
  const next = ensureDerivedChains({
    ...s,
    chains: { ...s.chains, [id]: { name, createdAt: Date.now() } },
  });
  return { state: next, id };
}

/** 链改名：显示名而已——id 是稳定键，事件流与派生视图零影响。
 *  预约链名若恰为派生式"旧名 · 预约链"则联动同步（防成对名漂移）；被手动改过则不动。 */
export function updateChainName(s: AppState, id: string, name: string): AppState {
  const c = s.chains[id];
  if (!c || !name || name === c.name) return s;
  const chains: AppState['chains'] = { ...s.chains, [id]: { ...c, name } };
  const bId = id + '预约';
  if (s.chains[bId]?.name === `${c.name} · 预约链`) {
    chains[bId] = { ...s.chains[bId], name: `${name} · 预约链` };
  }
  const next: AppState = { ...s, chains };
  return next;
}

function defaultState(): AppState {
  return ensureDerivedChains({
    version: 1,
    chains: {
      C1: { name: '算法题（本业）', createdAt: Date.now() },
      C2: { name: '锻炼：校园跑/健身房 40min-1h', createdAt: Date.now() },
    },
    policies: {},
    events: [],
  });
}

/** 为每条主链补齐预约链元信息（computeChain 需要链定义存在）；早期存档注入 C2。 */
function ensureDerivedChains(s: AppState): AppState {
  const patched: Record<string, { name: string; createdAt: number }> = { ...s.chains };
  if (patched.C2 === undefined) {
    patched.C2 = { name: '锻炼：校园跑/健身房 40min-1h', createdAt: Date.now() };
  }
  for (const [id, meta] of Object.entries(patched)) {
    if (id.endsWith('预约')) continue;
    const bId = id + '预约';
    if (patched[bId] === undefined) patched[bId] = { name: `${meta.name} · 预约链`, createdAt: Date.now() };
  }
  return { ...s, chains: patched };
}

// 存档与导入共用旧版兼容逻辑，校验完成前不写入。
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function normalizeState(data: unknown): AppState | null {
  if (!record(data) || data.version !== 1 || !record(data.chains) || !Array.isArray(data.events)) return null;
  const policies = data.policies ?? {};
  if (!record(policies) ||
      !Object.values(data.chains).every(c => record(c) && typeof c.name === 'string') ||
      !Object.values(policies).every(p => record(p) && typeof p.name === 'string' && typeof p.requirement === 'string') ||
      !data.events.every(e => record(e) && typeof e.type === 'string' && Number.isFinite(e.ts))) return null;
  return ensureDerivedChains({ ...data, policies } as unknown as AppState);
}

// 保留读取时的原文，避免把尚未持久化的默认链、旧档补齐字段误判为外部修改。
const snapshots = new WeakMap<AppState, string | null>();

export async function load(): Promise<AppState> {
  const raw = await transaction();
  const state = raw === null ? defaultState() : normalizeState(JSON.parse(raw));
  if (!state) throw new Error('存档格式无法识别');
  snapshots.set(state, raw);
  return state;
}

export function append(s: AppState, ...es: ChainEvent[]): AppState {
  return { ...s, events: [...s.events, ...es] };
}

/** 只合并独立链的新增事件。主链和对应预约链共用一个冲突范围。 */
function mergeChainEvents(base: AppState, next: AppState, latest: AppState): AppState | null {
  if (next.chains !== base.chains || next.policies !== base.policies ||
      latest.events.length <= base.events.length ||
      JSON.stringify(latest.events.slice(0, base.events.length)) !== JSON.stringify(base.events)) return null;
  const added = next.events.slice(base.events.length);
  const affected = new Set<string>();
  for (const e of added) {
    if (!e.chain) return null;
    const id = e.chain.replace(/预约$/, '');
    if (!latest.chains[id] || latest.chains[id].name !== base.chains[id]?.name) return null;
    affected.add(id);
  }
  const competing = latest.events.slice(base.events.length);
  if (!added.length || competing.some(e => e.chain && affected.has(e.chain.replace(/预约$/, '')))) return null;
  return append(latest, ...added);
}

/** 冲突返回 null，由界面刷新并提示。 */
export async function persist(base: AppState, next: AppState): Promise<AppState | null> {
  if (!snapshots.has(base)) throw new Error('缺少原存档');
  let result = next;
  const serialized = await transaction(raw => {
    if (raw !== snapshots.get(base)) {
      const latest = raw && normalizeState(JSON.parse(raw));
      const merged = latest && mergeChainEvents(base, next, latest);
      if (!merged) return null;
      result = merged;
    }
    return JSON.stringify(result);
  });
  if (serialized === null) return null;
  snapshots.set(result, serialized);
  return result;
}

// ── UI 偏好存储（所有 localStorage 访问收敛在本文件，main/ui 不直接摸存储）──
const UI_KEY = 'ctdp_ui_chain';

export function loadUiChain(fallback: string): string {
  try {
    const v = localStorage.getItem(UI_KEY) ?? fallback;
    return v.replace(/预约$/, '');
  } catch { return fallback; }
}

export function saveUiChain(id: string): void {
  try { localStorage.setItem(UI_KEY, id); } catch { /* UI 偏好不影响存档 */ }
}
