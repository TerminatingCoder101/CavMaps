const { withAndroidManifest } = require('expo/config-plugins');
module.exports = (config, { allowLocalHttp = false } = {}) => withAndroidManifest(config, mod => {
  const application = mod.modResults.manifest.application?.[0];
  if (application) application.$['android:usesCleartextTraffic'] = allowLocalHttp ? 'true' : 'false';
  return mod;
});
