# PaltaQ-v2
Version 2 of Palta Question App made using NextJS. Made for South-East University.

## Project hold and offline operation

PaltaQ opens with a project-on-hold notice and keeps a storage status panel visible.
Database availability does not prevent browsing the public homepage. Online writes
are saved normally; during an outage, database changes are stored in IndexedDB on
the current device for **7 days from submission**. Permanent storage is not promised
while the project is on hold.

- Reads use the current account's last successful response for up to 7 days.
  An anonymized, bundled snapshot of 20 public general questions is always
  available, including for first-time visitors. Private classes, questionnaire
  answers, emails, and participant names are never included in this snapshot.
- Pending changes survive reloads. Sync retries every 30 seconds and on focus or
  reconnection while the app is open. Sign in with the same account to sync its
  changes; another account's queue and cached responses are not used.
- Expired changes are removed and never sent. Server-side expiry checks also
  reject old retries. Cached records expire separately from the bundled samples.
- Writes are atomic and have durable retry receipts. Concurrent retries or a lost
  response cannot apply the same change twice. Authorization is checked against
  the current account and database permissions when replaying.
- Validation/conflict failures remain reviewable in the status panel. Download a
  copy or discard them and submit a corrected change. Authentication and temporary
  server failures preserve the queue for a later retry.
- Sample interactions remain local and never modify the real source records.
  Questions submitted offline appear locally with zero provisional points; scoring
  happens on the server during successful synchronization. Wait for a newly created
  question to sync before replying to it. Other pending operations can be reviewed
  in the panel; they are not represented as completed server records.
- Browser storage has limits (250 pending changes per account and 150 cached read
  responses). If storage is unavailable/full, submission fails clearly and the form
  is not cleared. Clearing site data, private browsing, or browser eviction can erase
  local records. Use **Download a copy** for important pending work.
- This handles database outages after the website loads. A first visit without any
  internet connection still requires the website's assets to be reachable. AI
  generation needs its own service; unavailable AI submissions remain queued rather
  than receiving fabricated scores or answers.

## Build and verification

Use Node.js **22.x** and `npm ci`. Prisma Client generation runs on install and
before `npm run build`; builds do not require a working database. The framework and
ESLint configuration are pinned together and TypeScript errors fail the build.

```sh
npm run typecheck
npm run lint
npm run build
npm audit
npx playwright install chromium
npm test
```

`npm test` uses the production build and simulates outages, recovery, expiry,
account isolation, validation conflicts, and storage failures. For database-backed
transaction verification, run the following against a test-capable connection:

```sh
node --env-file=.env.local --import tsx --test tests/resilient-route.test.ts
```

The transaction test creates and drops a uniquely named isolated schema. It never
changes application records. Vercel needs its usual `DATABASE_URL`, Google OAuth,
and `SECRET` environment variables. Keep all credentials in environment settings.

The `OfflineMutationReceipt` table is initialized on the first retry-capable write;
an equivalent migration is included for managed migration workflows. A restricted
runtime DB role needs the migration applied first. Receipts are kept for 8 days,
longer than the local retry window, and cleaned on subsequent successful writes.

Refresh the bundled public sample snapshot deliberately while the DB is awake:

```sh
npm run cache:samples
```

This reads `DATABASE_URL` from ignored `.env.local` (or use `SNAPSHOT_DATABASE_URL`
as an environment override). It only reads public general questions and overwrites
the JSON after a successful nonempty query. Review public question text before
committing a refreshed snapshot. Snapshot refresh is not part of the build, so an
inactive database cannot break deployment.

This is a [Next.js](https://nextjs.org/) project bootstrapped with [`create-next-app`](https://github.com/vercel/next.js/tree/canary/packages/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/basic-features/font-optimization) to automatically optimize and load Inter, a custom Google Font.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js/) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/deployment) for more details.
