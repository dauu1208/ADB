// Data access for the UI. Two data sources (see src/app/dataSource.ts):
//  - SQL (default): reads one snapshot built live from SQL Server by the API (server/snapshot.js), cached until
//    the next write; writes are REST calls to the API (server/writes.js) and reload the snapshot.
//  - Mock: reads/writes a local copy of src/mocks/data kept in localStorage. Nothing leaves the browser.
import type {DB} from '../types/common';
import {IS_MOCK, API_BASE} from '../app/dataSource';
import {seed} from '../mocks/data';
import {expire} from '../mocks/handlers/appointmentLifecycle';

const MOCK_KEY = 'fitlife-hub-mock-br-v4-review2';
let db: DB | null = null;
let loading: Promise<DB> | null = null;
let failNext = false;
// Members picked in a search box (MemberPicker): the snapshot only carries a ~300-member sample, so the API
// is asked to load these too (/api/snapshot?members=...). Newest last, at most 100.
const pinned = new Set<string>();

const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const pause = (ms: number) => new Promise(r => setTimeout(r, ms));

function loadMock(): DB {
  if (db) return db;
  let data = seed();
  try {
    const raw = localStorage.getItem(MOCK_KEY);
    if (raw) data = JSON.parse(raw);
  } catch { /* offline preview still works without storage */ }
  return (db = data);
}

async function readError(r: Response) {
  const body = await r.json().catch(() => null) as {error?: string} | null;
  return body?.error || `Máy chủ trả lỗi ${r.status}`;
}

async function load(force = false): Promise<DB> {
  if (IS_MOCK) return loadMock();
  if (db && !force) return db;
  if (!loading || force) {
    const extra = [...pinned].join(',');
    loading = fetch(API_BASE + '/snapshot' + (extra ? '?members=' + encodeURIComponent(extra) : ''))
      .then(async r => {
        if (!r.ok) throw Error(await readError(r));
        return r.json() as Promise<DB>;
      })
      .then(x => (db = x))
      .catch(e => {
        throw Error(e instanceof TypeError
          ? 'Không kết nối được API FitLife (http://127.0.0.1:3001). Hãy chạy "npm start" trong thư mục server.'
          : (e as Error).message);
      })
      .finally(() => { loading = null; });
  }
  return loading;
}

function failIfRequested() {
  if (failNext) { failNext = false; throw Error('Mất kết nối (kiểm thử). Vui lòng thử lại.'); }
}

// "Kiểm thử lỗi kết nối" button (mock data only): the next request fails once.
export const setMockFailure = () => { failNext = true; };
// "Reset" button: mock -> restore the original mock data; SQL -> drop the cache and reload from SQL Server.
export const resetMock = () => {
  db = null;
  if (IS_MOCK) try { localStorage.removeItem(MOCK_KEY); } catch { /* ignore */ }
};

export const query = async <T,>(fn: (data: DB) => T): Promise<T> => {
  if (IS_MOCK) await pause(130);
  failIfRequested();
  const data = copy(await load());
  if (IS_MOCK) data.slots.forEach(x => expire(data, x));
  return copy(fn(data));
};

// Local-only write. On mock data it changes the browser copy; on SQL Server these operations are not connected yet.
export const mutate = async <T,>(fn: (data: DB) => T): Promise<T> => {
  if (!IS_MOCK) throw Error('Chức năng này chưa nối SQL Server (hiện hỗ trợ ghi: hội viên, check-in, lịch PT, hóa đơn/thanh toán, nhập kho).');
  await pause(160);
  failIfRequested();
  const draft = copy(loadMock());
  draft.slots.forEach(x => expire(draft, x));
  const result = fn(draft);
  db = draft;
  try { localStorage.setItem(MOCK_KEY, JSON.stringify(db)); } catch { /* storage full or blocked */ }
  return copy(result);
};

// Call a write endpoint, then refresh the snapshot so every screen shows the new SQL state.
export async function api<T>(method: 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
  failIfRequested();
  let r: Response;
  try {
    r = await fetch(API_BASE + path, {method, headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body ?? {})});
  } catch {
    throw Error('Không kết nối được API FitLife. Hãy chạy "npm start" trong thư mục server.');
  }
  if (!r.ok) throw Error(await readError(r));
  const result = await r.json() as T;
  await load(true);
  return result;
}

// Make sure these members are in the snapshot (SQL); reloads it only when one is new. No-op on mock data.
export async function pinMembers(ids: string[]): Promise<void> {
  if (IS_MOCK) return;
  const fresh = ids.filter(id => id && !pinned.has(id));
  if (!fresh.length) return;
  fresh.forEach(id => pinned.add(id));
  while (pinned.size > 100) pinned.delete(pinned.values().next().value as string);
  const data = db && !loading ? db : await load();
  if (fresh.some(id => !data.members.some(m => m.id === id))) await load(true);
}

// Write that has both implementations: SQL Server through the API, or the local mock rule.
export function write<T>(sqlCall: () => Promise<T>, mockRule: (data: DB) => T): Promise<T> {
  return IS_MOCK ? mutate(mockRule) : sqlCall();
}

// ---- Paged / filtered reads (SQL Server only): one request, no snapshot reload ----
const qs = (params: Record<string, unknown>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
  const t = s.toString();
  return t ? '?' + t : '';
};
export async function get<T>(path: string, params: Record<string, unknown> = {}): Promise<T> {
  failIfRequested();
  let r: Response;
  try {
    r = await fetch(API_BASE + path + qs(params));
  } catch {
    throw Error('Không kết nối được API FitLife. Hãy chạy "npm start" trong thư mục server.');
  }
  if (!r.ok) throw Error(await readError(r));
  return r.json() as Promise<T>;
}
// POST that does not reload the snapshot (benchmarks, report refresh).
export async function post<T>(path: string, body?: unknown): Promise<T> {
  failIfRequested();
  let r: Response;
  try {
    r = await fetch(API_BASE + path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body ?? {})});
  } catch {
    throw Error('Không kết nối được API FitLife. Hãy chạy "npm start" trong thư mục server.');
  }
  if (!r.ok) throw Error(await readError(r));
  return r.json() as Promise<T>;
}
