# Coding plan

Screen designs are in [../design/screens.html](../design/screens.html). Screen numbers below refer to it.

## 1. Architecture

```
iPhone (installed PWA)
   |  HTTPS: REST + SignalR          ^ Web Push (through Apple)
   v                                 |
ASP.NET Core (.NET 10) - also serves the built React app
   |
Neon Postgres
   ^
GitHub Actions schedule -> GET /api/health      (keeps it awake; a job inside the app sends what is due)
```

One service serves both the app and the API. That means one deployment, no CORS setup, and a same-site sign-in cookie that works reliably on iPhone.

## 2. Folder layout

```
HomeBase/
  server/
    HomeBase.Api/
      Features/        Auth, Households, Shopping, Reminders, Pantry, Push
      Data/            DbContext, entities, migrations
      Hubs/            HouseholdHub
    HomeBase.Tests/
  client/
    src/
      features/        auth, household, shopping, reminders, pantry
      components/      TabBar, ListItem, Button, Field
      api/             fetch wrapper, SignalR connection
      sw.ts            service worker
  design/
  docs/
  Dockerfile
  docker-compose.yml   local Postgres
  .github/workflows/ci.yml
```

## 3. Data model

| Entity | Fields | Stage |
|---|---|---|
| User | ASP.NET Identity fields, DisplayName | 1 |
| Household | Id, Name, InviteCode, TimeZone | 1 |
| Membership | UserId (unique), HouseholdId, Role (Owner or Member) | 1 |
| ShoppingItem | Id, HouseholdId, Name, Quantity, AddedById, CreatedAt, CheckedAt, CheckedById | 1 |
| ThailandItem | As ShoppingItem, plus Note. A table of its own, so the two lists cannot mix | 1 |
| PushSubscription | Id, UserId, Endpoint, P256dh, Auth | 2 |
| Reminder | Id, HouseholdId, Title, DueAt, Repeat, CreatedById, CompletedAt, NotifiedAt | 2 |
| ReminderAssignee | ReminderId, UserId (no rows means everyone) | 2 |
| PantryItem | Id, HouseholdId, Name, Level (Full, Low, Out) | 3 |

Rules:

- A user belongs to one household in this version.
- Times are stored in UTC and shown in the household's time zone (`Africa/Johannesburg`).
- The household is always taken from the signed-in user, never from the request.

## 4. API

| Method and path | Does | Stage |
|---|---|---|
| POST /api/auth/register, /login, /logout | Accounts | 1 |
| GET /api/me | Current user and household | 1 |
| POST /api/household | Create | 1 |
| POST /api/household/join | Join with a code (rate limited) | 1 |
| GET /api/household | Members and invite code | 1 |
| POST /api/household/code | New code (owner only) | 1 |
| GET, POST /api/shopping | List and add | 1 |
| PATCH, DELETE /api/shopping/{id} | Edit, tick, remove | 1 |
| POST /api/shopping/clear-trolley | Remove the named items that are still ticked | 1 |
| /api/thailand, the same calls as /api/shopping | What to bring back from Thailand, with a note. Clearing is POST /clear-bought. No suggestions or notifications | 1 |
| POST, DELETE /api/push/subscription | Turn notifications on and off | 2 |
| GET, POST /api/reminders, PATCH, DELETE /{id} | Reminders | 2 |
| GET /api/push/key | Public key needed to subscribe | 2 |
| GET, POST /api/pantry, PATCH, DELETE /{id} | Pantry | 3 |
| POST /api/pantry/{id}/to-shopping | Add to the shopping list | 3 |

## 5. Live updates

- Each signed-in connection joins a SignalR group for its household.
- After a change is saved, the server sends `shoppingChanged` to the group and each phone reloads the list.
- iPhones drop the connection when the app is in the background, so the app also reloads on reconnect and when it becomes visible again.

## 6. Notifications (stage 2)

- Web Push with VAPID keys, made by the app on first use and kept in the database.
- The app asks for permission only after a tap on "Turn on" (screen 6).
- Every push shows a visible notification, as iOS requires.
- The job runs inside the app and only reads the database when something is due, so Neon can sleep. It sends due reminders, and one summary of new shopping items once no item has been added for 5 minutes. The person who added them is not notified.
- Running the job twice must not send anything twice.
- A GitHub Actions schedule keeps the free service awake from 06:00 to 22:00. Its runs can be late. If that bothers the family, try another scheduler or a paid always-on service.

## 7. Security

- Sign-in cookie: HttpOnly, Secure, SameSite=Lax, long-lived with sliding renewal.
- Requests that change data require a custom header, which other sites cannot send without permission.
- Rate limits on sign-in and join.
- Secrets stay in environment variables, never in the repository.
- The repository holds no real family data.

## 8. Testing and CI

- Server: xUnit with `WebApplicationFactory` and a real Postgres container.
- Client: Vitest and React Testing Library.
- CI on every push: restore, build, test both sides, then build the Docker image.
- By hand on a real iPhone: install, sign in, live update, and later notifications.

## 9. Build order

Each step ends with something that runs, and one or more commits.

### Stage 1: shared shopping list
- [x] 1.1 Create the API, React app, local Postgres and a health check
- [x] 1.2 Add CI
- [ ] 1.3 Put the empty app on Render and add it to an iPhone home screen
- [x] 1.4 Register, sign in, sign out (screen 2)
- [x] 1.5 Create and join a household (screens 3 and 5)
- [x] 1.6 Shopping list API, with a test that one household cannot reach another's items
- [x] 1.7 Shopping list screen (screen 4)
- [x] 1.8 Live updates with SignalR
- [x] 1.9 Install instructions, app icon (screen 1); still to check on a real iPhone
- [x] 1.10 Thailand tab: a second list, sharing the shopping list's code (`ListScreen.tsx`, `ListEndpoints.cs`); still to check on a real iPhone
- [ ] 1.11 Family uses it for a week; note what annoys them

### Stage 2: reminders and notifications
- [x] 2.1 Service worker and push subscription
- [x] 2.2 Reminders API and screens (6 and 7)
- [x] 2.3 Background job and keep-awake schedule, including repeats
- [x] 2.4 Grouped shopping notifications (screen 8); notifications still to check on a real iPhone

### Stage 3: pantry
- [ ] 3.1 Pantry API and screen (9)
- [ ] 3.2 Move low items to the shopping list

## 10. Not planned yet

Offline editing, more than one household per person, chores, calendar and AI photo reading. The household's owner can reset a member's password with a one-time code, and the owner can save a backup code for themselves. An owner who forgets their password without one needs a manual fix by you.
