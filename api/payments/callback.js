const API="https://api.kipay.co.ke";
const normalize=v=>{const d=String(v||"").replace(/\D/g,"");return d.startsWith("0")?"254"+d.slice(1):d;};
const stamp=()=>new Date().toLocaleString("sv-SE",{timeZone:"Africa/Nairobi",hour12:false}).replace(/[- :]/g,"");
module.exports=async(req,res)=>{
res.setHeader("Cache-Control","no-store");const out=(s,b)=>res.status(s).json(b);
if(req.method!=="POST")return out(405,{error:"POST required"});
const e=process.env,base=(e.SUPABASE_URL||"").replace(/\/$/,""),key=e.SUPABASE_SECRET_KEY||e.SUPABASE_SERVICE_ROLE_KEY;
if(!base||!key||!e.KIPAY_CONSUMER_KEY||!e.KIPAY_CONSUMER_SECRET||!e.KIPAY_TILL_NUMBER)return out(503,{error:"Payment verification unavailable"});
const cb=req.body?.Body?.stkCallback;if(!cb?.CheckoutRequestID)return out(400,{error:"Invalid callback"});
const checkout=String(cb.CheckoutRequestID),h={apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",Prefer:"return=representation"};
const db=async(path,method="GET",body)=>{const r=await fetch(base+"/rest/v1/"+path,{method,headers:h,body:body?JSON.stringify(body):undefined});const j=await r.json();if(!r.ok)throw Error("Database request failed");return j;};
try{
const rows=await db("orders?mpesa_checkout_request_id=eq."+encodeURIComponent(checkout)+"&select=id,total_kes,status,payment_reference,mpesa_status,mpesa_phone,mpesa_merchant_request_id");
if(rows.length!==1)return out(503,{error:"Payment not yet matched; retry callback"});
const o=rows[0];if(o.mpesa_status==="paid")return out(200,{received:true,status:"paid"});
const basic=Buffer.from(e.KIPAY_CONSUMER_KEY+":"+e.KIPAY_CONSUMER_SECRET).toString("base64");
const ar=await fetch(API+"/oauth/v1/generate?grant_type=client_credentials",{headers:{Authorization:"Basic "+basic}});const auth=await ar.json();if(!ar.ok||!auth.access_token)throw Error("KiPay authentication failed");
const qr=await fetch(API+"/mpesa/stkpushquery/v1/query",{method:"POST",headers:{Authorization:"Bearer "+auth.access_token,"Content-Type":"application/json"},body:JSON.stringify({BusinessShortCode:String(e.KIPAY_TILL_NUMBER),Password:"",Timestamp:stamp(),CheckoutRequestID:checkout})});
const q=await qr.json();if(!qr.ok||String(q.ResponseCode)!=="0"||String(q.CheckoutRequestID)!==checkout||q.ResultCode===undefined)return out(503,{error:"KiPay verification pending"});
const match="orders?id=eq."+encodeURIComponent(o.id)+"&payment_reference=eq."+encodeURIComponent(o.payment_reference)+"&status=eq.payment_pending&mpesa_status=neq.paid";
if(String(q.ResultCode)!=="0"){
await db(match,"PATCH",{mpesa_status:"failed",mpesa_result_code:String(q.ResultCode),mpesa_result_desc:String(q.ResultDesc||"Payment not completed").slice(0,300)});
return out(200,{received:true,status:"failed"});
}
const items=cb.CallbackMetadata?.Item;if(!Array.isArray(items)||String(cb.ResultCode)!=="0")return out(503,{error:"Successful payment metadata not available"});
const val=n=>items.find(x=>x.Name===n)?.Value;
const receipt=String(val("MpesaReceiptNumber")||""),amount=Number(val("Amount")),phone=normalize(val("PhoneNumber"));
if(!receipt||amount!==Number(o.total_kes)||phone!==normalize(o.mpesa_phone)||(o.mpesa_merchant_request_id&&String(cb.MerchantRequestID)!==String(o.mpesa_merchant_request_id))){
await db(match,"PATCH",{mpesa_status:"verification_pending",mpesa_result_code:"CALLBACK_MISMATCH",mpesa_result_desc:"Payment details require manual review."});
return out(409,{error:"Payment details mismatch"});
}
const dup=await db("orders?mpesa_receipt_number=eq."+encodeURIComponent(receipt)+"&id=neq."+encodeURIComponent(o.id)+"&select=id&limit=1");
if(dup.length){await db(match,"PATCH",{mpesa_status:"verification_pending",mpesa_result_code:"DUPLICATE_RECEIPT",mpesa_result_desc:"Receipt already linked to another order."});return out(409,{error:"Duplicate receipt"});}
const updated=await db(match,"PATCH",{status:"paid",mpesa_status:"paid",mpesa_receipt_number:receipt,mpesa_result_code:"0",mpesa_result_desc:"Verified with KiPay STK Query and callback details.",payment_verified_at:new Date().toISOString()});
if(!updated.length)return out(503,{error:"Order state changed; retry callback"});
return out(200,{received:true,status:"paid"});
}catch(err){console.error("KiPay callback verification error",err.message);return out(503,{error:"Verification unavailable; retry callback"});}
};