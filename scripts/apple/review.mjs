import { sign } from 'node:crypto';

const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};
const keyId = required('APP_STORE_CONNECT_KEY_ID');
const key = required('APP_STORE_CONNECT_KEY_P8');
const issuer = process.env.APP_STORE_CONNECT_ISSUER_ID;
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
function token() {
  const now = Math.floor(Date.now() / 1000);
  const claims = { aud: 'appstoreconnect-v1', iat: now, exp: now + 300, ...(issuer ? { iss: issuer } : { sub: 'user' }) };
  const body = `${encode({ alg: 'ES256', kid: keyId, typ: 'JWT' })}.${encode(claims)}`;
  return `${body}.${sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}
async function get(path) {
  const response = await fetch(`https://api.appstoreconnect.apple.com/v1${path}`, {
    headers: { Authorization: `Bearer ${token()}` }, signal: AbortSignal.timeout(30_000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(`App Store Connect HTTP ${response.status}: ${JSON.stringify(result.errors?.map(e => [e.code, e.title]))}`);
  return result.data;
}
const appId = '6835715711';
const reviews = await get(`/apps/${appId}/reviewSubmissions?include=appStoreVersionForReview`);
const itemsByReview = await Promise.all(reviews.map(async review => ({
  review,
  items: await get(`/reviewSubmissions/${review.id}/items?include=appStoreVersion,inAppPurchaseVersion,subscriptionVersion,subscriptionGroupVersion`),
})));
for (const { review, items } of itemsByReview) {
  console.log('REVIEW', JSON.stringify({ id: review.id, platform: review.attributes.platform, state: review.attributes.state, submittedDate: review.attributes.submittedDate }));
  for (const item of items) {
    const relation = Object.entries(item.relationships ?? {}).find(([, value]) => value.data);
    console.log('ITEM', JSON.stringify({ state: item.attributes.state, type: relation?.[1].data.type, id: relation?.[1].data.id }));
    if (relation?.[1].data.type === 'appStoreVersions') {
      const version = await get(`/appStoreVersions/${relation[1].data.id}?include=build,appStoreVersionSubmission`);
      console.log('VERSION', JSON.stringify({ platform: version.attributes.platform, version: version.attributes.versionString, state: version.attributes.appStoreState, releaseType: version.attributes.releaseType, buildId: version.relationships.build?.data?.id }));
      for (const child of version.included ?? []) console.log('DETAIL', JSON.stringify({ type: child.type, state: child.attributes.processingState ?? child.attributes.state, build: child.attributes.version }));
    }
  }
}
