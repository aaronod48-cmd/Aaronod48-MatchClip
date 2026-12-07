# Launch checklist

Tick each box (`[x]`) when it's done. Prices are approximate. Check each provider's pricing page.

## 1. Lawyer
- [ ] Privacy policy, terms, and parent consent wording reviewed

## 2. Payments
- [ ] Decide: free/invite-only trial, payment outside the app (e.g. Stripe payment link), or in-app subscriptions
- [ ] If in-app: approve a short plan first (prices, monthly or per match, what happens on cancel)

## 3. Paid plans for the services the app runs on
- [ ] Vercel Pro (free plan doesn't allow commercial use), about US$20/month
- [ ] Supabase Pro (free plan pauses quiet projects, no daily backups), about US$25/month
- [ ] Mux: card added (pay as you go)
- [ ] Mux: spending alert set

## 4. Domain and email
- [ ] Domain bought (after name checks)
- [ ] Resend set up with the domain (emails don't go to spam)
- [ ] Support email address created
- [ ] Send the domain and support email to Claude to update `src/config/brand.ts` (still `example.com`)

## 5. Name checks
- [ ] Trademark search done
- [ ] Domain and social handles secured

## 6. Security tidy-up
- [ ] Old Mux token deleted
- [ ] Old Mux signing key deleted
- [ ] Two-step login on: GitHub, Vercel, Supabase, Mux, Stripe, email
- [ ] Any key ever shared in the wrong place replaced (rotated)

## 7. Child-safety paperwork
- [ ] Working with Children Check current (and covers this work)
- [ ] Mux written confirmation of how video is stored and deleted
- [ ] AI stays off for under-18s (already enforced by the app)
- [ ] Insurance: professional indemnity and public liability

## 8. Full run-through on the live site (sample video only)
- [ ] Parent signs up, adds a child, gives consent
- [ ] Child uploads a match and taps themselves
- [ ] Coach reviews the match and sends the report
- [ ] Share link expires when it should
- [ ] Deleting the account really removes the videos

## 9. Support and policies
- [ ] How people contact you
- [ ] How quickly you'll reply
- [ ] Refund rule
- [ ] What you do when a parent asks for everything to be deleted

## 10. AI decision
- [ ] Result of AI try 3 checked
- [ ] Decide: launch with AI suggestions (adults only) or coach-only clipping
