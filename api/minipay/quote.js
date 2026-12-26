const TOKENS = {
  USDm: { address: "0x765DE816845861e75A25fCA122bb6898B8B1282a", decimals: 18 },
  USDC: { address: "0xceba9300f2b948710d2653dD7B07f33A8B32118C", decimals: 6 },
  USDT: { address: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e", decimals: 6 }
};
function send(res, status, body) { return res.status(status).json(body); }
function formatUnits(value, decimals) {
  const n = BigInt(value), base = 10n ** BigInt(decimals);
  const whole = n / base, fraction = (n % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? whole + "." + fraction : String(whole);
}
async function db(path, method, body) {
  const base = process.env.SUPABASE_URL.replace(/\/$/, "");
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  const r = await fetch(base + path, { method, headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json", ...(body ? { Prefer: "return=representation" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : null; } catch (_) {}
  if (!r.ok) throw new Error((j && j.message) || "Order database request failed.");
  return j;
}
module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return send(res, 405, { error: "Method not allowed." }); }
  if (process.env.MINIPAY_ENABLED !== "true") return send(res, 423, { error: "MiniPay checkout is not enabled yet. Payment collection remains paused." });
  const receiver = String(process.env.MINIPAY_RECEIVER_ADDRESS || "");
  const rateText = String(process.env.MINIPAY_KES_PER_USD || "");
  if (!/^0x[0-9a-fA-F]{40}$/.test(receiver) || !/^\d+(\.\d{1,6})?$/.test(rateText) || Number(rateText) <= 0) return send(res, 503, { error: "MiniPay setup is incomplete. Configure the receiving Celo address and approved KES-per-USD quote rate in Vercel." });
  const base = process.env.SUPABASE_URL, key = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
  const secret = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key || !secret) return send(res, 503, { error: "Order service is not configured." });
  try {
    const bearer = String(req.headers.authorization || "");
    const jwt = bearer.startsWith("Bearer ") ? bearer.slice(7) : "";
    if (!jwt) return send(res, 401, { error: "Sign in to continue." });
    const auth = await fetch(base.replace(/\/$/, "") + "/auth/v1/user", { headers: { apikey: key, Authorization: "Bearer " + jwt } });
    const user = await auth.json();
    if (!auth.ok || !user.id) return send(res, 401, { error: "Your session has expired." });
    const orderId = String((req.body || {}).order_id || "");
    const tokenName = String((req.body || {}).token || "");
    const token = TOKENS[tokenName];
    if (!/^[0-9a-f-]{36}$/i.test(orderId) || !token) return send(res, 400, { error: "Choose a valid order and supported stablecoin." });
    const rows = await db("/rest/v1/orders?id=eq." + encodeURIComponent(orderId) + "&user_id=eq." + encodeURIComponent(user.id) + "&select=id,order_number,total_kes,status,requires_manual_quote,minipay_status,minipay_payment_approved", "GET");
    const order = rows && rows[0];
    if (!order) return send(res, 404, { error: "Order not found." });
    if (order.status !== "payment_pending" || order.requires_manual_quote || order.minipay_payment_approved !== true || Number(order.total_kes) <= 0) return send(res, 409, { error: "This order has not yet been approved for payment. NOVATRIX must confirm the scope, hosting plan and final amount first." });
    if (order.minipay_status === "paid") return send(res, 409, { error: "This order is already paid." });
    const rateScaled = BigInt(Math.round(Number(rateText) * 1000000));
    const kes = BigInt(Math.round(Number(order.total_kes)));
    const scale = 10n ** BigInt(token.decimals);
    const amountBase = (kes * scale * 1000000n + rateScaled - 1n) / rateScaled;
    const expires = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const updated = await db("/rest/v1/orders?id=eq." + encodeURIComponent(order.id) + "&user_id=eq." + encodeURIComponent(user.id) + "&status=eq.payment_pending&minipay_status=neq.paid", "PATCH", {
      minipay_token: tokenName, minipay_token_address: token.address, minipay_amount_base_units: amountBase.toString(),
      minipay_status: "quoted", minipay_quote_expires_at: expires
    });
    if (!Array.isArray(updated) || !updated.length) return send(res, 409, { error: "The order changed while creating the quote. Refresh and try again." });
    return send(res, 200, { ok: true, order_number: order.order_number, chain_id: 42220, token: tokenName, token_address: token.address, decimals: token.decimals, amount: formatUnits(amountBase, token.decimals), amount_base_units: amountBase.toString(), receiver, expires_at: expires });
  } catch (e) { console.error("MiniPay quote error", e); return send(res, 500, { error: "Could not prepare a MiniPay quote." }); }
};