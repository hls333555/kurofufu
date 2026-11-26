import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const python = process.env.KUROFUFU_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const generator = fileURLToPath(new URL('./build-brand-assets.py', import.meta.url));
const result = spawnSync(python, [generator, ...process.argv.slice(2)], { stdio: 'inherit' });
if (result.error) {
  console.error(result.error.message);
}
process.exitCode = result.status ?? 1;
