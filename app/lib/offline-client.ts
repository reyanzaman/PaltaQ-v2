import samples from '@/app/data/offline-samples.json';
import { GENERAL_CLASS_ID, GENERAL_TOPIC_ID } from './constants';
import { changes, getRead, putRead, putChange, removeChange, TEMPORARY_TTL, PendingChange } from './offline-store';

// Explicit allowlist: OAuth and AI generation are never replayed as DB mutations.
const databasePaths = new Set([
  '/api/getLatestQuestions', '/api/questions', '/api/submitGenQuestion', '/api/getPaltaQ',
  '/api/likeQuestion', '/api/dislikeQuestion', '/api/classes', '/api/classes/student',
  '/api/classes/enrollment', '/api/enrollment', '/api/topics', '/api/users',
  '/api/getUserId', '/api/getisAdmin', '/api/highestScore', '/api/highestScore/classwise',
  '/api/scoreboard', '/api/progressData', '/api/questionnaire/default',
  '/api/admin/class/all', '/api/admin/topic/selected', '/api/admin/question/delete/selected',
]);
const isDatabasePath = (path: string) => databasePaths.has(path) || /^\/api\/users\/[^/]+$/.test(path);
const json = (data: unknown, status = 200, source = 'local') => Response.json(data, {
  status, headers: { 'X-PaltaQ-Source': source, 'Cache-Control': 'no-store' },
});
const emit = (message?: string) => window.dispatchEvent(new CustomEvent('paltaq-storage', { detail: message }));
export function sampleRead(url: URL): unknown {
  const path = url.pathname;
  if (path === '/api/getLatestQuestions') return samples.questions;
  if (path === '/api/questions' && url.searchParams.get('cid') === GENERAL_CLASS_ID) {
    return samples.questions.filter(q => !url.searchParams.get('tid') || q.topicId === url.searchParams.get('tid'));
  }
  if (path === '/api/getPaltaQ' && url.searchParams.get('pqid')?.startsWith('sample-')) return [];
  if (path === '/api/topics' && url.searchParams.get('cid') === GENERAL_CLASS_ID) return [{ id: GENERAL_TOPIC_ID, name: 'General', classId: GENERAL_CLASS_ID, questions: samples.questions.length, paltaQBy: 0 }];
  if (path === '/api/highestScore') return {};
  return undefined;
}
export function installOfflineClient(getOwner: () => string) {
  const nativeFetch = window.fetch.bind(window);
  let stopped = false;
  let syncing = false;
  const active = new Set<string>();
  async function send(item: PendingChange) {
    const headers = new Headers(item.headers);
    headers.set('X-PaltaQ-Mutation', item.id);
    headers.set('X-PaltaQ-Expires', String(item.expiresAt));
    headers.set('X-PaltaQ-Owner', item.owner);
    return nativeFetch(item.url, { method: item.method, headers, body: item.body || undefined, credentials: 'same-origin', signal: AbortSignal.timeout(100_000) });
  }
  async function complete(item: PendingChange, response: Response) {
    if (response.ok || response.status === 410) await removeChange(item.id);
    else if (response.status >= 400 && response.status < 500 && ![401, 403, 408, 429].includes(response.status)) {
      const body = await response.clone().json().catch(() => ({}));
      await putChange({ ...item, state: 'blocked', error: String(body.message ?? body.error ?? 'This change needs review before it can be submitted.') });
    }
    emit();
  }
  async function sync() {
    if (stopped || syncing || !navigator.onLine) return;
    syncing = true;
    try {
      const owner = getOwner();
      const pending = await changes(owner);
      emit();
      if (!pending.some(item => item.state === 'pending' && !active.has(item.id))) return;
      const health = await nativeFetch('/api/health', { cache: 'no-store' });
      if (!health.ok) return;
      const replay = async () => {
        for (const item of await changes(owner)) {
          if (stopped || owner !== getOwner()) break;
          if (item.expiresAt <= Date.now()) { await removeChange(item.id); emit(); continue; }
          if (item.state !== 'pending' || active.has(item.id)) continue;
          const response = await send(item);
          await complete(item, response);
          if (response.ok) window.dispatchEvent(new Event('paltaq-synced'));
          if (!response.ok && (response.status >= 500 || [401, 403, 408, 429].includes(response.status))) break;
        }
      };
      // Cross-tab synchronization plus server receipts handles concurrent retries.
      if (navigator.locks) await navigator.locks.request('paltaq-sync', { ifAvailable: true }, lock => lock ? replay() : Promise.resolve());
      else await replay();
    } catch { /* Preserve the queue on network, database, or storage failure. */ }
    finally { syncing = false; }
  }
  window.fetch = async (input, init) => {
    const request = new Request(input instanceof Request ? input : new URL(String(input), location.origin), init);
    const url = new URL(request.url);
    if (url.origin !== location.origin || !isDatabasePath(url.pathname.replace(/\/$/, ''))) return nativeFetch(input, init);
    const owner = getOwner();
    const method = request.method.toUpperCase();
    url.pathname = url.pathname.replace(/\/$/, '');
    const path = url.pathname + url.search;
    if (method === 'GET') {
      try {
        const response = await nativeFetch(request);
        if (response.ok) {
          const data = await response.clone().json();
          try { await putRead(owner, path, data); } catch { emit('Browser storage is full or disabled. New changes cannot be saved locally.'); }
          return json(await projectQuestions(data, url, owner), response.status, 'database');
        }
        if (response.status < 500 && ![408, 429].includes(response.status)) return response;
      } catch (error) {
        if (init?.signal?.aborted || request.signal.aborted) throw error;
      }
      let cached: unknown;
      try { cached = await getRead(owner, path); } catch { /* Public samples remain available. */ }
      const data = cached ?? sampleRead(url);
      emit(cached !== undefined ? 'Showing data saved on this device. It may be out of date.' : 'Database unavailable. Showing sample content where available.');
      return data !== undefined ? json(await projectQuestions(data, url, owner), 200, cached !== undefined ? 'cache' : 'sample')
        : json({ error: 'No offline copy is available for this page. Reconnect to load it.' }, 503);
    }
    const body = await request.clone().text();
    const headers = request.headers;
    // Never persist credentials, cookies, or authentication headers.
    if ((body + url.search).includes('local-')) return json({ error: true, message: 'Wait for the original change to sync before interacting with it.' }, 409);
    const sample = (body + url.search).includes('sample-');
    const item: PendingChange = {
      id: crypto.randomUUID(), owner, url: path, method, body,
      headers: headers.has('Content-Type') ? [['Content-Type', headers.get('Content-Type')!]] : [],
      createdAt: Date.now(), expiresAt: Date.now() + TEMPORARY_TTL, state: sample ? 'sample' : 'pending',
      ...(sample ? { error: 'Sample interaction. Kept locally; never synced.' } : {}),
    };
    try {
      if ((await changes(owner)).length >= 250) throw new Error('Queue full');
      await putChange(item);
    } catch {
      emit('Browser storage is full or disabled. Your change was not saved. Keep a copy and try again.');
      return json({ error: true, message: 'Unable to save locally. Your change was not submitted; please keep a copy.' }, 507);
    }
    active.add(item.id);
    try {
      const response = sample ? null : await send(item);
      if (!response) { /* Sample interactions never touch real database rows. */ }
      else if (response.ok) { await complete(item, response); return response; }
      else if (response.status < 500 && ![408, 429].includes(response.status)) {
        await removeChange(item.id); emit(); return response;
      }
    } catch { /* The durable retry ID also covers a lost successful response. */ }
    finally { active.delete(item.id); }
    const message = sample ? 'Sample interaction saved on this device for 7 days. It will not sync.' : 'Saved on this device for up to 7 days. Sync will retry while this app is open.';
    emit(message);
    return json({ pending: true, id: item.id, expiresAt: item.expiresAt, message: `${message}|Rank unchanged` }, 202);
  };
  const timer = window.setInterval(sync, 30_000);
  window.addEventListener('online', sync);
  window.addEventListener('focus', sync);
  void sync();
  return { sync, dispose() { stopped = true; clearInterval(timer); window.removeEventListener('online', sync); window.removeEventListener('focus', sync); window.fetch = nativeFetch; } };
}

async function projectQuestions(data: unknown, url: URL, owner: string) {
  if (!['/api/questions', '/api/getLatestQuestions'].includes(url.pathname) || !Array.isArray(data)) return data;
  let pending: PendingChange[] = [];
  try { pending = await changes(owner); } catch { return data; }
  const result = structuredClone(data);
  for (const item of pending) {
    const target = new URL(item.url, location.origin);
    if (!['/api/questions', '/api/submitGenQuestion'].includes(target.pathname) || item.method !== 'POST') continue;
    const body = JSON.parse(item.body || '{}');
    const general = target.pathname === '/api/submitGenQuestion';
    if ((url.pathname === '/api/getLatestQuestions') !== general) continue;
    if (!general && target.searchParams.get('cid') !== url.searchParams.get('cid')) continue;
    if (!general && url.searchParams.get('tid') && target.searchParams.get('tid') !== url.searchParams.get('tid')) continue;
    if (!['General', 'Topic'].includes(body.category)) continue;
    result.unshift({ id: `local-${item.id}`, question: body.question ?? target.searchParams.get('question'), userId: 'local',
      user: { id: 'local', name: 'You (pending sync)', image: '/default_image2.png', is_Faculty: false },
      score: 0, likes: 0, dislikes: 0, paltaQ: 0, likedBy: [], dislikedBy: [], paltaQBy: [], questionType: [],
      isAnonymous: body.anonymity ?? body.isAnonymous, createdAt: new Date(item.createdAt).toISOString(), updatedAt: new Date(item.createdAt).toISOString(),
    });
  }
  return result;
}
