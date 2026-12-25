// Vercel serverless function: live Namecheap availability and registration quote.
// Configure these as Vercel Environment Variables; never put credentials in browser code:
// NAMECHEAP_API_USER, NAMECHEAP_API_KEY, NAMECHEAP_USERNAME, NAMECHEAP_CLIENT_IP
// NAMECHEAP_SANDBOX=true uses the Namecheap sandbox (test data, not live retail prices).
function attr(xml, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = xml.match(new RegExp("\\b" + escaped + '="([^"]*)"'));
  return m ? m[1] : "";
}
function xmlError(xml) {
  const m = xml.match(/<Error[^>]*>([\s\S]*?)<\/Error>/i);
  return m ? m[1].replace(/<[^>]+>/g, "").trim() : "";
}
async function namecheap(command, params) {
  const sandbox = process.env.NAMECHEAP_SANDBOX === "true";
  const endpoint = sandbox ? "https://api.sandbox.namecheap.com/xml.response" : "https://api.namecheap.com/xml.response";
  const url = new URL(endpoint);
  Object.entries({
    ApiUser: process.env.NAMECHEAP_API_USER,
    ApiKey: process.env.NAMECHEAP_API_KEY,
    UserName: process.env.NAMECHEAP_USERNAME,
    ClientIp: process.env.NAMECHEAP_CLIENT_IP,
    Command: command,
    ...params
  }).forEach(([k, v]) => url.searchParams.set(k, v));
  const response = await fetch(url, { headers: { "Accept": "application/xml" } });
  if (!response.ok) throw new Error("Registrar service returned HTTP " + response.status);
  const xml = await response.text();
  if (attr(xml, "Status") !== "OK") throw new Error(xmlError(xml) || "Registrar API request failed.");
  return xml;
}
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
  const required = ["NAMECHEAP_API_USER", "NAMECHEAP_API_KEY", "NAMECHEAP_USERNAME", "NAMECHEAP_CLIENT_IP"];
  if (required.some(k => !process.env[k])) return res.status(503).json({ error: "Live domain quotes are not configured yet. NOVATRIX must finish secure registrar API setup." });
  const action = String((req.body && req.body.action) || "quote");
  if (action === "extension-prices") {
    try {
      async function getActionPrices(actionName) {
        const xml = await namecheap("namecheap.users.getPricing", {
          ProductType: "DOMAIN", ActionName: actionName
        });
        const result = new Map();
        const products = [...xml.matchAll(/<Product\\b[^>]*>[\\s\\S]*?<\\/Product>/gi)];
        for (const match of products) {
          const block = match[0];
          const header = block.match(/<Product\\b[^>]*>/i)?.[0] || "";
          const name = attr(header, "Name").toLowerCase().replace(/^\\./, "");
          if (!name) continue;
          const priceMatch = block.match(/<Price\\b(?=[^>]*\\bDuration="1")(?=[^>]*\\bDurationType="YEAR")[^>]*\\/?>(?:<\\/Price>)?/i);
          if (!priceMatch) continue;
          const base = Number(attr(priceMatch[0], "YourPrice") || attr(priceMatch[0], "Price"));
          if (Number.isFinite(base) && base > 0) result.set("." + name, Number((base + 2).toFixed(2)));
        }
        return result;
      }
      const [registration, renewal] = await Promise.all([
        getActionPrices("REGISTER"), getActionPrices("RENEW")
      ]);
      const extensions = [...registration.keys()].map(extension => ({
        extension,
        registrationPriceUsd: registration.get(extension),
        renewalPriceUsd: renewal.get(extension) ?? null
      })).sort((a,b)=>a.extension.localeCompare(b.extension));
      if (!extensions.length) throw new Error("Registrar did not return extension pricing.");
      return res.status(200).json({ currency: "USD", years: 1, novatrixMarginUsd: 2, extensions });
    } catch (error) {
      return res.status(502).json({ error: error.message || "Unable to retrieve registration and renewal prices." });
    }
  }
  const domain = String((req.body && req.body.domain) || "").trim().toLowerCase();
  if (domain.length > 253 || !/^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
    return res.status(400).json({ error: "Enter a valid full domain name, such as mybrand.com." });
  }
  try {
    const checked = await namecheap("namecheap.domains.check", { DomainList: domain });
    const resultTag = (checked.match(/<DomainCheckResult\b[^>]*\/?>(?:<\/DomainCheckResult>)?/i) || [])[0];
    if (!resultTag) throw new Error("Registrar did not return a domain availability result.");
    const available = attr(resultTag, "Available").toLowerCase() === "true";
    if (!available) return res.status(200).json({ available: false });
    const premium = attr(resultTag, "IsPremiumName").toLowerCase() === "true";
    const tld = domain.split(".").pop();
    let base;
    if (premium) {
      base = Number(attr(resultTag, "PremiumRegistrationPrice"));
      if (!Number.isFinite(base) || base <= 0) throw new Error("Premium domain price was not returned by registrar.");
      base += Number(attr(resultTag, "IcannFee") || 0) + Number(attr(resultTag, "EapFee") || 0);
    } else {
      const pricing = await namecheap("namecheap.users.getPricing", {
        ProductType: "DOMAIN", ActionName: "REGISTER", ProductName: tld
      });
      const product = pricing.match(new RegExp('<Product\\b(?=[^>]*\\bName="' + tld.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + '")[^>]*>[\\s\\S]*?<\\/Product>', "i"));
      if (!product) throw new Error("Registration pricing is not available for this extension on the registrar account.");
      const price = product[0].match(/<Price\b(?=[^>]*\bDuration="1")(?=[^>]*\bDurationType="YEAR")[^>]*\/?>(?:<\/Price>)?/i);
      if (!price) throw new Error("One-year registration price was not returned.");
      base = Number(attr(price[0], "YourPrice") || attr(price[0], "Price"));
    }
    if (!Number.isFinite(base) || base <= 0) throw new Error("Registrar returned an invalid registration price.");
    const markup = 2;
    return res.status(200).json({
      available: true, domain, currency: "USD",
      registrarPriceUsd: Number(base.toFixed(2)),
      customerPriceUsd: Number((base + markup).toFixed(2)),
      novatrixMarginUsd: markup, years: 1, premium
    });
  } catch (error) {
    return res.status(502).json({ error: error.message || "Unable to retrieve a live domain quote." });
  }
};
