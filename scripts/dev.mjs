// Runs the API server (auto-restarting) and the Vite dev server side by side.
import { spawn } from 'node:child_process';

const run = (name, args) => {
  const p = spawn('npm', args, { stdio: 'inherit', shell: true });
  p.on('exit', (code) => {
    console.log(`[${name}] exited with ${code}`);
    process.exit(code ?? 0);
  });
  return p;
};

run('server', ['run', 'dev', '-w', '@cardhub/server']);
run('web', ['run', 'dev', '-w', '@cardhub/web']);
