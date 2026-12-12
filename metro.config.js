// Web build (PWA): expo-sqlite runs SQLite as WebAssembly in the browser.
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
config.resolver.assetExts.push('wasm');

// The web SQLite worker needs SharedArrayBuffer, so the page must be cross-origin isolated
// (same headers as the /app location of the Apache vhost).
config.server.enhanceMiddleware = (middleware) => (req, res, next) => {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  return middleware(req, res, next);
};

module.exports = config;
