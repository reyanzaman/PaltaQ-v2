// Read-only snapshot of public general questions. No identities or private classes
// are exported. DATABASE_URL stays in the environment, never in the artifact.
const { Client } = require('pg');
const { writeFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const classId = 'ae9b5c88-e98e-4774-a606-790f71947591';
const topicId = 'e1566b05-fef2-4958-885b-2808695b7ba7';
const id = value => 'sample-' + createHash('sha256').update(value).digest('hex').slice(0, 20);
async function main() {
  const client = new Client({ connectionString: process.env.SNAPSHOT_DATABASE_URL || process.env.DATABASE_URL, connectionTimeoutMillis: 5000, query_timeout: 10000 });
  try {
    await client.connect();
    await client.query('BEGIN READ ONLY');
    const { rows } = await client.query(`SELECT id, question, score, "createdAt", "updatedAt" FROM "Question"
      WHERE "classId" = $1 AND "topicId" = $2 AND "isArchived" = false
      ORDER BY "createdAt" DESC LIMIT 20`, [classId, topicId]);
    if (!rows.length) throw new Error('No public questions found; previous sample snapshot preserved');
    const questions = rows.map(q => ({ ...q, id: id(q.id), classId, topicId, userId: 'sample-user',
      isAnonymous: true, user: { id: 'sample-user', name: 'Sample participant', image: '/default_image2.png', is_Faculty: false },
      likes: 0, dislikes: 0, paltaQ: 0, likedBy: [], dislikedBy: [], paltaQBy: [], questionType: [],
    }));
    await client.query('COMMIT');
    writeFileSync('app/data/offline-samples.json', JSON.stringify({ source: 'public-database-snapshot', capturedAt: new Date().toISOString(), questions }, null, 2) + '\n');
    console.log(`Cached ${questions.length} anonymized public sample questions.`);
  } finally { await client.end(); }
}
main().catch(error => { console.error('Snapshot failed:', error.code || 'No public sample data available'); process.exitCode = 1; });
