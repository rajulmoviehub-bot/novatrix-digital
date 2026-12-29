module.exports=async(req,res)=>{
res.setHeader("Cache-Control","no-store");
if(req.method!=="GET"){res.setHeader("Allow","GET");return res.status(405).json({error:"Method not allowed"});}
const e=process.env,has=n=>Boolean(e[n]);
const supabase=has("SUPABASE_URL")&&(has("SUPABASE_PUBLISHABLE_KEY")||has("SUPABASE_ANON_KEY"))&&(has("SUPABASE_SECRET_KEY")||has("SUPABASE_SERVICE_ROLE_KEY"));
const required=["KIPAY_CONSUMER_KEY","KIPAY_CONSUMER_SECRET","KIPAY_TILL_NUMBER","KIPAY_CALLBACK_URL"];
const missing=required.filter(n=>!has(n));
return res.status(200).json({service:"NOVATRIX DIGITAL",configOnly:true,checks:{secureOrderApi:supabase,kipayConfigured:missing.length===0,kipayEnabled:e.KIPAY_ENABLED==="true",paymentReadyForTesting:supabase&&missing.length===0&&e.KIPAY_ENABLED==="true"},missingKipay:missing,message:"Configuration only. Does not verify credentials, destination approval, database, callbacks or real payments."});
};