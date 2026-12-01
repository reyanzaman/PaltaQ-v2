import { PrismaClient, Prisma } from '@prisma/client';
import { AsyncLocalStorage } from 'node:async_hooks';

const globalDatabase = globalThis as unknown as { database?: PrismaClient };
function boundedUrl(value?: string) {
  if (!value) return 'postgresql://unavailable:unavailable@127.0.0.1:1/unavailable?connect_timeout=3';
  const url = new URL(value);
  url.searchParams.set('connect_timeout', '3');
  url.searchParams.set('pool_timeout', '5');
  return url.toString();
}
export const database = globalDatabase.database ?? new PrismaClient({
  datasources: { db: { url: boundedUrl(process.env.DATABASE_URL) } },
});
globalDatabase.database = database;
export const transactionContext = new AsyncLocalStorage<Prisma.TransactionClient>();
// Imported helpers participate in the route's transaction as well.
const prisma = new Proxy(database, {
  get(target, property) {
    const transaction = transactionContext.getStore();
    if (transaction && property === '$transaction') {
      return (operations: unknown) => typeof operations === 'function'
        ? operations(transaction) : Promise.all(operations as Promise<unknown>[]);
    }
    const client = transaction ?? target;
    const value = Reflect.get(client, property);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});
export default prisma;
