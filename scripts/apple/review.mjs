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
const ios='6a9efa7c-d42e-4e97-a4ca-3c06879cd0f3';
const versionId='655f6b45-a5f0-4c8d-bf9e-0e778d16d826';
const reviews=await api(app+'/reviewSubmissions?include=appStoreVersionForReview');
const draft=reviews.data.find(r=>r.id===ios && r.attributes.platform==='IOS');
assert(draft);
for(const r of reviews.data) console.log('REVIEW',r.attributes.platform,r.id,r.attributes.state);
assert.equal(draft.attributes.state,'READY_FOR_REVIEW');
const checkVersion=async()=>{
 const {data:final,included}=await api('/v1/appStoreVersions/'+versionId+'?include=build,appStoreReviewDetail');
 assert.equal(final.attributes.releaseType,'MANUAL');
 assert.equal(final.attributes.platform,'IOS');
 assert.equal(final.attributes.versionString,'1.0.0');
 const build=included.find(x=>x.type==='builds');
 assert.equal(build.attributes.version,'78.1');
 assert.equal(build.attributes.processingState,'VALID');
 assert(included.find(x=>x.type==='appStoreReviewDetails')?.attributes.notes?.length>80);
 console.log('VERSION',final.attributes.appStoreState,final.attributes.releaseType,build.attributes.version,'review notes present');
};
await checkVersion();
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
const batch=products.filter(p=>!p.group);
for(const product of batch) assert.equal(product.screenshot.attributes.assetDeliveryState.state,'COMPLETE');
const current=async()=> (await api('/v1/reviewSubmissions/'+ios+'/items?include=appStoreVersion,subscriptionVersion,inAppPurchaseVersion,subscriptionGroupVersion')).data;
const desired=products.map(p=>p.editions[0].id).sort();
const verify=async(withVersion)=>{
  const items=await current();
  const related=items.flatMap(i=>Object.values(i.relationships).filter(r=>r.data).map(r=>r.data.id)).sort();
  assert.deepEqual(related,withVersion?[versionId,...desired].sort():desired);
  assert(items.every(i=>i.attributes.state==='READY_FOR_REVIEW'));
  console.log('CHECKED',items.length);
};
if(!(await current()).some(i=>i.relationships.appStoreVersion?.data?.id===versionId)){
await verify(false);
const relationships={reviewSubmission:relate('reviewSubmissions',ios),appStoreVersion:relate('appStoreVersions',versionId)};
const added=await api('/v1/reviewSubmissionItems','POST',{type:'reviewSubmissionItems',relationships});
console.log('VERSION',added.data.attributes.state);
}
await verify(true);
await checkVersion();
const sent=await api('/v1/reviewSubmissions/'+ios,'PATCH',{type:'reviewSubmissions',id:ios,attributes:{submitted:true}});
console.log('SUBMITTED',ios,sent.data.attributes.state);

await delay(3000);
const verified=await api(app+'/reviewSubmissions?include=appStoreVersionForReview');
for(const r of verified.data) console.log('FINAL',r.attributes.platform,r.id,r.attributes.state,r.attributes.submittedDate);
for(const v of verified.included??[])console.log('FINAL VERSION',v.attributes.platform,v.attributes.versionString,v.attributes.appStoreState,v.attributes.releaseType);
await checkVersion();
