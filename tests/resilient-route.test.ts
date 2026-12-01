import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from 'pg';
import { randomUUID } from 'node:crypto';

test('transactional retries: deduplication, rollback, concurrency, expiry, and payload binding', async () => {
  // Isolated test schema: no application tables or records are modified.
  const schema = 'offline_test_' + randomUUID().replaceAll('-', '');
  assert.match(schema, /^offline_test_[a-f0-9]{32}$/);
  const admin = new Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const url = new URL(process.env.DATABASE_URL!); url.searchParams.set('schema', schema);
  process.env.DATABASE_URL = url.toString();
  const { database } = await import('../app/lib/prisma');
  const { default: prisma } = await import('../app/lib/prisma');
  const { resilientRoute } = await import('../app/lib/resilient-route');
  try {
    await database.$executeRawUnsafe('CREATE TABLE "Counter" (id TEXT PRIMARY KEY)');
    const handler = resilientRoute(async () => {
      await prisma.$executeRaw`INSERT INTO "Counter" (id) VALUES (${randomUUID()})`;
      return Response.json({ saved: true });
    });
    const request = (id: string, body = '{}', expiresAt = Date.now() + 86400_000) => new Request('https://paltaq.test/api/test', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-PaltaQ-Mutation': id, 'X-PaltaQ-Expires': String(expiresAt) }, body,
    });
    const count = async () => (await database.$queryRaw<{ count: bigint }[]>`SELECT count(*) FROM "Counter"`)[0].count;
    const first = randomUUID();
    assert.equal((await handler(request(first))).status, 200);
    assert.equal((await handler(request(first))).status, 200);
    assert.equal(await count(), BigInt(1));
    assert.equal((await handler(request(first, '{"different":true}'))).status, 409);
    const concurrent = randomUUID();
    const responses = await Promise.all([handler(request(concurrent)), handler(request(concurrent))]);
    assert.deepEqual(responses.map(r => r.status), [200, 200]);
    assert.equal(await count(), BigInt(2));
    const fail = resilientRoute(async () => {
      await prisma.$executeRaw`INSERT INTO "Counter" (id) VALUES (${randomUUID()})`;
      return Response.json({ error: 'validation failed' }, { status: 400 });
    });
    assert.equal((await fail(request(randomUUID()))).status, 400);
    assert.equal(await count(), BigInt(2));
    assert.equal((await handler(request(randomUUID(), '{}', Date.now() - 1))).status, 410);
    assert.equal(await count(), BigInt(2));
  } finally {
    await database.$disconnect();
    await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.end();
  }
});
