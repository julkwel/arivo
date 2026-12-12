// app.json is the config. The web app (iPhone PWA) is served under /app on arivo.evolueoo.com:
// scripts/build-web.sh sets ARIVO_WEB_BASE_URL so that only the web export gets that prefix
// (experiments.baseUrl would otherwise also be inlined in the Android bundle).
module.exports = ({ config }) =>
  process.env.ARIVO_WEB_BASE_URL
    ? { ...config, experiments: { ...config.experiments, baseUrl: process.env.ARIVO_WEB_BASE_URL } }
    : config;
