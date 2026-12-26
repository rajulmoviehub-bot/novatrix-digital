const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
function send(res, status, body) { return res.status(status).json(body); }
async function db(path, method, body) {
  const base = process.env.SUPABASE_URL.replace(/\/$/, "");
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  const r = await fetch(base + path, { method, headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json", ...(body ? { Prefer: "return=representation" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : null; } catch (_) {}
  if (!r.ok) throw new Error((j && j.message) || "Order database request failed.");
  return j;
}
async function rpc(url, method, params) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json();
  if (!r.ok || j.error || j.result === undefined) throw new Error("Celo RPC verification request failed.");
  return j.result;
}
function sameHex(a, b) { return String(a || "").toLowerCase() === String(b || "").toLowerCase(); }
module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return send(res, 405, { error: "Method not allowed." }); }
  if (process.env.MINIPAY_ENABLED !== "true") return send(res, 423, { error: "MiniPay payment verification is not enabled." });
  const base = process.env.SUPABASE_URL, publishable = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
  if (!base || !publishable || !(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)) return send(res, 503, { error: "Payment verification is not configured." });
  try {
    const bearer = String(req.headers.authorization || ""), jwt = bearer.startsWith("Bearer ") ? bearer.slice(7) : "";
    if (!jwt) return send(res, 401, { error: "Sign in to continue." });
    const auth = await fetch(base.replace(/\/$/, "") + "/auth/v1/user", { headers: { apikey: publishable, Authorization: "Bearer " + jwt } });
    const user = await auth.json();
    if (!auth.ok || !user.id) return send(res, 401, { error: "Your session has expired." });
    const orderId = String((req.body || {}).order_id || ""), txHash = String((req.body || {}).tx_hash || "");
    if (!/^[0-9a-f-]{36}$/i.test(orderId) || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) return send(res, 400, { error: "Invalid order or transaction reference." });
    const rows = await db("/rest/v1/orders?id=eq." + encodeURIComponent(orderId) + "&user_id=eq." + encodeURIComponent(user.id) + "&select=id,order_number,status,requires_manual_quote,minipay_token,minipay_token_address,minipay_amount_base_units,minipay_status,minipay_quote_expires_at,minipay_payment_approved", "GET");
    const order = rows && rows[0];
    if (!order) return send(res, 404, { error: "Order not found." });
    if (order.status === "paid" || order.minipay_status === "paid") return send(res, 409, { error: "This order is already paid." });
    if (order.status !== "payment_pending" || order.requires_manual_quote || order.minipay_payment_approved !== true || order.minipay_status !== "quoted" || !order.minipay_quote_expires_at || Date.now() > Date.parse(order.minipay_quote_expires_at)) return send(res, 409, { error: "The payment quote is missing or expired. Request a fresh quote after order review." });
    const receiver = String(process.env.MINIPAY_RECEIVER_ADDRESS || "");
    if (!/^0x[0-9a-fA-F]{40}$/.test(receiver)) return send(res, 503, { error: "The receiving wallet is not configured." });
    const rpcUrl = process.env.CELO_RPC_URL || "https://forno.celo.org";
    const chainId = await rpc(rpcUrl, "eth_chainId", []);
    if (Number.parseInt(chainId, 16) !== 42220) return send(res, 503, { error: "The configured RPC is not connected to Celo mainnet." });
    const receipt = await rpc(rpcUrl, "eth_getTransactionReceipt", [txHash]);
    if (!receipt) return send(res, 202, { pending: true, message: "Transaction is not yet visible on Celo. Check again shortly." });
    if (receipt.status !== "0x1") return send(res, 400, { error: "The blockchain reports that this transaction failed." });
    const headHex = await rpc(rpcUrl, "eth_blockNumber", []);
    const confirmations = Number(BigInt(headHex) - BigInt(receipt.blockNumber) + 1n);
    if (confirmations < 5) return send(res, 202, { pending: true, confirmations, message: "Waiting for additional Celo confirmations." });
    const wantedToken = String(order.minipay_token_address || "").toLowerCase();
    const wantedReceiver = receiver.toLowerCase().replace("0x", "").padStart(64, "0");
    const wantedAmount = BigInt(order.minipay_amount_base_units || "0");
    const matching = (receipt.logs || []).filter(log =>
      sameHex(log.address, wantedToken) &&
      Array.isArray(log.topics) && log.topics.length >= 3 &&
      sameHex(log.topics[0], TRANSFER_TOPIC) &&
      sameHex("0x" + String(log.topics[2]).slice(-40), "0x" + receiver.slice(2)) &&
      BigInt(log.data || "0x0") === wantedAmount
    );
    if (!matching.length) return send(res, 400, { error: "No matching stablecoin transfer to the NOVATRIX receiving wallet was found. The order has not been marked paid." });
    const duplicates = await db("/rest/v1/orders?minipay_tx_hash=eq." + encodeURIComponent(txHash) + "&select=id&limit=1", "GET");
    if (Array.isArray(duplicates) && duplicates.length) return send(res, 409, { error: "This transaction is already linked to an order." });
    const updated = await db("/rest/v1/orders?id=eq." + encodeURIComponent(order.id) + "&user_id=eq." + encodeURIComponent(user.id) + "&status=eq.payment_pending&minipay_status=eq.quoted&minipay_quote_expires_at=gt." + encodeURIComponent(new Date().toISOString()), "PATCH", {
      status: "paid", payment_reference: txHash, minipay_tx_hash: txHash, minipay_status: "paid", minipay_verified_at: new Date().toISOString()
    });
    if (!Array.isArray(updated) || !updated.length) return send(res, 409, { error: "Payment was verified but the order state changed. Contact NOVATRIX for reconciliation." });
    try {
      await db("/rest/v1/payments", "POST", { order_id: order.id, provider: "minipay", amount: Number(order.minipay_amount_base_units) / 10 ** (order.minipay_token === "USDm" ? 18 : 6), currency: order.minipay_token, transaction_reference: txHash, provider_reference: order.minipay_token_address, status: "success", raw_response: { chain_id: 42220, block_number: receipt.blockNumber, confirmations } });
    } catch (paymentLogError) { console.error("MiniPay payment ledger insert failed after order verification", paymentLogError); }
    return send(res, 200, { ok: true, status: "paid", order_number: order.order_number, tx_hash: txHash, confirmations });
  } catch (e) { console.error("MiniPay verification error", e); return send(res, 500, { error: "Could not verify this transaction. The order has not been confirmed by this request." }); }
};