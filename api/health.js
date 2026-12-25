module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed." });
  }
  const has = name => Boolean(process.env[name]);
  const supabaseSecret = has("SUPABASE_SECRET_KEY") || has("SUPABASE_SERVICE_ROLE_KEY");
  const darajaRequired = [
    "DARAJA_CONSUMER_KEY","DARAJA_CONSUMER_SECRET",
    "DARAJA_PASSKEY","DARAJA_CALLBACK_URL"
  ];
  const missingDaraja = darajaRequired.filter(name => !has(name));
  if (!(has("DARAJA_SHORTCODE") || has("DARAJA_TILL_NUMBER") || has("DARAJA_BUSINESS_SHORT_CODE"))) missingDaraja.push("DARAJA_SHORTCODE or DARAJA_TILL_NUMBER");
  const checks = {
    supabaseBrowser: has("SUPABASE_URL") && (has("SUPABASE_PUBLISHABLE_KEY") || has("SUPABASE_ANON_KEY")),
    secureOrderApi: has("SUPABASE_URL") && supabaseSecret && (has("SUPABASE_PUBLISHABLE_KEY") || has("SUPABASE_ANON_KEY")),
    aiChat: has("OPENAI_API_KEY"),
    mpesaStkPush: has("SUPABASE_URL") && supabaseSecret && (has("SUPABASE_PUBLISHABLE_KEY") || has("SUPABASE_ANON_KEY")) && missingDaraja.length === 0,
    mpesaEnvironment: process.env.DARAJA_ENV === "production" ? "production" : "sandbox"
  };
  return res.status(200).json({
    service: "NOVATRIX DIGITAL",
    configOnly: true,
    message: "This endpoint checks whether environment variables are present. It does not test external credentials, payments, database migrations or deployment health.",
    checks,
    missingDaraja
  });
};
