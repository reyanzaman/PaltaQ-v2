import { resilientRoute } from '@/app/lib/resilient-route';
// pages/api/getUserId/route.ts

import { NextApiRequest, NextApiResponse } from 'next';
import { getisAdmin } from '@/app/utils/getUtils';

async function getHandler(req: NextApiRequest) {
  if (req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: {
          'Content-Type': 'application/json'
      }
    });
  }

  const url = req?.url ? new URL(req.url) : null;
  const searchParams = new URLSearchParams(url?.searchParams);

  const email = searchParams.get('email');

  try {
    const isAdmin = await getisAdmin(email as string);

    if (isAdmin) {
      return new Response(JSON.stringify({ message: `true` }), {
        status: 200,
        headers: {
            'Content-Type': 'application/json'
        }
      });
    } else {
      return new Response(JSON.stringify({ message: `false` }), {
        status: 200,
        headers: {
            'Content-Type': 'application/json'
        }
    });
    }
  } catch (error) {
    console.error('Error fetching user admin status:', error);
    return new Response(JSON.stringify({ error: `Error fetching user admin status: ${error}` }), {
      status: 500,
      headers: {
          'Content-Type': 'application/json'
      }
    });
  }
}

export const GET = resilientRoute(getHandler);
