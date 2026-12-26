function reply(res, body) {
  return res.status(200).json(body || { ResultCode: 0, ResultDesc: "Accepted" });
}
function settings() {
  const production = process.env.DARAJA_ENV === "production";
  const base = production ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke";
  const required = ["DARAJA_CONSUMER_KEY","DARAJA_CONSUMER_SECRET","DARAJA_PASSKEY","SUPABASE_URL"];
  if (!(process.env.DARAJA_SHORTCODE || process.env.DARAJA_BUSINESS_SHORT_CODE)) required.push("DARAJA_SHORTCODE (Safaricom Store/Head Office number)");
  if (!process.env.DARAJA_TILL_NUMBER) required.push("DARAJA_TILL_NUMBER (Buy Goods Till number)");
  const missing = required.filter(key => !process.env[key]);
  if (!(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)) missing.push("SUPABASE_SECRET_KEY");
  return { base, missing };
}
function timestamp() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date());
  const v = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return v.year + v.month + v.day + v.hour + v.minute + v.second;
}
async function accessToken(base) {
  const basic = Buffer.from(process.env.DARAJA_CONSUMER_KEY + ":" + process.env.DARAJA_CONSUMER_SECRET).toString("base64");
  const r = await fetch(base + "/oauth/v1/generate?grant_type=client_credentials", { headers: { Authorization: "Basic " + basic } });
  const j = await r.json();
  if (!r.ok || !j.access_token) throw new Error("Daraja authentication failed during callback verification.");
  return j.access_token;
}
async function db(path, method, body) {
  const base = process.env.SUPABASE_URL.replace(/\/$/, "");
  const key = (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY);
  const headers = { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" };
  if (body) headers.Prefer = "return=representation";
  const r = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  let j = null;
  try { j = t ? JSON.parse(t) : null; } catch (_) {}
  if (!r.ok) throw new Error((j && j.message) || "Supabase database update failed.");
  return j;
}
function metadataItems(callback) {
  const list = callback && callback.CallbackMetadata && callback.CallbackMetadata.Item;
  return Array.isArray(list) ? list : [];
}
function itemValue(items, name) {
  const found = items.find(item => item.Name === name);
  return found ? found.Value : null;
}
function normalPhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.startsWith("0")) return "254" + digits.slice(1);
  return digits;
}
module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed." });
  }
  const cfg = settings();
  if (cfg.missing.length) {
    console.error("Daraja callback configuration missing:", cfg.missing);
    return reply(res);
  }
  try {
    const payload = req.body || {};
    const callback = payload.Body && payload.Body.stkCallback;
    if (!callback || !callback.CheckoutRequestID) return reply(res);
    const checkoutId = String(callback.CheckoutRequestID);
    console.info("NOVATRIX Daraja callback received", {
      environment: process.env.DARAJA_ENV === "production" ? "production" : "sandbox",
      resultCode: String(callback.ResultCode ?? "pending"),
      checkoutRequestCreated: Boolean(callback.CheckoutRequestID),
      merchantRequestCreated: Boolean(callback.MerchantRequestID)
    });
    const rows = await db("/rest/v1/orders?mpesa_checkout_request_id=eq." + encodeURIComponent(checkoutId) + "&select=id,order_number,total_kes,phone,mpesa_phone,mpesa_status,mpesa_merchant_request_id", "GET");
    const order = rows && rows[0];
    if (!order) {
      console.error("No NOVATRIX order matches M-Pesa CheckoutRequestID.");
      return reply(res);
    }
    if (String(callback.ResultCode) !== "0") {
      // A callback alone is not sufficient proof of a failed payment; the
      // customer may still be completing the prompt or Safaricom may retry.
      await db("/rest/v1/orders?id=eq." + encodeURIComponent(order.id) + "&mpesa_status=neq.paid", "PATCH", {
        mpesa_status: "verification_pending",
        mpesa_result_code: String(callback.ResultCode || "CALLBACK_NOT_SUCCESS"),
        mpesa_result_desc: String(callback.ResultDesc || "M-Pesa did not report a completed payment. Awaiting final verification.").slice(0, 500)
      });
      return reply(res);
    }

    const callbackMerchantId = String(callback.MerchantRequestID || "");
    if (order.mpesa_merchant_request_id && callbackMerchantId && callbackMerchantId !== String(order.mpesa_merchant_request_id)) {
      await db("/rest/v1/orders?id=eq." + encodeURIComponent(order.id), "PATCH", {
        mpesa_status: "verification_pending",
        mpesa_result_code: "MERCHANT_ID_MISMATCH",
        mpesa_result_desc: "Callback merchant request ID did not match the stored payment request."
      });
      return reply(res);
    }
    const items = metadataItems(callback);
    const callbackAmount = Number(itemValue(items, "Amount"));
    const callbackReceipt = String(itemValue(items, "MpesaReceiptNumber") || "");
    const callbackPhone = normalPhone(itemValue(items, "PhoneNumber"));
    const expectedPhone = normalPhone(order.mpesa_phone || order.phone);
    const expectedAmount = Math.round(Number(order.total_kes));
    if (!callbackReceipt || callbackAmount !== expectedAmount || callbackPhone !== expectedPhone) {
      await db("/rest/v1/orders?id=eq." + encodeURIComponent(order.id), "PATCH", {
        mpesa_status: "verification_pending",
        mpesa_result_code: "CALLBACK_MISMATCH",
        mpesa_result_desc: "Callback details did not match the order. Payment requires manual review."
      });
      console.error("M-Pesa callback details did not match order:", order.order_number);
      return reply(res);
    }

    // Do not allow a receipt already attached to another order to be reused.
    const duplicateReceipts = await db(
      "/rest/v1/orders?mpesa_receipt_number=eq." + encodeURIComponent(callbackReceipt) +
      "&id=neq." + encodeURIComponent(order.id) + "&select=id&limit=1",
      "GET"
    );
    if (Array.isArray(duplicateReceipts) && duplicateReceipts.length) {
      await db("/rest/v1/orders?id=eq." + encodeURIComponent(order.id) + "&mpesa_status=neq.paid", "PATCH", {
        mpesa_status: "verification_pending",
        mpesa_result_code: "DUPLICATE_RECEIPT",
        mpesa_result_desc: "This M-Pesa receipt is already linked to another order. Manual review required."
      });
      console.error("M-Pesa receipt already used by another order.");
      return reply(res);
    }

    // Idempotent acknowledgement: a repeated callback must not re-process a
    // payment that has already been verified and attached to this order.
    if (order.mpesa_status === "paid") return reply(res);

    const token = await accessToken(cfg.base);
    const stamp = timestamp();
    // STK Query must use the same Store/Head Office shortcode and passkey
    // that were used to initiate the Buy Goods STK request.
    const shortcode = process.env.DARAJA_SHORTCODE || process.env.DARAJA_BUSINESS_SHORT_CODE;
    if (!/^\d{5,7}$/.test(shortcode) || !/^\d{5,7}$/.test(process.env.DARAJA_TILL_NUMBER || "")) {
      throw new Error("Invalid Buy Goods configuration: check Store/Head Office and Till numbers.");
    }
    const password = Buffer.from(shortcode + process.env.DARAJA_PASSKEY + stamp).toString("base64");
    const queryResponse = await fetch(cfg.base + "/mpesa/stkpushquery/v1/query", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({
        BusinessShortCode: shortcode,
        Password: password,
        Timestamp: stamp,
        CheckoutRequestID: checkoutId
      })
    });
    const query = await queryResponse.json();
    if (!queryResponse.ok || String(query.ResultCode) !== "0") {
      await db("/rest/v1/orders?id=eq." + encodeURIComponent(order.id), "PATCH", {
        mpesa_status: "verification_pending",
        mpesa_result_code: String(query.ResultCode || "QUERY_PENDING"),
        mpesa_result_desc: "M-Pesa callback received; transaction verification is pending."
      });
      console.warn("NOVATRIX Daraja STK query not yet confirmed", {
        orderNumber: order.order_number,
        httpStatus: queryResponse.status,
        resultCode: String(query.ResultCode ?? ""),
        resultDescription: String(query.ResultDesc || query.errorMessage || "").slice(0, 160)
      });
      return reply(res);
    }

    console.info("NOVATRIX Daraja payment verified", { orderNumber: order.order_number, receiptPresent: Boolean(callbackReceipt) });
    const updated = await db(
      "/rest/v1/orders?id=eq." + encodeURIComponent(order.id) +
      "&mpesa_checkout_request_id=eq." + encodeURIComponent(checkoutId) +
      "&mpesa_status=in.(initiated,verification_pending)",
      "PATCH",
      {
        status: "paid",
        payment_reference: callbackReceipt,
        mpesa_status: "paid",
        mpesa_receipt_number: callbackReceipt,
        mpesa_result_code: "0",
        mpesa_result_desc: "Payment verified with Daraja STK Query.",
        payment_verified_at: new Date().toISOString()
      }
    );
    if (!Array.isArray(updated) || !updated.length) {
      console.warn("Verified payment did not update order because its payment state changed concurrently.");
    }
    return reply(res);
  } catch (error) {
    console.error("NOVATRIX M-Pesa callback verification error:", error);
    return reply(res);
  }
};
