export const TEMPORARY_TTL = 7 * 24 * 60 * 60 * 1000;
export type PendingChange = {
  id: string; owner: string; url: string; method: string; body: string;
  headers: [string, string][]; createdAt: number; expiresAt: number;
  state: 'pending' | 'blocked' | 'sample'; error?: string;
};
export type CachedRead = { id: string; owner: string; data: unknown; expiresAt: number };
let connection: Promise<IDBDatabase> | undefined;
function open() {
  connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('paltaq-offline-v1', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('changes', { keyPath: 'id' });
      request.result.createObjectStore('reads', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { connection = undefined; reject(request.error); };
    request.onblocked = () => { connection = undefined; reject(new Error('Browser storage is blocked')); };
  });
  return connection;
}
async function operation<T>(store: string, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = run(tx.objectStore(store));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Storage transaction aborted'));
  });
}
export const putChange = (change: PendingChange) => operation('changes', 'readwrite', store => store.put(change));
export const removeChange = (id: string) => operation('changes', 'readwrite', store => store.delete(id));
export async function changes(owner: string) {
  const all = await operation<PendingChange[]>('changes', 'readonly', store => store.getAll());
  const expired = all.filter(item => item.expiresAt <= Date.now());
  await Promise.all(expired.map(item => removeChange(item.id)));
  return all.filter(item => item.owner === owner && item.expiresAt > Date.now()).sort((a, b) => a.createdAt - b.createdAt);
}
export async function putRead(owner: string, url: string, data: unknown) {
  // Bound storage; never fail an otherwise successful network read on quota errors.
  const all = await operation<CachedRead[]>('reads', 'readonly', store => store.getAll());
  const stale = all.filter(item => item.expiresAt <= Date.now());
  if (all.length - stale.length >= 150) stale.push(...all.filter(item => !stale.includes(item)).slice(0, 20));
  await Promise.all(stale.map(item => operation('reads', 'readwrite', store => store.delete(item.id))));
  return operation('reads', 'readwrite', store => store.put({ id: `${owner}:${url}`, owner, data, expiresAt: Date.now() + TEMPORARY_TTL }));
}
export async function getRead(owner: string, url: string) {
  const item = await operation<CachedRead | undefined>('reads', 'readonly', store => store.get(`${owner}:${url}`));
  if (!item) return undefined;
  if (item.expiresAt <= Date.now()) {
    await operation('reads', 'readwrite', store => store.delete(item.id));
    return undefined;
  }
  return item.data;
}
