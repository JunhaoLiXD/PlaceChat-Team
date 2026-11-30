# PlaceChat frontend

Next.js (App Router) + React + TypeScript + Tailwind CSS. See the root [README](../README.md) for the whole project.

## Run locally

```bash
cp .env.example .env.local   # then fill in the values (ask Junhao)
npm install
npm run dev                  # http://localhost:3000
```

## Checks (the same ones CI runs)

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run format:check         # npm run format to fix
```

## Browser sessions

Client code can call `ensureSession()` from `src/lib/session.ts` to reuse the stored Supabase session or create an anonymous identity without requesting personal information. Calls in the same tab share in-flight work; browsers supporting Web Locks also serialize first sign-ins across tabs. The shared browser client persists sessions and automatically refreshes tokens.

Call `getAccessToken()` immediately before each authenticated API request rather than keeping an access token in component state; `apiFetch(path, { auth: true })` in `src/lib/placechat-api.ts` does this for you. Public room-list requests do not need a token. These helpers require the frontend Supabase URL and publishable key from `.env.local`; never use a backend secret key.

## Administrator console

Provisioned administrators sign in with email and password at `/admin/login`. The login form uses Supabase Auth, then verifies administrator access through the protected API before opening `/admin/rooms`. The room page lists active and archived rooms and supports creating, editing, and archiving active rooms. Browser-side checks are only user guidance; every admin API operation independently verifies the Bearer token and the database allow-list.

On `/admin/reports`, **Block sender** opens a duration selector with **15 minutes**,
**1 hour**, and **24 hours**. Confirming uses the protected API and displays the
effective expiration in Eastern Time. Blocking applies across all rooms and leaves
the report available for separate removal or dismissal. Controls stay disabled while
the request is pending; failures are shown with retry available.

### Composer block expiry (PBI-43)

A 403 `BLOCKED` response with a valid future `error.until` shows the server's
message and the end time in the browser's local time zone. The draft stays editable
and is preserved; Send, Enter, and direct form submission cannot post until the
deadline. The notice clears and sending becomes available automatically at expiry,
subject to the existing room-join and message-validation rules. Nothing is sent
automatically. Missing, invalid, or expired deadlines show the server message and
allow retrying.

The room visit owns the deadline timer and visibility listener. Returning to a
visible tab or a kept-alive room checks the current clock, so background timer
throttling cannot leave sending disabled. Leave, room changes, and cleanup stop
the old timer/listener; old send responses cannot change a later visit. A known
block remains in effect when returning to the same room before its deadline.

Opening `/rooms/[roomId]` loads that room and rejoins with the persisted session, displaying the nickname returned by the backend. Refreshing, closing/reopening a tab in the same browser profile, disconnecting, and React cleanup never sign out, clear stored authentication, or send Leave. The backend retains a nickname through exactly 60 seconds after the last successful join/heartbeat while `left_at` is null; after that, it assigns a different name. A different browser profile/private session has its own identity.

Each room visit enables Send and starts one 15-second heartbeat only after its own join succeeds, even when a kept-alive Activity preserves an old nickname and draft. Direct submissions are also guarded. A failed join shows its error and keeps sending/heartbeats disabled. Cleanup stops the timer and unsubscribes from Realtime; cancelled joins/history and late channel events are ignored. Count-only updates do not rejoin.

Leave and the All rooms/Back link stop local activity and navigate immediately, even while a join is stalled. Explicit membership cleanup continues with errors handled. Joins and explicit Leaves are ordered per room within the tab, across component/Activity remounts, so an old Leave finishes before a newer join can establish membership. A return to the same room waits for earlier membership requests to settle; Send stays disabled while waiting, and Leave/Back remains usable. Failed cleanup does not block later joins. React cleanup itself never sends Leave, and returning never clears Supabase authentication.

### Archived rooms

When an administrator archives a room, the people inside see "This room was closed" and return to the list after 4 seconds. A missed event is noticed on the next heartbeat or send (404 `ROOM_NOT_FOUND`). An open room list refreshes on `room.changed`.

### Nearby rooms

**Show rooms near me** asks for location once per visit. `src/lib/nearby.ts` computes distances and the "Near you" group (500 m), and `src/lib/use-nearby-location.ts` handles permission, one GPS fix, and the fallbacks. The position stays in component memory and is never sent to the server.

## Live messages

`useRoomChannel(roomId, onMessage, onMessageRemoved?, onStatus?, onParticipantCount?, onArchived?)` in `src/lib/use-room-channel.ts` joins the room's private Realtime channel and returns its status. The third callback reports removed messages, the fourth reports status synchronously so recovery freezes its cursor before batched live arrivals, the fifth reports participant counts, and the sixth reports that the room was archived. `useConnectionBanner(status, roomId)` turns that status into the "Connection lost" / "Reconnected" banner. With `NEXT_PUBLIC_USE_MOCKS=true` the chat room uses sample data and does not connect.

### Reconnect recovery (PBI-35)

Supabase owns automatic channel reconnection. After a previously subscribed room loses its connection and resubscribes, the chat fetches `getRoomMessages(roomId, lastId)`. The room visit freezes that cursor synchronously before the gap; live events and delayed send responses cannot move it until history succeeds. With no verified cursor, it requests recent history instead. Initial/duplicate subscription statuses and participant-count updates do not start catch-up or rejoin.

History, live events and send responses use `mergeMessages` for unique IDs, chronological order and preserved ownership. `message.removed` immediately hides a message and records its ID for the visit, preventing delayed history, send responses or live echoes from restoring it. A removed cursor still resolves on the server and does not move the frozen pre-gap cursor. Recovery makes one request plus at most two retries (after 1 and 3 seconds), retains the original cursor after failures or another drop, and offers **Retry messages** if necessary. Requests are serialized within a visit. Each response follows the server's visibility, 7-day retention and newest-20 contract; the frontend does not paginate into older history. Late results from Leave, another room or effect cleanup are ignored.

One 15-second heartbeat per successful join continues with the persisted Supabase session and backend-returned nickname, retrying missed HTTP heartbeats on the next tick. Reconnection does not join again or allocate a name. The 60-second hold remains measured by the server from `last_seen_at`. Explicit Leave/All rooms stops recovery and the heartbeat and navigates immediately. Join/Leave requests are ordered per room across visits/remounts: cleanup follows even a pending Join, later Joins wait until it settles, and failures release the queue. Other rooms remain independent. Refresh, unmount, StrictMode and Activity cleanup only stop local work and unsubscribe, without Leave or sign-out.

Scrolled-up readers retain their position when catch-up inserts earlier messages, including `is_mine` history sent from another tab. Ownership alone never triggers sending-related scrolling. Only submissions acknowledged in the current visit scroll a reader to the bottom, including when the live echo precedes its POST response. Ownership rendering survives Activity returns independently of the current visit's submission IDs.

## Live checks

Automated tests replace Auth and Realtime with fakes, so these behaviors were also checked by hand or with a browser and scripted users against real Supabase projects:

| Behavior                                                                                                                                              | Where and when             | Result |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ------ |
| Refresh keeps the nickname                                                                                                                            | Staging, Nov 26, 28 and 30 | Pass   |
| Tab closed and reopened after about 25 s: same nickname; after about 100 s: a new one                                                                 | Staging, Nov 30            | Pass   |
| Leave, then rejoin: a new nickname; Leave works twice in a row                                                                                        | Staging, Nov 26            | Pass   |
| About 20 s offline: banner, then "Reconnected"; missed messages appear once, in order                                                                 | Staging, Nov 26 and 28     | Pass   |
| A reader scrolled to the top stays there and gets a new-message button                                                                                | Staging, Nov 30            | Pass   |
| A blocked sender is refused in two rooms, after a refresh and in a new tab; another user can send; the kept draft sends after expiry without a reload | Staging, Nov 28 and 30     | Pass   |
| Nearby rooms: allowed, denied, approximate location, reload                                                                                           | Phone and desktop, Nov 30  | Pass   |
| Room list, join, send and receive, limits, report, history, leave, admin sign-in, live removal                                                        | Production, Nov 30         | Pass   |

Not checked live, covered by automated tests only: a stalled or failed join or Leave, a hidden tab at block expiry, the exact 60-second boundary, and an archive event missed while offline.

Known small issues: a second tab of the same person shows live messages sent from the first tab under the nickname instead of "You" until it reloads, and an old "sending too fast" warning can stay after Leave and rejoin.

## API types

`src/lib/api-types.ts` is generated from the backend's OpenAPI schema, so the frontend uses the exact request and response shapes FastAPI defines ([PlaceChat Technical Design §7.1](../docs/technical-design.md#71-rest-endpoints-prefix-apiv1)). Never edit it by hand. Whoever changes a backend route or Pydantic model regenerates it in the same pull request; otherwise the `api-types` CI check fails:

```bash
cd backend && python scripts/export_openapi.py ../frontend/openapi.json   # backend venv active
cd ../frontend && npm run api-types
```

Commit the updated `src/lib/api-types.ts`. `openapi.json` itself is not committed.

This Next.js version has breaking changes from older releases. Read [AGENTS.md](AGENTS.md) and the docs in `node_modules/next/dist/docs/` before relying on older examples.
