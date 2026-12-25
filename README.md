# NOVATRIX DIGITAL

Responsive NOVATRIX DIGITAL agency website, deployed through Vercel from the `main` branch.

## Current website features

- Black textured background, white content cards, gold accents, responsive layout and theme toggle.
- Website packages: Bronze (KSh 2,000), Silver (KSh 5,000), Gold (KSh 12,000), Platinum (KSh 20,000).
- Website package orders include 3 months of Starter hosting at no upfront charge, counted from the actual launch date.
- Standalone hosting choices with monthly and yearly displayed rates.
- Optional logo design and other add-ons.
- Shopping cart with quantity editing, item removal and automatic total calculation.
- Domain registration quote requests; domains are not registered automatically.
- Supabase Auth integration and customer order submission to `public.orders`.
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

**Important billing limitation:** recurring automatic charges are not connected. The site must not claim that a card or mobile wallet will be charged automatically. Send customers the renewal price and due date and collect renewal payment manually until an approved recurring-payment provider, backend billing flow and customer consent are implemented.

Hosting capacity, storage, bandwidth, backups, SSL and uptime depend on the actual hosting provider and must be confirmed before taking hosting orders. The frontend currently records the hosting choice but does not provision hosting automatically.

## Required Supabase setup

The frontend uses the Supabase project URL and publishable key in `index.html`. A publishable key is designed for browser use; never put a Supabase secret/service-role key in frontend code or GitHub.

Run these SQL files in Supabase SQL Editor in this order:

1. `supabase/migrations/20261225_order_tracking.sql`
2. `supabase/migrations/20261225_complete_order_workflow.sql`
3. `supabase/migrations/20261225_hosting_renewal_automation.sql`

The first migration creates the orders table and customer access policies. The second adds workflow statuses, order history, notifications, notification read RPC, admin policies and hosting launch/renewal date columns. In the admin order panel, record the actual website launch date; the dashboard calculates the three-month free-hosting end/renewal due date and displays it to the customer. If the table was already created manually, the migrations use `IF NOT EXISTS` for the table/columns where appropriate.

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

Set these under Vercel → Project → Settings → Environment Variables:

- `OPENAI_API_KEY` — required for NOVATRIX AI replies.

Do not paste the key into GitHub, the browser, or a public chat. API usage may incur charges. Redeploy after adding or changing environment variables.

## Payment, domain and hosting limitations

- M-Pesa STK Push and trusted Daraja callback verification are not implemented. Orders are saved with `payment_pending`; the website must never mark an order paid until a trusted server verifies the payment.
- Automatic recurring hosting billing is not implemented. Renewal amount and due status can be calculated by the database; automatic invoice delivery needs a configured email/SMS provider. No automatic M-Pesa/card deduction is enabled.
- Hosting activation/provisioning is not connected.
- Domain availability, final registration/renewal price, purchase and registration must be manually confirmed. A quote request does not reserve or register a domain.
- Namecheap API access was not approved for the current account, so do not rely on live registrar API quotes. Use manual checks and confirm the final price with the customer before payment.
- Refund terms are displayed on the website; they have not been legally reviewed for every country in which the agency may serve customers.

## Deployment

The project is connected to Vercel. Pushes to `main` should trigger deployments automatically. Confirm the latest Vercel deployment is **Ready** before sharing the live site.

## Security

Never commit passwords, private API keys, Namecheap credentials, Supabase secret/service-role keys, Daraja credentials or payment secrets. Rotate any secret that has previously been exposed.
