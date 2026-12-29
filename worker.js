const upstream="https://ctipekgzdbnlrtqexabn.supabase.co/functions/v1/booking-api";
const publicKey="sb_publishable_rAIFPWhFXVSpfq4y1s7PCQ_HFFOmIkU";
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
export default {
 async fetch(request,env) {
  const url=new URL(request.url);
  if(url.pathname!=="/api/booking")return env.ASSETS.fetch(request);
  if(request.method!=="POST")return json({error:"method_not_allowed"},405);
  if(request.headers.get("Origin")&&request.headers.get("Origin")!==url.origin)return json({error:"origin_not_allowed"},403);
  if(!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json"))return json({error:"invalid_content_type"},415);
  if(Number(request.headers.get("Content-Length")||0)>16384)return json({error:"request_too_large"},413);
  try{
   const reader=request.body?.getReader();if(!reader)return json({error:"invalid_request"},400);
   let length=0;const chunks=[];while(true){const {value,done}=await reader.read();if(done)break;length+=value.length;if(length>16384){await reader.cancel();return json({error:"request_too_large"},413)}chunks.push(value)}
   const data=new Uint8Array(length);let offset=0;for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.length}
   let body;try{body=JSON.parse(new TextDecoder().decode(data))}catch{return json({error:"invalid_request"},400)}
   if(!body||!["config","slots","quote","create_booking"].includes(body.action))return json({error:"unknown_action"},400);
   const result=await fetch(upstream,{method:"POST",headers:{"apikey":publicKey,"Content-Type":"application/json"},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(25000)});
   let payload;try{payload=await result.json()}catch{return json({error:"booking_service_unavailable"},502)}
   return json(payload,result.status);
  }catch(e){console.error("booking proxy unavailable",e?.name);return json({error:"booking_service_unavailable"},503)}
 }
};
