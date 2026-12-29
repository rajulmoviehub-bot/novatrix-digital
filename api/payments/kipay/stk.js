const reply=(r,s,b)=>r.status(s).json(b);
const normalizePhone=value=>{const raw=String(value||"").replace(/[\\s+()-]/g,"");return raw.startsWith("0")?"254"+raw.slice(1):raw;};
async function token(env){
  const auth=Buffer.from(env.KIPAY_CONSUMER_KEY+":"+env.KIPAY_CONSUMER_SECRET).toString("base64");
  const r=await fetch("https://api.kipay.co.ke/oauth/v1/generate?grant_type=client_credentials",{headers:{Authorization:"Basic "+auth,Accept:"application/json"}});
  const d=await r.json().catch(()=>({}));
  if(!r.ok||!d.access_token)throw new Error("KiPay authentication failed");
  return d.access_token;
}
module.exports=async(req,res)=>{
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="POST"){res.setHeader("Allow","POST");return reply(res,405,{error:"POST required"});}
  const e=process.env,base=(e.SUPABASE_URL||"").replace(/\\/$/,""),pub=e.SUPABASE_PUBLISHABLE_KEY||e.SUPABASE_ANON_KEY,key=e.SUPABASE_SECRET_KEY||e.SUPABASE_SERVICE_ROLE_KEY;
  const required=["KIPAY_BUSINESS_SHORT_CODE","KIPAY_ACCOUNT_REFERENCE","KIPAY_CONSUMER_KEY","KIPAY_CONSUMER_SECRET","KIPAY_CALLBACK_URL"];
  if(!base||!pub||!key||required.some(k=>!e[k]))return reply(res,503,{error:"KiPay or secure order configuration is incomplete. Check production environment variables."});
  const expected="https://novatrix-digital-seven.vercel.app/api/payments/kipay/callback";
  if(e.KIPAY_CALLBACK_URL!==expected)return reply(res,503,{error:"KiPay callback URL does not match the deployed callback endpoint."});
  const jwt=(req.headers.authorization||"").replace(/^Bearer /,"");if(!jwt)return reply(res,401,{error:"Sign in required"});
  const h={apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"};
  try{
    const auth=await fetch(base+"/auth/v1/user",{headers:{apikey:pub,Authorization:"Bearer "+jwt}});
    const user=await auth.json().catch(()=>({}));if(!auth.ok||!user.id)return reply(res,401,{error:"Sign in again"});
    const body=req.body||{},id=String(body.order_id||""),phone=normalizePhone(body.phone);
    if(!/^[0-9a-f-]{36}$/i.test(id)||!/^254[17]\\d{8}$/.test(phone))return reply(res,400,{error:"Valid order ID and Kenyan M-Pesa phone required"});
    const q=await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(id)+"&user_id=eq."+encodeURIComponent(user.id)+"&select=id,order_number,total_kes,status,requires_manual_quote,payment_reference",{headers:h});
    const rows=await q.json().catch(()=>[]);if(!q.ok||!Array.isArray(rows)||!rows.length)return reply(res,404,{error:"Order not found"});
    const o=rows[0];if(o.requires_manual_quote||o.status!=="payment_pending"||o.payment_reference)return reply(res,409,{error:"Order is not eligible for payment"});
    const amount=Number(o.total_kes);if(!Number.isSafeInteger(amount)||amount<1)return reply(res,400,{error:"Invalid order amount"});
    const reference="NOVA-"+crypto.randomUUID();
    const lock=await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(id)+"&user_id=eq."+encodeURIComponent(user.id)+"&status=eq.payment_pending&payment_reference=is.null",{method:"PATCH",headers:{...h,Prefer:"return=representation"},body:JSON.stringify({payment_reference:reference,mpesa_status:"initiated",mpesa_phone:phone,mpesa_result_desc:"KiPay request is being initiated"})});
    const locked=await lock.json().catch(()=>[]);if(!lock.ok||!Array.isArray(locked)||!locked.length)return reply(res,409,{error:"Payment already initiated or order changed"});
    let data,request;
    try{
      const access=await token(e);
      request=await fetch("https://api.kipay.co.ke/mpesa/stkpush/v1/processrequest",{method:"POST",headers:{Authorization:"Bearer "+access,"Content-Type":"application/json"},body:JSON.stringify({
        BusinessShortCode:String(e.KIPAY_BUSINESS_SHORT_CODE),TransactionType:"CustomerPayBillOnline",Amount:amount,
        PartyA:phone,PhoneNumber:phone,PartyB:String(e.KIPAY_BUSINESS_SHORT_CODE),CallBackURL:e.KIPAY_CALLBACK_URL,
        AccountReference:String(e.KIPAY_ACCOUNT_REFERENCE),TransactionDesc:"NOVATRIX "+String(o.order_number||"order").slice(0,20)
      })});
      data=await request.json().catch(()=>({}));
    }catch(err){
      await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(id)+"&payment_reference=eq."+encodeURIComponent(reference),{method:"PATCH",headers:h,body:JSON.stringify({mpesa_status:"verification_pending",mpesa_result_desc:"KiPay request outcome unknown; check before retrying"})});
      return reply(res,502,{error:"KiPay could not confirm the request. Check My Orders before retrying."});
    }
    const checkout=String(data.CheckoutRequestID||"");
    if(!request.ok||String(data.ResponseCode)!=="0"||!checkout){
      await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(id)+"&payment_reference=eq."+encodeURIComponent(reference),{method:"PATCH",headers:h,body:JSON.stringify({mpesa_status:"failed",payment_reference:null,mpesa_phone:null,mpesa_result_desc:"KiPay rejected the STK request"})});
      console.error("KiPay STK rejected",{status:request.status,errorCode:data.errorCode||null});
      return reply(res,502,{error:String(data.errorMessage||data.ResponseDescription||"KiPay rejected the STK request").slice(0,180)});
    }
    const saved=await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(id)+"&payment_reference=eq."+encodeURIComponent(reference),{method:"PATCH",headers:{...h,Prefer:"return=representation"},body:JSON.stringify({mpesa_checkout_request_id:checkout,mpesa_merchant_request_id:String(data.MerchantRequestID||""),mpesa_status:"verification_pending",mpesa_result_desc:"STK sent; awaiting verified result"})});
    if(!saved.ok)return reply(res,503,{error:"STK was sent but order tracking could not be saved. Contact support; do not pay twice."});
    return reply(res,200,{message:"M-Pesa STK sent. Enter your PIN to approve.",status:"pending",reference:reference});
  }catch(err){console.error("KiPay STK error",err.message);return reply(res,502,{error:"Payment service temporarily unavailable. Check My Orders before retrying."});}
};