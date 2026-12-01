import { createHash } from 'node:crypto';
import { getToken } from 'next-auth/jwt';
import { database, transactionContext } from './prisma';

let unavailableUntil = 0;
let receiptTable: Promise<unknown> | undefined;
export async function databaseAvailable() {
  if (Date.now() < unavailableUntil) return false;
  try {
    await database.$queryRaw`SELECT 1`;
    unavailableUntil = 0;
    return true;
  } catch {
    unavailableUntil = Date.now() + 15_000;
    return false;
  }
}
const unavailable = () => Response.json({ error: 'database_unavailable', message: 'Database unavailable. Keep changes on this device and retry later.' }, {
  status: 503, headers: { 'Retry-After': '15', 'Cache-Control': 'no-store', 'X-PaltaQ-Offline': 'true' },
});
class FailedResponse extends Error {
  constructor(public response: Response) { super('Rollback unsuccessful response'); }
}
// Retained longer than the browser retry window to deduplicate lost responses.
function ensureReceipts() {
  receiptTable ??= database.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "OfflineMutationReceipt" (
    "key" TEXT PRIMARY KEY, "fingerprint" TEXT NOT NULL, "status" INTEGER NOT NULL,
    "body" TEXT NOT NULL, "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW())`).catch(error => {
      receiptTable = undefined;
      throw error;
    });
  return receiptTable;
}
type Handler = (request: any, context?: any) => Promise<Response | undefined>;
type Actor = { id: string; email: string; is_Admin: boolean; is_Faculty: boolean };
async function authorize(request: Request, actor?: Actor) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, '');
  const forbidden = () => Response.json({ error: 'Current account does not have permission for this change.' }, { status: actor ? 403 : 401 });
  if (path.startsWith('/api/admin/') || path === '/api/users' || (path.startsWith('/api/users/') && request.method !== 'GET')) {
    if (!actor?.is_Admin) return forbidden();
  }
  if (path.startsWith('/api/users/') && request.method === 'GET') {
    if (!actor || (!actor.is_Admin && decodeURIComponent(path.split('/').pop()!) !== actor.email)) return forbidden();
  }
  if (['/api/getUserId', '/api/getisAdmin'].includes(path)) {
    if (!actor || (!actor.is_Admin && url.searchParams.get('email') !== actor.email)) return forbidden();
  }
  if (request.method === 'GET') return;
  if (['/api/questions', '/api/likeQuestion', '/api/dislikeQuestion', '/api/classes', '/api/classes/student', '/api/topics', '/api/questionnaire/default'].includes(path) && !actor) return forbidden();
  if (!actor || actor.is_Admin) return;
  let classId: string | null | undefined;
  if (path === '/api/classes' && ['PATCH', 'DELETE'].includes(request.method)) classId = url.searchParams.get('cid') ?? url.searchParams.get('id');
  if (path === '/api/topics') {
    if (request.method === 'POST') classId = (await request.clone().json().catch(() => ({}))).classId;
    else {
      const id = url.searchParams.get('id') ?? url.searchParams.get('tid');
      if (id) classId = (await database.topic.findUnique({ where: { id }, select: { classId: true } }))?.classId;
    }
    if (!classId) return forbidden();
  }
  if (path === '/api/classes/student' && request.method === 'DELETE' && url.searchParams.get('uid') !== actor.id) classId = url.searchParams.get('cid');
  if (classId) {
    const classroom = await database.classes.findUnique({ where: { id: classId }, select: { creatorId: true, faculties: { where: { userId: actor.id }, select: { id: true } } } });
    if (!classroom || (classroom.creatorId !== actor.id && !classroom.faculties.length)) return forbidden();
  }
  if (path === '/api/questionnaire/default') {
    const enrollmentId = url.searchParams.get('ceid');
    const enrollment = enrollmentId ? await database.classEnrollment.findUnique({ where: { id: enrollmentId }, select: { userId: true } }) : null;
    if (url.searchParams.get('uid') !== actor.id || enrollment?.userId !== actor.id) return forbidden();
  }
}
export function resilientRoute(handler: Handler) {
  return async (request: Request, context?: any): Promise<Response> => {
    if (!await databaseAvailable()) return unavailable();
    const token = await getToken({ req: request as any, secret: process.env.SECRET });
    let actor: Actor | undefined;
    if (token?.email) {
      try {
        // OAuth users who first signed in during an outage are provisioned on
        // recovery. Roles always use database defaults, never cached client data.
        actor = await database.user.upsert({
          where: { email: token.email }, update: {},
          create: { email: token.email, name: token.name, image: typeof token.picture === 'string' ? token.picture : '/default_image2.png', userDetails: { create: {} } },
        });
      } catch { return unavailable(); }
    }
    try {
      const rejection = await authorize(request, actor);
      if (rejection) return rejection;
    } catch { return unavailable(); }
    if (request.method === 'GET') {
      try {
        const response = await handler(request, context);
        if (!response) return Response.json({ error: 'Missing parameters' }, { status: 400 });
        response.headers.set('Cache-Control', 'private, no-store');
        return response;
      } catch { return unavailable(); }
    }
    const mutationId = request.headers.get('X-PaltaQ-Mutation');
    const expires = Number(request.headers.get('X-PaltaQ-Expires'));
    if (mutationId && (!/^[\w-]{20,80}$/.test(mutationId) || !Number.isFinite(expires) || expires <= Date.now() || expires > Date.now() + 7 * 86400_000 + 60_000)) {
      return Response.json({ error: 'Temporary change expired or invalid. Please submit it again.' }, { status: 410 });
    }
    try {
      const owner = token?.email ?? 'guest';
      if (request.headers.has('X-PaltaQ-Owner') && request.headers.get('X-PaltaQ-Owner') !== owner) {
        return Response.json({ error: 'Sign in with the account that saved this change to sync it.' }, { status: 403 });
      }
      const key = createHash('sha256').update(`${owner}:${mutationId}`).digest('hex');
      const url = new URL(request.url);
      const fingerprint = createHash('sha256').update(`${request.method}:${url.pathname}${url.search}:${await request.clone().text()}`).digest('hex');
      if (mutationId) await ensureReceipts();
      return await database.$transaction(async tx => {
        if (mutationId) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
          if (expires <= Date.now()) return Response.json({ error: 'Temporary change expired' }, { status: 410 });
          const receipts = await tx.$queryRaw<{ fingerprint: string; status: number; body: string }[]>`SELECT "fingerprint", "status", "body" FROM "OfflineMutationReceipt" WHERE "key" = ${key}`;
          if (receipts[0]) {
            if (receipts[0].fingerprint !== fingerprint) return Response.json({ error: 'Retry payload changed' }, { status: 409 });
            return new Response(receipts[0].body, { status: receipts[0].status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
          }
        }
        const response = await transactionContext.run(tx, () => handler(request, context));
        if (!response) throw new FailedResponse(Response.json({ error: 'Missing parameters' }, { status: 400 }));
        if (!response.ok) throw new FailedResponse(response);
        if (mutationId) {
          await tx.$executeRaw`INSERT INTO "OfflineMutationReceipt" ("key", "fingerprint", "status", "body") VALUES (${key}, ${fingerprint}, ${response.status}, ${await response.clone().text()})`;
          await tx.$executeRaw`DELETE FROM "OfflineMutationReceipt" WHERE "createdAt" < NOW() - INTERVAL '8 days'`;
        }
        response.headers.set('Cache-Control', 'no-store');
        return response;
      }, { maxWait: 5000, timeout: 90_000 });
    } catch (error) {
      if (error instanceof FailedResponse) return error.response;
      return unavailable();
    }
  };
}
