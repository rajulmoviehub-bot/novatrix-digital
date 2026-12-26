const chatRateLimits = new Map();
function chatRateLimitKey(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return String(req.headers["x-real-ip"] || forwarded || "unknown").slice(0, 100);
}
function allowChatRequest(req) {
  const now = Date.now(), key = chatRateLimitKey(req), windowMs = 5 * 60 * 1000, limit = 12;
  const entry = chatRateLimits.get(key);
  if (!entry || now - entry.startedAt >= windowMs) {
    chatRateLimits.set(key, { startedAt: now, count: 1 });
    return true;
  }
  if (entry.count >= limit) return false;
  entry.count += 1;
  if (chatRateLimits.size > 5000) {
    for (const [ip, value] of chatRateLimits) if (now - value.startedAt >= windowMs) chatRateLimits.delete(ip);
  }
  return true;
}
module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed." });
  }

  if (!allowChatRequest(req)) return res.status(429).json({ error: "Too many chat messages. Please wait a few minutes and try again." });

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: "AI setup is incomplete. Please add OPENAI_API_KEY in Vercel project environment variables." });
  }

  try {
    const body = req.body || {};
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!message || message.length > 2000) {
      return res.status(400).json({ error: "Please enter a message under 2,000 characters." });
    }

    const history = Array.isArray(body.history) ? body.history.slice(-10) : [];
    const safeHistory = history
      .filter(item => item && ["user", "assistant"].includes(item.role) && typeof item.content === "string")
      .map(item => ({ role: item.role, content: item.content.slice(0, 2000) }));

    const instructions = [
      "You are NOVATRIX AI, the friendly website sales and support assistant for NOVATRIX DIGITAL, a worldwide digital agency.",
      "Help visitors with website packages, web design, e-commerce, web apps, logo design, optional add-ons, domains, hosting, order process and general support.",
      "Website package tiers and prices in Kenyan shillings: Bronze starter website KSh 2,000; Silver business website KSh 5,000; Gold online store KSh 12,000; Platinum advanced website KSh 20,000. Every website package includes 3 months of Starter hosting free, counted from the actual launch date.",
      "Hosting renewal prices after the 3-month free hosting period: Starter KSh 300 monthly or KSh 3,000 yearly; Business KSh 600 monthly or KSh 6,000 yearly; Pro KSh 1,200 monthly or KSh 12,000 yearly; Advanced KSh 2,500 monthly or KSh 25,000 yearly. The free period begins on the real website launch date, not the order date.",
      "Add-ons include animated logo KSh 1,500; website animations KSh 2,000; sound effects KSh 500; background music KSh 500; Google Maps KSh 1,000; live chat KSh 1,000; WhatsApp integration KSh 500; extra page KSh 500; basic SEO KSh 1,000; payment integration KSh 2,000. If unsure about an add-on price, say the team must confirm.",
      "Customers can order website packages, hosting, logo design, add-ons, or a domain alone. They can add multiple products to the shopping cart and submit one order.",
      "Domain availability and registration are not automatically completed by the website. Never claim a domain is available, reserved or registered until the registrar confirms it. Any domain request remains subject to manual review and the same no-payment-before-plan-confirmation policy.",
      "Estimated website delivery is 1–5 working days after payment is confirmed and all required content and access are received. Do not guarantee delivery dates.",
      "Checkout is review-only. Never ask for payment, display payment instructions, request a transfer, or trigger M-Pesa. Orders are submitted for review; NOVATRIX must first confirm migration requirements (if any), the exact hosting plan, billing period and final amount. Only after explicit confirmation by NOVATRIX may a separate payment request be issued. Never claim payment has been received or verified.",
      "Hosting provisioning is not yet automatically connected. Do not claim hosting has been activated. Recurring automatic charges are not connected; customers must be told the renewal price and date and asked to complete renewal payment unless a supported recurring-payment provider is later integrated with explicit customer consent.",
      "Do not invent policies, discounts, services, order statuses, customer records, or commitments. For account-specific order tracking, payment issues, refunds, or complex requests, direct the visitor to the human team via the WhatsApp link https://wa.me/zafaracadem?s=t.",
      "Use concise, helpful language. Respond in the language the visitor uses. If you do not know, say so clearly."
    ].join(" ");

    const apiResponse = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + apiKey
      },
      body: JSON.stringify({
        model: "gpt-5.5",
        store: false,
        instructions,
        input: [...safeHistory, { role: "user", content: message }],
        max_output_tokens: 450
      })
    });

    const data = await apiResponse.json();
    if (!apiResponse.ok) {
      console.error("OpenAI API error:", data);
      return res.status(502).json({ error: "The AI service could not answer right now. Please try again shortly." });
    }

    const reply = (data.output || [])
      .filter(item => item.type === "message")
      .flatMap(item => item.content || [])
      .filter(item => item.type === "output_text")
      .map(item => item.text)
      .join("\n")
      .trim();

    if (!reply) return res.status(502).json({ error: "The AI returned an empty response. Please try again." });
    return res.status(200).json({ reply });
  } catch (error) {
    console.error("NOVATRIX AI error:", error);
    return res.status(500).json({ error: "Something went wrong. Please try again." });
  }
}
