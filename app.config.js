const fs = require('node:fs');
const path = require('node:path');

module.exports = ({ config }) => {
  const googleServicesFile = './google-services.json';
  const pushConfigured = fs.existsSync(path.join(__dirname, googleServicesFile));
  return {
    ...config,
    android: {
      ...config.android,
      ...(pushConfigured ? { googleServicesFile } : {}),
    },
    extra: { ...config.extra, pushConfigured },
    plugins: [
      ...(config.plugins ?? []),
      ...(pushConfigured ? [['expo-notifications', { defaultChannel: 'messages' }]] : []),
      ['expo-build-properties', {
        android: { usesCleartextTraffic: process.env.D5_ALLOW_LOCAL_HTTP === '1' },
      }],
    ],
  };
};
