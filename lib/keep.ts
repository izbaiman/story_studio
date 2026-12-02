import type { Story, StoryCard } from './types.ts';

/** Keeps opened stories and everything made from them in this browser (IndexedDB) for two days after the last use. Nothing is uploaded. */
export const KEEP_MS = 48 * 3600e3;
export type Project = { key: string; at: number; story: Story; version: Story | null; useNew: boolean; tab: string };

export const projectKey = (source: string, id: string) => `${source}:${encodeURIComponent(id)}`;
export const expired = (at: number, now = Date.now()) => now - at > KEEP_MS;
/** "2 days", "5 hours": how much longer something is kept. */
export function timeLeft(at: number, now = Date.now()): string {
  const h = Math.max(0, Math.round((at + KEEP_MS - now) / 3600e3));
  return h >= 47 ? '2 days' : h > 1 ? `${h} hours` : 'about an hour';
}

type StoreName = 'projects' | 'parts' | 'lists';
let db: Promise<IDBDatabase> | undefined;
function open(): Promise<IDBDatabase> {
  return db ??= new Promise<IDBDatabase>((res, rej) => {
    const r = indexedDB.open('story-studio', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('projects', { keyPath: 'key' });
      r.result.createObjectStore('parts');
      r.result.createObjectStore('lists');
    };
    r.onsuccess = () => {
      r.result.onversionchange = () => { r.result.close(); db = undefined; };
      r.result.onclose = () => { db = undefined; };
      res(r.result);
    };
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error('blocked'));
  }).catch(e => { db = undefined; throw e; });
}
async function run<T>(mode: IDBTransactionMode, names: StoreName[], work: (s: Record<StoreName, IDBObjectStore>) => IDBRequest<T> | void): Promise<T> {
  const tx = (await open()).transaction(names, mode);
  return new Promise((res, rej) => {
    const r = work(Object.fromEntries(names.map(n => [n, tx.objectStore(n)])) as Record<StoreName, IDBObjectStore>);
    tx.oncomplete = () => res(r?.result as T);
    tx.onabort = tx.onerror = () => rej(tx.error);
  });
}

let report: (message: string) => void = () => {};
/** Saving runs in the background, so failures are reported here. */
export function onKeepError(f: (message: string) => void) { report = f; }
const failed = (e: unknown) => report((e as Error | null)?.name === 'QuotaExceededError'
  ? 'This browser’s storage is full, so new work may not be kept. Remove a saved story to make room.'
  : 'This browser could not save your work, so it will be lost when the page closes.');

const all = (key: string) => IDBKeyRange.bound(`${key}|`, `${key}|￿`);

/** The saved pieces of one story. Reads are instant; writes go to memory and, in the background, to the browser's storage. */
export class Box {
  private closed = false;
  readonly key: string;
  private parts: Map<string, unknown>;
  constructor(key: string, parts = new Map<string, unknown>()) { this.key = key; this.parts = parts; }
  get<T>(name: string): T | undefined { return this.parts.get(name) as T | undefined; }
  set(name: string, value: unknown) {
    this.parts.set(name, value);
    this.write(s => s.put(value, `${this.key}|${name}`));
  }
  drop(name: string) { if (this.parts.delete(name)) this.write(s => s.delete(`${this.key}|${name}`)); }
  /** After the story was removed, late results must not bring pieces back. */
  close() { this.closed = true; }
  private write(work: (s: IDBObjectStore) => void) {
    if (this.closed || typeof indexedDB === 'undefined') return;
    run('readwrite', ['projects', 'parts'], s => {
      work(s.parts);
      // Working on a story counts as using it.
      const r = s.projects.get(this.key);
      r.onsuccess = () => { if (r.result) s.projects.put({ ...r.result, at: Date.now() }); };
    }).catch(failed);
  }
}

export async function loadBox(key: string): Promise<Box> {
  const parts = new Map<string, unknown>();
  await run('readonly', ['parts'], s => {
    s.parts.openCursor(all(key)).onsuccess = e => {
      const c = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
      if (c) { parts.set(String(c.key).slice(key.length + 1), c.value); c.continue(); }
    };
  });
  return new Box(key, parts);
}

export async function saveProject(p: Omit<Project, 'at'>): Promise<void> {
  try {
    await run('readwrite', ['projects'], s => s.projects.put({ ...p, at: Date.now() }));
    // Asks the browser not to clear this under disk pressure. Chrome and Edge decide without a question.
    if (!await navigator.storage?.persisted?.()) navigator.storage?.persist?.().catch(() => {});
  } catch (e) { failed(e); }
}
export async function findProject(key: string): Promise<Project | undefined> {
  try { const p = await run<Project | undefined>('readonly', ['projects'], s => s.projects.get(key)); return p && !expired(p.at) ? p : undefined; } catch { return undefined; }
}
export async function removeProject(key: string): Promise<void> {
  await run('readwrite', ['projects', 'parts'], s => { s.projects.delete(key); s.parts.delete(all(key)); });
}
/** Saved stories, newest first. */
export async function listProjects(): Promise<Project[]> {
  try { return (await run<Project[]>('readonly', ['projects'], s => s.projects.getAll())).filter(p => !expired(p.at)).sort((a, b) => b.at - a.at); } catch { return []; }
}
/** Deletes everything past its time. Runs when the page opens. */
export async function prune(): Promise<void> {
  try {
    await run('readwrite', ['projects', 'parts', 'lists'], s => {
      const r = s.projects.getAll();
      r.onsuccess = () => {
        for (const p of r.result as Project[]) if (expired(p.at)) { s.projects.delete(p.key); s.parts.delete(all(p.key)); }
      };
      s.lists.openCursor().onsuccess = e => {
        const c = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (c) { if (expired(c.value.at)) c.delete(); c.continue(); }
      };
    });
  } catch { /* storage blocked */ }
}

export type SavedList = { at: number; list: StoryCard[] };
export async function getList(url: string): Promise<SavedList | undefined> {
  try { const l = await run<SavedList | undefined>('readonly', ['lists'], s => s.lists.get(url)); return l && !expired(l.at) ? l : undefined; } catch { return undefined; }
}
export async function setList(url: string, list: StoryCard[]): Promise<void> {
  try { await run('readwrite', ['lists'], s => s.lists.put({ at: Date.now(), list }, url)); } catch { /* the list can be loaded again */ }
}
