module.exports=async(req,res)=>{
res.setHeader("Cache-Control","no-store");
const out=(s,b)=>res.status(s).json(b);
if(req.method!=="POST")return out(405,{error:"POST required"});
const env=process.env, base=(env.SUPABASE_URL||"").replace(/\/$/,""),key=env.SUPABASE_SECRET_KEY||env.SUPABASE_SERVICE_ROLE_KEY;
if(!base||!key||!env.PAYHERO_BASIC_TOKEN)return out(503,{error:"Payment configuration incomplete"});
const b=req.body||{}, p=b.response||{}, external=String(p.User_Reference||b.user_reference||b.external_reference||"");
if(!/^NOVA-[0-9a-f-]{36}$/i.test(external))return out(400,{error:"Invalid reference"});
const h={apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"};
try{
const q=await fetch(base+"/rest/v1/orders?payment_reference=eq."+encodeURIComponent(external)+"&select=id,total_kes,status,payment_reference,mpesa_checkout_request_id",{headers:h});const rows=await q.json();
if(!q.ok||!Array.isArray(rows)||rows.length!==1)return out(404,{error:"Order not found"});const o=rows[0];if(o.mpesa_checkout_request_id===null)return out(503,{error:"Payment reference not ready"});
const providerRef=o.mpesa_checkout_request_id;
const v=await fetch("https://backend.payhero.co.ke/api/v2/transaction-status?reference="+encodeURIComponent(providerRef),{headers:{Authorization:"Basic "+env.PAYHERO_BASIC_TOKEN}});const t=await v.json();
if(!v.ok)return out(503,{error:"Verification unavailable"});
if(String(t.reference)!==String(providerRef)||String(t.external_reference)!==external||Number(t.amount)!==Number(o.total_kes))return out(409,{error:"Payment mismatch"});
if(t.status==="QUEUED")return out(200,{received:true,status:"pending"});
if(t.status==="SUCCESS"&&t.success===true){
const receipt=String(t.provider_reference||t.third_party_reference||"");if(!receipt)return out(503,{error:"Receipt not available"});
const u=await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(o.id)+"&payment_reference=eq."+encodeURIComponent(external)+"&status=eq.payment_pending",{method:"PATCH",headers:{...h,Prefer:"return=representation"},body:JSON.stringify({status:"paid",mpesa_status:"paid",mpesa_receipt_number:receipt,payment_verified_at:new Date().toISOString()})});if(!u.ok)return out(503,{error:"Update unavailable"});return out(200,{received:true,status:"paid"});
}
if(t.status==="FAILED"){const u=await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(o.id)+"&status=eq.payment_pending&payment_reference=eq."+encodeURIComponent(external),{method:"PATCH",headers:h,body:JSON.stringify({mpesa_status:"failed"})});if(!u.ok)return out(503,{error:"Update unavailable"});return out(200,{received:true,status:"failed"});}
return out(503,{error:"Unknown status"});
}catch(e){console.error("Callback verification failed",e.message);return out(503,{error:"Verification unavailable"});}
};