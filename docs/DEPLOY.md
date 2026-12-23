# Put HomeBase online

You need a free Neon account and a free Render account. This takes HomeBase off your PC, so the family can use it at any time.

## 1. Database (Neon)

1. Create a project called `homebase`. Pick the Frankfurt region, the closest one to South Africa that Render also has.
2. Choose **Connect**, turn **Connection pooling** off, and copy the connection string (it starts with `postgresql://`).

Treat that string as a password. Never commit it.

## 2. App (Render)

1. **New > Web Service**, then connect the `HomeBase` GitHub repository.
2. Set:
   - Language: **Docker**
   - Region: **Frankfurt**
   - Instance type: **Free**
   - Health check path: `/api/health`
3. Add environment variables:

   | Name | Value |
   |---|---|
   | `ConnectionStrings__Default` | the Neon connection string |
   | `PORT` | `8080` |

4. Deploy. The app creates its own database tables when it starts.

## 3. On each iPhone

1. Open the Render address in **Safari**.
2. Tap **Share**, then **Add to Home Screen**.
3. Open HomeBase from its icon and create an account.
4. The first person creates the household. Everyone else joins with the code on the **Family** tab.

## 4. Reminders and notifications

1. On GitHub, open the repo's **Settings > Secrets and variables > Actions > Variables** and add `APP_URL` with your Render address, such as `https://your-app.onrender.com`.
2. On each iPhone (iOS 16.4 or later), open HomeBase **from its home screen icon**, go to **Reminders** and tap **Turn on**.

There are no keys to set up. The app makes its own notification keys the first time and keeps them in the database.

The `Keep awake` workflow is meant to visit the app every 10 minutes from 06:00 to 22:00, but in practice GitHub runs it only a few times a day. The app then sleeps: opening it still shows the saved lists at once, but they take up to half a minute to update, and reminders arrive late.

To keep it awake reliably, add a free job at [cron-job.org](https://cron-job.org) that visits `https://your-app.onrender.com/api/health` every 10 minutes from 06:00 to 22:00 (set the job's time zone to Africa/Johannesburg). A paid Render instance also removes the need.

GitHub switches scheduled workflows off after 60 days without any change to a public repository. Turn it back on from the **Actions** tab.

## Good to know

- The free service sleeps after about 15 minutes without use. The first visit after that can take up to a minute.
- If someone forgets their password, the household's owner opens **Family**, taps **Reset password** next to their name and gives them the code. They tap **Forgot password?** on the sign-in screen. The code works once, for 30 minutes.
- The owner should open **Family**, tap **Make a backup code** and save the code outside HomeBase. It is the only way to reset the owner's own password: they enter it under **Forgot password?**. It works once, so make a new one afterwards. Without a backup code, an owner's forgotten password cannot be reset in the app, even while they are still signed in.
