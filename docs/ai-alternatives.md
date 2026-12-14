# AI suggestions: what to try after Mux

_Written 14 Dec 2026. Prices and terms change. Check each provider's own pages before spending._

## What happened with Mux
- Three tries on the owner's senior Veo match (111 min). Each try cost about 46,000 units (about $0.46).
- Tries 1 and 3 finished but found **0 moments**. Try 2 was refused because the free monthly units were used up.
- Try 3 took about 11 seconds to "watch" 111 minutes. Best guess: Mux's key-moments AI works mainly from speech, and a Veo match has none. Mux doesn't confirm this.
- **Decision: stop using Mux AI.** Keep Mux for video storage and playback (that part works well).

## What we actually need
- **Now (v1):** a list of times worth looking at (shots, goals, tackles, chances), so the coach can find moments faster. The coach still checks, writes and tags everything.
- **Later:** moments involving *one particular player*. That needs player tracking, which is a much bigger job (it's in "not in scope for launch").
- **Always:** nothing goes to a player until the coach approves it. No children's footage goes to any provider until its data terms are checked.

## The options

| Option | What it does | Rough cost per 111-min match | Child-safety / data notes | Effort |
|---|---|---|---|---|
| **A. Google Gemini (paid API)** | General AI that actually looks at video frames. We ask it for times of shots, tackles, chances etc. | Charged per "token"; needs a real test to measure. Likely low (dollars, not tens). | Google's pricing page says paid-tier data is **not** used to improve their products (free tier is). Still need to check storage and deletion terms. | Small: plug into our existing AI slot |
| **B. Twelve Labs** | Video AI built to search and summarise video; markets sports highlights. | Roughly $3–5 per match from public listings (rates disagree). First 10 hours free. | Privacy page says customer data can be used to "improve" their services. **Red flag for children** until we get an opt-out in writing. | Small to medium |
| **C. Veo's own AI** | Veo already marks shots, goals, corners, free kicks, throw-ins etc. on Veo recordings. | Free with a Veo subscription | Footage stays with Veo (already the club's provider). | No public API, so the coach would use Veo's event list by hand. Only works for Veo footage. |
| **D. Sports analysis companies** (e.g. StepOut, Metrica, Pixellot, Opta Vision through vendors) | Proper football tracking and events. | "Contact sales", usually priced for clubs | Each needs its own check. Pixellot has faced 2026 privacy concerns about children's footage. | Medium to large; better fit when club accounts arrive |
| **E. Build our own** (open-source player and ball tracking) | Track players and ball ourselves. | Our own GPU server costs | Best for privacy: footage never leaves our systems | Large; a v2 project |

## Recommendation
1. **Launch with coach-only clipping.** Switch AI off on the admin page now so nothing more is charged.
2. **Run one small adults-only test** of **Gemini (A)** on the same senior match, with a spending cap (e.g. US$10). It's the best mix of cost, data terms and effort, and our app already has a slot for plugging in a different AI.
3. If Gemini finds useful moments, check its data terms in writing before any under-18 footage. If it doesn't, try **Twelve Labs (B)** under the same rules, but only after getting a written answer on training use.
4. Use **Veo's own event list (C)** by hand when reviewing Veo footage. It's free and available today.
5. Leave D and E until club accounts or player tracking are planned.

## Sources
- Mux Robots free plan: https://www.mux.com/docs/changelog/mux-robots-free-plan
- Mux Robots pricing blog: https://www.mux.com/blog/getting-started-with-mux-robots-just-got-easier-and-cheaper
- Gemini API pricing (data use row): https://ai.google.dev/gemini-api/docs/pricing
- Twelve Labs sports: https://www.twelvelabs.io/solutions/sports-and-broadcasting
- Twelve Labs privacy: https://twelvelabs.io/privacy
- Veo match events: https://support.veo.com/hc/en-us/articles/24763703494161
- Veo capabilities by sport: https://support.veo.com/hc/en-us/articles/30159089390865
- Grassroots analysis tools overview: https://www.renderfoot.com/blog/football-video-analysis-software
- StepOut: https://www.stepout.ai/en/
- Pixellot: https://en.wikipedia.org/wiki/Pixellot
