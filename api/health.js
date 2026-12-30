module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed." });
  }
  const has = name => Boolean(process.env[name]);
  const supabaseSecret = has("SUPABASE_SECRET_KEY") || has("SUPABASE_SERVICE_ROLE_KEY");
  const kipayRequired = ["KIPAY_BUSINESS_SHORT_CODE","KIPAY_ACCOUNT_REFERENCE","KIPAY_CONSUMER_KEY","KIPAY_CONSUMER_SECRET","KIPAY_CALLBACK_URL"];
  const missingKipay = kipayRequired.filter(name => !has(name));
  const callbackValid = process.env.KIPAY_CALLBACK_URL === "https://novatrix-digital-seven.vercel.app/api/payments/kipay/callback";
  const checks = {
    supabaseBrowser: has("SUPABASE_URL") && (has("SUPABASE_PUBLISHABLE_KEY") || has("SUPABASE_ANON_KEY")),
    secureOrderApi: has("SUPABASE_URL") && supabaseSecret && (has("SUPABASE_PUBLISHABLE_KEY") || has("SUPABASE_ANON_KEY")),
    aiChat: has("OPENAI_API_KEY"),
    mpesaStkPush: has("SUPABASE_URL") && supabaseSecret && (has("SUPABASE_PUBLISHABLE_KEY") || has("SUPABASE_ANON_KEY")) && missingKipay.length === 0 && callbackValid,
    mpesaProvider: "KiPay",
    mpesaEnvironment: "production",
    kipayCallbackConfigured: callbackValid
  };
  return res.status(200).json({
    service: "NOVATRIX DIGITAL",
    configOnly: true,
    message: "This endpoint checks whether environment variables are present. It does not test external credentials, payments, database migrations or deployment health.",
    checks,
    missingKipay
  });
};
