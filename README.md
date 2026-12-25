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
The site lets a customer enter a full domain name and request a live availability and one-year registration quote. The Vercel serverless endpoint `api/domain-quote.js` checks availability and retrieves the registrar's current registration price, then adds a fixed USD 2.00 NOVATRIX margin. The quote is displayed in USD. Premium-domain prices are handled separately using the premium price returned by the registrar. A quote does not reserve or register a domain.

## Important: backend still required
This repository currently contains a static frontend. The order form calculates totals in the browser and prepares an order/payment summary only. It does not send an M-Pesa STK Push, collect payment, create an order in a database, activate hosting, register domains, or verify payment.
Registration, login, password reset, customer/admin dashboards, database storage, M-Pesa payments, domain checkout/payment and automatic domain registration are not connected yet. The live domain quote endpoint requires the registrar credentials and approved outbound IPv4 address listed below. Do not collect customer passwords or claim payment/registration services are active until a secure backend is configured.

### Live domain quote setup
Add these Vercel Environment Variables for the project:
- `NAMECHEAP_API_USER`
- `NAMECHEAP_API_KEY`
- `NAMECHEAP_USERNAME`
- `NAMECHEAP_CLIENT_IP` — the server's actual outbound IPv4 address, which must be whitelisted in the registrar account
- Optional: `NAMECHEAP_SANDBOX=true` for test environment only; remove/set false for production

Enable API access in the registrar account and whitelist the actual server outbound IPv4 address. A normal Vercel deployment may not have a fixed outbound IP unless the deployment uses an appropriate static-egress option, so the endpoint will not work until the IP requirement is satisfied. Never expose credentials in frontend JavaScript or commit them to GitHub. The endpoint only checks availability and quotes a price; it does not register a domain or take payment.

Before accepting customer payments, connect Safaricom Daraja credentials, a public HTTPS callback endpoint, transaction verification, order records and post-payment fulfilment. Keep all API keys and secrets in Vercel environment variables, never in this public repository.

## Deploy with Vercel
1. Open https://vercel.com and sign in with GitHub.
2. Import `rajulmoviehub-bot/novatrix-digital`.
3. For this static HTML site, no build command is required.
4. Deploy and test the public URL.

## Security
Never commit admin passwords, API keys, Namecheap credentials, Supabase service-role keys or payment secrets to this public repository. Use Vercel environment variables and server-side functions for private credentials.
