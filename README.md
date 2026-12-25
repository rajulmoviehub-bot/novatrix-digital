# NOVATRIX DIGITAL

Responsive static website for a worldwide digital agency.

## Website sections
- Home, services, website package prices, hosting plans, domain catalogue, portfolio concepts and customer account preview
- Optional add-ons with image previews and automatic order-total calculation
- Website order form with Kenyan phone-number validation and an M-Pesa payment-request placeholder
- Domain extension directory with payment together with website orders or separately
- Light/dark theme and responsive mobile layout
- Footer credit/link to https://novatrix.com

## Pricing notes
- Website development packages are displayed from KSh 2,000 to KSh 20,000 before optional extras.
- Hosting plans show monthly and yearly retail prices.
- The three-month introductory offer and later standard-price transition are not automated yet because the standard post-promotion prices and promotion start date have not been configured.
- Add-ons are optional and are included in the order total only when selected.

## Domain directory notes
The site lists popular generic and country-code domain extensions and accepts requests for other extensions. Customers can choose to pay for a domain together with a website order or separately, now or later. Availability and final registration/renewal pricing must be checked before requesting payment; domain registration is not automated.

## Important: backend still required
This repository currently contains a static frontend. The order form calculates totals in the browser and prepares an order/payment summary only. It does not send an M-Pesa STK Push, collect payment, create an order in a database, activate hosting, register domains, or verify payment.
Registration, login, password reset, customer/admin dashboards, database storage, live domain availability, Namecheap purchasing, payments and automated order handling are not connected yet. Do not collect customer passwords or claim these services are active until a secure backend is configured.

Before accepting customer payments, connect a secure server-side backend, Safaricom Daraja credentials, a public HTTPS callback endpoint, transaction verification, order records and post-payment fulfilment. Keep all API keys and secrets in Vercel environment variables, never in this public repository.

## Deploy with Vercel
1. Open https://vercel.com and sign in with GitHub.
2. Import `rajulmoviehub-bot/novatrix-digital`.
3. For this static HTML site, no build command is required.
4. Deploy and test the public URL.

## Security
Never commit admin passwords, API keys, Namecheap credentials, Supabase service-role keys or payment secrets to this public repository. Use Vercel environment variables and server-side functions for private credentials.
