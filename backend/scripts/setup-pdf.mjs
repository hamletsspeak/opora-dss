import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const windows = process.platform === 'win32';
const venv = path.join(cwd, '.venv', windows ? 'Scripts/python.exe' : 'bin/python');
const run = (binary, args) => execFileSync(binary, args, { cwd, stdio: 'inherit' });

if (!existsSync(venv)) run(windows ? 'python' : 'python3', ['-m', 'venv', '.venv']);
run(venv, ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', 'server/reports/requirements.txt']);
