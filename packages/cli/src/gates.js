import { spawn } from 'node:child_process';

export async function runGates(root, config) {
  const results = [];
  for (const gate of config.qualityGates) {
    const started = Date.now();
    const [command, ...args] = gate.command;
    let output = '';
    const result = await new Promise((resolve) => {
      const child = spawn(command, args, { cwd: root, shell: false, windowsHide: true, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); }, Math.min(gate.timeoutMs ?? 120000, 600000));
      timer.unref?.();
      child.stdout.on('data', (chunk) => { output = `${output}${chunk}`.slice(-16000); });
      child.stderr.on('data', (chunk) => { output = `${output}${chunk}`.slice(-16000); });
      child.once('error', (error) => { clearTimeout(timer); resolve({ status: 'error', summary: error.message }); });
      child.once('close', (code, signal) => { clearTimeout(timer); resolve(timedOut ? { status: 'error', summary: 'Gate timed out' } : code === 0 ? { status: 'passed', summary: 'Command completed successfully' } : { status: 'failed', summary: `Command exited with ${code ?? signal}` }); });
    });
    results.push({ id: gate.id, category: gate.category, required: gate.required, status: result.status, durationMs: Date.now() - started, summary: result.summary, output });
  }
  return results;
}
