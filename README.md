# Projects — a Jira-style board app

A small, polished project board with a Liquid Glass interface (frosted translucent panels, backdrop blur, rounded corners). Multiple projects, Kanban boards with drag-and-drop, ticket details with comments, assignees, labels, priorities, and live search/filters. No build step — plain HTML, CSS, and JavaScript.

## Files

| File | What it is |
|---|---|
| `index.html` | Page structure: sidebar, topbar, board, ticket drawer, new-project modal |
| `styles.css` | The Liquid Glass design system (light + dark) |
| `app.js` | App logic, drag-and-drop, and the data layer |
| `README.md` | This file |

## Run it locally

Any static file server works:

```bash
cd projects-app
python3 -m http.server 8000
# open http://localhost:8000
```

Opening `index.html` directly from disk also works in most browsers.

## How your data is stored

Everything is saved in the browser's **localStorage** (key `projects-app-v1`) through a small data layer (`Store` in `app.js`). First visit seeds two sample projects — *IVR Platform* and *Home Projects* — with realistic tickets so the board is alive immediately. Clearing the browser's site data resets back to the seed.

Because the data lives in one browser, **boards are not shared between people yet** — that's the backend phase below.

## Hosting on GitHub Pages with projects.ivr.dev

1. Push this folder to a GitHub repo (e.g. `projects-app`).
2. In the repo: **Settings → Pages → Build and deployment → Deploy from a branch**, pick the branch (usually `main`) and root folder.
3. Add a file named `CNAME` containing exactly:
   ```
   projects.ivr.dev
   ```
   (or set the custom domain in the same Pages settings screen, which creates it for you).
4. At your DNS provider for `ivr.dev`, add a **CNAME record**: host `projects`, value `<your-github-username>.github.io`.
5. Back in Pages settings, wait for the DNS check, then enable **Enforce HTTPS**.

Result: the app is served at `https://projects.ivr.dev`, and every push to the repo updates it within a minute or two. Commits should be made under David's own GitHub account and username, in plain descriptive language, with no AI self-reference.

## Backend phase (multi-user / team sharing)

GitHub Pages only serves static files, so shared boards need a small backend hosted elsewhere (Render or Railway free tiers both work):

- **API** implementing the contract stubbed in `app.js`:
  - `GET /api/state` — full board state
  - `POST /api/projects`, `POST /api/projects/:id/tickets`
  - `PATCH /api/tickets/:id` — update/move a ticket
  - `DELETE /api/tickets/:id`
  - `POST /api/tickets/:id/comments`
- **Database** — Postgres (hosted free on Render/Railway/Neon) with tables for users, workspaces, projects, tickets, comments.
- **Auth** — team logins (email/password or GitHub OAuth) with a bearer token the frontend sends on each request.
- **Frontend switch** — in `app.js`, set `USE_API = true` and `API_BASE` to the backend URL. The UI code doesn't change; only the `Store` methods get implemented against the API.
- **Nice-to-have after that:** real-time updates (WebSockets) so a ticket moved by one teammate appears on everyone else's board instantly, and per-workspace permissions.

## Features checklist

- [x] Multiple projects (create from the sidebar)
- [x] Kanban board: Backlog / To Do / In Progress / In Review / Done
- [x] Drag-and-drop tickets between columns (plus a status field in the drawer)
- [x] Ticket detail drawer: title, status, priority, assignee, type, labels, description
- [x] Comments with author picker and timestamps
- [x] Search across title, key, description, and labels
- [x] Filters: assignee, priority, label
- [x] Light/dark theme toggle (persisted)
- [ ] Team accounts & shared sync (backend phase, above)
