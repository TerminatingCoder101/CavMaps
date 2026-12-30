function validateApiUrl(value, production) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Set a valid API URL.'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('Invalid API URL.');
  const host=url.hostname.toLowerCase();
  const local=host.startsWith('[')||/^[0-9.]+$/.test(host)||host==='localhost'||host.endsWith('.localhost')||host.endsWith('.local')||host==='[::1]'||/^127\.|^10\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2[0-9]|3[01])\./.test(host)||host==='0.0.0.0'||host.startsWith('[fc')||host.startsWith('[fd')||host.startsWith('[fe80');
  if(production && (url.protocol!=='https:' || local)) throw new Error('Release builds require a public HTTPS API URL.');
  return url.toString().replace(/\/+$/, '');
}
module.exports={validateApiUrl};
