const { getDefaultConfig } = require('expo/metro-config');


const config = getDefaultConfig(__dirname);

const { transformer, resolver } = config;

config.transformer = {
  ...transformer,
  babelTransformerPath: require.resolve('react-native-svg-transformer'),
  // Build de release (minificado) sai sem nenhum console.*: vários logam o erro do axios inteiro,
  // que carrega o header Authorization e o corpo da requisição (no login, a senha). Em dev e no
  // Jest não há minificação, então os logs continuam lá.
  minifierConfig: {
    ...transformer.minifierConfig,
    compress: { ...transformer.minifierConfig?.compress, drop_console: true },
  },
};
config.resolver = {
  ...resolver,
  assetExts: resolver.assetExts.filter(ext => ext !== 'svg'),
  sourceExts: [...resolver.sourceExts, 'svg'],
};

// Smoke no navegador (npm run web:smoke): ver web-smoke/README.md.
if (process.env.EXPO_WEB_SMOKE === '1') require('./web-smoke/metro')(config, __dirname);

module.exports = config
