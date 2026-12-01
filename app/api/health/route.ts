import { databaseAvailable } from '@/app/lib/resilient-route';
export const dynamic = 'force-dynamic';
export async function GET() {
  const connected = await databaseAvailable();
  return Response.json({ connected }, { status: connected ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}
