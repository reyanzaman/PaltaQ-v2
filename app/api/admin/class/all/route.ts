import { resilientRoute } from '@/app/lib/resilient-route';
import { NextApiResponse } from 'next';
import prisma from '@/app/lib/prisma';

async function getHandler(req: Request) {
    if (req.method === 'GET') {

        try {
            const classes = await prisma.classes.findMany();
            return new Response(JSON.stringify(classes), {
                status: 200,
            })
        } catch (error) {
            console.error('Failed to get class:', error);
            return new Response(JSON.stringify({ error: 'Failed to get class' }), {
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
