import { createHash, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

const keyId = required('APP_STORE_CONNECT_KEY_ID');
const key = required('APP_STORE_CONNECT_KEY_P8');
const issuer = process.env.APP_STORE_CONNECT_ISSUER_ID;
function token() {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const claims = { aud: 'appstoreconnect-v1', iat: now, exp: now + 300, ...(issuer ? { iss: issuer } : { sub: 'user' }) };
  const body = `${encode({ alg: 'ES256', kid: keyId, typ: 'JWT' })}.${encode(claims)}`;
  return `${body}.${sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}
import assert from 'node:assert/strict';
async function api(path, method='GET', data) {
  const response = await fetch('https://api.appstoreconnect.apple.com'+path, {
    method, headers:{Authorization:'Bearer '+token(),'Content-Type':'application/json'},
    body:data?JSON.stringify({data}):undefined,signal:AbortSignal.timeout(30000)
  });
  const result=await response.json();
  if(!response.ok) {
    console.log(method,path,response.status,result.errors?.map(e=>[e.code,e.title,e.detail?.replace(/https?:\S+/g,'URL').slice(0,300)]));
    throw new Error('App Store Connect request failed');
  }
  return result;
}
const app='/v1/apps/6835715711';
assert.equal((await api(app)).data.attributes.bundleId,'live.cohub.ios');
const refs={IOS:'0ff514a0-5179-4de4-9a66-5ce07632894c',MAC_OS:'c29827db-0353-4d8f-bb84-fed9d73dd5cd'};
const versions=await api(app+'/appStoreVersions?include=build');
const reviews=await api(app+'/reviewSubmissions?include=appStoreVersionForReview');
const states={};
for (const [platform,id] of Object.entries(refs)) {
  const review=reviews.data.find(r=>r.id===id && r.attributes.platform===platform);
  assert(review);
  const items=(await api('/v1/reviewSubmissions/'+id+'/items?include=appStoreVersion,subscriptionVersion,inAppPurchaseVersion,subscriptionGroupVersion')).data;
  const item=items.find(i=>i.relationships.appStoreVersion?.data);
  const version=versions.data.find(v=>v.id===item?.relationships.appStoreVersion.data.id);
  const build=versions.included.find(b=>b.id===version?.relationships.build.data?.id);
  console.log(platform,review.attributes.state,version?.attributes.versionString,version?.attributes.releaseType,version?.attributes.appStoreState,build?.attributes.version,build?.attributes.processingState);
  for(const i of items) console.log('ITEM',platform,i.attributes.state,...Object.values(i.relationships).filter(r=>r.data).map(r=>r.data.type+' '+r.data.id));
  assert.equal(version.attributes.platform,platform);
  assert.equal(version.attributes.releaseType,'MANUAL');
  assert.equal(version.attributes.versionString,'1.0.0');
  assert.equal(build.attributes.version,'78.1');
  assert.equal(build.attributes.processingState,'VALID');
  states[platform]={review,item,items};
}
const ids=['6846996033','6846996236','6846995699','6846996055','6846995383','6846995225','6846995111','6846995585','6846995766','22703421'];
const products=[];
for(const [i,id] of ids.entries()){
  const group=i===9, sub=i<5;
  const path=(group?'/v1/subscriptionGroups/':sub?'/v1/subscriptions/':'/v2/inAppPurchases/')+id;
  const {data,included=[]}=await api(path+'?include=versions'+(group?'':',appStoreReviewScreenshot'));
  if(!group) assert(data.attributes.productId.startsWith('live.cohub.ios.'));
  const screenshot=included.find(x=>x.type.endsWith('Screenshots'));
  const editions=included.filter(x=>x.type.endsWith('Versions'));
  console.log('PRODUCT',id,data.attributes.productId??'group',data.attributes.state,screenshot?.attributes.assetDeliveryState?.state??'-',...editions.map(v=>v.id+' '+v.attributes.state));
  products.push({id,group,sub,path,screenshot,editions});
}

const relate=(type,id)=>({data:{type,id}});

for(const r of reviews.data) console.log('REVIEW',r.attributes.platform,r.id,r.attributes.state);
async function submit(platform) {
  const {review,items}=states[platform];
  if(['WAITING_FOR_REVIEW','IN_REVIEW'].includes(review.attributes.state))return;
  assert(['UNRESOLVED_ISSUES','READY_FOR_REVIEW'].includes(review.attributes.state));
  assert.equal(items.length,1);
  assert.equal(items[0].attributes.state,'READY_FOR_REVIEW');
  const result=await api('/v1/reviewSubmissions/'+review.id,'PATCH',{type:review.type,id:review.id,attributes:{submitted:true}});
  console.log('SUBMITTED',platform,result.data.id,result.data.attributes.state);
}
await submit('MAC_OS');
const batch=products.filter(p=>!p.group);
for(const product of batch) assert.equal(product.screenshot.attributes.assetDeliveryState.state,'COMPLETE');
const ios=refs.IOS;
const current=async()=> (await api('/v1/reviewSubmissions/'+ios+'/items?include=appStoreVersion,subscriptionVersion,inAppPurchaseVersion,subscriptionGroupVersion')).data;
for (const product of [...batch,products[9]]) {
  const {id,group,sub,path}=product;
  const data=(await api(path+'?include=versions'));
  const editions=data.included.filter(v=>v.type.endsWith('Versions'));
  assert.equal(editions.length,1);
  const version=editions[0];
  const name=group?'subscriptionGroupVersion':sub?'subscriptionVersion':'inAppPurchaseVersion';
  assert.equal(version.type,name+'s');
  console.log('PREPARE',id,data.data.attributes.state,version.attributes.state);
  if((await current()).some(i=>i.relationships[name]?.data?.id===version.id)) continue;
  const relationships={reviewSubmission:relate('reviewSubmissions',ios),[name]:relate(version.type,version.id)};
  const result=await api('/v1/reviewSubmissionItems','POST',{type:'reviewSubmissionItems',relationships});
  console.log('ATTACHED',id,result.data.attributes.state);
}
