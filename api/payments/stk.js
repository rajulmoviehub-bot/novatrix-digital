const crypto=require("crypto");
const API="https://api.kipay.co.ke";
const send=(res,status,data)=>res.status(status).json(data);
const normalize=v=>{const d=String(v||"").replace(/[\s+()-]/g,"");return /^0[17]\d{8}$/.test(d)?"254"+d.slice(1):/^[17]\d{8}$/.test(d)?"254"+d:/^254[17]\d{8}$/.test(d)?d:"";};
const stamp=()=>new Date().toLocaleString("sv-SE",{timeZone:"Africa/Nairobi",hour12:false}).replace(/[- :]/g,"");
async function token(){const auth=Buffer.from(process.env.KIPAY_CONSUMER_KEY+":"+process.env.KIPAY_CONSUMER_SECRET).toString("base64");const r=await fetch(API+"/oauth/v1/generate?grant_type=client_credentials",{headers:{Authorization:"Basic "+auth}});const j=await r.json();if(!r.ok||!j.access_token)throw Error("KiPay authentication failed");return j.access_token;}
module.exports=async(req,res)=>{
res.setHeader("Cache-Control","no-store");
if(req.method!=="POST")return send(res,405,{error:"POST required"});
const e=process.env,base=(e.SUPABASE_URL||"").replace(/\/$/,""),pub=e.SUPABASE_PUBLISHABLE_KEY||e.SUPABASE_ANON_KEY,key=e.SUPABASE_SECRET_KEY||e.SUPABASE_SERVICE_ROLE_KEY;
if(e.KIPAY_ENABLED!=="true"||!base||!pub||!key||!e.KIPAY_CONSUMER_KEY||!e.KIPAY_CONSUMER_SECRET||!e.KIPAY_TILL_NUMBER||!e.KIPAY_CALLBACK_URL)return send(res,503,{error:"KiPay is not enabled or payment configuration is incomplete."});
const jwt=(req.headers.authorization||"").replace(/^Bearer /,"");if(!jwt)return send(res,401,{error:"Sign in required"});
const h={apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"};
let orderId=null,ref=null,providerCalled=false;
const db=async(path,method="GET",body)=>{const r=await fetch(base+"/rest/v1/"+path,{method,headers:{...h,Prefer:"return=representation"},body:body?JSON.stringify(body):undefined});const j=await r.json();if(!r.ok)throw Error("Database request failed");return j;};
try{
const a=await fetch(base+"/auth/v1/user",{headers:{apikey:pub,Authorization:"Bearer "+jwt}});const user=await a.json();if(!a.ok||!user.id)return send(res,401,{error:"Sign in again"});
const id=String(req.body?.order_id||req.body?.orderId||""),phone=normalize(req.body?.phone||req.body?.phone_number);
if(!/^[0-9a-f-]{36}$/i.test(id)||!phone)return send(res,400,{error:"Valid order ID and Kenyan M-Pesa phone required"});
const rows=await db("orders?id=eq."+encodeURIComponent(id)+"&user_id=eq."+encodeURIComponent(user.id)+"&select=id,order_number,total_kes,status,requires_manual_quote,payment_reference");
const o=rows[0];if(!o)return send(res,404,{error:"Order not found"});if(o.requires_manual_quote||o.status!=="payment_pending"||o.payment_reference)return send(res,409,{error:"Order is not eligible for payment"});
const amount=Number(o.total_kes);if(!Number.isSafeInteger(amount)||amount<1)return send(res,400,{error:"Invalid order amount"});
const till=String(e.KIPAY_TILL_NUMBER);if(!/^\d{5,7}$/.test(till))return send(res,503,{error:"Invalid KiPay till configuration"});
ref="NOVA-"+crypto.randomUUID();orderId=id;
const locked=await db("orders?id=eq."+encodeURIComponent(id)+"&user_id=eq."+encodeURIComponent(user.id)+"&status=eq.payment_pending&payment_reference=is.null","PATCH",{payment_reference:ref,mpesa_status:"initiated",mpesa_phone:phone});
if(!locked.length)return send(res,409,{error:"Payment already initiated or order changed"});
const access=await token();const ts=stamp();
providerCalled=true;
const r=await fetch(API+"/mpesa/stkpush/v1/processrequest",{method:"POST",headers:{Authorization:"Bearer "+access,"Content-Type":"application/json"},body:JSON.stringify({BusinessShortCode:till,Password:"",Timestamp:ts,TransactionType:"CustomerBuyGoodsOnline",Amount:amount,PartyA:phone,PartyB:till,PhoneNumber:phone,CallBackURL:e.KIPAY_CALLBACK_URL,AccountReference:String(o.order_number||ref).slice(0,12),TransactionDesc:"NOVATRIX order payment"})});
const j=await r.json();if(!r.ok||String(j.ResponseCode)!=="0"||!j.CheckoutRequestID){await db("orders?id=eq."+encodeURIComponent(id)+"&payment_reference=eq."+encodeURIComponent(ref),"PATCH",{mpesa_status:"verification_pending",mpesa_result_desc:"Provider response requires reconciliation before retry."});return send(res,502,{error:"KiPay request not confirmed. Contact support before retrying."});}
await db("orders?id=eq."+encodeURIComponent(id)+"&payment_reference=eq."+encodeURIComponent(ref),"PATCH",{mpesa_status:"verification_pending",mpesa_checkout_request_id:String(j.CheckoutRequestID),mpesa_merchant_request_id:j.MerchantRequestID||null,mpesa_result_desc:"STK sent; awaiting verified payment."});
return send(res,200,{message:"STK Push sent. Check your phone.",reference:ref,status:"pending"});
}catch(err){console.error("KiPay initiation error",err.message);if(orderId&&ref&&!providerCalled){try{await db("orders?id=eq."+encodeURIComponent(orderId)+"&payment_reference=eq."+encodeURIComponent(ref),"PATCH",{mpesa_status:"failed",payment_reference:null,mpesa_phone:null,mpesa_result_desc:"Payment could not start."});}catch(_){}}return send(res,502,{error:"Payment initiation unavailable. Contact support before retrying."});}
};