# PlaceChat-Team

PlaceChat is an anonymous, campus location-based chat website for college students. When students open the website, they automatically receive a random anonymous identity and can join chat rooms tied to real campus locations, such as libraries, student unions, and academic buildings, to talk in real time with people nearby without registering. Rooms near the student are recommended first, and any room can be joined. Administrators manage rooms, review reports, remove inappropriate messages, and temporarily block disruptive users, so the community stays safe while students remain anonymous.

Optional accounts, friends, direct messages, and campus announcements from student organizations are planned extensions and are not part of the current sprints.

## Status

Both sprints are done, and the final release is live at **https://placechat-ruby.vercel.app** (November 30, 2026). The backend sleeps when nobody uses it, so the first visit can take about a minute to load.

Students can:

- Browse the campus rooms, with live counts of how many people are in each
- See nearby rooms first; their location is used only in the browser and is never sent to the server
- Join any room without an account and get a random nickname for that room, which is kept after a refresh or a short disconnect
- Read recent messages, then chat in real time; after a lost connection, missed messages are loaded again
- Report a message, and leave a room at any time

Messages are shown as plain text, blocked words are replaced with asterisks, and each sender is limited to 5 messages in 10 seconds.

Administrators sign in at `/admin/login` to:

- Create, edit, and archive rooms; people inside an archived room are told it was closed and return to the list
- Review reports: remove the message, dismiss the report, or block its sender for 15 minutes, 1 hour, or 24 hours
- Update the blocked-word list without a redeploy

The rules behind each feature are in [Technical Design §2](docs/technical-design.md#21-what-we-build).

### Known limits

- The free backends sleep after 15 minutes without traffic, and waking takes about 35 to 60 seconds.
- If 50 people join the same room at the same moment, joining takes about 3 seconds (up to 5). In the same staging test, 95% of messages arrived within 200 ms.
- After a long disconnect, only the 20 most recent missed messages are loaded.
- If one person opens the same room in two tabs, live messages sent from one tab show under the nickname in the other until it reloads.

## Team

CEN3031 Group 4 (10700)

| Member | Main areas |
|---|---|
| Junhao Li (Product Manager) | Project setup, CI, deployment and releases, the message pipeline and Realtime, admin room API, blocked-word admin, nearby rooms, integration testing |
| Chuks Ofojuah | Frontend pages: room list, chat room, admin pages, live counts, reporting UI |
| Zhijie Yuan | Rooms, anonymous sessions, presence, admin authentication, reconnect recovery, temporary blocks |
| Yufei Xiao | Nicknames, message rules and history, rate limit, reports, word filter |

## Tech stack

| Part | Technology | Hosting |
|---|---|---|
| Frontend | Next.js (App Router), React, TypeScript, Tailwind CSS | Vercel |
| Backend | FastAPI, Python 3.13 | Render |
| Data | Supabase PostgreSQL, Auth, Realtime | Supabase |

## Repository layout

| Path | Contents |
|---|---|
| [`frontend/`](frontend/) | Next.js app |
| [`backend/`](backend/) | FastAPI app |
| [`supabase/migrations/`](supabase/) | Database schema and policies |
| [`.github/workflows/`](.github/workflows/) | CI and the database migration workflow |
| [`tools/loadtest/`](tools/loadtest/) | Load test script |
| [`docs/`](docs/) | [PlaceChat Technical Design](docs/technical-design.md): the architecture, API contract, and decisions every PR follows |

## Environments

| Environment | Frontend | Backend | Database | Deployed from |
|---|---|---|---|---|
| Staging | https://placechat-staging.vercel.app | https://placechat-api-staging.onrender.com ([health](https://placechat-api-staging.onrender.com/health), [API docs](https://placechat-api-staging.onrender.com/docs)) | Supabase `placechat-staging` | `main`, automatically on every merge |
| Production | https://placechat-ruby.vercel.app | https://placechat-api.onrender.com ([health](https://placechat-api.onrender.com/health), [API docs](https://placechat-api.onrender.com/docs)) | Supabase `placechat-prod` | `release`, through a pull request from `main` |

- Merging into `main` updates staging: Vercel rebuilds the frontend, Render rebuilds the backend when `backend/` changes, and the `migrate` workflow applies new files in `supabase/migrations/` to the staging database.
- Every pull request also gets a Vercel preview deployment, linked on the pull request. Previews use the staging backend.
- Before a demo or a test session, open the health link and wait for `{"status":"ok"}`, then open a room once so live messages are ready. Supabase pauses a free project after about a week without activity, so open both sites at least once a week.

### Release to production

1. If there are new migrations, turn off Auto-Deploy for `placechat-api` on Render, so the new code does not start before the database is ready.
2. Open a pull request from `main` into `release`. After approval, merge it without deleting `main`. Vercel deploys the frontend.
3. Run the `migrate` workflow by hand with target `production`: first with `dry_run`, then for real.
4. Deploy the latest `release` commit on Render, then turn Auto-Deploy back on.
5. Check the live site: the room list, join, send and receive, report, and admin sign-in.

## Run locally

You need Node.js 24, Python 3.13, and Git. Ask Junhao for the environment values.

Backend (http://localhost:8000):

```bash
cd backend
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -e ".[dev]"
cp .env.example .env
uvicorn app.main:app --reload
```

Frontend (http://localhost:3000):

```bash
cd frontend
cp .env.example .env.local
npm install
npm run dev
```

The frontend starts with sample data (`NEXT_PUBLIC_USE_MOCKS=true`). To use a real backend, set it to `false` and fill in the API URL and the Supabase URL and publishable key.

## Tests

CI runs linting, type checks, the automated tests, and the build on every pull request. To run them locally, start each block from the repository root.

Backend (virtual environment active):

```bash
cd backend
ruff check .
ruff format --check .
pytest
```

Frontend:

```bash
cd frontend
npm run lint
npm run typecheck
npm test
npm run build
```

Each app's README has the details: [frontend](frontend/README.md) (with the [live checks](frontend/README.md#live-checks)), [backend](backend/README.md), and the [load test results](tools/loadtest/README.md#results).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md). Work is tracked on the PlaceChat Team Board.
