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

## Good to know

- The free service sleeps after about 15 minutes without use. The first visit after that can take up to a minute.
- There is no password reset yet, so write passwords down somewhere safe.
