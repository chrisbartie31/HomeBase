# HomeBase

A home app for the whole family: a shared shopping list and pantry, reminders, and notifications. Everyone at home uses iPhones.

## Stack

| Part | Choice |
|---|---|
| App | React + TypeScript, installed to the home screen as a PWA |
| API | ASP.NET Core, with SignalR for live updates |
| Database | Neon Postgres |
| Hosting | Docker on Render |
| CI | GitHub Actions: build and test on every push |

- [Screen designs](design/screens.html)
- [Coding plan](docs/PLAN.md)
- [Putting it online](docs/DEPLOY.md)

## Why a PWA

It installs from one link, with no App Store and no Apple developer fee.

## iPhone limits to design around

- Notifications need iOS 16.4 or later.
- They only work once the app has been added to the home screen (Safari > Share > Add to Home Screen), so the app should show that step to new members.
- The app must ask for notification permission from a button tap, not on page load.
- Test on a real iPhone early. Push needs the app served over HTTPS.

## Hosting limit

Render's free web service sleeps when idle, so a timer inside the API can miss reminders. Stage 2 needs an outside scheduled job to wake it and send due reminders (which may arrive a few minutes late), or a paid always-on service.

## Stage 1: shared shopping list

Features:

- Sign up and sign in
- Create a household, or join one with an invite code
- Add, edit, tick off and remove shopping items, or clear the whole trolley at once
- Keep a separate list of things to bring back from Thailand, with notes, photos and who asked
- Changes appear live on every phone in the household
- Without a connection, see the lists, tick items and add new ones; the phone sends them when it is back online
- Installable on an iPhone home screen

Done when:

- Two family members on their own iPhones see each other's changes without refreshing
- A user cannot read or change another household's list, and a test proves it
- CI builds and runs the tests on every push
- The app is deployed and the family is using it

Not in stage 1: notifications, reminders, pantry, editing or removing items offline.

## Later stages

2. **Reminders and notifications:** one-off and repeating reminders for one person or everyone. Shopping list additions are grouped into one alert.
3. **Pantry:** track what is at home and move low items onto the list.
4. **Extras:** chores, a family calendar, or AI that reads dates from a photo.

## Run it locally

Needs the .NET 10 SDK, Node 24 or later and Docker Desktop.

```
docker compose up -d
dotnet run --project server/HomeBase.Api
```

In a second terminal:

```
cd client
npm install
npm run dev
```

Then open http://localhost:5173.

## Tests

```
dotnet test HomeBase.slnx
npm test --prefix client
```

The server tests start their own Postgres container, so Docker must be running.
