module.exports = ({ config }) => {
  if (process.env.D5_ALLOW_LOCAL_HTTP !== '1') return config;

  return {
    ...config,
    plugins: [
      ...(config.plugins ?? []),
      ['expo-build-properties', { android: { usesCleartextTraffic: true } }],
    ],
  };
};
