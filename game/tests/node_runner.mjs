// Runs the JavaScriptCore tests under Node (Linux, Windows, CI): provides print, readFile and scriptArgs. From the repository root:
//   node game/tests/node_runner.mjs game/tests/engine_test.mjs
//   node game/tests/node_runner.mjs game/tests/ui_smoke.mjs -- "auto=proposed"
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const [, , file, ...args] = process.argv;
globalThis.print = (...a) => process.stdout.write(a.join(' ') + '\n');
globalThis.readFile = (p) => fs.readFileSync(p, 'utf8');
globalThis.scriptArgs = args.filter((a) => a !== '--');
try { await import(pathToFileURL(path.resolve(file)).href); }
catch (e) { process.stdout.write('FAILED: ' + (e && e.stack || e) + '\n'); process.exit(1); }
