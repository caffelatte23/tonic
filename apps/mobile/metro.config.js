const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
// drizzle/migrations.js imports the .sql files; babel.config.js turns them into text
config.resolver.sourceExts.push('sql');

config.resolver.resolveRequest = (context, name, platform) => {
  const id = name.replace(/^node:/, '');
  if (['fs', 'fs/promises', 'crypto', 'os-locale'].includes(id))
    return { type: 'empty' };
  const target =
    id === 'path' ? 'path-browserify' : id === 'buffer' ? 'buffer/' : name;
  return context.resolveRequest(context, target, platform);
};
module.exports = config;
