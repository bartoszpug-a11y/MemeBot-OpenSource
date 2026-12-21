// Alternative to Docker: PM2 (npm i -g pm2; pm2 start ecosystem.config.cjs; pm2 save; pm2 startup)
module.exports = {
  apps: [
    {
      name: 'memecoin-bot',
      cwd: './server',
      script: 'node_modules/.bin/tsx',
      args: 'src/index.ts',
      env: { NODE_ENV: 'production', DOTENV_CONFIG_PATH: '../.env', DATA_DIR: '../data' },
      autorestart: true,
      max_restarts: 50,
      restart_delay: 5000,
      exp_backoff_restart_delay: 2000,
      max_memory_restart: '700M',
      kill_timeout: 10000,
      time: true,
    },
  ],
};
