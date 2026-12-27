const CATALOG = {
  packages: { bronze: 2000, silver: 5000, gold: 12000, platinum: 20000 },
  addons: {
    "logo design":1500, "animated logo":1500, "website animations":2000,
    "sound effects":500, "background music integration":500, "google maps integration":1000,
    "live chat integration":1000, "whatsapp chat integration":500,
    "animated loading screen":1000, "animated counters":500,
    "testimonials section":500, "social media integration":500,
    "advanced motion effects":2000, "images and image placement (up to 5)":1000,
    "extra page":500, "basic seo":1000, "business email setup":1000,
    "payment integration":2000, "website redesign":2500,
    "speed optimisation":1500, "extra language":2000
  },
  hosting: {
    starter: { monthly:300, yearly:3000 },
    business: { monthly:600, yearly:6000 },
    pro: { monthly:1200, yearly:12000 },
    advanced: { monthly:2500, yearly:25000 }
  }
};
function send(res, status, body) { return res.status(status).json(body); }
function normalizeItem(item) {
  if (!item || typeof item !== "object") throw new Error("An order item is invalid.");
  const name = String(item.name || "").trim();
  const kind = String(item.kind || "");
  const qty = Number(item.qty);
  const details = String(item.details || "").slice(0, 1200);
  if (!name || name.length > 180 || !Number.isInteger(qty) || qty < 1 || qty > 99) throw new Error("Check the item name and quantity.");
  let unit = 0, requiresManualQuote = false, sku = "";
  const lower = name.toLowerCase();
  if (kind === "package") {
    const tier = ["bronze","silver","gold","platinum"].find(value => lower.startsWith(value));
    if (!tier) throw new Error("Unknown website package: " + name);
    unit = CATALOG.packages[tier]; sku = "package_" + tier;
  } else if (kind === "addon" || kind === "service") {
    const key = lower;
    if (!Object.prototype.hasOwnProperty.call(CATALOG.addons, key)) throw new Error("Unknown add-on: " + name);
    unit = CATALOG.addons[key]; sku = "addon_" + key.replace(/[^a-z0-9]+/g, "_");
  } else if (kind === "hosting") {
    const plan = ["advanced","business","pro","starter"].find(value => lower.startsWith(value));
    if (!plan) throw new Error("Unknown hosting plan: " + name);
    const term = lower.includes("yearly") || lower.includes("year") || details.toLowerCase().includes("preferred billing: yearly") ? "yearly" : "monthly";
    const standalone = lower.includes("— monthly") || lower.includes("— yearly") || details.toLowerCase().includes("standalone hosting service");
    unit = standalone ? CATALOG.hosting[plan][term] : 0;
    sku = "hosting_" + plan + "_" + term;
  } else if (kind === "domain") {
    requiresManualQuote = true; sku = "domain_manual_quote";
  } else {
    throw new Error("This item type is not supported: " + kind);
  }
  return { name, kind, qty, details, sku, unit_kes:unit, line_total_kes:unit*qty, requires_manual_quote:requiresManualQuote };
}
module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") { res.setHeader("Allow","POST"); return send(res,405,{error:"Method not allowed."}); }
  const required = ["SUPABASE_URL"];
  const missing = required.filter(key => !process.env[key]);
  if (!(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)) missing.push("SUPABASE_SECRET_KEY");
  const publishable = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
  if (!publishable) missing.push("SUPABASE_PUBLISHABLE_KEY");
  if (missing.length) return send(res,503,{error:"Secure order service is not configured in Vercel.",missing});
  try {
    const authHeader = req.headers.authorization || "";
    const jwt = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!jwt) return send(res,401,{error:"Sign in before placing an order."});
    const base = process.env.SUPABASE_URL.replace(/\/$/,"");
    const auth = await fetch(base+"/auth/v1/user",{headers:{apikey:publishable,Authorization:"Bearer "+jwt}});
    const user = await auth.json();
    if (!auth.ok || !user.id) return send(res,401,{error:"Your login session has expired. Sign in again."});
    const body = req.body || {};
    const country = String(body.country || "");
    const name = String(body.customer_name || "").trim();
    const email = String(body.customer_email || "").trim().toLowerCase();
    const phone = String(body.phone || "").trim();
    const currency = String(body.currency || "KES").toUpperCase();
    const notes = String(body.project_notes || "").trim().slice(0,5000);
    if (!/^[A-Z]{2,10}$/.test(country) || !name || name.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !phone || phone.length > 32) {
      return send(res,400,{error:"Please check your country, name, email and phone number."});
    }
    if (email !== String(user.email || "").toLowerCase()) return send(res,400,{error:"Use the email address of your signed-in account."});
    if (body.refund_policy_accepted !== true) return send(res,400,{error:"Please accept the Refund & Cancellation Policy before placing the order."});
    if (!Array.isArray(body.order_items) || body.order_items.length < 1 || body.order_items.length > 40) return send(res,400,{error:"Your cart must contain between 1 and 40 items."});
    const items = body.order_items.map(normalizeItem);
    const total = items.reduce((sum,item)=>sum+item.line_total_kes,0);
    const requiresManualQuote = items.some(item=>item.requires_manual_quote);
    if (total === 0 && !requiresManualQuote) return send(res,400,{error:"This cart has no payable item. Add a package, hosting plan, or priced add-on."});
    const packageSelected = items.some(item=>item.kind==="package");
    const hosting = items.find(item=>item.kind==="hosting");
    const hostingPlan = hosting ? hosting.name + " — " + hosting.details : "Not selected";
    const renewalPeriod = hosting && (hosting.name.toLowerCase().includes("yearly") || hosting.details.toLowerCase().includes("preferred billing: yearly")) ? "yearly" : "monthly";
    const orderSummary = items.map(item=>item.name+" × "+item.qty+(item.unit_kes?" — KSh "+item.unit_kes+" each":" — price to be confirmed or included")+(item.details?" ("+item.details+")":"")).join("; ");
    const serviceKey = (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY);
    const result = await fetch(base+"/rest/v1/orders",{
      method:"POST",
      headers:{
        apikey:serviceKey,
        Authorization:"Bearer "+serviceKey,
        "Content-Type":"application/json",Prefer:"return=representation"
      },
      body:JSON.stringify({
        user_id:user.id,customer_name:name,customer_email:email,country,phone,
        items:orderSummary,order_items:items,project_notes:notes,total_kes:total,currency,
        hosting_plan:hostingPlan,hosting_renewal_period:renewalPeriod,
        hosting_free_months:packageSelected?3:0,requires_manual_quote:requiresManualQuote,
        status:"payment_pending",refund_policy_accepted:true,
        refund_policy_accepted_at:new Date().toISOString()
      })
    });
    const saved = await result.json();
    if (!result.ok || !Array.isArray(saved) || !saved[0]) {
      console.error("Order insert failed:",saved);
      return send(res,500,{error:"The order could not be saved. Please try again or contact NOVATRIX."});
    }
    return send(res,201,{
      ok:true,id:saved[0].id,order_number:saved[0].order_number,total_kes:total,
      requires_manual_quote:requiresManualQuote,
      message:requiresManualQuote?"Your order includes a domain or item requiring a manual quote. NOVATRIX will confirm the full amount before payment.":"Order created securely."
    });
  } catch (error) {
    return send(res,400,{error:error.message || "Unable to create this order."});
  }
};
