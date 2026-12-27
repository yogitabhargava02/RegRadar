// pm2 process file for the server: `pm2 start ecosystem.config.cjs`.
// Runs the compiled code (npm run build first). pm2 restarts a process if it crashes.
module.exports = {
  apps: [
    {
      name: 'api',
      script: 'dist/server.js',
      cwd: __dirname, // so dotenv finds .env
      env: { NODE_ENV: 'production' },
      max_memory_restart: '300M',
    },
    {
      name: 'worker',
      script: 'dist/worker.js',
      cwd: __dirname,
      env: { NODE_ENV: 'production' },
      max_memory_restart: '300M',
      // On stop/restart pm2 sends SIGINT, then waits this long before force-killing.
      // The worker finishes its current poll (up to 20s) and job before exiting.
      kill_timeout: 60000,
    },
  ],
};
