# Player tracker: setup and first test

The player tracker follows the player you tapped through a match and suggests
moments for the coach. **Adults on the AI testing list only.** These steps are
yours, because they create accounts and keys. Never paste keys into chat.

You can test it on this branch's Vercel preview before anything goes live.

## Before you start

1. **Players' agreement.** Your senior players agreed to their footage being
   stored with Mux. Check it also covers sending it to Modal for tracking:
   the work runs in Australia, and Modal keeps its logs and job requests (no
   video) in the US. Modal's terms say it doesn't train AI on your data and
   deletes it soon after processing.

## 1. Modal account and deploy key

1. Sign up at modal.com (the free Starter plan includes US$30 of use a month).
2. In Modal, open **Settings → API Tokens → New Token**. Keep the page open.
3. In GitHub, open this repository → **Settings → Secrets and variables →
   Actions → New repository secret**. Add two secrets:
   - `MODAL_TOKEN_ID` = the token id from Modal
   - `MODAL_TOKEN_SECRET` = the token secret from Modal
4. In GitHub → **Actions → Player tracker → Run workflow**, pick the branch
   `adults-only-player-tracker` and run it. It runs the tests, then puts the
   tracker on Modal. The first run takes several minutes (it downloads the
   detection model).

## 2. Private keys so only the app can call it

1. In Modal, open the app **player-tracker** and copy the web address of
   **api** (it ends in `.modal.run`).
2. In Modal, open **Settings → Proxy Auth Tokens → New token**. Copy the
   token id (starts `wk-`) and secret (starts `ws-`).

## 3. Tell the app to use the tracker (preview only)

In Vercel → this project → **Settings → Environment Variables**, add these for
**Preview** only, so the live site doesn't change:

| Name | Value | Sensitive |
|---|---|---|
| `AI_PROVIDER` | `tracker` | no |
| `MODAL_TRACKER_URL` | the web address from step 2.1 | no |
| `MODAL_TRACKER_KEY` | the `wk-` token id | yes |
| `MODAL_TRACKER_SECRET` | the `ws-` secret | yes |

Then redeploy the branch's preview (Deployments → the newest preview → Redeploy).

## 4. First test on the senior match

1. On the preview site, sign in as admin and open **AI suggestions**. AI must
   be switched on and the senior player must be on the testing list.
2. Press **Run AI again** on the senior match (it shows because the earlier Mux
   runs found nothing).
3. Wait. A 111-minute match should take roughly 20 to 40 minutes. Then open the
   review screen as the coach: the dashed "Only you see these" suggestions are
   the tracker's.
4. Open **AI details** for that run. It shows how many seconds of the match the
   tracker followed the player, and how often it saw the ball. Send me those
   numbers and what you think of the suggestions.

If the run still says "working" after an hour, Modal may have no GPU free in
Australia. Tell me before changing the region, because that moves processing
out of Australia.

## Turning it off

Switch AI off on the admin AI page, or remove `AI_PROVIDER` in Vercel. Nothing
is sent to the tracker after that.
