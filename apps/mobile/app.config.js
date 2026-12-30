const { validateApiUrl } = require("./config/api-url.cjs");

module.exports = ({ config }) => {
  for (const [key,value] of Object.entries(process.env)) {
    if(value && /^EXPO_PUBLIC_.*(SECRET|PASSWORD|SERVICE_ROLE|PRIVATE|ADMIN)/i.test(key)) throw new Error("Privileged credentials must never use EXPO_PUBLIC_ variables.");
  }
  const apiUrl = process.env.EXPO_PUBLIC_API_URL;
  const androidMapsKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY;
  const release = ["preview", "production"].includes(process.env.EAS_BUILD_PROFILE) || process.env.NODE_ENV === "production";
  if (release) {
    if (!apiUrl) {
      throw new Error("Production builds require EXPO_PUBLIC_API_URL pointing to your deployed HTTPS API.");
    }
    validateApiUrl(apiUrl, true);
    if (process.env.EAS_BUILD_PLATFORM === "android" && !androidMapsKey) {
      throw new Error("Android production builds require GOOGLE_MAPS_ANDROID_API_KEY.");
    }
  }
  return {
    ...config,
    android: { ...config.android, ...(process.env.GOOGLE_SERVICES_JSON ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON } : {}) },
    ios: { ...config.ios, infoPlist: { ...config.ios?.infoPlist, NSAppTransportSecurity: { NSAllowsArbitraryLoads: !release } } },
    plugins: [
      ...(config.plugins ?? []),
      ["./plugins/with-network-security", { allowLocalHttp: !release }],
      ["react-native-maps", {
        ...(androidMapsKey ? { androidGoogleMapsApiKey: androidMapsKey } : {}),
      }],
    ],
  };
};
