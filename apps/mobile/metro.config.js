const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
// drizzle/migrations.js imports the .sql files; babel.config.js turns them into text
config.resolver.sourceExts.push('sql');

module.exports = config;
