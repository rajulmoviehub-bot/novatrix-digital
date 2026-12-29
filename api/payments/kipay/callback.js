const out=(res,status,body)=>res.status(status).json(body);
const norm=value=>String(value||"").replace(/[^0-9]/g,"").replace(/^0/,"254");
async function getToken(e){
  const basic=Buffer.from(e.KIPAY_CONSUMER_KEY+":"+e.KIPAY_CONSUMER_SECRET).toString("base64");
  const r=await fetch("https://api.kipay.co.ke/oauth/v1/generate?grant_type=client_credentials",{headers:{Authorization:"Basic "+basic,Accept:"application/json"}});
  const d=await r.json().catch(()=>({}));if(!r.ok||!d.access_token)throw new Error("KiPay token unavailable");return d.access_token;
}
module.exports=async(req,res)=>{
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="POST"){res.setHeader("Allow","POST");return out(res,405,{error:"POST required"});}
  const e=process.env,base=(e.SUPABASE_URL||"").replace(/\\/$/,""),key=e.SUPABASE_SECRET_KEY||e.SUPABASE_SERVICE_ROLE_KEY;
  if(!base||!key||!e.KIPAY_CONSUMER_KEY||!e.KIPAY_CONSUMER_SECRET||!e.KIPAY_BUSINESS_SHORT_CODE)return out(res,503,{error:"Callback verification configuration incomplete"});
  const cb=req.body?.Body?.stkCallback,checkout=String(cb?.CheckoutRequestID||"");
  if(!cb||!checkout)return out(res,400,{error:"Invalid KiPay callback"});
  const h={apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"};
  try{
    const q=await fetch(base+"/rest/v1/orders?mpesa_checkout_request_id=eq."+encodeURIComponent(checkout)+"&select=id,total_kes,status,payment_reference,mpesa_status,mpesa_phone,mpesa_checkout_request_id",{headers:h});
    const rows=await q.json().catch(()=>[]);if(!q.ok||!Array.isArray(rows)||rows.length!==1)return out(res,404,{error:"Matching order not found"});
    const order=rows[0];
    if(order.mpesa_status==="paid"||order.status==="paid")return out(res,200,{received:true,status:"paid"});
    if(order.status!=="payment_pending"||!order.payment_reference)return out(res,409,{error:"Order is not awaiting payment"});
    const access=await getToken(e);
    const verify=await fetch("https://api.kipay.co.ke/mpesa/stkpushquery/v1/query",{method:"POST",headers:{Authorization:"Bearer "+access,"Content-Type":"application/json"},body:JSON.stringify({BusinessShortCode:String(e.KIPAY_BUSINESS_SHORT_CODE),CheckoutRequestID:checkout})});
    const result=await verify.json().catch(()=>({}));
    if(!verify.ok||String(result.CheckoutRequestID||checkout)!==checkout)return out(res,503,{error:"KiPay verification is temporarily unavailable"});
    const code=String(result.ResultCode??"");
    if(code==="500.001.1001"||!code)return out(res,503,{error:"Payment is still processing"});
    const callbackCode=String(cb.ResultCode??"");
    if(code==="0"){
      if(callbackCode!=="0")return out(res,503,{error:"Callback and KiPay verification results do not match"});
      const items=Array.isArray(cb.CallbackMetadata?.Item)?cb.CallbackMetadata.Item:[];
      const value=name=>items.find(x=>x.Name===name)?.Value;
      const amount=Number(value("Amount")),receipt=String(value("MpesaReceiptNumber")||""),phone=norm(value("PhoneNumber"));
      if(amount!==Number(order.total_kes)||!receipt)return out(res,409,{error:"Verified payment amount or receipt does not match the order"});
      if(order.mpesa_phone&&phone&&norm(order.mpesa_phone)!==phone)return out(res,409,{error:"Payment phone does not match the order"});
      const update=await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(order.id)+"&payment_reference=eq."+encodeURIComponent(order.payment_reference)+"&mpesa_checkout_request_id=eq."+encodeURIComponent(checkout)+"&status=eq.payment_pending",{method:"PATCH",headers:{...h,Prefer:"return=representation"},body:JSON.stringify({status:"paid",mpesa_status:"paid",mpesa_receipt_number:receipt,mpesa_result_code:"0",mpesa_result_desc:"Payment verified by KiPay STK Query",payment_verified_at:new Date().toISOString()})});
      const changed=await update.json().catch(()=>[]);
      if(!update.ok)return out(res,503,{error:"Database update failed; KiPay will retry the callback"});
      if(!Array.isArray(changed)||!changed.length)return out(res,200,{received:true,status:"already_processed"});
      return out(res,200,{received:true,status:"paid"});
    }
    if(callbackCode!==code)return out(res,503,{error:"Callback and KiPay verification results do not match"});
    const failed=await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(order.id)+"&payment_reference=eq."+encodeURIComponent(order.payment_reference)+"&status=eq.payment_pending",{method:"PATCH",headers:h,body:JSON.stringify({mpesa_status:"failed",mpesa_result_code:code,mpesa_result_desc:String(result.ResultDesc||cb.ResultDesc||"Payment not completed").slice(0,250)})});
    if(!failed.ok)return out(res,503,{error:"Could not save payment result"});
    return out(res,200,{received:true,status:"failed"});
  }catch(err){console.error("KiPay callback verification failed",err.message);return out(res,503,{error:"Callback verification unavailable; retry later"});}
};