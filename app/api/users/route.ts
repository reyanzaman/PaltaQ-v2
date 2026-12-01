import { resilientRoute } from '@/app/lib/resilient-route';
import prisma from '@/app/lib/prisma';

async function handleGET() {
  
  try {
    const users = await prisma.user.findMany({
      include: {
        userDetails: true,
        classes: true,
      },
    });
    return new Response(JSON.stringify(users), { status: 200 });
  } catch (error) {
    return new Response(JSON.stringify({ error: 'Failed to fetch users' }), { status: 500 });
  }
}

export const GET = resilientRoute(handleGET);
