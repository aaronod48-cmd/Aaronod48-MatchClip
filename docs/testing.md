# Testing

All tests run against fake data. Nothing here touches the real Supabase project.

| Command | What it checks |
|---|---|
| `npm test` | App rules: brand name in one place, age rules, sign-up checks, password rules, safe links. |
| `npm run test:db` | Database: tables, locked by default, and what each role can see and change. Needs the local database (below). |
| `npm run test:e2e` | A real browser signs up, verifies by email, logs in/out and resets a password. Needs the local Supabase + app running (below). |
| `npm run test:e2e:child` | A parent adds a child with consent, withdraws and gives consent again (checking the coach's access each time), and deletes the child. Same key needed as below. |
| `npm run test:e2e:teen` | A parent invites a 13–17-year-old; the teen accepts by email and sets a password; checks what the teen sees, consent withdrawal, removing the login, and deleting a child with a login. Run the app with `SUPABASE_SECRET_KEY` set to the local secret key. |
| `npm run test:e2e:upload` | A parent adds a match and uploads the full-match video (one upload, up to 2 hours) using a PRETEND video service (run the app with `VIDEO_PROVIDER=fake`); adult player profile; strangers can't see it; deleting it. Nothing is sent to Mux. |
| `npm run test:e2e:tap` | Upload the full match, pick a moment, tap yourself, save, send to the coach; checks nothing can change afterwards. Pretend video service (`VIDEO_PROVIDER=fake`). |
| `npm run test:e2e:review` | Coach review: make yourself default coach, open a match, make clips (times, ring, tags, notes), edit, delete, publish; another coach is refused; staff views logged. Pretend video service. |
| `npm run test:e2e:tags` | Admin adds, renames, reorders and hides tags; duplicates refused; a parent can't open the screen. |
| `npm run test:e2e:clips` | What a parent sees on a published match: only published clips, only coach-confirmed tags, lime/orange notes, the ring at its moment, 'being prepared' for uncut clips; strangers refused. Pretend video service. |
| `npm run test:e2e:delete` | A parent deletes their account (children, teen login, matches, video and clip files all gone); a teen is told to ask their parent; the daily job needs its password and removes 60-day-old full videos but keeps clips. Run the app with `CRON_SECRET=test-cron-secret`. |
| `npm run test:e2e:report` | A parent sees the published report (scores, strengths, work-ons with drills), sets this week's focus (shown on their home screen; a second choice replaces it); draft reports never show; a coach sees the focus but can't set it. |
| `npm run test:e2e:share` | A parent shares the report and a clip; the links open without an account and show only what was shared; the page tells browsers not to pass its address on; 'Shared links' shows opens; stopped, expired and made-up links don't open; coaches have no share buttons. |
| `npm run test:e2e:search` | Search by tag: the coach finds all their players' clips (drafts marked); parents find only their own child's published clips; unconfirmed AI tags never match; other families never appear. |
| `npm run test:e2e:homes` | Logs in as a parent, player, coach and admin and checks each sees the right home screen and nothing they shouldn't. Needs `SUPABASE_LOCAL_SECRET_KEY` (the local demo key from `npx supabase status`). |
| `npm run test:e2e:ai` | AI Step 2 with a PRETEND AI (`VIDEO_PROVIDER=fake`): an adult on the AI testing list gets 3 suggestions for the full match after "Send to coach" (collected when the coach opens the review); a teen on the list by mistake never has footage sent; the player sees no AI text; each half is analysed once. Step 3: the coach dismisses one and uses one ("Use it" fills the clip form; the coach writes the notes; a kept AI tag is recorded as AI-suggested and coach-confirmed); the admin AI page (on/off, testing list, teens flagged and not addable, Run AI now). Add `SCREENSHOTS=1` to save screenshots to docs/. Nothing is sent to Mux. |

## Local Supabase (needs Docker)

```bash
npx supabase start -x studio,storage-api,imgproxy,realtime,edge-runtime,logflare,vector,supavisor,postgres-meta
npx supabase db reset   # rebuilds the local database from supabase/migrations
```

`npx supabase status` shows the local URL and publishable key (standard demo values, not secret).
Emails sent locally are caught at http://127.0.0.1:54324 (Mailpit) instead of being delivered.

## Running the app against local Supabase for the browser test

```bash
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<local key> npm run build
VIDEO_PROVIDER=fake CRON_SECRET=test-cron-secret SUPABASE_SECRET_KEY=<local secret key> npx next start -p 3000
NODE_PATH=$(npm root -g) npm run test:e2e
SUPABASE_LOCAL_SECRET_KEY=<local secret key> NODE_PATH=$(npm root -g) npm run test:e2e:homes
SUPABASE_LOCAL_SECRET_KEY=<local secret key> NODE_PATH=$(npm root -g) npm run test:e2e:child
SUPABASE_LOCAL_SECRET_KEY=<local secret key> NODE_PATH=$(npm root -g) npm run test:e2e:teen
SUPABASE_LOCAL_SECRET_KEY=<local secret key> NODE_PATH=$(npm root -g) npm run test:e2e:upload
SUPABASE_LOCAL_SECRET_KEY=<local secret key> NODE_PATH=$(npm root -g) npm run test:e2e:tap
SUPABASE_LOCAL_SECRET_KEY=<local secret key> NODE_PATH=$(npm root -g) npm run test:e2e:review
SUPABASE_LOCAL_SECRET_KEY=<local secret key> NODE_PATH=$(npm root -g) npm run test:e2e:tags
SUPABASE_LOCAL_SECRET_KEY=<local secret key> NODE_PATH=$(npm root -g) npm run test:e2e:clips
SUPABASE_LOCAL_SECRET_KEY=<local secret key> NODE_PATH=$(npm root -g) npm run test:e2e:delete
SUPABASE_LOCAL_SECRET_KEY=<local secret key> NODE_PATH=$(npm root -g) npm run test:e2e:report
SUPABASE_LOCAL_SECRET_KEY=<local secret key> NODE_PATH=$(npm root -g) npm run test:e2e:share
SUPABASE_LOCAL_SECRET_KEY=<local secret key> NODE_PATH=$(npm root -g) npm run test:e2e:search
SUPABASE_LOCAL_SECRET_KEY=<local secret key> NODE_PATH=$(npm root -g) npm run test:e2e:ai
```

The homes test refuses to run against anything except a local Supabase.

If a browser test can't find something on screen, make sure no old copy of the app is still running (`fuser -k 3000/tcp`) and rebuild.

## Database changes reach the real Supabase automatically

When a change in `supabase/migrations/` reaches `main`, the **Update database** job on GitHub (Actions tab) first runs every database check on a throwaway copy, then applies the change to the real project.
