# Inkboard: research and roadmap

A living document. It records what we learned about the whiteboard market, what Inkboard has and lacks, the ideas we could build, and the decisions still open. Update it as we go: tick items off, move them between priorities, and add to the decision log.

- **Research date:** 2026-10-06. Prices, limits and product pages change often, so re-check anything before quoting it outside this document.
- **How the research was done:** five parallel web-research passes (big platforms, lightweight/open-source tools, dashboard and sharing patterns, feature trends, user pain points), then synthesis. Claims are cited with URLs. Anything marked *(unverified)* rests on snippets or secondary sources, or could not be confirmed.
- **Status legend:** `[x]` shipped, `[~]` in progress, `[ ]` not started. Effort: **S** = days, **M** = 1-3 weeks, **L** = a month or more. Effort figures are estimates for one person working on the current architecture.

---

## 1. Where Inkboard is today

### Shipped

- **Canvas and drawing:** pen (pressure-sensitive), rectangle, ellipse, arrow and line (which stay attached to the shapes they connect), text, sticky notes, frames, eraser, select-and-move; bring to front, send to back and step forward or backward; hand-drawn (Rough.js) or crisp rendering; infinite canvas with pan and zoom; light and dark themes; keyboard shortcuts; PNG and SVG export (SVG embeds its fonts and pictures); board files (`.inkboard.json`) to export and import, pictures included.
- **Live collaboration:** live cursors and presence, per-person undo and redo, queued edits while briefly offline, follow mode.
- **Sharing levels:**
  - Roles: **owner**, invited **editor**, link **contributor** (anyone with the link can edit), link **viewer** (read-only), and **guest** (no account).
  - Per-board link setting: **Restricted**, **Anyone with the link can view**, **Anyone with the link can edit**.
  - Viewers are read-only on the server, not just in the UI. Non-members never see invitees' email addresses. Access changes (invite, removal, link setting) apply live to people who already have the board open.
- **Accounts:** email and password, Google and GitHub sign-in (needs server keys), settings and profile.
- **Guests:** scratch drawing at `/draw` (kept in the browser only), with a "save board" step into sign-up. Guests can open shared links under a name they pick.
- **Collaboration extras:** comments with @mentions, notifications, version history, templates (built-in and saved).
- **Dashboard:** sidebar with All boards, Your boards, Shared with you, Starred, Archived, Trash (each with a count); grid and list views; sort; search (`/` focuses it); bulk actions with undo toasts; link-opened boards listed under "Shared with you".

### Architecture facts that shape what we can build

- **Sync model:** every change is an operation `{ upsert: [element], remove: [{ id, version, versionNonce }] }`, sent over Socket.IO in batches (about every 40 ms while someone draws). The server applies it to an in-memory session and writes it to MongoDB a quarter of a second later (longer for a big board), and when the last person leaves.
- **Conflict handling:** a state-based CRDT shared by the browser and the server (`shared/src/board-merge.ts`, explained in `docs/realtime-sync.md`). Each group of an element's properties (shape, text, stroke, fill, …) carries the stamp of its latest change, and the newest wins group by group, so a move and a recolor made at the same time are both kept. Removals leave tombstones (also saved with the board for 30 days) so a late, older edit can't bring an element back. Stacking order is a fractional-index key on each element. So everyone converges whatever order changes arrive in.
- **Elements are small JSON objects**, stored together in one array on the board document. Socket messages are capped at 3 MB (`maxHttpBufferSize`, sized for one image upload), boards at 5,000 elements, one element at 500 KB and a whole board at 12 MB, all measured as MongoDB stores them (BSON, two to three times the JSON size for pen strokes). Images therefore cannot be embedded as base64; they are stored as separate files and elements hold only an image id (see `docs/image-storage.md`).
- **Single server instance** with in-memory sessions. A hard crash can lose whatever has not been saved yet: a quarter of a second for a small board, up to a few seconds for a very large one (the delay grows with the board's size, because saving a big board costs real time). A normal shutdown (SIGTERM) saves every open board, waiting for writes already under way, before disconnecting anyone and again afterwards, within a 20-second deadline; a crash (an uncaught exception) tries the same.
- **Per-person state** lives in a `BoardState` collection: `lastOpenedAt` and `archived`. Stars live on the board (`starredBy`); trash is the board's `deletedAt` (owner only, hides the board for everyone, erased after 30 days).
- **Dashboard payload:** the board list sends no drawings and no previews; the dashboard then asks for the previews of the cards on screen (24 at a time, 48 boards shown until "Show more"). A preview is a copy of the board instead of its drawing: pen strokes thinned to what a thumbnail can show, at most 1,000 elements (the biggest), text cut to 300 characters and sync stamps left out, cached per board until it changes (the cache holds at most 20 MB). Thumbnails draw pictures from a small copy (about 400 px) stored with each image.
- **Dark mode** converts each ink color on the canvas (`ink.js`, the same maths as the CSS `invert(93%) hue-rotate(180deg)` used for swatches), so pictures are drawn in their own colors.

---

## 2. Decision log

| Date | Decision | Why |
| --- | --- | --- |
| 2026-10-05 | Link access is a per-board setting with view-only link viewers, enforced on the server | Owner asked for "anyone with the link can view, only invited can edit" |
| 2026-10-05 | Guests can open shared links without an account; guests have no dashboard entry | "Anyone with the link" includes people without accounts |
| 2026-10-05 | Boards opened through a view link appear on the dashboard under "Shared with you" (a `BoardState` record is created when a signed-in person opens the board) | Matches Overleaf's behaviour; matches Google Drive ("files shared with a link that you have opened") |
| 2026-10-05 | A link-opened board disappears if the owner closes the link, and returns if reopened | Access follows the owner's current setting |
| 2026-10-05 | Archive is per person; star is per person (invited members only); trash is owner-only and hides the board for everyone for 30 days | Per-person archive matches Overleaf. Owner-only 30-day trash matches Google Drive. Hiding for everyone is the riskiest of these rules (see open decisions) |
| 2026-10-05 | Removing a collaborator also clears their `BoardState` | So a board with an open link does not linger on the dashboard of someone who left |
| 2026-10-06 | Tests use Node's built-in runner, an in-memory MongoDB and real sockets (no mocks); test users are created directly in the database | Fast (the server's suite of about 290 tests runs in under three minutes), no new dependencies beyond the socket client, and tests exercise the same code paths as the app |
| 2026-10-06 | Cap one element at 500 KB and a board at 12 MB (BSON); refuse the change with a `tooLarge` reply and put the sender's screen back to the saved board | An anonymous guest on an editable link could push a board past MongoDB's 16 MB document limit, after which saving failed for everyone until a restart. Reproduced before fixing |
| 2026-10-06 | The save delay grows with board size (250 ms for small boards, up to 5 s for huge ones), and boards are written through the plain driver instead of Mongoose | Measured: saving costs about 0.2 ms per KB through Mongoose, and the plain driver is two to three times faster. A fixed short delay would let a heavy board spend all its time saving |
| 2026-10-06 | Do not build on tldraw | Its SDK now needs a paid commercial license for production use (per its license page, below) |
| 2026-10-06 | Login is optional: guests draw on a scratch board at `/draw` that is kept only in the browser (`localStorage`) and is uploaded when they sign up. Guest boards are never written to the database | Most visitors will not create an account just to try the app, so a required login hides the product. Keeping guest boards out of MongoDB stops casual visitors and bots from filling the free 512 MB Atlas tier. The rule of thumb: guests draw, accounts keep and share |
| 2026-10-06 | Google or GitHub sign-in never attaches itself to an existing password account. Someone whose email already has an account is asked to log in and connect the provider from Settings | Sign-up does not verify email addresses, so attaching by matching email would let whoever registered an address first be taken over by a later provider login (or the reverse). Provider emails are only accepted when the provider says they are verified |
| 2026-10-06 | Comments are for signed-in people only; link visitors (including editors) cannot see or write them. Link editors also cannot clear a board or see version history or the member list | Comments and mentions need real identities to notify. Clearing a board is too destructive to give anonymous link holders when the same edit link is shared widely |
| 2026-10-06 | Version history: a checkpoint is saved before the first change after 10 quiet minutes, the newest 50 automatic ones are kept per board, named versions are kept, and a restore saves the current board first so it can be undone | Gives a recovery point before each burst of work without a version per stroke. Pruning bounds the storage, except for named versions (see section 8) |
| 2026-10-07 | Each board's version history gets a 30 MB budget. The oldest autosaves go first when it's over (the newest 3 always stay), before-restore snapshots are kept to the newest 10, and saved versions are capped at 50 and refused when they alone would pass the budget. Members can delete saved versions | A busy 12 MB board could otherwise keep 50 full copies, more than the whole free database. Saved versions are never removed behind people's backs, so the limit is applied when saving, with a message saying what to do. Sizes are recorded per version; older versions are measured by the database the first time their board's history is trimmed |
| 2026-10-18 | Versions are stored compressed (the elements as gzipped JSON, with the ids of the pictures they show beside them), and the 30 MB budget and the owner's space count the compressed size. Versions from before stay as they are and are read either way; a one-off script (`npm run compress-versions -w server`) compresses them. No operation log | A typical board takes about a fifth of its space this way (measured: 8.4 MB of strokes, shapes, notes and text came to 1.6 MB), so the same budget keeps about five times the history. gzip because brotli is only a little smaller at the speeds that matter, and takes seconds at its best. Compression runs on zlib's own threads (about 0.2 s for the biggest boards), not the server's event loop. No separate cap on a version's uncompressed size: every version is a copy of a board, already held to 12 MB, so restoring one never unpacks more than that. Deltas from an operation log would be smaller still, but need the log first |
| 2026-10-08 | Email verification, lighter version: accounts work before verifying, but invites by email only reach verified addresses. Password reset by emailed link (1 hour, once), which also verifies. Links hold a random secret stored only as a hash. Emails go through Brevo's HTTP API | Invites match on email and anyone could register any address; this closes that without making people verify before they can draw. Render's free plan blocks SMTP, and Brevo can send from a single verified address without owning a domain (Resend needs one). Without a domain some emails land in spam, so the screens say to check there |
| 2026-10-09 | Connectors can be pinned to a side of a shape (`startAnchor` / `endAnchor`, in the `shape` group), drawn from the four dots around a hovered shape, routed straight, curved or elbowed (`route`), given an arrowhead at the start too (`startHead`) and labelled (`text`, written halfway along with the line broken around it). Curved and elbow routes are worked out from the ends when drawn, like the ends themselves: each end leaves out of its side (a floating end out of the side facing the other end), and an elbow takes the route with the fewest turns, then the shortest, that never doubles back. Nothing about a route is stored but its kind. The selected shape shows its resize handles instead of dots | Miro, FigJam and Lucid all connect from dots on a shape's sides, and their flowcharts use elbow connectors with labels on them ("Yes" / "No"). Storing only the kind keeps routes conflict-free, as the ends are: a stored list of corners would need fixing up whenever a shape moves, by whoever moved it. On a selected shape the dots would sit on top of the edge resize handles and the turn handle, so they're shown only on shapes that aren't selected. Routing elbows around other shapes in the way is left for later |
| 2026-10-08 | Conflicts: each change carries the element's version and a random tie-breaker; the newest wins everywhere, removals are versioned too and leave tombstones, and the server drops stale changes before storing or passing them on. Changes from browsers on the older app are stamped by the server as the newest edit | Two people editing one element, or one deleting while another edits, could leave screens out of step until a reload. This is the per-element last-writer-wins register Excalidraw also uses, which converges without a central lock. Field-level merging (both a color change and a move surviving) is left for later |
| 2026-10-08 | Conflicts, extended into a CRDT: property groups carry their own stamps and merge group by group; the browser stamps only the groups a change made (compared with the element it was made from), so undo only reverts what it changed; elements carry a fractional-index stacking key; tombstones keep the removed element's data in memory and their stamps are saved with the board (30 days, 5,000); restores are stamped ahead of edits in flight. The rules live in a `shared` workspace both sides import | Concurrent move and recolor kept only one; elements created at the same moment could stack differently per screen; a stale edit from someone offline across a board closing could bring back a removed element; a restore could be partly undone by edits in flight. A full CRDT library (Yjs, Automerge) would have meant rewriting the store, protocol and storage for merging text characters, which a whiteboard rarely needs |
| 2026-10-18 | Two people typing in the same text (a text, note, label, frame name or picture description) both keep what they typed: a change that types carries what the field was on its screen (its `base`, sent as a few letters against the new text), and where the board's text has changed since, the server makes a three-way merge of the two as character diffs, stamped past both. The browser merges others' typing into an open editor (keeping the caret's place), and keeps its own unanswered typing on screen until the server's merged answer arrives. Older apps send no base and still replace the text whole | Last writer wins dropped one person's typing whenever two edited the same text. A text CRDT (Yjs, Automerge, or our own sequence of letter ids) would need ids stored and sent with every text and a new saved format; a three-way merge needs one field on a change in flight, and the order it depends on is already there, since everyone takes the board from the server. A simulation of three people typing, deleting and undoing in one note converged in all 20,000 sessions tried and kept every letter when nothing was deleted, where the newer text winning whole lost letters in 99% |
| 2026-10-08 | Stacking moves change only the element's `index` key. Forward and backward step past the nearest element that overlaps the selected one, not simply the next in the list; a move that would change nothing visible is greyed out. A key the server would refuse (over 100 characters, after very many moves into the same gap) is not made | On a large board the next element in the stack is usually somewhere else, so a plain one-step move often changes nothing anyone can see; tldraw steps past overlapping shapes for the same reason. Keeping the move to one property group means it merges with a concurrent move or recolor and undo reverts only the order |
| 2026-10-09 | Connectors store only what each end is attached to (`startId`, `endId`, in the `shape` group with the ends). Where an attached end is drawn is worked out on each screen, aiming at the shape's middle and stopping a small gap outside its outline (rectangle, rotated box or ellipse). Moving or copying a connector without its shapes lets go of them; copying them together keeps it attached to the copies; deleting a shape leaves its connectors where they're drawn. Shapes win over a text label lying on them | Excalidraw rewrites an arrow's points whenever its shape moves, so one person moving a shape while another edits the arrow is a conflict and the arrow can end up detached. Working the ends out when drawing needs no change to the arrow at all, so it can't conflict and every screen agrees. Labels sit on shapes as separate text here, so attaching to the label would stop arrows in the middle of the shape. Fixed anchor points on a shape (rather than aiming at its middle) are left for later |
| 2026-10-08 | A frame holds whatever lies wholly inside it, worked out from positions when it's moved, copied or deleted, not stored on the elements. Each element belongs to one frame (the smallest around it; between two the same size, the one it sits nearer the middle of), and a frame inside a bigger one goes with it. Frames are drawn beneath everything else, picked by their name, border or empty inside, and a copy is placed beside the original | Nothing to keep in step: a stored parent link would be one more field two people could change at once, and could disagree with what people see. Excalidraw and tldraw store the link, which needs extra rules when a child moves out. Placing copies beside the original stops two frames covering the same contents, which made deleting a copy take the original's notes with it (found in testing) |
| 2026-10-08 | Sticky notes size their writing to the note: it starts at a seventh of the note's side and shrinks by tenths until every line fits, the same layout for the canvas, the editor and SVG export. An empty note is kept | Matches FigJam and Miro, where a note never overflows. A fixed size would need people to pick one per note |
| 2026-10-08 | Code is formatted with Prettier (120 columns, the closest to how it was written), checked in CI. Markdown is left out. The one-off reformat is listed in `.git-blame-ignore-revs` | Formatting by hand drifted, and a formatter run with its defaults rewrote whole files. A shared config makes the diffs of later changes only the change |
| 2026-10-06 | Notifications (mentions, replies, invites) expire after 60 days (and since 2026-10-18 each person keeps the newest 500); trash after 30 days; each person can keep 30 templates | Keeps the free database small without a cleanup job for notifications (a MongoDB TTL index handles it) |
| 2026-10-07 | Images are stored in MongoDB GridFS behind a four-function storage layer (`image-storage.js`), uploaded over the board socket, served at `/api/images/:id` by a random 128-bit id with a one-year immutable cache. They are shrunk in the browser (2000 px, WebP, under 1.8 MB), capped at 2 MB each and 25 MB per board, and checked by file signature. SVG is refused. Templates skip images. Files go when their board is deleted for good. Space is also capped per owner (100 MB, all their boards) and for the whole app (300 MB), uploads are handled one at a time, and images no board or version shows are swept after an hour | GridFS needs no new account, so it works on a fresh deploy. The socket reuses the edit permission check, so guests with an edit link can add images and viewers cannot. Access by unguessable id is how Google Docs and Miro do it; the cost is that a copied link keeps working after a board is restricted. R2 and Cloudinary are the upgrade path |
| 2026-10-07 | Dark mode converts ink colors in the renderer instead of filtering the whole canvas with CSS | The CSS filter turned photos into near-negatives, and no pre-correction can undo it: saturated colors such as pure red are outside what the filter can output. Converting colors with the filter's own maths keeps drawings looking exactly as before (checked against Chromium over 223 colors, within 2/255) and leaves pictures alone |
| 2026-10-07 | Dashboard thumbnails are drawn in the browser from server-made previews (thinned pen strokes, capped element count, small picture copies), not stored as images | A stored thumbnail image would be wrong in dark mode (it would need a second copy per theme), goes stale when nobody with edit rights reopens the board, and needs an upload path. Previews are always current, cost no storage, and are cached by the board's `updatedAt` |

---

## 3. Competitive landscape

### Big collaborative platforms

| Product | Free-plan limits | Sharing and roles | Signature | AI | Weakness |
| --- | --- | --- | --- | --- | --- |
| **Miro** | 3 editable boards; Starter $8 and Business $20 per member per month (annual) | Link access as view, comment or edit, with no sign-up. Password on paid plans. Link expiry exists with a 30-day minimum | Broadest feature set; 250+ integrations; Talktrack; MCP server (beta) | Credit-metered (25 per member on Starter, 50 on Business) | Lag on big boards; seat-billing and cancellation complaints |
| **FigJam** | 3 files in a team space; 500 AI credits per month | Can view / can edit. **Open sessions**: any visitor can edit for 24 hours with just a name; paid plans only, no comments | Light facilitation (voting, stamps, timers); Figma ecosystem | Summarize, generate templates, sort stickies (credits) | Weaker diagramming than Miro; students need accounts |
| **Mural** | 3 editable murals; unlimited view-only visitors; Team+ $9.99, Business $17.99 | Visitor link as view or edit, no account | Facilitation-first (private mode, voting, timers on all plans) | Paid tiers only | Pricey; slow or blank boards reported; few integrations |
| **Lucidspark** | 3 editable boards | "Anyone with the link" as edit, comment or view; guest collaborators only on Team and Enterprise | Diagramming heritage; Google named it a Jamboard successor | Exists; gating unverified | 3-board free tier described as impractical |
| **Microsoft Whiteboard** | Free personal use has ended; now Microsoft 365 organizations only | Org-only links; anonymous guests only inside a shared Teams meeting | Teams and OneDrive integration | Copilot (needs M365 licensing) | Locked to the org. Sources disagree on retirement dates, so verify before quoting |
| **Canva Whiteboards** | Free tier exists; exact whiteboard limits unverified | View, comment or edit links | Design-asset ecosystem | Credit pools (figures unverified) | Facilitation depth unverified |
| **Apple Freeform** | Free with Apple devices | "Only people you invite" or "anyone with the link", with edit or view | Pencil and iCloud feel | Unverified | Apple devices only; no real web client |
| **Google Jamboard** | Shut down (read-only from 2024-10-01, gone after 2024-12-31) | n/a | n/a | n/a | Google pointed users to FigJam, Lucidspark and Miro |

### Lightweight, open-source and diagram-focused tools

| Product | Why people pick it | Sharing | Free vs paid | Technical notes | Gaps |
| --- | --- | --- | --- | --- | --- |
| **Excalidraw / Excalidraw+** | No signup, instant, hand-drawn look, MIT licensed | Link with an end-to-end-encryption key in the URL `#fragment`; unlimited collaborators | Free: 1 scene. Plus ($6 per user per month): unlimited scenes, cloud storage, edit/view rights, read-only and embeddable links, presentations, comments, MCP and API | Rough.js; per-element last-write-wins with tombstones (no CRDT); multiplayer undo since v0.18 | One scene on free; no roles on free; collaboration described as laggy; self-hosting is on the Plus backlog |
| **tldraw** | Best-feeling canvas; builder SDK; AI and agent work | tldraw.com and self-hosted sync | SDK needs a production license key; hobby tier shows a watermark; commercial pricing is custom | Server-authoritative sync (not CRDT) | Not OSI open source; sync client and server versions must match |
| **draw.io / diagrams.net** | Free, privacy-first, huge shape libraries | Files live in Drive, OneDrive, GitHub and similar | Free | XML files; real-time collaboration only through Google Drive, OneDrive, Dropbox or Confluence | Collaboration is tied to storage, not links; dated UI |
| **Whimsical** | Polished flowcharts, wireframes, mind maps | Unlimited guests and viewers | Free: 50 board objects; Pro $10 per editor | Closed SaaS | Object-count cap; per-editor pricing |
| **Eraser** | Engineers: diagram-as-code plus docs plus AI | Unlimited free guests; public sharing | Free: 3 files and 3 AI diagrams | Canvas plus markdown plus a DSL | Narrow audience; tight free caps |
| **Milanote** | Visual boards for creatives | Unlimited shared boards | Free: 100 notes and limited uploads | Closed SaaS | Metered free tier; not a diagramming tool |
| **AFFiNE** | Open-source Notion-plus-Miro hybrid, local-first | Cloud workspaces; self-host | Free: 10 GB and 3 members | Yjs CRDT; editor MIT, backend under an EE license | Heavier than a pure whiteboard; backend license limits production self-hosting |
| **Obsidian Canvas** | Local, owned notes graph; open JSON Canvas format | None built in | Free | Local JSON files | No native real-time collaboration |
| **Nextcloud Whiteboard** | Self-hosted inside Nextcloud | Nextcloud permissions | Free (AGPL) | Excalidraw plus Socket.IO | Small project |

### Why Excalidraw won mindshare

1. **Zero friction:** open the URL and draw, no signup.
2. **A virality loop:** one-click live link that needs no recipient account, plus a privacy story (the key lives in the `#fragment`, so the server stores only ciphertext).
3. **Embeds:** it is an embeddable React component used inside Notion, Obsidian and VS Code.
4. **A recognizable hand-drawn style** that pastes well into docs and slides.
5. **MIT license and self-hosting**, so developers trust and fork it.

Its limits are the opening for Inkboard: end-to-end-encrypted links give no revocation and no roles (the URL *is* the access control), and its free plan has a single scene.

### Where Inkboard already sits

Excalidraw's feel plus **real accounts, per-board roles and revocable links, with no board cap.** None of the big platforms offers unlimited free boards, and none of the lightweight tools offers roles and revocable links on a free plan.

---

## 4. Dashboard and sharing patterns (how mature products behave)

| Product | Item opened only through a link | Starred | Archive | Trash and retention | Folders or tags |
| --- | --- | --- | --- | --- | --- |
| **Google Drive** | Listed in "Shared with me" ("files shared with a link that you have opened"); non-owners can only "remove" it | Yes | None | Owner only; auto-erased after 30 days | Folders, shortcuts |
| **Figma / FigJam** | Recents plus a "Shared files" tab; a forum thread says removing a file from it is not supported (possibly dated) | Yes | None | Anyone with edit rights on the file and project can trash it, for all collaborators; no auto-expiry | Teams, projects, drafts |
| **Canva** | "Shared with you" with a per-person Hide; hidden items return when the link is reopened *(snippets)* | Unverified | None | 30 days; a recipient's delete removes only their own access | Projects, folders |
| **Overleaf** | Docs do not say how link-opened projects appear *(unverified)*; the dashboard screenshot we reviewed shows them with a link icon in the Owner column | Not verified | Per person; never affects collaborators | Per person, no auto-delete; the owner then deletes permanently for everyone; collaborators can only "Leave" | Colored tags (desktop and tablet only) |
| **Miro** | "Leave board" works on paid plans only (community thread) | Starred tab | None | 90 days; trash is paid-plan only | Teams, projects; no multi-select (open request) |
| **Notion** | Pages shared with you appear in the sidebar's Shared section | Favorites | None | 30 days; pages are deleted from trash one by one | Page tree |
| **Excalidraw+** | Unverified | Unverified | "Archive (trash)" shipped | Soft delete | Collections |

### Verdict on our dashboard rules

1. **Link-opened boards under "Shared with you" with a "View only" badge:** matches Drive and Figma. Figma's refusal to let people remove them is a known complaint; ours can be removed.
2. **Removable, and returns when the link is reopened:** matches Canva's per-person Hide, the best case found.
3. **Per-person star and per-person archive:** matches Overleaf and the common pattern.
4. **Owner-only trash that hides the board for everyone, erased after 30 days:** matches Drive. Overleaf and Canva trash per person instead, so collaborators keep access. Hiding for everyone is the riskiest rule: collaborators need a clear signal when it happens (see backlog).
5. **Bulk actions, undo toasts, grid and list views:** ahead of Miro (no multi-select) and level with Figma and Drive.

### Cheap polish ideas, ranked by value

1. "Make a copy" for viewers and editors (Figma's "duplicate to drafts"; Notion enables duplication by default). Turns a dead-end view link into a growth path (done).
2. Request-access and request-edit flows that notify the owner (Drive and Notion do this).
3. Show "Erases in N days" on trash cards, with "Delete forever" and "Empty trash" (done in our dashboard).
4. A one-click "Leave board" for invited editors (Overleaf forces trash first).
5. Optional link expiry (1, 7 or 30 days). Paid or enterprise-only elsewhere; it is a single date field for us.
6. Per-person tags or colored labels (defer folders; Excalidraw+ itself still lists them as backlog).
7. Search polish: `/` to focus (done), match on title and owner name (done), helpful empty states per section (done).

---

## 5. Feature gap analysis

### Table stakes we are missing

Every major competitor has these. They are the cost of being taken seriously as a whiteboard.

| Feature | Notes |
| --- | --- |
| ~~Resize and rotate handles~~ | Done: see the backlog |
| ~~Image upload~~ | Done: see the backlog and `docs/image-storage.md` |
| ~~SVG and JSON export (with JSON import)~~ | Done: see the backlog |
| ~~Sticky notes~~ | Done: see the backlog |
| ~~Frames~~ | Done: membership is worked out from positions (see the decision log) |
| ~~Connectors that stay attached to shapes~~ | Done: attached ends are worked out from their shapes when drawn, with connection dots, curved and elbow routes and labels (see the decision log) |
| ~~Presentation mode, laser pointer~~ | Done: see the backlog |

### Common but paid elsewhere

AI generation and summarization (credit-metered everywhere); timer, voting and private mode (Miro paid tiers, Mural all plans); long version history (Eraser and AFFiNE give 7 days on free); high-resolution export (Miro paid); advanced integrations (Mural Business); MCP and agent access (Excalidraw+, Miro).

### Rare or unclaimed

- Free AI diagram generation with no signup (credit caps are everywhere).
- **Mermaid round-trip:** import is common; exporting a drawn canvas back to Mermaid is not (Miro users are still asking).
- Open JSON and SVG export with no lock-in.
- Handwriting-to-text and handwriting-to-math *(unverified in any product)*.
- Local-first plus real-time (AFFiNE only).
- A free, self-hostable board with a public API and MCP.

### Effort and main risk for the most relevant features

Estimates are for one person, on the current operation-based sync.

| # | Feature | Effort | Main technical risk |
| --- | --- | --- | --- |
| 1 | Resize and rotate handles | M | Transforms for Rough.js seeds, pen strokes and text; coalesce operations during a drag |
| 2 | Connectors bound to shapes | M | Binding fix-ups when an endpoint moves; deterministic order for concurrent edits |
| 3 | Image upload | M | Blob storage and size/abuse limits on free hosting |
| 4 | Sticky notes and frames | S-M | Frame membership and z-order; moving a parent emits child operations |
| 5 | Follow, laser pointer, cursor chat | S | Ephemeral events only; throttle presence (follow mode already shipped) |
| 6 | SVG and JSON export and import | S | Embed fonts and seeds |
| 7 | Presentation from frames | M | Camera sync; mostly client work |
| 8 | Mermaid import | M | Layout quality; check the converter's license and its past XSS issue (CVE-2025-54881) |
| 9 | Mermaid export from canvas | M-L | Needs an inferable graph structure; best effort |
| 10 | AI prompt to board | M | Structured-output schema, prompt-injection safety, cost control |
| 11 | Public API and MCP server with scoped tokens | M | Auth model and rate limits; writes must go through the same operation pipeline as clients |
| 12 | Timer, voting, private mode | S-M | Private mode needs per-client filtering, which breaks broadcast-everything |
| 13 | Shape recognition on pen strokes | M | Tuning false positives; $1-style recognizers are the cheap route |
| 14 | Pen pressure and palm rejection | S-M | Pointer-event handling across devices (pressure is partly done) |
| 15 | Large-board performance (viewport culling, spatial index) | L | Rendering cost and operation volume |

---

## 6. What users complain about

Ranked by strength and recurrence of evidence. Reddit and Hacker News were hard to retrieve, so this leans on vendor community "ideas" boards (vote-counted), review sites and education blogs.

1. **Per-seat pricing and free-tier caps** push out occasional participants (Miro: 3 editable boards).
2. **Guests and students are forced to sign up** (FigJam); Miro's anonymous guest editors give random "Guest" names, and users asked for passwords and custom names.
3. **Tools are too heavy for quick work.** Jamboard was missed for being simple; Miro is described as overwhelming.
4. **No per-region or per-person edit rights.** Miro frame locking blocks move and resize only, not drawing inside the frame (request open since 2022, 12 votes). A "Contributor" role that edits only your own objects (8 votes, open since 2022). A teacher complained of students vandalizing each other's work; the workaround was one board per student. FigJam: "limit students to one section" is not supported.
5. **Math and LaTeX are missing.** Miro's "math expressions" request has 79 votes and has been open since March 2020. A handwriting-recognition request is also open.
6. **Performance and latency:** slow large boards (Miro), pen lag for tutors (Miro, Lessonspace), Microsoft Whiteboard latency backlash.
7. **No replay or timelapse of how a board evolved.** Miro's request: 33 votes, open since 2020. interviewing.io built its own Excalidraw-based whiteboard mainly to get replay.
8. **Simple tools lack governance.** Excalidraw has no auth or roles; possession of the URL is access.
9. **Boards become chaotic; export is weak** (no editable slide export).
10. **Interview tooling is fragmented.** CoderPad's drawing mode is described as lackluster, so companies use Excalidraw, which has no replay.

### Underserved segments

- **Independent tutors (math and science):** native LaTeX, a low-latency pen, zero-friction student join.
- **K-12 and higher-ed teachers after Jamboard:** replacements are account-gated (FigJam), complex (Miro) or paid (Whiteboard.fi, free up to a small student count). They want per-student safe zones.
- **Interviewers and coaches:** replay and a recap.
- **Small dev teams:** Excalidraw-simple boards with comments, history and roles, without enterprise per-seat pricing.

---

## 7. Hypotheses we tested

For each idea, did we find a product that already does it?

| # | Hypothesis | Verdict | Evidence |
| --- | --- | --- | --- |
| H1 | A "suggest" level: link viewers propose drawings on an overlay that editors accept or reject; or a comment-only link role | **Not found** as a drawing overlay; partial for comment-only | Suggested edits exist for text documents (Notion). Miro has view, comment and edit levels. Miro's "Contributor" request is the nearest and is still open |
| H2 | Instant board with no signup, real-time collaboration, claim to an account later | **Partial** | tldraw and Excalidraw need no signup; tldraw's demo data lasts up to 24 hours. Miro's anonymous guests need an account-owning board owner. No explicit "claim later" flow found. *Inkboard now has guest scratch boards with save-to-account.* |
| H3 | Board time-travel and a shareable timelapse | **Partial** | interviewing.io has replay inside its own product; CoderPad has session playback for code. Miro: requested since 2020. No general shareable timelapse found |
| H4 | Native LaTeX or math elements | **Partial** | LearnBoard has native LaTeX. Miro lacks it. FigJam and tldraw: not found. Handwriting-to-math found only as requests and indie projects |
| H5 | Live read-only iframe embed | **Exists (Miro)** | Miro Live Embed has a view-only mode, inside its paid platform. A free, lightweight option was not found |
| H6 | Classroom mode (teacher template, per-student copies, live grid) | **Exists (Whiteboard.fi, Classkick)** | Whiteboard.fi gives each student a board and the teacher sees all live; paid beyond a free tier; not an infinite canvas |
| H7 | Screen-reader or keyboard-accessible outline of a board | **Partial** | FigJam added screen-reader support (May 2023) with gaps; Miro has known WCAG failures; tldraw claims WCAG 2.2 AA primitives (vendor claim, untested). No structured outline view found |
| H8 | End-to-end-encrypted shared boards | **Exists (Excalidraw)** | AES-GCM, key in the URL fragment. Limits: no authentication, key leakage through URL and history. Conflicts with per-user roles and server-side features |
| H9 | Narrated async tours of a board | **Exists (Miro Talktrack)** | A screen recording with voice, not a camera-path tour; the free plan allows 5. Equivalents elsewhere not found |
| H10 | Link expiry, password, request-access | **Exists (Miro, paid)** | Password on Team, Business and Education plans; expiry has a 30-day minimum. Free small tools: not found |
| H11 | Frame-level permissions | **Not found** | Miro request open since 2022; FigJam confirmed unsupported; Miro breakout rooms only partly lock participants |
| H12 | Interview mode (timed board, code blocks, auto recap and replay) | **Partial** | CodeSignal has a first-party whiteboard; CoderPad has playback; interviewing.io has replay. No single free or indie product combining all of it |

---

## 8. Engineering risks and debt

- [x] **Per-element versions (fixed):** two people changing the same element at once could leave one of them seeing a different board until they reloaded, and so could a removal crossing an edit. Changes are now versioned (see section 1); a simulation of 400 sessions of crossing edits, removals and undos found the old way diverged in 356 and the new way in none. Extended the same day into a property-level CRDT with stacking keys and saved tombstones (see section 1 and `docs/realtime-sync.md`); a simulation of three people adding, dragging, recoloring, removing and undoing converges in all 6,000 sessions tried, stacking order included. Two people typing in the same text box at once now both keep what they typed: the server merges their typing letter by letter (a three-way merge of character diffs; see the decision log and `docs/realtime-sync.md`), and a simulation of three people typing, deleting and undoing in one note and a frame's name converges in all 20,000 sessions tried, keeping every letter when nothing is deleted (the newer text winning whole lost letters in 99% of them).
- [x] **Durability (improved):** small boards now save within about 250 ms (was 1 s), the delay scales with board size, and saves go through the faster driver path. A SIGTERM or crash saves every open board (waiting for writes already under way) before disconnecting anyone and again afterwards, within a 20-second deadline. *Parked (2026-10-18):* a hard crash still loses what had not been saved yet. Closing that completely needs an append-only operation log, which touches the core save path for a gap of about a quarter of a second; replay and compressed versions were built without it.
- [x] **Unbounded element size (fixed):** found and reproduced during the test work. Element validation only checked `id` and `type`, so any editor, including an anonymous guest on an editable link, could push a board past MongoDB's 16 MB limit and break saving for everyone. Now capped (see section 1). Every element is also checked against rules for its type (`element-rules.ts`): broken geometry or content is refused, odd style values are reset or clamped, and unknown fields are dropped.
- [x] **Dashboard payload (fixed):** the board list now sends thinned previews instead of full drawings, and thumbnails use small picture copies (see section 1).
- [x] **Automated tests (server and client done):** about 560 tests (290 server, 238 client, 32 shared) run with `npm test`, and CI also runs formatting, lint, a dependency audit, coverage (`npm run coverage`) and the build. *Still open:* browser end-to-end flows and React component tests (the dashboard and sharing were checked by hand in a browser, not by a repeatable test). Adding them means a Playwright dev dependency and a browser download in CI, or a DOM test setup.
- [x] **No static types (fixed, 2026-10-10):** the client, server and shared code moved to TypeScript in 14 small pull requests. In each one, the code with its types stripped was compared against the old JavaScript and matched it, so the move itself changed nothing at run time. Writing the types turned up real bugs, each fixed separately with a test:
  - A change sent while a socket was joining another board was checked against the role on the board it had just left, so an editor elsewhere could change a board they could only view.
  - Sign-in providers were looked up on a plain object, so `/auth/oauth/constructor` answered 500.
  - A recent-login check failed open without a login time.
  - Picture ids and guest ids that were lists holding a valid id were accepted.
  - Pen strokes never got the browser's coalesced pointer samples.
  
  Since then the HTTP API's responses are declared once in `shared/src/api.ts`, for the server and the browser alike, and the dev scripts and tests are TypeScript too. Converting the tests found nothing wrong; it replaced a hand-written copy of part of Node's types in the client tests with the real ones.
- [ ] **Free-tier hosting** sleeps after inactivity; the GitHub Actions keep-alive covers this only while the workflow runs. *Ops, not code:* on the checklist in [operations.md](operations.md).
- [x] **Owner trash hides a board for everyone (now announced):** the people invited to it get a notification when it happens, which goes away if the owner restores it.
- [ ] **Single instance:** sessions live in one process's memory, so running a second server instance would split boards. Fine for now; what scaling would take is on the checklist in [operations.md](operations.md).
- [x] **Version history storage (bounded):** every version is still a full copy of the board, but each board's history now has a 30 MB budget (see the decision log). Since 2026-10-18 versions are stored compressed and counted that way, about a fifth of a board's size, so the same budget holds about five times the history; older versions are still read as they are, and `npm run compress-versions -w server` compresses them. *Not done (decided against):* deltas from an operation log.
- [x] **Email verification (lighter version):** new accounts get a verification link and work straight away, but invites by email only reach verified addresses, so registering someone else's address no longer gets you their invites. Whoever really owns an address can take it back with "Forgot password". Emails go through Brevo's API (Render's free plan blocks SMTP). Logins can be ended too (2026-10-10): each login carries the account's token version, which every request and socket connection checks. Changing or resetting the password raises it, so every other device is logged out and its open connections are closed, while the device that made the change gets a new login. Settings has "Log out everywhere" for a lost phone or a borrowed computer. Logins from before the version existed count as version 0, so nobody was logged out when it shipped. *Not done:* a device whose connection was closed only finds out it was logged out at its next request; personal API tokens are separate and stay until deleted in Settings.
- [x] **Edit links can be abused.** "Anyone with the link can edit" includes anonymous guests, so a leaked link allows vandalism or spam. Each connection was already limited to 40 changes a second (`rate-limit.ts`), and the owner can put a password or an expiry on the link (2026-10-11). Now (`realtime/link-watch.ts`): when people from the edit link remove 30 or more elements within 10 minutes, the board from before the first of those removals is saved to version history ("Before the edit-link removals") and the owner is notified, with a link that opens version history; and when 10 different people have joined from the edit link, the owner is notified, with a link to Share to restrict it. Neither repeats while the owner hasn't read the last one. *Not done:* a limit per network address across connections, since a classroom shares one address; and catching spam that adds rather than removes, which the board's size limits bound.
- [x] **OAuth verified for real:** Google and GitHub sign-in both worked end to end on the live app (2026-10-08).
- [x] **Comment threads and notifications are unbounded per person (now bounded).** Message length is capped (2,000 characters), a thread holds at most 200 messages and a board at most 500 threads (since link viewers can comment). Each person now keeps at most 500 notifications (2026-10-18): every time some are sent, the recipient's oldest beyond that are deleted, read or not. The 60-day expiry alone didn't bound them, since anyone can make boards and invite someone, or mention them, as often as they like, and listing notifications reads all of a person's.

---

## 9. Ideas for a real differentiator (USP)

Ranked by fit with what Inkboard already has. Pick one as the headline; the others are supporting features.

### A. Suggest-mode links *(recommended headline)*

- **Pitch:** share a link where viewers draw proposals on an overlay, and editors accept or reject each one. Like Google Docs "suggesting", for boards.
- **Segment:** client feedback for designers, teachers reviewing student work, peer reviewers.
- **Why unserved:** no whiteboard with propose-and-accept drawings was found (H1). It extends the link levels we already have.
- **Effort:** M-L. **Risk:** designing the accept/reject experience for drawn objects; unproven demand.

### B. Replay and shareable timelapse

- **Pitch:** scrub through how a board was built; share the replay as a link.
- **Why us:** every change is already an operation, so the data model fits. Miro's request has 33 votes and has been open since 2020.
- **Effort:** M. **Risk:** storing an operation log costs money on free hosting; needs compaction (snapshots plus recent operations).

### C. Classroom mode with a "my zone" frame

- **Pitch:** a teacher drops a template; each student gets a private copy, or a single shared board gives each student a frame only they can edit.
- **Why unserved:** frame permissions are unsupported in Miro and FigJam (H11). Whiteboard.fi does the grid view but is paid and not infinite-canvas. Jamboard and personal Microsoft Whiteboard are gone, which leaves teachers looking.
- **Effort:** L. **Risk:** schools expect rostering and SSO; obligations around minors' data (COPPA, FERPA); Whiteboard.fi is entrenched.

### D. Math-first board

- **Pitch:** native LaTeX equation elements; handwriting-to-math later.
- **Why unserved:** Miro's request has 79 votes and has been open since 2020. LearnBoard is the only indie answer found.
- **Effort:** S-M for typed LaTeX (KaTeX); L for handwriting. **Risk:** handwriting recognition is hard and costly; competitors such as Desmos and Mathpix exist *(unverified)*.

### E. Open board API and AI-agent access (MCP), with Mermaid round-trip

- **Pitch:** a free, open API and MCP server that writes through the same operation pipeline as the app, plus Mermaid export from a canvas.
- **Why now:** Miro (Feb 2026), FigJam in Claude (Jan 2026), Lucid and Excalidraw+ all shipped MCP. Excalidraw puts API and MCP behind its paid plan.
- **Effort:** M. **Risk:** auth model, rate limits, prompt-injection safety for AI features.

### F. Supporting ideas (cheap)

- Link password and expiry; "request access" on private boards.
- Reactions and comment pins for link viewers (FigJam lets link viewers comment and react).
- A free live read-only embed (`<iframe>` snippet).
- "Make a copy" for viewers.
- A bring-your-own-key AI option or a small free allotment, avoiding the credit-gating complaints.
- Unlimited boards on the free tier as an explicit marketing promise (verify hosting costs first).
- A predictable, capped price with instant cancellation, if we ever charge (Miro's top complaints are surprise seats and hard cancellation).

### Timing factors

- Microsoft Whiteboard stopped personal use and moved to Microsoft 365 organizations in 2026; Jamboard ended in 2024. Teachers and individuals lack a free, no-account option. *(Retirement dates differ between sources; verify before quoting.)*
- AI is credit-metered everywhere; a free tier with bring-your-own-key is a differentiator.
- Enterprise facilitation depth (Miro Sidekicks and Flows, SSO, data residency) is not something one person can match. Skip it.

---

## 10. Backlog

Priorities are suggestions. Move items as decisions are made. Each item can link to a branch or PR when work starts.

### Done

- [x] Link access levels (restricted, view, edit), server-enforced viewer role, guest sockets, live role changes
- [x] Dashboard: sections, grid and list views, sort, search, bulk actions, undo toasts
- [x] Link-opened boards on the dashboard; archive, star and trash (owner trash, 30 days)
- [x] Guest scratch drawing with save-to-account (`/draw`)
- [x] Google and GitHub sign-in; settings and profile
- [x] Comments with @mentions; notifications
- [x] Version history; templates (built-in and saved); follow mode

### P0: foundations everything else needs

- [x] **Resize and rotate handles:** shapes, strokes and text resize from any side or corner (opposite side stays fixed, even when turned) and turn about their centre; lines and arrows have end handles. Shift keeps proportions or snaps turns to 15°. One undo step per gesture.
- [x] **Image upload:** toolbar button, paste and drop; shrunk in the browser (2000 px, WebP), stored in MongoDB GridFS behind a one-file storage layer; permission-checked over the board's socket; resize, turn, undo, PNG export and guests with an edit link all work. Options for R2 and Cloudinary are in `docs/image-storage.md`
- [x] **Image follow-ups:** owners see their image space in Settings (total against their 100 MB, and each board's share); pictures can be cropped (the handles pick what shows, the rest faded behind) and given alt text (used in the element list and SVG export); an R2 backend is built and stays off until its four keys are set, with a script that moves existing pictures over (see [image-storage.md](image-storage.md)). Turning it on is an ops step for when the database nears 300 MB
- [x] **SVG and JSON export and import:** SVG draws exactly what the canvas does (rough.js paths, pen outlines, text on the right baseline) with the fonts and pictures embedded; board files carry the pictures and import into the open board as one undo step, re-uploading pictures to it. Large changes are now sent in pieces under 1 MB, since a message over the 3 MB socket limit dropped the connection and was resent forever
- [x] **Automated test suite:** server API and sockets, client store, outbox and dashboard rules, a convergence test (three people editing with the real browser store and server rules), lint and coverage in CI (browser end-to-end and component tests still to do)
- [x] **Durability hardening:** quicker, size-aware saves; element and board size limits (an append-only operation log would close the rest)
- [ ] ~~**Browser end-to-end tests in CI**~~: decided against for now (open decision 5); main flows are checked by hand in a browser when they change
- [x] **Per-type element validation** on the server: geometry and content must be right, style values are repaired, unknown fields are dropped
- [x] **Dashboard thumbnails:** the board list sends thinned, cached previews instead of full drawings; thumbnails use small picture copies; pictures keep their colors in dark mode
- [x] **Real Google and GitHub sign-ins** worked on the live app (2026-10-08)
- [x] **Email verification and password reset:** verification link at sign-up, invites need a verified address, "Forgot password?" with a 1-hour link, via Brevo. Turned on for the live app on 2026-10-11 (without a domain of our own yet, so some emails may land in spam)
- [x] **Bound version-history storage:** a 30 MB budget per board, oldest autosaves trimmed first, saved versions capped and deletable

### P1: close table stakes and start the differentiator

- [x] **Per-element versions** for conflict handling: stamped edits and removals, tombstones, the same rule on server and client
- [x] **Property-level merging (CRDT):** a move and a recolor at the same time both survive, the same stacking order everywhere, removals remembered across the board closing, restores that win over edits in flight
- [x] **Bring to front, send to back, and step forward or backward:** buttons on the selection panel and Ctrl/⌘ + ] / [ (with Shift for front and back). A move only changes the element's stacking key, so it merges with other people's edits and undoes on its own
- [x] **Sticky notes and frames:** notes whose writing wraps and shrinks to fit; named frames that move, copy and delete with what's inside them. The Kanban and Retrospective templates use them
- [x] **Connectors that stay attached:** arrows and lines attach to the shapes, notes, pictures and text they start or end on, follow them on every screen, and can be reconnected by dragging an end. Connection dots on a hovered shape, straight, curved or elbow routes, arrowheads at one end or both, and labels. The Flowchart and Brainstorm templates use them
- [x] **Headline differentiator: suggest-mode links** (built 2026-10-11, see [suggest-mode.md](suggest-mode.md)): a share link whose holders' additions, changes and removals become suggestions over the board, which the owner and editors accept or reject; guests can suggest, and the owner is notified
- [x] Notify collaborators when an owner trashes a board: a notification that leads to the dashboard, taken back if the board is restored
- [x] Link password and expiry: set in the Share dialog; visitors are asked once (signed-in ones are remembered), a new password or an expired link drops the people on the board who came by it, and invited people are never asked
- [x] Request access: someone signed in who opens a board they can't see asks its owner, who gets a notification with their address; it opens the Share dialog with the address filled in
- [x] "Make a copy" for anyone signed in who can open a board: from the board menu or the dashboard, with its own copies of the pictures (so it survives the original being deleted), and without comments, history, suggestions or people
- [x] Reactions and comment pins for link viewers: anyone signed in who can open a board comments and reacts (six emoji); viewers comment from a button on the View-only notice and resolve only their own threads

### P2: growth and niches

- [x] Replay and shareable timelapse: what changed every few seconds is kept as a step (only the elements that changed), up to 5 MB per board, with the oldest steps folded into the first once it's full. Members watch it from the board menu; the owner can let link visitors watch too, since it shows what was removed. The replay's link is the board's with `?replay`
- [x] Presentation mode from frames; laser pointer: **Present frames** shows the frames one at a time, full screen, in reading order (rows from the top, left to right). The others on the board follow the presenter from when they start (or arrive) until they stop or move themselves, and the presenter's pointer is a laser dot for them
- [x] Live read-only embed: **Copy embed code** in the Share dialog (when the link is shared) gives an `<iframe>` of `/embed/<id>`, the board live to pan and zoom. The server keeps an embed view-only whatever the link allows and leaves it out of presence; only `/embed/` pages may be framed by other sites. On an edit link the owner can let embeds draw (**Visitors can draw where the board is embedded** under the link settings): the embed gets a pen and a hand, and still isn't shown in presence
- [x] Math-first board: LaTeX elements: a text written as `$$…$$` is drawn as a typeset equation (the **Equation** button starts one). MathJax 4's SVG output rather than KaTeX: it gives self-contained vector paths that draw on the canvas and go into SVG exports, where KaTeX gives HTML that needs its fonts. It's loaded only by a board with an equation on it (about 475 KB gzipped, plus a font file for rarer alphabets such as blackboard bold). An equation is still a text element, so the server, sync, the API and MCP needed no change. Handwriting-to-math: **Convert to equation** on a selected pen stroke (with the strokes written near it) or a frame pictures the strokes and sends them to Claude from the browser, with the key Draw with AI uses, for LaTeX as structured output. The person sees it typeset, can correct it, and inserts it in place of the strokes as one undo step, through the editor like any change. Not tried against the real API yet (no key on the dev machine)
- [x] Public API and MCP server: personal tokens (read, or read and change), a small HTTP API (`/api/v1`: list and create boards, read one, add, change and remove elements in a simpler element form) and an MCP server (`/mcp`, Streamable HTTP, five tools). Writes go through the same pipeline as a browser's change, so they're checked, merged and shown live. See [api.md](api.md)
- [x] Mermaid import and export: flowcharts (`flowchart` / `graph`) and sequence diagrams, read by a small parser of our own rather than Mermaid's library (megabytes, renders HTML; no XSS surface this way). Nodes keep their shape (decisions are diamonds), labels, fills, chains, `&`, link labels, dotted and thick links and subgraphs (as frames); a layered layout follows the direction, and loops back curve. Export writes shapes, notes and frames with their labels and attached arrows back as a flowchart. Sequence diagrams too (`sequenceDiagram`): participants and actors (with aliases) become boxes and ellipses along the top with grey lifelines, messages arrows down the page in order (the board has no dashed lines, so replies are grey; `x` and `)` ends draw as plain arrowheads; a message to oneself is an elbow out and down), notes sticky notes, and `loop`/`alt`/`opt`/`par`/`critical`/`break` blocks frames, one per section; `autonumber` numbers the labels, and activations are read but not drawn. A board with a box and a lifeline hanging from it exports as a sequence diagram, and import → export → import gives the same drawing. `rect`, `box`, `title` and other lines it can't read are skipped and listed. Class, state and other diagram types aren't read
- [x] AI prompt-to-board with your own key: **Draw with AI** (toolbar) sends the request and what's on the board to Claude from the browser, with the person's Anthropic key (kept only in their browser), and gets elements back as structured output in the public API's element form (`shared/src/api-elements.ts`). They go on the board as one undo step, through the editor like any change (so view-only people can't, and suggesters' become suggestions). No server-side key or allowance yet
- [x] Classroom mode: one shared board, each student in a frame they claim, enforced by the server element by element with a rule both sides share (`shared/src/zones.ts`); "Make copies" of a worksheet frame for a class; works with private mode. See `docs/classroom-mode.md`. *Parked (2026-10-18):* per-student copies of a board with a teacher's grid view (option A), and rostering; SSO is parked with the enterprise features
- [x] Shape recognition on pen strokes: hold the pen still at the end of a stroke (0.6 s) and a rough rectangle, ellipse, triangle, diamond, line or arrow becomes that shape (`recognize.ts`: a line by how far it strays from its two ends; an arrow by a straight shaft and a short head flicked back from its tip, one barb or a V; a closed stroke by its average distance from an ellipse or from the outline of a rectangle, triangle or diamond in its box). Only on the hold, so there are no false positives on ordinary strokes. Triangles and diamonds are shape kinds of their own (filled, turned, connected to, exported), and a diamond is what a Mermaid decision becomes; a square drawn on its corner is a diamond, since the two can't be told apart. A triangle or diamond must fit clearly better than any other shape, so a pentagon isn't taken for a diamond. *Still open:* a triangle pointing sideways or with a right angle, an arrowhead drawn as a second stroke, and toolbar tools for triangles and diamonds
- [x] Timer: one per board, kept with the board's open session and saved with the board (so it keeps counting when everyone has left). The server sends the time left rather than an end time, so a browser with a wrong clock still counts down right. Anyone who can edit starts, pauses, resumes and stops it; everyone, link visitors too, sees it and hears a chime at the end
- [x] Dot voting: an editor starts a round (1 to 10 votes each); everyone on the board but an embed votes on notes, shapes, text, pictures or frames, one vote each at most. The server sends each person only their own votes (and how many people voted) until the round ends, then everyone the counts, so this is the first per-person filtering of a broadcast. Kept with the board's open session and saved with the board
- [x] Private mode: a member turns it on; everyone else who can draw becomes a suggester for the while (their screens join again as such), and the server sends each suggestion only to its author until a member reveals them all, after which they are ordinary suggestions to accept or reject. Built on suggest mode rather than hiding board elements per person, so nothing private reaches exports, the API, versions or the replay. Saved with the board
- [x] Accessibility: keyboard-only drawing (a tool key, then Enter, puts a shape, line, frame, text or note in a clear spot in the middle of the view; arrow keys move it, Ctrl/⌘ + arrow keys resize it) and an outline of the board (the button at the bottom left, or Tab to it): frames hold what is inside them, each level reads top to bottom, left to right, lines and arrows say what they join, and picking an entry selects it and brings it into view. Connecting from the keyboard: with a shape selected, K offers the other shapes nearest first, outlined and read out, Tab or the arrow keys go through them, and Enter draws an attached arrow, the same one a drag draws (one undo step, inside a student's frame in classroom mode). *Still open:* pen drawing without a pointer
- [x] Large-board performance (L). *Measured* on a board at the 5,000-element limit (100 frames of strokes, shapes, arrows, notes and text) in a production build: off-screen elements were already skipped, hit-testing takes about 1.5 ms per pointer move, and a pen stroke draws at full frame rate, so a spatial index isn't needed yet. The cost that grows with the board is drawing it zoomed out with everything on screen. *Done:* text too small to read (under 3 screen pixels) is left out, or drawn as a faint bar, and small notes lose their shadow, which cut a zoomed-out pan step by about 12% at the median and 18% at p90, and the first frames' CPU by about 40%. Caching rough.js drawings as `Path2D` was tried and measured at about 10%, within the noise, so it was left out. *Then:* zoomed out to 30% or less, the board is kept as 512-pixel tiles, pictures of a square of it each, copied to the screen while it is panned and drawn again only where an element, the zoom, the colors or the pictures change, which took a pan step at 10% from about 175 ms to about 21 ms (9 ms more than the two frame waits every figure includes). The first frame at a zoom is still drawn outright, so zooming costs what it did, and a text being edited, suggestions, a crop and a screen too big for 100 tiles (about 100 MB) are drawn outright too. Shapes under 40 screen pixels are drawn as plain paths, which made the frames that are still drawn outright (a zoom, the first frame) about 10% quicker. *Still open:* a pan step at 10% on a 2x display is still about 65 ms, because copying that many pixels is what is left, and nothing here was measured on a machine with a GPU

### Parked (decided not to do, for now)

- Enterprise features: SSO, data residency, advanced admin.
- End-to-end-encrypted boards: conflicts with per-user roles, invites and server-side features.
- A 5,000-template library.
- An append-only operation log (2026-10-18): see Durability in section 8.
- Classroom option A, per-student copies of a board with a teacher's grid view, and rostering (2026-10-18). Option B, frames on one shared board, is built.

### Small follow-ups (noted, not planned)

Each shipped item says what it left out; these are the ones worth picking up if someone asks for them.

- Shape recognition: triangles pointing sideways or with a right angle, an arrowhead drawn as a second stroke, and toolbar tools for triangles and diamonds (they come from recognition, Mermaid, the API and Draw with AI).
- Accessibility: pen drawing without a pointer (Enter starts a stroke in the middle of the view, arrow keys add points).
- Large boards: a pan step at 10% on a 2x display is still about 65 ms; nothing has been timed on a machine with a GPU.
- Logins: a device whose connection was closed by a password change only finds out at its next request. Personal API tokens survive a password reset, by decision (2026-10-18); they're ended in Settings.
- Edit links: a limit per network address (a classroom shares one) and catching spam that adds rather than removes (the board's size limits bound it).

---

## 11. Open decisions

1. **Which headline differentiator first?** (section 9: A suggest-mode links, B replay, C classroom, D math, E API and MCP). Suggested: A, then B.
2. **Where do image files live?** *Decided 2026-10-07: MongoDB GridFS for now; R2 and Cloudinary are written up in `docs/image-storage.md` for later.* The Atlas free tier is 512 MB shared with all board data, so revisit when the database passes about 300 MB. Access control can start with long random file URLs that only people who can open the board will see; the trade-off is that a copied URL keeps working after a board becomes restricted. Signed short-lived URLs are the stricter alternative.
3. **Merge and deploy:** *Done 2026-10-07: account features, resize and rotate, and images are on `main`, and the OAuth keys are set on the server.* Real Google and GitHub sign-ins worked on 2026-10-08.
4. **Per-person versus owner trash:** keep "owner trash hides the board for everyone" (with notifications), or switch to Overleaf and Canva's per-person trash?
5. **Browser end-to-end tests:** *Decided 2026-10-08: not in CI for now.* CI keeps to the server and client tests; UI flows are checked by hand in a browser when they change.
6. **Free-tier promise:** commit to unlimited boards for free? Check hosting and storage costs first.
7. **Email verification:** *Decided 2026-10-08: the lighter version, through Brevo* (no domain needed to start; Resend would need one). Accounts work before verifying; invites by email need a verified address. Password reset came with it. Both stay off until the Brevo settings are added (waiting on a dedicated sender address).
8. **Version history limits:** *Decided 2026-10-07: a 30 MB budget per board, with the rules in the decision log.* Revisit the numbers (`VERSION_LIMITS` in `server/src/services/versions.ts`) once real boards show how big histories get.

---

## 12. Evidence quality and caveats

- **User-complaint evidence is thin on Reddit and Hacker News.** Searches surfaced almost no actual threads, so Part 6 leans on vendor community "ideas" boards, review aggregators and education blogs. No quotes are used.
- **Pages that blocked or failed to load:** Canva help, Lucid pricing, parts of Miro and Mural help, Apple Freeform help bodies, FigJam help, tldraw's pricing page. Those entries rest on secondary sources or search snippets.
- **Several figures are single-source** (for example the Canva AI credit pools, Lucid prices, Milanote pricing). Treat them as indicative.
- **Competitor-authored comparisons** (Miro, Balsamiq, Collaboard, Mockflow and similar) were used as pointers only.
- **Unverified in any product:** handwriting-to-text and handwriting-to-math; whether Miro's MCP server is free or paid; whether Miro and FigJam presentation, timer and voting are free.
- **Dates conflict** on Microsoft Whiteboard's retirement across sources; use Microsoft's own pages.

---

## 13. Sources

Grouped by topic. Fetched during the 2026-10-06 research; pages may have changed since.

**Platforms and pricing**
- Miro pricing: https://miro.com/pricing/ and what's new (May 2026): https://miro.com/blog/whats-new-may-2026/
- Miro link access: https://help.miro.com/hc/articles/360017730813; password expiry limits: https://community.miro.com/ideas/public-link-password-expiration-minimum-time-limit-17856
- Miro MCP launch: https://miro.com/newsroom/miro-launches-mcp-server-to-connect-visual-collaboration-with-ai-coding/
- Figma pricing: https://www.figma.com/pricing/; FigJam open sessions: https://help.figma.com/hc/en-us/articles/4410786053911
- Mural pricing: https://www.mural.co/pricing
- Microsoft Whiteboard retirement: https://support.microsoft.com/whiteboard/retirement-standalone-microsoft-whiteboard-apps and https://www.windowscentral.com/software-apps/microsoft-whiteboard-is-not-shutting-down-but-you-still-may-lose-access-next-month
- Jamboard shutdown: https://support.google.com/jamboard/answer/14084927
- Apple Freeform sharing: https://support.apple.com/guide/freeform/frfma5307056b

**Lightweight tools**
- Excalidraw+ pricing and roadmap: https://plus.excalidraw.com/pricing, https://plus.excalidraw.com/roadmap
- Excalidraw end-to-end encryption: https://plus.excalidraw.com/blog/end-to-end-encryption
- Excalidraw collaboration design: https://plus.excalidraw.com/blog/building-excalidraw-p2p-collaboration-feature
- Excalidraw releases (multiplayer undo, Mermaid security fix): https://github.com/excalidraw/excalidraw/releases
- tldraw license: https://tldraw.dev/community/license; sync docs: https://tldraw.dev/docs/sync; features: https://tldraw.dev/features
- draw.io real-time collaboration: https://www.drawio.com/blog/real-time-collaboration-diagrams
- Whimsical pricing: https://whimsical.com/pricing; Eraser pricing: https://www.eraser.io/pricing; AFFiNE pricing: https://affine.pro/pricing
- JSON Canvas: https://obsidian.md/blog/json-canvas/; Nextcloud Whiteboard: https://github.com/nextcloud/whiteboard

**Dashboard and sharing**
- Google Drive "Shared with me": https://support.google.com/drive/answer/2375057; trash and removal: https://support.google.com/drive/answer/2375102; link roles: https://support.google.com/drive/answer/2494822
- Figma file browser: https://figma-signup.helpjuice.com/using-the-file-browser/guide-to-the-file-browser; duplicate to drafts: https://help.figma.com/hc/en-us/articles/360047512294
- Overleaf archive, trash and leave: https://docs.overleaf.com/managing-projects-and-files/archiving-deleting-and-leaving-projects; tags: https://docs.overleaf.com/managing-projects-and-files/organizing-projects-with-tags.md; sharing: https://docs.overleaf.com/collaborating/sharing-a-project.md
- Miro restore and trash: https://help.miro.com/hc/articles/360017572614
- Notion sharing: https://www.notion.com/help/sharing-and-permissions; trash: https://www.notion.com/help/duplicate-delete-and-restore-content

**Feature gaps and user pain points**
- Miro requests: math expressions https://community.miro.com/ideas/math-expressions-96; timelapse https://community.miro.com/ideas/time-lapse-recording-of-activity-on-board-2065; frame permissions https://community.miro.com/ideas/different-permissions-for-different-frames-8322; contributor role https://community.miro.com/ideas/new-role-contributor-can-only-edit-their-content-10814; classroom vandalism thread https://community.miro.com/ask-the-community-45/classroom-management-unruly-students-vandalising-each-others-work-what-to-do-3243
- Miro Live Embed (view-only): https://developers.miro.com/docs/miro-live-embed-view-only-mode
- FigJam "limit students to one section": https://forum.figma.com/ask-the-community-7/limit-students-to-one-section-25896
- LearnBoard: https://alternativeto.net/software/learnboard/about
- interviewing.io replayable whiteboard: https://interviewing.io/blog/building-interviewing-ios-collaborative-replayable-whiteboard
- Whiteboard.fi limits: https://support.whiteboard.fi/is-there-a-limit-on-how-many-students-can-join
- FigJam screen-reader support: https://www.figma.com/blog/announcing-figjam-screen-reader-support/
