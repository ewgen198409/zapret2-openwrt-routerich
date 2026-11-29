/*
 * Minimal Node test for the Flowseal .bat parser used by flowseal.js.
 * Usage: node tests/flowseal-parser.test.js [path-to-general.bat]
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const src = fs.readFileSync(path.join(__dirname, '..', 'luci-app-zapret2', 'htdocs',
	'luci-static', 'resources', 'view', 'zapret2', 'flowseal.js'), 'utf8');
const marker = 'return baseclass.extend(Flowseal);';
if (src.indexOf(marker) < 0) throw new Error('cannot find module export in flowseal.js');
const tmp = path.join(os.tmpdir(), 'flowseal-parser-' + process.pid + '.js');
fs.writeFileSync(tmp, src.replace(marker, 'module.exports = Flowseal;'));

const mod = require(tmp);
fs.unlinkSync(tmp);

const sample = process.argv[2] || '/tmp/opencode/flowseal_dl/strategies/general.bat';
const text = fs.readFileSync(sample, 'utf8');
const lines = [];
const strategies = mod.parseBat(text, (l) => lines.push(l));

if (!strategies.length) throw new Error('no strategies parsed');
for (const s of strategies) {
	if (!s.name || !s.script) throw new Error('bad strategy: ' + JSON.stringify(s));
	if (!Array.isArray(s.protocol) || !s.protocol.length) throw new Error('no protocol: ' + s.name);
	console.log(`${s.name}: port=${s.port} proto=${s.protocol.join(',')} script=${s.script.split('\n').length} lines blobs=${s.blobs.length}`);
}
console.log('parser OK:', strategies.length, 'strategies from', path.basename(sample));
if (lines.length) console.log('log lines:', lines.length);
