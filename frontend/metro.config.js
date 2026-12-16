// Metro (bundler của Expo). Monorepo: Expo tự theo dõi cả thư mục gốc workspace.
// `@shisetsu/shared` lấy thẳng từ mã nguồn TS (như jest và tsc) — không cần build shared trước.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const sharedEntry = path.resolve(__dirname, '../shared/src/index.ts');

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === '@shisetsu/shared') {
    return { type: 'sourceFile', filePath: sharedEntry };
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
