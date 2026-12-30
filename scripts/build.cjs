'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

if (process.platform !== 'win32') throw new Error('Windows is required for the overlay helpers.');
const root = path.resolve(__dirname, '..');
const app = path.join(root, 'app');
const compiler = ['Framework64', 'Framework']
  .map(dir => path.join(process.env.SystemRoot, 'Microsoft.NET', dir, 'v4.0.30319', 'csc.exe'))
  .find(file => fs.existsSync(file));
if (!compiler) throw new Error('Install .NET Framework 4.x with csc.exe to build the Windows helpers.');

function compile(name, sources, options = []) {
  const output = path.join(app, name + '.exe');
  execFileSync(compiler, [
    '/nologo', '/target:exe', '/optimize+', '/codepage:65001', '/out:' + output,
    ...options, ...sources.map(file => path.join(app, file))
  ], { stdio: 'inherit', windowsHide: true });
  return output;
}

if (process.argv.includes('--test')) {
  const test = compile('GameWindowFocusTests', ['GameWindowFocus.cs', 'tests/GameWindowFocusTests.cs'],
    ['/main:GameWindowFocusTests']);
  execFileSync(test, { stdio: 'inherit', windowsHide: true });
} else {
  for (const name of ['ForegroundWatch', 'GameWindowFocus', 'GameInput']) {
    compile(name, [name + '.cs']);
  }
  fs.copyFileSync(path.join(root, 'node_modules/lucide/dist/umd/lucide.js'), path.join(app, 'lucide.js'));
}
