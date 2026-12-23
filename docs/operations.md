# Operations checklist

What's left to run Inkboard well is mostly not code: it needs accounts, money or a decision about when. Each item
says when it matters, what to do, and how to check it worked. The app runs on Render (`render.yaml`) with its data in
MongoDB Atlas.

## Once, after the 2026-10-18 release

- [ ] **Compress the versions saved before then.** New versions are stored compressed (about a fifth of their size);
      older ones stay as they were until this runs. It's optional, since the server reads both, and safe to run while
      the app is up and to stop and run again. With the production `MONGODB_URI` in `server/.env`:
      `npm run compress-versions -w server`. Check: the Atlas dashboard shows the `versions` collection shrinking.

## When it starts to matter

- [ ] **The service sleeps when nobody uses it** (Render's free plan, after 15 minutes). The `Keep alive` workflow
      pings `/health` every 10 minutes, but GitHub runs it late when busy and turns it off after 60 days without a
      push, so someone can still meet a cold start of about a minute. _When:_ people use it for real. _Do:_ move the
      service to a paid Render plan (`plan:` in `render.yaml`) and delete `.github/workflows/keep-alive.yml`, or
      re-enable the workflow under the Actions tab whenever it stops. _Check:_ the Render dashboard shows no sleeps.
- [ ] **Pictures move to Cloudflare R2.** Pictures live in MongoDB (GridFS), which shares Atlas's free 512 MB with
      everything else. _When:_ the database passes about 300 MB in the Atlas dashboard. _Do:_ create the bucket and
      key, set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_BUCKET` on Render, redeploy, then
      run `npm run move-images-to-r2 -w server` once. The full steps are in [image-storage.md](image-storage.md).
      _Check:_ a new upload's entry in `images.files` says `storage: "r2"`.
- [ ] **Emails from a domain of our own.** Verification, invite and reset emails go through Brevo (`BREVO_API_KEY`,
      `EMAIL_FROM`, `EMAIL_FROM_NAME`, set on Render) from an address without a domain of its own, so some land in
      spam. _Do:_ buy a domain, authenticate it in Brevo (SPF, DKIM and DMARC records), set `EMAIL_FROM` to an address
      on it, and point `APP_URL` at the domain if the app moves there. _Check:_ a password reset email arrives in an
      inbox, not spam, with Brevo's checks green.
- [ ] **Measure headroom before increasing capacity.** Compare the 95th percentile of edit acknowledgement, save
      confirmation, and cold dashboard response times while several users draw on small and large boards. Record
      event-loop delay and heap usage alongside those timings. Saves already write only what changed (see
      [realtime-sync.md](realtime-sync.md)); opening a board near the size limit still holds the server up for about
      half a second. Use the measurements to choose between that and paginating dashboard metadata.
- [ ] **More than one server.** Each open board lives in one process's memory, including its merge state, timers,
      voting, and classroom mode. _When:_ one instance can't keep up after measuring and reducing the bottleneck.
      _Do (code first):_ give each board a single authoritative writer and route its socket and HTTP writes through
      that owner. Define how ownership transfers when a process stops and how stale owners are prevented from writing.
      _Check:_ clients on different instances converge on the same drawing after the owner goes away.

## Keys the people using it bring

- **Draw with AI** and **handwriting to equations** run in each person's browser with their own key for Anthropic,
  OpenAI, OpenRouter, Gemini or Groq, kept only in that browser. There's no server-side key or allowance to look
  after. None has been tried with a real key yet; the first test should check each provider is reachable from a
  browser (CORS), takes the JSON schema or falls back cleanly, and that handwriting works with a vision model.
