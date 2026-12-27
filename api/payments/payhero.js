const crypto=require("crypto");
const send=(r,s,b)=>r.status(s).json(b);
const equal=(a,b)=>{const x=Buffer.from(String(a||"")),y=Buffer.from(String(b||""));return x.length===y.length&&crypto.timingSafeEqual(x,y)};
module.exports=async(req,res)=>{
res.setHeader("Cache-Control","no-store");
if(req.method!=="POST")return send(res,405,{error:"POST only"});
const e=process.env,base=e.SUPABASE_URL,pub=e.SUPABASE_PUBLISHABLE_KEY||e.SUPABASE_ANON_KEY,key=e.SUPABASE_SECRET_KEY||e.SUPABASE_SERVICE_ROLE_KEY;
if(!base||!pub||!key||!e.PAYHERO_BASIC_TOKEN||!/^\d+$/.test(e.PAYHERO_CHANNEL_ID||"")||!e.PAYHERO_CALLBACK_SECRET)return send(res,503,{error:"PayHero is not configured yet."});
const h={apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"};
const ph={Authorization:"Basic "+e.PAYHERO_BASIC_TOKEN.replace(/^Basic\s+/i,""),"Content-Type":"application/json"};
const read=async(r,label)=>{const t=await r.text();if(!t.trim()){console.error(label+" response empty",r.status);if(r.status===204)return null;throw Error(label+" empty response HTTP "+r.status);}try{return JSON.parse(t)}catch{throw Error(label+" invalid JSON HTTP "+r.status);}};
const db=async(path,opt={})=>{const r=await fetch(base+"/rest/v1/"+path,{...opt,headers:{...h,...opt.headers}});const d=await read(r,"database");if(!r.ok)throw Error("Database HTTP "+r.status);return d};
const status=async(ref)=>{const r=await fetch("https://backend.payhero.co.ke/api/v2/transaction-status?reference="+encodeURIComponent(ref),{headers:ph});return {ok:r.ok,data:await read(r,"PayHero status")}};
try{
if(req.query.secret){
if(!equal(req.query.secret,e.PAYHERO_CALLBACK_SECRET))return send(res,403,{error:"Forbidden"});
const c=req.body?.response,ref=c?.Transaction_Reference,external=c?.User_Reference;if(!ref||!/^[0-9a-f-]{36}$/i.test(external||""))return send(res,503,{error:"Reference unavailable; poll transaction status"});
const [o]=await db("orders?id=eq."+encodeURIComponent(external)+"&select=id,total_kes,mpesa_status,mpesa_merchant_request_id,mpesa_checkout_request_id");
if(!o||(o.mpesa_merchant_request_id&&o.mpesa_merchant_request_id!==ref))return send(res,503,{error:"Reference not yet tracked"});
const v=await status(ref),d=v.data;
if(!v.ok||d.reference!==ref||d.external_reference!==o.id||Number(d.amount)!==Number(o.total_kes))return send(res,503,{error:"Verification pending"});
if(!o.mpesa_merchant_request_id){const tracked=await db("orders?id=eq."+o.id+"&mpesa_merchant_request_id=is.null&mpesa_checkout_request_id=like.payhero-attempt:*&mpesa_status=in.(initiated,verification_pending)",{method:"PATCH",headers:{Prefer:"return=representation"},body:JSON.stringify({mpesa_merchant_request_id:ref,mpesa_status:"verification_pending"})});if(tracked.length!==1)return send(res,503,{error:"Reference tracking pending"});}
if(d.status==="SUCCESS"&&d.success===true&&c.MPESA_Reference&&d.provider_reference===c.MPESA_Reference&&Number(c.Amount)===Number(o.total_kes)&&Number(c.channel_id)===Number(e.PAYHERO_CHANNEL_ID)){
await db("orders?id=eq."+o.id+"&mpesa_merchant_request_id=eq."+encodeURIComponent(ref)+"&mpesa_status=in.(initiated,verification_pending)",{method:"PATCH",headers:{Prefer:"return=minimal"},body:JSON.stringify({status:"paid",mpesa_status:"paid",mpesa_receipt_number:d.provider_reference,mpesa_result_desc:"PayHero verified",payment_verified_at:new Date().toISOString()})});
}else if(d.status==="FAILED"&&req.body?.status===false){
await db("orders?id=eq."+o.id+"&mpesa_merchant_request_id=eq."+encodeURIComponent(ref)+"&mpesa_status=in.(initiated,verification_pending)",{method:"PATCH",headers:{Prefer:"return=minimal"},body:JSON.stringify({mpesa_status:"failed",mpesa_result_desc:"PayHero reports failed"})});
}else return send(res,503,{error:"Verification pending"});
return send(res,200,{ok:true});
}
const jwt=(req.headers.authorization||"").replace(/^Bearer /,"");const a=await fetch(base+"/auth/v1/user",{headers:{apikey:pub,Authorization:"Bearer "+jwt}});const u=await read(a,"auth");if(!a.ok||!u.id)return send(res,401,{error:"Sign in again."});
const id=String(req.body?.orderId||"");if(!/^[0-9a-f-]{36}$/i.test(id))return send(res,400,{error:"Invalid order"});
const [o]=await db("orders?id=eq."+id+"&user_id=eq."+u.id+"&select=id,total_kes,status,requires_manual_quote,mpesa_status,mpesa_merchant_request_id,mpesa_checkout_request_id");
if(!o||!["approved","payment_pending","waiting_for_payment"].includes(o.status)||o.requires_manual_quote||!Number.isSafeInteger(Number(o.total_kes))||Number(o.total_kes)<1)return send(res,403,{error:"Order not eligible"});
if(o.mpesa_status==="paid")return send(res,409,{error:"Already paid."});
if(req.body?.checkOnly){

if(!o.mpesa_merchant_request_id)return send(res,409,{error:"Previous payment requires manual verification."});
const v=await status(o.mpesa_merchant_request_id),d=v.data;if(!v.ok||d.reference!==o.mpesa_merchant_request_id||d.external_reference!==o.id||Number(d.amount)!==Number(o.total_kes))return send(res,409,{error:"Verification pending. Do not pay again."});
if(d.status==="SUCCESS"&&d.success===true&&d.provider_reference){
await db("orders?id=eq."+id+"&mpesa_merchant_request_id=eq."+encodeURIComponent(d.reference)+"&mpesa_status=in.(initiated,verification_pending)",{method:"PATCH",headers:{Prefer:"return=minimal"},body:JSON.stringify({status:"paid",mpesa_status:"paid",mpesa_receipt_number:d.provider_reference,mpesa_result_desc:"PayHero verified",payment_verified_at:new Date().toISOString()})});return send(res,200,{message:"PayHero confirmed payment."});}
if(d.status==="FAILED"){await db("orders?id=eq."+id+"&mpesa_merchant_request_id=eq."+encodeURIComponent(d.reference)+"&mpesa_status=in.(initiated,verification_pending)",{method:"PATCH",headers:{Prefer:"return=minimal"},body:JSON.stringify({mpesa_status:"failed",mpesa_result_desc:"PayHero reports failed"})});return send(res,200,{message:"Payment failed. Refresh before retrying."});}
return send(res,200,{message:"PayHero payment pending. Do not pay again."});
}
if(["initiated","verification_pending"].includes(o.mpesa_status))return send(res,409,{error:"Existing payment pending. Check status before retrying."});
const phone=String(req.body?.phone||"").replace(/[\s+()-]/g,"").replace(/^0/,"254");if(!/^254[17]\d{8}$/.test(phone))return send(res,400,{error:"Enter a valid Kenyan M-Pesa number."});
const claim=await db("orders?id=eq."+id+"&user_id=eq."+u.id+"&or=(mpesa_status.is.null,mpesa_status.in.(not_started,failed))",{method:"PATCH",headers:{Prefer:"return=representation"},body:JSON.stringify({mpesa_status:"initiated",mpesa_phone:phone,mpesa_merchant_request_id:null,mpesa_checkout_request_id:null})});if(claim.length!==1)return send(res,409,{error:"Another payment attempt is pending."});
const attempt=crypto.randomUUID(); const tracked=await db("orders?id=eq."+id+"&mpesa_status=eq.initiated",{method:"PATCH",headers:{Prefer:"return=representation"},body:JSON.stringify({mpesa_checkout_request_id:"payhero-attempt:"+attempt})});if(tracked.length!==1)return send(res,409,{error:"Payment attempt could not be tracked."});
const cb=new URL("/api/payments/payhero","https://novatrix-digital-seven.vercel.app");cb.searchParams.set("secret",e.PAYHERO_CALLBACK_SECRET);
const p=await fetch("https://backend.payhero.co.ke/api/v2/payments",{method:"POST",headers:ph,body:JSON.stringify({amount:Number(o.total_kes),phone_number:phone,channel_id:Number(e.PAYHERO_CHANNEL_ID),provider:"m-pesa",external_reference:id,callback_url:cb.toString()})});const d=await read(p,"PayHero STK");
if(!p.ok||d.success!==true||!d.reference){if(p.status>=400&&p.status<500){await db("orders?id=eq."+id+"&mpesa_status=eq.initiated",{method:"PATCH",headers:{Prefer:"return=minimal"},body:JSON.stringify({mpesa_status:"failed",mpesa_result_desc:String(d.error_message||"PayHero rejected request").slice(0,200)})});return send(res,400,{error:String(d.error_message||"PayHero rejected request").slice(0,200)});}return send(res,502,{error:"PayHero response uncertain. Contact support before retrying."});}
const saved=await db("orders?id=eq."+id+"&mpesa_status=eq.initiated",{method:"PATCH",headers:{Prefer:"return=representation"},body:JSON.stringify({mpesa_status:"verification_pending",mpesa_merchant_request_id:d.reference,mpesa_checkout_request_id:d.CheckoutRequestID||d.checkout_request_id||null})});if(saved.length!==1)return send(res,500,{error:"Prompt may have been sent. Contact support before retrying."});
return send(res,200,{message:"PayHero accepted the request. Check your phone. Payment remains pending."});
}catch(err){console.error("PayHero request failed",err?.message||"unknown");return send(res,503,{error:"Payment service unavailable. Do not retry until status is checked."});}
};