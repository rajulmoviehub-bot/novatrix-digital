# NOVATRIX DIGITAL

Responsive NOVATRIX DIGITAL agency website, deployed through Vercel from the `main` branch.

## Current website features

- Dark charcoal cards, gold accents, responsive layout, typography improvements and light/dark theme toggle.
- Website packages: Bronze (KSh 2,000), Silver (KSh 5,000), Gold (KSh 12,000), Platinum (KSh 20,000).
- Website package orders include 3 months of Starter hosting at no upfront charge, counted from the actual launch date.
- Standalone hosting choices with monthly and yearly displayed rates.
- Optional logo design and other add-ons.
- Shopping cart with quantity editing, item removal and automatic total calculation.
- Domain registration quote requests; domains are not registered automatically.
- Supabase Auth integration and server-side order creation with catalogue-based price validation.
- M-Pesa STK Push backend with callback verification using Daraja STK Query before an order can become paid.
- Customer order tracking, notifications and an admin order-status panel (requires the SQL migration and trusted admin role).
- NOVATRIX AI chat endpoint at `/api/chat`.
- WhatsApp contact link: https://wa.me/zafaracadem?s=t
- Footer link to https://novatrix.com

## Website package and hosting prices

| Package | One-time development price |
|---|---:|
| Bronze | KSh 2,000 |
| Silver | KSh 5,000 |
| Gold | KSh 12,000 |
| Platinum | KSh 20,000 |

The first three months of Starter hosting are included at no charge from the actual website launch date. Published hosting renewal prices after the free period are Starter KSh 300/month or KSh 3,000/year; Business KSh 600/month or KSh 6,000/year; Pro KSh 1,200/month or KSh 12,000/year; Advanced KSh 2,500/month or KSh 25,000/year.

**Important billing limitation:** recurring automatic charges are not connected. The site must not claim that a card or mobile wallet will be charged automatically. Customers pay manually; the admin records the verified reference and the next due date.

Hosting capacity, storage, bandwidth, backups, SSL and uptime depend on the actual hosting provider and must be confirmed before taking hosting orders. The website records hosting choice, free-month entitlement and renewal schedule, but does not provision hosting automatically. A real hosting provider account/API and capacity limits must be selected and configured.

## Required Supabase setup

The frontend uses the Supabase project URL and publishable key in `index.html`. A publishable key is designed for browser use; never put a Supabase secret/service-role key in frontend code or GitHub.

For a single setup, open `supabase/NOVATRIX_COMPLETE_SETUP.sql`, copy the entire file into Supabase SQL Editor and run it once. It combines the orders table, customer/admin access policies, order status history, notifications, refund-policy acceptance and hosting renewal automation. The database calculates the correct renewal date for the 3-month free hosting included with website packages, and a paid billing period for standalone hosting. For daily renewal-status refresh, enable pg_cron in Supabase and run the schedule command shown at the bottom of `supabase/migrations/20261225_hosting_renewal_automation.sql`. The admin can record a verified manual hosting renewal reference; the next due date advances and the customer receives an in-site notification. Standalone hosting starts its renewal clock on the activation date; website-package hosting starts with the included 3-month Starter period. Email/SMS invoice delivery still needs a provider.

To grant the admin dashboard role to the intended admin account, run this in Supabase SQL Editor after confirming the account exists:

```sql
update auth.users
set raw_app_meta_data =
  coalesce(raw_app_meta_data, '{}'::jsonb)
  || '{"role":"admin"}'::jsonb
where email = 'rajul@gmail.com';
```

Then sign out and sign back in so the refreshed session contains the admin role. Only trusted `app_metadata` is used for admin access; do not use user-editable `user_metadata` for privileges.

## Required Vercel environment variables

Set these under Vercel → Project → Settings → Environment Variables. The secret key is sent only in the Supabase `apikey` header by the server code; do not send it as a browser bearer token.

- `OPENAI_API_KEY` — required for NOVATRIX AI replies.
- `SUPABASE_URL` — `https://xftlygsljcpuzypaxjdq.supabase.co`.
- `SUPABASE_PUBLISHABLE_KEY` — your Supabase browser-safe publishable key (or `SUPABASE_ANON_KEY`).
- `SUPABASE_SECRET_KEY` — server-only Supabase secret API key. Use it only in Vercel environment variables; never put it in browser code or GitHub. The old `SUPABASE_SERVICE_ROLE_KEY` name is accepted as a legacy fallback.
- `DARAJA_ENV` — set to `sandbox` while testing; use `production` only after Safaricom approves live credentials.
- `DARAJA_CONSUMER_KEY`, `DARAJA_CONSUMER_SECRET`, `DARAJA_SHORTCODE`, `DARAJA_PASSKEY` — Safaricom Daraja app credentials and shortcode.
- `DARAJA_CALLBACK_URL` — `https://novatrix-digital-seven.vercel.app/api/mpesa/callback` after the domain is live.
- `DARAJA_TRANSACTION_TYPE` — optional; defaults to `CustomerPayBillOnline`. Use the correct value for your Paybill or Till setup.

Do not paste the key into GitHub, the browser, or a public chat. API usage may incur charges. Redeploy after adding or changing environment variables.

## Payment, domain and hosting limitations

- M-Pesa STK Push and callback verification code is present in `api/mpesa/`. It is not live until all Daraja and Supabase server environment variables are configured in Vercel and the callback URL is registered with Safaricom. The callback checks the transaction through Daraja STK Query and verifies amount, phone and request IDs before setting `paid`. Order totals are calculated from the server-side catalogue; the browser cannot choose the amount charged.
- Automatic recurring hosting billing is not implemented. Renewal dates and amounts are calculated; pg_cron can create in-site due notifications. Email/SMS invoice delivery needs a configured provider. No automatic M-Pesa/card deduction is enabled.
- Hosting activation/provisioning is not connected.
- Domain availability, final registration/renewal price, purchase and registration must be manually confirmed. A quote request does not reserve or register a domain.
- Namecheap API access was not approved for the current account, so do not rely on live registrar API quotes. Use manual checks and confirm the final price with the customer before payment.
- Refund terms are displayed on the website; they have not been legally reviewed for every country in which the agency may serve customers.

## Deployment

The project is connected to Vercel. Pushes to `main` should trigger deployments automatically. Confirm the latest Vercel deployment is **Ready** before sharing the live site. After deploying, open `/api/health` to see which required environment variables are present. This is a configuration check only; it does not prove that credentials, migrations, payment callbacks or hosting provisioning are working.

## Security

Never commit passwords, private API keys, Namecheap credentials, Supabase secret/service-role keys, Daraja credentials or payment secrets. Rotate any secret that has previously been exposed.
