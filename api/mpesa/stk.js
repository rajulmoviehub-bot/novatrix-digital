function response(res, code, body) {
  return res.status(code).json(body);
}
function config() {
  const env = process.env.DARAJA_ENV === "production" ? "production" : "sandbox";
  const base = env === "production" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke";
  const required = ["DARAJA_CONSUMER_KEY","DARAJA_CONSUMER_SECRET","DARAJA_PASSKEY","DARAJA_CALLBACK_URL","SUPABASE_URL"];
  if (!(process.env.DARAJA_SHORTCODE || process.env.DARAJA_BUSINESS_SHORT_CODE)) required.push("DARAJA_SHORTCODE (Safaricom Store/Head Office number)");
  if (!process.env.DARAJA_TILL_NUMBER) required.push("DARAJA_TILL_NUMBER (Buy Goods Till number)");
  const missing = required.filter(name => !process.env[name]);
  if (!(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)) missing.push("SUPABASE_SECRET_KEY");
  return { base, missing, env };
}
function eatTimestamp() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + values.month + values.day + values.hour + values.minute + values.second;
}
function normalizePhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (/^0[17]\d{8}$/.test(digits)) return "254" + digits.slice(1);
  if (/^254[17]\d{8}$/.test(digits)) return digits;
  if (/^[17]\d{8}$/.test(digits)) return "254" + digits;
  return "";
}
async function getToken(base) {
  const credentials = Buffer.from(process.env.DARAJA_CONSUMER_KEY + ":" + process.env.DARAJA_CONSUMER_SECRET).toString("base64");
  const url = base + "/oauth/v1/generate?grant_type=client_credentials";
  const result = await fetch(url, { headers: { Authorization: "Basic " + credentials } });
  const data = await result.json();
  if (!result.ok || !data.access_token) throw new Error("Could not authenticate with M-Pesa Daraja.");
  return data.access_token;
}
async function supabaseRequest(path, method, body) {
  const base = process.env.SUPABASE_URL.replace(/\/$/, "");
  const headers = {
    apikey: (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY),
    Authorization: "Bearer " + (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY),
    "Content-Type": "application/json"
  };
  if (body) headers.Prefer = "return=representation";
  const result = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await result.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) {}
  if (!result.ok) throw new Error((data && data.message) || "Could not access the order database.");
  return data;
}
module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return response(res, 405, { error: "Method not allowed." });
  }
  // Payments are intentionally paused until NOVATRIX has confirmed migration
  // requirements, the hosting plan, billing period and final amount.
  return response(res, 423, {
    error: "Payment requests are paused. NOVATRIX must confirm the migration requirements and hosting plan before requesting payment."
  });

  const settings = config();
  if (settings.missing.length) return response(res, 503, {
    error: "M-Pesa setup is incomplete. Configure the Daraja and Supabase server environment variables in Vercel.",
    missing: settings.missing
  });
  let claimedOrderId = null;
  try {
    const authorization = req.headers.authorization || "";
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!token) return response(res, 401, { error: "Please sign in before requesting M-Pesa payment." });
    const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
    if (!publishableKey) return response(res, 503, { error: "Supabase publishable/anon key is not configured on the server." });
    const authResponse = await fetch(process.env.SUPABASE_URL.replace(/\/$/, "") + "/auth/v1/user", {
      headers: { apikey: publishableKey, Authorization: "Bearer " + token }
    });
    const user = await authResponse.json();
    if (!authResponse.ok || !user.id) return response(res, 401, { error: "Your session has expired. Please sign in again." });

    const orderId = String((req.body && req.body.order_id) || "");
    if (!/^[0-9a-f-]{36}$/i.test(orderId)) return response(res, 400, { error: "Invalid order reference." });
    const rows = await supabaseRequest("/rest/v1/orders?id=eq." + encodeURIComponent(orderId) + "&user_id=eq." + encodeURIComponent(user.id) + "&select=id,order_number,user_id,total_kes,country,phone,status,mpesa_status,order_items,requires_manual_quote", "GET");
    const order = rows && rows[0];
    if (!order) return response(res, 404, { error: "Order not found for this account." });
    if (order.country !== "KE") return response(res, 400, { error: "M-Pesa STK Push is available for Kenyan orders only." });
    if (order.requires_manual_quote) return response(res, 400, { error: "This order includes a domain or item that needs a manual quote. NOVATRIX must confirm the full amount before payment." });
    if (!Array.isArray(order.order_items) || !order.order_items.length) return response(res, 409, { error: "This order has no verified item-price breakdown. Please recreate it after the checkout update." });
    const verifiedTotal = order.order_items.reduce((sum, item) => sum + (Number(item.unit_kes) * Number(item.qty)), 0);
    if (!Number.isFinite(verifiedTotal) || verifiedTotal < 1 || Math.round(verifiedTotal) !== Math.round(Number(order.total_kes))) return response(res, 409, { error: "The server could not verify the order total. Please contact NOVATRIX." });
    if (!Number.isFinite(Number(order.total_kes)) || Number(order.total_kes) < 1) return response(res, 400, { error: "This order has no payable amount. Request a manual quote first." });
    if (order.status === "paid" || order.mpesa_status === "paid") return response(res, 409, { error: "This order is already marked as paid." });
    if (order.mpesa_status === "initiated" || order.mpesa_status === "verification_pending") return response(res, 409, { error: "An M-Pesa request is already pending for this order. Check your phone before retrying." });

    const phone = normalizePhone(order.phone);
    if (!phone) return response(res, 400, { error: "The order phone number is not a valid Kenyan M-Pesa number." });
    const claim = await supabaseRequest("/rest/v1/orders?id=eq." + encodeURIComponent(order.id) + "&mpesa_status=in.(not_started,failed)", "PATCH", {
      mpesa_status: "initiated", mpesa_result_desc: "Starting M-Pesa STK Push."
    });
    if (!Array.isArray(claim) || !claim.length) return response(res, 409, { error: "An M-Pesa request is already being processed. Please wait and refresh your order." });
    claimedOrderId = order.id;
    const amount = Math.round(Number(order.total_kes));
    const timestamp = eatTimestamp();
    // Buy Goods STK uses the Store/Head Office shortcode for the password
    // and BusinessShortCode, while PartyB must be the customer-facing Till.
    const storeShortcode = process.env.DARAJA_SHORTCODE || process.env.DARAJA_BUSINESS_SHORT_CODE;
    const tillNumber = process.env.DARAJA_TILL_NUMBER;
    if (!/^\d{5,7}$/.test(storeShortcode) || !/^\d{5,7}$/.test(tillNumber)) {
      throw new Error("Invalid Buy Goods configuration: set DARAJA_SHORTCODE to the Store/Head Office number and DARAJA_TILL_NUMBER to the customer-facing Till number.");
    }
    const password = Buffer.from(storeShortcode + process.env.DARAJA_PASSKEY + timestamp).toString("base64");
    const accessToken = await getToken(settings.base);
    const stkResponse = await fetch(settings.base + "/mpesa/stkpush/v1/processrequest", {
      method: "POST",
      headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
      body: JSON.stringify({
        BusinessShortCode: storeShortcode,
        Password: password,
        Timestamp: timestamp,
        TransactionType: "CustomerBuyGoodsOnline",
        Amount: amount,
        PartyA: phone,
        PartyB: tillNumber,
        PhoneNumber: phone,
        CallBackURL: process.env.DARAJA_CALLBACK_URL,
        AccountReference: order.order_number.slice(0, 12),
        TransactionDesc: "NOVATRIX"
      })
    });
    const stk = await stkResponse.json();
    console.info("NOVATRIX Daraja STK response", {
      environment: settings.env,
      httpStatus: stkResponse.status,
      responseCode: String(stk.ResponseCode ?? ""),
      responseDescription: String(stk.ResponseDescription || stk.errorMessage || "").slice(0, 180),
      checkoutRequestCreated: Boolean(stk.CheckoutRequestID),
      merchantRequestCreated: Boolean(stk.MerchantRequestID)
    });
    if (!stkResponse.ok || String(stk.ResponseCode) !== "0" || !stk.CheckoutRequestID) {
      const reason = stk.errorMessage || stk.ResponseDescription || "M-Pesa could not start the payment request.";
      await supabaseRequest("/rest/v1/orders?id=eq." + encodeURIComponent(order.id), "PATCH", {
        mpesa_status: "failed", mpesa_result_desc: String(reason).slice(0, 500), mpesa_phone: phone
      });
      return response(res, 502, { error: reason });
    }
    await supabaseRequest("/rest/v1/orders?id=eq." + encodeURIComponent(order.id), "PATCH", {
      mpesa_status: "initiated",
      mpesa_checkout_request_id: stk.CheckoutRequestID,
      mpesa_merchant_request_id: stk.MerchantRequestID || null,
      mpesa_phone: phone,
      mpesa_result_desc: "STK Push sent. Awaiting customer confirmation and verified callback."
    });
    return response(res, 200, {
      ok: true,
      order_number: order.order_number,
      environment: settings.env,
      customer_message: settings.env === "sandbox"
        ? "Sandbox mode: Safaricom accepted a simulated request. A real M-Pesa PIN prompt will not appear on your phone."
        : (stk.CustomerMessage || "Safaricom accepted the request. Check your phone for the M-Pesa PIN prompt.")
    });
  } catch (error) {
    if (claimedOrderId) {
      try {
        await supabaseRequest("/rest/v1/orders?id=eq." + encodeURIComponent(claimedOrderId), "PATCH", {
          mpesa_status: "failed", mpesa_result_desc: String(error.message || "STK initiation failed.").slice(0, 500)
        });
      } catch (cleanupError) { console.error("Could not release M-Pesa request lock:", cleanupError); }
    }
    console.error("NOVATRIX STK error:", error);
    return response(res, 500, { error: error.message || "Unable to initiate M-Pesa payment." });
  }
};
