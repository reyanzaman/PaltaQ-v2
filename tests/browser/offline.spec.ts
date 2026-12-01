import { test, expect, Page } from '@playwright/test';

async function start(page: Page) {
  await page.route('**/api/**', route => {
    if (route.request().url().includes('/api/auth/session')) return route.fulfill({ json: {} });
    return route.fulfill({ status: 503, json: { error: 'database_unavailable' } });
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'PaltaQ is on hold' })).toBeVisible();
  await page.getByRole('button', { name: 'I understand, continue' }).click();
}
async function stored(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => { const r = indexedDB.open('paltaq-offline-v1'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    return new Promise<any[]>((resolve, reject) => { const r = db.transaction('changes').objectStore('changes').getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  });
}
test('shows the hold notice, fallback samples, and accessible desktop/mobile dialog', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await start(page);
  const result = await page.evaluate(async () => { const r = await fetch('/api/getLatestQuestions'); return { status: r.status, source: r.headers.get('X-PaltaQ-Source'), data: await r.json() }; });
  expect(result.status).toBe(200); expect(result.source).toBe('sample'); expect(result.data.length).toBeGreaterThan(0);
  expect(result.data[0].id).toMatch(/^sample-/); expect(JSON.stringify(result.data)).not.toContain('@');
  await page.getByRole('button', { name: 'Project on hold' }).click();
  await page.screenshot({ path: 'test-results/hold-desktop.png' });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Project on hold' }).click();
  await page.screenshot({ path: 'test-results/hold-mobile.png' });
  expect(await page.evaluate(() => document.querySelector('dialog')!.getBoundingClientRect().width)).toBeLessThan(390);
  expect(errors).toEqual([]);
});
test('durably queues changes, preserves retry IDs, and syncs after recovery', async ({ page }) => {
  await start(page);
  const input = page.getByPlaceholder('Throw a question to your peers!');
  await input.fill('Why does offline storage need an expiry?');
  await page.getByRole('button', { name: 'Submit question', exact: true }).click();
  await expect(input).toHaveValue('');
  await expect(page.getByText('Why does offline storage need an expiry?', { exact: true })).toBeVisible();
  let items = await stored(page); expect(items).toHaveLength(1);
  expect(items[0].expiresAt - items[0].createdAt).toBe(7 * 86400_000);
  const feed = await page.evaluate(async () => (await fetch('/api/getLatestQuestions')).json());
  expect(feed[0].question).toContain('offline storage');
  await page.reload(); await page.getByRole('button', { name: 'I understand, continue' }).click();
  expect((await stored(page))[0].id).toBe(items[0].id);
  let sentId = '';
  await page.route('**/api/health', route => route.fulfill({ json: { connected: true } }));
  await page.route('**/api/submitGenQuestion', route => { sentId = route.request().headers()['x-paltaq-mutation']; return route.fulfill({ json: { message: 'Saved' } }); });
  await page.getByText('1 temporary change', { exact: true }).click();
  await page.getByRole('button', { name: 'Retry sync' }).click();
  await expect.poll(async () => (await stored(page)).length).toBe(0);
  expect(sentId).toBe(items[0].id);
});

test('uses account-scoped read caches until expiry and does not mask authorization errors', async ({ page }) => {
  await start(page);
  let available = true;
  let status = 503;
  await page.route('**/api/users/self**', route => available
    ? route.fulfill({ json: { id: 'private-copy', name: 'My profile' } })
    : route.fulfill({ status, json: { error: 'Unavailable' } }));
  expect(await page.evaluate(async () => (await fetch('/api/users/self')).status)).toBe(200);
  available = false;
  const cached = await page.evaluate(async () => { const r = await fetch('/api/users/self'); return { source: r.headers.get('X-PaltaQ-Source'), data: await r.json() }; });
  expect(cached.source).toBe('cache'); expect(cached.data.id).toBe('private-copy');
  status = 403;
  expect(await page.evaluate(async () => (await fetch('/api/users/self')).status)).toBe(403);
  status = 503;
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(resolve => { const r = indexedDB.open('paltaq-offline-v1'); r.onsuccess = () => resolve(r.result); });
    await new Promise<void>(resolve => {
      const tx = db.transaction('reads', 'readwrite');
      tx.objectStore('reads').put({ id: 'guest:/api/users/self', owner: 'guest', data: { id: 'private-copy' }, expiresAt: Date.now() - 1 });
      tx.oncomplete = () => resolve();
    });
  });
  expect(await page.evaluate(async () => (await fetch('/api/users/self')).status)).toBe(503);
});
test('drops expired changes, isolates accounts, and does not replay samples', async ({ page }) => {
  await start(page);
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(resolve => { const r = indexedDB.open('paltaq-offline-v1'); r.onsuccess = () => resolve(r.result); });
    await new Promise<void>(resolve => {
      const tx = db.transaction('changes', 'readwrite');
      const base = { method: 'POST', url: '/api/submitGenQuestion', body: '{}', headers: [], state: 'pending', createdAt: Date.now() - 1000 };
      tx.objectStore('changes').put({ ...base, id: crypto.randomUUID(), owner: 'guest', expiresAt: Date.now() - 1 });
      tx.objectStore('changes').put({ ...base, id: crypto.randomUUID(), owner: 'another@example.com', expiresAt: Date.now() + 86400_000 });
      tx.oncomplete = () => resolve();
    });
  });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(async () => (await stored(page)).length).toBe(1);
  await expect(page.locator('summary').filter({ hasText: 'temporary change' })).toHaveCount(0);
  const sampleId = await page.evaluate(async () => (await (await fetch('/api/getLatestQuestions')).json())[0].id);
  await page.evaluate(async id => { await fetch('/api/likeQuestion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ questionId: id, type: 'question' }) }); }, sampleId);
  expect((await stored(page)).find(item => item.owner === 'guest').state).toBe('sample');
  let writes = 0;
  await page.route('**/api/health', route => route.fulfill({ json: { connected: true } }));
  await page.route('**/api/likeQuestion', route => { writes++; return route.fulfill({ json: {} }); });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(200);
  expect(writes).toBe(0);
});
test('keeps validation failures reviewable and reports storage failure honestly', async ({ page }) => {
  await start(page);
  await page.evaluate(async () => { await fetch('/api/topics', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ topicName: 'Existing topic', classId: 'real-class' }) }); });
  await page.route('**/api/health', route => route.fulfill({ json: { connected: true } }));
  await page.route('**/api/topics', route => route.fulfill({ status: 409, json: { message: 'Topic already exists' } }));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(async () => (await stored(page))[0].state).toBe('blocked');
  expect((await stored(page))[0].error).toBe('Topic already exists');
  const failed = await page.evaluate(async () => {
    const original = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function () { throw new DOMException('Quota exceeded', 'QuotaExceededError'); };
    try { const r = await fetch('/api/submitGenQuestion', { method: 'POST', body: '{}' }); return { status: r.status, body: await r.json() }; }
    finally { IDBDatabase.prototype.transaction = original; }
  });
  expect(failed.status).toBe(507); expect(failed.body.message).toContain('not submitted');
});
