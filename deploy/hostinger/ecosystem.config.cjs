// PM2 keeps the three Webnion apps running, restarts them if they stop, and starts them when the server boots.
// Each app reads its own .env file from its folder. Only Nginx is reachable from the internet; the apps listen on
// 127.0.0.1. deploy.sh uses this file; to use it by hand: pm2 startOrReload ecosystem.config.cjs
const root = process.env.WEBNION_ROOT || '/var/www/webnion';
const logs = `${root}/logs`;

const common = {
  autorestart: true,
  max_restarts: 20,
  restart_delay: 3000,
  time: true,
  merge_logs: true,
};

module.exports = {
  apps: [
    {
      ...common,
      name: 'webnion-api',
      cwd: `${root}/backend`,
      script: 'dist/server.js',
      env: { NODE_ENV: 'production' },
      max_memory_restart: '600M',
      out_file: `${logs}/api.log`,
      error_file: `${logs}/api-error.log`,
    },
    {
      ...common,
      name: 'webnion-web',
      cwd: `${root}/frontend`,
      script: 'node_modules/next/dist/bin/next',
      args: 'start --hostname 127.0.0.1 --port 3000',
      env: { NODE_ENV: 'production' },
      max_memory_restart: '800M',
      out_file: `${logs}/web.log`,
      error_file: `${logs}/web-error.log`,
    },
    {
      ...common,
      name: 'webnion-agent',
      cwd: `${root}/agent`,
      script: '.venv/bin/uvicorn',
      args: 'app.main:app --host 127.0.0.1 --port 8000 --workers 1',
      interpreter: 'none',
      max_memory_restart: '700M',
      out_file: `${logs}/agent.log`,
      error_file: `${logs}/agent-error.log`,
    },
  ],
};
