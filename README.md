# NOVATRIX DIGITAL

Responsive static website for a worldwide digital agency.

## Website sections
- Home, About, Services, project pricing, portfolio concepts and templates
- Project enquiry form (opens an email draft)
- Namecheap popular-domain price catalogue with a fixed USD $2 display margin
- Customer account interface preview: login, registration and forgot-password tabs
- Light/dark theme and responsive mobile layout

## Domain catalogue notes
The displayed prices are indicative first-year reference prices for selected popular TLDs, not a complete Namecheap catalogue or a live quote. Promotions, renewals, premium domains, taxes and availability may change. Verify the current Namecheap price and availability before accepting payment. The $2 is added to the displayed reference price.

## Important: backend still required
This repository currently contains a static frontend. Registration, login, password reset, customer/admin dashboards, database storage, live domain availability, Namecheap purchasing, payments and automated order handling are not connected yet. Do not collect customer passwords or claim these services are active until a secure backend is configured.

## Deploy with Vercel
1. Open https://vercel.com and sign in with GitHub.
2. Import `rajulmoviehub-bot/novatrix-digital`.
3. For this static HTML site, no build command is required.
4. Deploy and test the public URL.

## Security
Never commit admin passwords, API keys, Namecheap credentials, Supabase service-role keys or payment secrets to this public repository. Use Vercel environment variables and server-side functions for private credentials.
