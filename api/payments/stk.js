const reply=(r,s,b)=>r.status(s).json(b);
module.exports=async(req,res)=>{
res.setHeader("Cache-Control","no-store");
if(req.method!=="POST")return reply(res,405,{error:"POST required"});
const env=process.env, base=(env.SUPABASE_URL||"").replace(/\/$/,""), pub=env.SUPABASE_PUBLISHABLE_KEY||env.SUPABASE_ANON_KEY, key=env.SUPABASE_SECRET_KEY||env.SUPABASE_SERVICE_ROLE_KEY;
if(!base||!pub||!key||!env.PAYHERO_BASIC_TOKEN||!env.PAYHERO_CHANNEL_ID)return reply(res,503,{error:"Payment configuration incomplete"});
const jwt=(req.headers.authorization||"").replace(/^Bearer /,"");if(!jwt)return reply(res,401,{error:"Sign in required"});
const headers={apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"};
try{
const a=await fetch(base+"/auth/v1/user",{headers:{apikey:pub,Authorization:"Bearer "+jwt}});const user=await a.json();if(!a.ok||!user.id)return reply(res,401,{error:"Sign in again"});
const b=req.body||{}, id=String(b.order_id||b.orderId||""), raw=String(b.phone||b.phone_number||"").replace(/[\s+()-]/g,"");const phone=raw.startsWith("0")?"254"+raw.slice(1):raw;
if(!/^[0-9a-f-]{36}$/i.test(id)||!/^254[17]\d{8}$/.test(phone))return reply(res,400,{error:"Valid order ID and Kenyan M-Pesa phone required"});
const q=await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(id)+"&user_id=eq."+encodeURIComponent(user.id)+"&select=id,order_number,total_kes,status,requires_manual_quote,payment_reference",{headers});const rows=await q.json();if(!q.ok||!Array.isArray(rows)||!rows.length)return reply(res,404,{error:"Order not found"});const o=rows[0];if(o.requires_manual_quote||o.status!=="payment_pending"||o.payment_reference)return reply(res,409,{error:"Order is not eligible for payment"});const amount=Number(o.total_kes);if(!Number.isInteger(amount)||amount<1)return reply(res,400,{error:"Invalid order amount"});
const ref="NOVA-"+crypto.randomUUID();
const lock=await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(id)+"&user_id=eq."+encodeURIComponent(user.id)+"&status=eq.payment_pending&payment_reference=is.null",{method:"PATCH",headers:{...headers,Prefer:"return=representation"},body:JSON.stringify({payment_reference:ref,mpesa_status:"initiated",mpesa_phone:phone})});const locked=await lock.json();if(!lock.ok||!Array.isArray(locked)||!locked.length)return reply(res,409,{error:"Payment already initiated or order changed"});
const cb="https://novatrix-digital-seven.vercel.app/api/payments/callback";
const p=await fetch("https://backend.payhero.co.ke/api/v2/payments",{method:"POST",headers:{Authorization:"Basic "+env.PAYHERO_BASIC_TOKEN,"Content-Type":"application/json"},body:JSON.stringify({amount,phone_number:phone,channel_id:Number(env.PAYHERO_CHANNEL_ID),provider:"m-pesa",external_reference:ref,callback_url:cb})});const data=await p.json().catch(()=>({}));const providerRef=data.reference||data.transaction_reference||null;const accepted=p.ok&&data.success!==false&&!!providerRef;const definiteReject=!p.ok||data.success===false;
const updateBody=accepted?{mpesa_status:"verification_pending",mpesa_checkout_request_id:providerRef,mpesa_result_desc:"Awaiting customer payment"}:definiteReject?{mpesa_status:"failed",payment_reference:null,mpesa_checkout_request_id:null,mpesa_phone:null,mpesa_result_desc:"PayHero rejected the payment request"}:{mpesa_status:"verification_pending",mpesa_result_desc:"Payment request outcome is being checked; do not retry yet"};
const update=await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(id)+"&payment_reference=eq."+encodeURIComponent(ref),{method:"PATCH",headers,body:JSON.stringify(updateBody)});
if(!accepted||!update.ok)return reply(res,502,{error:definiteReject?"M-Pesa request was rejected. You can safely try Pay now again.":"Payment initiation could not be confirmed. Contact support before retrying.",reference:ref});
return reply(res,200,{message:"Payment request sent. Check your phone.",reference:ref,status:"pending"});
}catch(e){console.error("Payment initiation failed",e.message);return reply(res,502,{error:"Payment service unavailable. Contact support before retrying."});}
};