import { resilientRoute } from '@/app/lib/resilient-route';
import { NextApiResponse } from 'next';
import prisma from '@/app/lib/prisma';

async function getHandler(req: Request) {
    if (req.method === 'GET') {
        const url = req?.url ? new URL(req.url) : null;
        const cid = url?.searchParams.get('cid');

        try {
            if (cid) {
                const topics = await prisma.topic.findMany({
                    where: {
                        classId: cid,
                    },
                    include: {
                        _count: {
                            select: { questions: true }
                        },
                        questions: {
                            select: {
                                _count: {
                                    select: { paltaQBy: true }
                                }
                            }
                        }
                    },
                    orderBy: {
                        createdAt: 'asc'
                    }
                });

                // Transform the data to include only the count of questions
                const topicsWithCount = topics.map(topic => {
                    const totalPaltaQByCount = topic.questions.reduce((sum, question) => sum + question._count.paltaQBy, 0);
                    return {
                        ...topic,
                        questions: topic._count.questions,
                        paltaQBy: totalPaltaQByCount
                    }
                });

                return new Response(JSON.stringify(topicsWithCount), {
                    status: 200,
                })
            }
        } catch (error) {
            console.error('Failed to get topics:', error);
            return new Response(JSON.stringify({ error: 'Failed to get topics' }), {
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

async function postHandler(req: Request) {
    if (req.method === 'POST') {
        const { classId, topicName } = await req.json();

        try {
            await prisma.topic.create({
                data: {
                    name: topicName,
                    classId: classId,
                }
            });

            return new Response(JSON.stringify({ message: 'Topic created' }), {
                status: 200,
            })
        } catch (error: any) {
            if (error.code === 'P2002') {
                // Unique constraint error
                console.error('Failed to create topic due to unique constraint:', error.meta.target);

                return new Response(JSON.stringify({ error: `Topic with this ${error.meta.target} already exists`, message: 'Topic name must be unique within a class' }), {
                    status: 409,
                    headers: {
                        'Content-Type': 'application/json'
                    }
                });
            } else {
                console.error('Failed to create topic:', error);
                return new Response(JSON.stringify({ error: 'Failed to create topic' }), {
                    status: 500,
                    headers: {
                        'Content-Type': 'application/json'
                    }
                });
            }
        }
    } else {
        return new Response(JSON.stringify({ error: 'Method not allowed' }), {
            status: 405,
            headers: {
                'Content-Type': 'application/json'
            }
        });
    }
};

async function deleteHandler(req: Request) {
    if (req.method === 'DELETE') {
        const url = req?.url ? new URL(req.url) : null;
        const id = url?.searchParams.get('id');

        try {
            if (id) {
                // First delete all questions that reference this topic to avoid
                // foreign key constraint violations. Other dependent records
                // (likes, dislikes, paltaQ, reports, etc.) will be removed
                // by Prisma onDelete cascade rules defined in the schema.
                await prisma.$transaction([
                    prisma.question.deleteMany({ where: { topicId: id } }),
                    prisma.topic.delete({ where: { id: id } })
                ]);
                return new Response(JSON.stringify({ message: 'Topic deleted' }), {
                    status: 200,
                })
            }
        } catch (error) {
            console.error('Failed to delete topic:', error);
            return new Response(JSON.stringify({ error: 'Failed to delete topic' }), {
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

async function patchHandler(req: Request) {
    if (req.method === 'PATCH') {
        const url = req?.url ? new URL(req.url) : null;
        const topicId = url?.searchParams.get('tid');
        const topicName = url?.searchParams.get('name');

        if (!topicId || !topicName) {
            return new Response(JSON.stringify({ error: 'Topic ID is required' }), {
                status: 400,
                headers: {
                    'Content-Type': 'application/json'
                }
            });
        }

        try {
            const updatedTopic = await prisma.topic.update({
                where: {
                    id: topicId,
                },
                data: {
                    name: topicName,
                }
            });

            return new Response(JSON.stringify(updatedTopic), {
                status: 200,
            })
        } catch (error: any) {
            if (error.code === 'P2002') {
                return new Response(JSON.stringify({ error: 'Conflict', message: 'Topic name already exists in this class' }), {
                    status: 409,
                    headers: {
                        'Content-Type': 'application/json'
                    }
                });
            }

            console.error('Failed to update topic:', error);
            return new Response(JSON.stringify({ error: 'Failed to update topic' }), {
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
export const POST = resilientRoute(postHandler);
export const DELETE = resilientRoute(deleteHandler);
export const PATCH = resilientRoute(patchHandler);
