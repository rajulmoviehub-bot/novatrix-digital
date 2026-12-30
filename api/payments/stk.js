const crypto = require("node:crypto");
const kipayReply=(r,s,b)=>r.status(s).json(b);
const normalizePhone=value=>{const raw=String(value||"").replace(/[\s+()-]/g,"");return raw.startsWith("0")?"254"+raw.slice(1):raw;};
async function token(env){
  const key=String(env.KIPAY_CONSUMER_KEY||"").trim(), secret=String(env.KIPAY_CONSUMER_SECRET||"").trim();
  if(!key||!secret||key.includes(":")){const err=new Error("KiPay credential format invalid");err.status=400;throw err;}
  const auth=Buffer.from(key+":"+secret,"utf8").toString("base64");
  const r=await fetch("https://api.kipay.co.ke/oauth/v1/generate?grant_type=client_credentials",{headers:{Authorization:"Basic "+auth,Accept:"application/json"}});
  const raw=await r.text().catch(()=>"");
  let d={};try{d=raw?JSON.parse(raw):{};}catch{}
  if(!r.ok||!d.access_token){
    const code=String(d.errorCode||d.error_code||"").replace(/[^a-zA-Z0-9_.-]/g,"").slice(0,40);
    const message=String(d.errorMessage||d.error_description||d.message||"").replace(/[\\r\\n]/g," ").slice(0,100);
    const err=new Error("KiPay OAuth HTTP "+r.status+(code?" code "+code:"")+(message?" "+message:""));
    err.status=r.status;err.providerCode=code;err.providerMessage=message;throw err;
  }
  return d.access_token;
}
async function handleKipay(req,res){
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="POST"){res.setHeader("Allow","POST");return kipayReply(res,405,{error:"POST required"});}
  const e=process.env,base=(e.SUPABASE_URL||"").replace(/\/$/,""),pub=e.SUPABASE_PUBLISHABLE_KEY||e.SUPABASE_ANON_KEY,key=e.SUPABASE_SECRET_KEY||e.SUPABASE_SERVICE_ROLE_KEY;
  const required=["KIPAY_BUSINESS_SHORT_CODE","KIPAY_ACCOUNT_REFERENCE","KIPAY_CONSUMER_KEY","KIPAY_CONSUMER_SECRET","KIPAY_CALLBACK_URL"];
  if(!base||!pub||!key||required.some(k=>!e[k]))return kipayReply(res,503,{error:"KiPay or secure order configuration is incomplete. Check production environment variables."});
  const expected="https://novatrix-digital-seven.vercel.app/api/payments/kipay/callback";
  if(e.KIPAY_CALLBACK_URL!==expected)return kipayReply(res,503,{error:"KiPay callback URL does not match the deployed callback endpoint."});
  const jwt=(req.headers.authorization||"").replace(/^Bearer /,"");if(!jwt)return kipayReply(res,401,{error:"Sign in required"});
  const h={apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"};
  try{
    const auth=await fetch(base+"/auth/v1/user",{headers:{apikey:pub,Authorization:"Bearer "+jwt}});
    const user=await auth.json().catch(()=>({}));if(!auth.ok||!user.id)return kipayReply(res,401,{error:"Sign in again"});
    const body=req.body||{},id=String(body.order_id||body.orderId||""),phone=normalizePhone(body.phone||body.phone_number);
    if(!/^[0-9a-f-]{36}$/i.test(id)||!/^254[17]\d{8}$/.test(phone))return kipayReply(res,400,{error:"Valid order ID and Kenyan M-Pesa phone required"});
    const q=await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(id)+"&user_id=eq."+encodeURIComponent(user.id)+"&select=id,order_number,total_kes,status,requires_manual_quote,payment_reference",{headers:h});
    const rows=await q.json().catch(()=>[]);if(!q.ok||!Array.isArray(rows)||!rows.length)return kipayReply(res,404,{error:"Order not found"});
    const o=rows[0];if(o.requires_manual_quote||o.status!=="payment_pending"||o.payment_reference)return kipayReply(res,409,{error:"Order is not eligible for payment"});
    const amount=Number(o.total_kes);if(!Number.isSafeInteger(amount)||amount<1)return kipayReply(res,400,{error:"Invalid order amount"});
    const reference="NOVA-"+crypto.randomUUID();
    const lock=await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(id)+"&user_id=eq."+encodeURIComponent(user.id)+"&status=eq.payment_pending&payment_reference=is.null",{method:"PATCH",headers:{...h,Prefer:"return=representation"},body:JSON.stringify({payment_reference:reference,mpesa_status:"initiated",mpesa_phone:phone,mpesa_result_desc:"KiPay request is being initiated"})});
    const locked=await lock.json().catch(()=>[]);if(!lock.ok||!Array.isArray(locked)||!locked.length)return kipayReply(res,409,{error:"Payment already initiated or order changed"});
    let data,request,stage="oauth";
    try{
      const access=await token(e);
      stage="stk_push";
      request=await fetch("https://api.kipay.co.ke/mpesa/stkpush/v1/processrequest",{method:"POST",headers:{Authorization:"Bearer "+access,"Content-Type":"application/json"},body:JSON.stringify({
        BusinessShortCode:String(e.KIPAY_BUSINESS_SHORT_CODE),TransactionType:"CustomerPayBillOnline",Amount:amount,
        PartyA:phone,PhoneNumber:phone,PartyB:String(e.KIPAY_BUSINESS_SHORT_CODE),CallBackURL:e.KIPAY_CALLBACK_URL,
        AccountReference:String(e.KIPAY_ACCOUNT_REFERENCE),TransactionDesc:"NOVATRIX "+String(o.order_number||"order").slice(0,20)
      })});
      data=await request.json().catch(()=>({}));
    }catch(err){
      const safeReason=String(err&&err.message||"Network request failed").replace(/[\\r\\n]/g," ").slice(0,140);
      const oauthDenied=stage==="oauth"&&Number(err&&err.status)>=400&&Number(err&&err.status)<500;
      console.error("KiPay initiation failure",{stage,name:err&&err.name||"Error",httpStatus:Number(err&&err.status)||null,providerCode:err&&err.providerCode||null,reason:"OAuth provider rejected authentication or account access"});
      const patch=oauthDenied
        ?{mpesa_status:"failed",payment_reference:null,mpesa_phone:null,mpesa_result_desc:("KiPay OAuth denied HTTP "+err.status+(err.providerCode?" "+err.providerCode:"")+"; no STK request was sent. Check Live credential environment and account approval.").slice(0,240)}
        :{mpesa_status:"verification_pending",mpesa_result_desc:("KiPay "+stage+" failed: "+safeReason+"; check KiPay Transactions before retrying").slice(0,240)};
      await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(id)+"&payment_reference=eq."+encodeURIComponent(reference),{method:"PATCH",headers:h,body:JSON.stringify(patch)});
      if(oauthDenied){
        const msg=Number(err.status)===403
          ?"KiPay denied Live API access (HTTP 403). No STK was sent. KiPay must confirm that the Aeromophic Works account is approved and active for Live collections, and that these are Live credentials."
          :"KiPay rejected the OAuth credentials (HTTP "+err.status+"). No STK was sent. Check that the Consumer Key and Secret belong to Live credentials.";
        return kipayReply(res,502,{error:msg,payment_status:"failed",safe_to_retry_after_fix:true});
      }
      return kipayReply(res,502,{error:stage==="oauth"?"Could not connect to KiPay authentication. No STK confirmation was received; check KiPay Transactions before retrying.":"Connection to KiPay was interrupted while sending STK. Check KiPay Live Transactions before retrying; the order remains pending verification."});
    }
    const checkout=String(data.CheckoutRequestID||"");
    if(!request.ok||String(data.ResponseCode)!=="0"||!checkout){
      const definite=request.status>=400&&request.status<500;
      const patch=definite?{mpesa_status:"failed",payment_reference:null,mpesa_phone:null,mpesa_result_desc:"KiPay rejected the STK request"}:{mpesa_status:"verification_pending",mpesa_result_desc:"KiPay response uncertain; reconcile before retrying"};
      const updated=await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(id)+"&payment_reference=eq."+encodeURIComponent(reference),{method:"PATCH",headers:h,body:JSON.stringify(patch)});
      if(!updated.ok)return kipayReply(res,503,{error:"Payment state could not be saved. Do not retry until support checks."});
      const providerCode=String(data.errorCode||data.error_code||"").slice(0,40);
      console.error("KiPay STK response",{status:request.status,errorCode:providerCode||null,definite});
      return kipayReply(res,502,{error:definite?"KiPay rejected the STK request.":"KiPay response uncertain. Check Live transactions before retrying.",payment_status:definite?"failed":"verification_pending"});
    }
    const saved=await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(id)+"&payment_reference=eq."+encodeURIComponent(reference),{method:"PATCH",headers:{...h,Prefer:"return=representation"},body:JSON.stringify({mpesa_checkout_request_id:checkout,mpesa_merchant_request_id:String(data.MerchantRequestID||""),mpesa_status:"verification_pending",mpesa_result_desc:"STK sent; awaiting verified result"})});
    if(!saved.ok)return kipayReply(res,503,{error:"STK was sent but order tracking could not be saved. Contact support; do not pay twice."});
    return kipayReply(res,200,{message:"M-Pesa STK sent. Enter your PIN to approve.",status:"pending",reference:reference});
  }catch(err){console.error("KiPay STK error",err.message);return kipayReply(res,502,{error:"Payment service temporarily unavailable. Check My Orders before retrying."});}
};

const payheroReply=(r,s,b)=>r.status(s).json(b);
async function handlePayhero(req,res){
res.setHeader("Cache-Control","no-store");
if(req.method!=="POST")return payheroReply(res,405,{error:"POST required"});
const env=process.env, base=(env.SUPABASE_URL||"").replace(/\/$/,""), pub=env.SUPABASE_PUBLISHABLE_KEY||env.SUPABASE_ANON_KEY, key=env.SUPABASE_SECRET_KEY||env.SUPABASE_SERVICE_ROLE_KEY;
if(!base||!pub||!key||!env.PAYHERO_BASIC_TOKEN||!env.PAYHERO_CHANNEL_ID)return payheroReply(res,503,{error:"Payment configuration incomplete"});
const jwt=(req.headers.authorization||"").replace(/^Bearer /,"");if(!jwt)return payheroReply(res,401,{error:"Sign in required"});
const headers={apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"};
try{
const a=await fetch(base+"/auth/v1/user",{headers:{apikey:pub,Authorization:"Bearer "+jwt}});const user=await a.json();if(!a.ok||!user.id)return payheroReply(res,401,{error:"Sign in again"});
const b=req.body||{}, id=String(b.order_id||b.orderId||""), raw=String(b.phone||b.phone_number||"").replace(/[\s+()-]/g,"");const phone=raw.startsWith("0")?"254"+raw.slice(1):raw;
if(!/^[0-9a-f-]{36}$/i.test(id)||!/^254[17]\d{8}$/.test(phone))return payheroReply(res,400,{error:"Valid order ID and Kenyan M-Pesa phone required"});
const q=await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(id)+"&user_id=eq."+encodeURIComponent(user.id)+"&select=id,order_number,total_kes,status,requires_manual_quote,payment_reference",{headers});const rows=await q.json();if(!q.ok||!Array.isArray(rows)||!rows.length)return payheroReply(res,404,{error:"Order not found"});const o=rows[0];if(o.requires_manual_quote||o.status!=="payment_pending"||o.payment_reference)return payheroReply(res,409,{error:"Order is not eligible for payment"});const amount=Number(o.total_kes);if(!Number.isInteger(amount)||amount<1)return payheroReply(res,400,{error:"Invalid order amount"});
const ref="NOVA-"+crypto.randomUUID();
const lock=await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(id)+"&user_id=eq."+encodeURIComponent(user.id)+"&status=eq.payment_pending&payment_reference=is.null",{method:"PATCH",headers:{...headers,Prefer:"return=representation"},body:JSON.stringify({payment_reference:ref,mpesa_status:"initiated",mpesa_phone:phone})});const locked=await lock.json();if(!lock.ok||!Array.isArray(locked)||!locked.length)return payheroReply(res,409,{error:"Payment already initiated or order changed"});
const cb="https://novatrix-digital-seven.vercel.app/api/payments/callback";
const p=await fetch("https://backend.payhero.co.ke/api/v2/payments",{method:"POST",headers:{Authorization:"Basic "+env.PAYHERO_BASIC_TOKEN,"Content-Type":"application/json"},body:JSON.stringify({amount,phone_number:"0"+phone.slice(3),channel_id:Number(env.PAYHERO_CHANNEL_ID),provider:"m-pesa",external_reference:ref,callback_url:cb})});const data=await p.json().catch(()=>({}));const providerRef=data.reference||data.transaction_reference||null;const providerMessage=String(data.error_message||data.message||data.error||"").slice(0,180);const accepted=p.ok&&data.success!==false&&!!providerRef;const definiteReject=!p.ok||data.success===false;
const updateBody=accepted?{mpesa_status:"verification_pending",mpesa_checkout_request_id:providerRef,mpesa_result_desc:"Awaiting customer payment"}:definiteReject?{mpesa_status:"failed",payment_reference:null,mpesa_checkout_request_id:null,mpesa_phone:null,mpesa_result_desc:"PayHero rejected the payment request"}:{mpesa_status:"verification_pending",mpesa_result_desc:"Payment request outcome is being checked; do not retry yet"};
const update=await fetch(base+"/rest/v1/orders?id=eq."+encodeURIComponent(id)+"&payment_reference=eq."+encodeURIComponent(ref),{method:"PATCH",headers,body:JSON.stringify(updateBody)});
if(!accepted||!update.ok){console.error("PayHero STK rejected",{http_status:p.status,error_code:data.error_code||null,error_message:providerMessage||null,db_update_ok:update.ok});return payheroReply(res,502,{error:definiteReject?(providerMessage||"M-Pesa request was rejected. Check PayHero channel and wallet, then try again."):"Payment initiation could not be confirmed. Contact support before retrying.",reference:ref});}
return payheroReply(res,200,{message:"Payment request sent. Check your phone.",reference:ref,status:"pending"});
}catch(e){console.error("Payment initiation failed",e.message);return payheroReply(res,502,{error:"Payment service unavailable. Contact support before retrying."});}
};

// KiPay is the sole checkout gateway; never silently route live orders elsewhere.
module.exports=async(req,res)=>handleKipay(req,res);
