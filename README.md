# GoodFood

GoodFood is a community food-rescue app. Vercel serves the React frontend and Express API as separate services. Supabase provides authentication, PostgreSQL, and photo storage.

## Supabase setup

1. Create a Supabase project. Copy `foodshare/client/.env.example` to `foodshare/client/.env.local` and set `VITE_SUPABASE_URL` plus `VITE_SUPABASE_PUBLISHABLE_KEY`.
2. Copy `foodshare/server/.env.example` to `foodshare/server/.env` for local development and set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, and `SUPABASE_JWKS_URL`. Keep the secret key server-side only.
3. Install and authenticate the Supabase CLI, then from `foodshare/` run:

   ```text
   supabase login
   supabase link --project-ref YOUR_PROJECT_REF
   supabase db push
   ```

4. Enable email/password sign-in in Supabase Auth. For Google sign-in, enable the Google provider and configure the Supabase callback URL. Add the deployed Vercel URL to the Auth redirect allowlist.
5. After creating your account, promote the intended administrator in the Supabase SQL editor by setting that profile's role to `admin`. Do not expose admin provisioning through public signup.
6. To enable Razorpay donations, set `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` as server-only Vercel environment variables. `ALLOW_MOCK_PAYMENTS=true` is only for local testing.

The schema and storage policies are in `foodshare/supabase/migrations/`. SQLite data and existing local uploads are not copied automatically; export/import them separately if they need to be retained.

## Vercel multi-service deployment

The root `vercel.json` declares:

- `client`: public frontend, with the catch-all route `/(.*)`.
- `server`: Express API, public only through `/api/(.*)`.

The browser calls `/api` on the same origin; the top-level Vercel rewrite routes those requests to `server`. There is no service binding: `server` calls the external Supabase project using server-side environment variables, not another Vercel service.

Install and authenticate the Vercel CLI (`npm install --global vercel`, then `vercel link`) or connect the repository in Vercel. Deploy with `npm run deploy`; Vercel builds each declared service independently.

Set these Vercel environment variables:

- Frontend build service: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`.
- Express server service: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWKS_URL`.
- Optionally, server-only `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`.

For local development, run the server and client in separate terminals:

```text
npm run server:dev
npm run client:dev
```

Repository changes do not remove or modify previously deployed hosting resources.
