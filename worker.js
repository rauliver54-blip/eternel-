const upstream="https://ctipekgzdbnlrtqexabn.supabase.co/functions/v1/booking-api";
const publicKey="sb_publishable_rAIFPWhFXVSpfq4y1s7PCQ_HFFOmIkU";
const catalogQueries={
  address:"site_settings?select=setting_value&setting_key=eq.restaurant_address&is_public=eq.true",
  banner:"site_settings?select=setting_value,updated_at&setting_key=eq.hero_banner_url&is_public=eq.true",
  packages:"service_packages?select=id,name,description,contents,price,image_path,sort_order&is_active=eq.true&is_public=eq.true&order=sort_order.asc",
  extras:"extra_services?select=id,name,description,image_path,price,availability_note,sort_order&is_active=eq.true&is_public=eq.true&order=sort_order.asc",
  categories:"menu_categories?select=id,name,sort_order&is_active=eq.true&order=sort_order.asc",
  menu:"menu_items?select=id,category_id,name,description,price,is_included,is_premium,sort_order&is_active=eq.true&order=sort_order.asc",
  tables:"restaurant_tables?select=id,name,description,table_type,base_hourly_price,sort_order&is_active=eq.true&is_public=eq.true&order=sort_order.asc",
  photos:"table_photos?select=id,table_id,storage_path,sort_order,is_cover&is_public=eq.true&order=is_cover.desc,sort_order.asc"
};
async function upstreamFetch(url,options){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
 try{return await fetch(url,{...options,signal:controller.signal,redirect:"error"})}finally{clearTimeout(timer)}
}
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
export default {
 async fetch(request,env) {
  const url=new URL(request.url);
  if(url.pathname.startsWith("/api/catalog/")){
   if(request.method!=="GET")return json({error:"method_not_allowed"},405);
   const name=url.pathname.slice("/api/catalog/".length);
   if(!Object.prototype.hasOwnProperty.call(catalogQueries,name))return json({error:"unknown_catalog"},404);
   try{
    const r=await upstreamFetch(new URL("/rest/v1/"+catalogQueries[name],upstream).href,{headers:{apikey:publicKey,Accept:"application/json"}});
    const data=await r.json();
    return json(data,r.status);
   }catch(e){console.error("catalog upstream failure",name,e?.name);return json({error:"catalog_unavailable"},503)}
  }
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
   const result=await upstreamFetch(upstream,{method:"POST",headers:{"apikey":publicKey,"Content-Type":"application/json","Accept":"application/json","Origin":"https://eternel.top"},body:JSON.stringify(body)});
   let payload;try{payload=await result.json()}catch{return json({error:"booking_service_unavailable"},502)}
   return json(payload,result.status);
  }catch(e){console.error("booking proxy unavailable",e?.name);return json({error:"booking_service_unavailable"},503)}
 }
};
