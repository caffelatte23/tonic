module.exports = (api) => {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    // the DB migrations (drizzle/*.sql) are bundled as text
    plugins: [['inline-import', { extensions: ['.sql'] }]],
  };
};
