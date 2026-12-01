import { resilientRoute } from '@/app/lib/resilient-route';
import { NextApiRequest, NextApiResponse } from 'next';
import prisma from '@/app/lib/prisma';

async function getHandler(req: NextApiRequest) {
  if (req.method === 'GET') {

    const url = req?.url ? new URL(req.url) : null;
    const pqid = url?.searchParams.get('pqid');

    try {
      const pquestions = await prisma.paltaQ.findMany({
        where: {
          parentId: pqid,
        },
        orderBy: {
          createdAt: 'desc',
        },
        include: {
          user: true,
          likedBy: true,
          dislikedBy: true,
          replies: true,
          questionType: true,
        },
      });

      // Calculate replies length for each paltaQBy and set replies to undefined
      pquestions.forEach(paltaQ => {
          (paltaQ as any).repliesLength = paltaQ.replies.length;
          (paltaQ as any).replies = undefined; // Set replies to undefined
      });

      return new Response(JSON.stringify(pquestions), {
        status: 200,
        headers: {
            'Content-Type': 'application/json'
        }
      });
    } catch (error) {
      console.error('Failed to fetch questions:', error);
      return new Response(JSON.stringify({ error: 'Failed to fetch questions' }), {
        status: 500,
        headers: {
            'Content-Type': 'application/json'
        }
    });
    }
  } else {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: {
          'Content-Type': 'application/json'
      }
  });
  }
}

export const GET = resilientRoute(getHandler);
