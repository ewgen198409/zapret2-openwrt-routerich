// Regression test for Flowseal .bat parser:
// blob dependencies must be discovered in seqovl_pattern=, pattern= and fallback=
// as well as blob= (issue #2, general (ALT13) uses seqovl_pattern=tls_google2).

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const srcFile = path.join(__dirname, '..', 'luci-app-zapret2',
	'htdocs', 'luci-static', 'resources', 'view', 'zapret2', 'flowseal.js');
const src = fs.readFileSync(srcFile, 'utf8')
	.replace(/return baseclass\.extend\(Flowseal\);/, 'globalThis.__Flowseal = Flowseal;');

const sandbox = {
	baseclass: { extend: (x) => x },
	fs: {},
	ui: {},
	uci: {},
	console: console
};
vm.runInNewContext(src, sandbox);
const parseBat = sandbox.__Flowseal.parseBat;

const bat = [
	'--name=ALT13',
	'--filter-tcp=443',
	'--blob=custom_def:0x1234',
	'--lua-desync=multisplit:pos=1:seqovl_pattern=tls_google2',
	'--lua-desync=fakeddisorder:pos=10,midsld:pattern=tls_google:seqovl_pattern=tls_google2',
	'--lua-desync=fake:blob=tls_google2:badsum',
	'--lua-desync=tls_client_hello_clone:blob=myclone:fallback=live_tls',
	'--lua-desync=fake:blob=zero4'
].join('\n');

const out = parseBat(bat, function() {});
assert.strictEqual(out.length, 1, 'one strategy parsed');
const s = out[0];

assert(s.blobs.includes('tls_clienthello_www_google_com_2.bin'),
	'seqovl_pattern=tls_google2 must register tls_clienthello_www_google_com_2.bin');
assert(s.blobs.includes('tls_clienthello_www_google_com.bin'),
	'pattern=tls_google must register tls_clienthello_www_google_com.bin');
assert(!s.blobs.includes('custom_def.bin'),
	'--blob= definitions must not be treated as dependencies');
assert(!s.blobs.includes('myclone.bin'),
	'tls_client_hello_clone blob= is an output variable, not a file');
assert(!s.blobs.includes('zero4.bin'),
	'built-in zero4 must not be downloaded');
assert(s.script.includes('seqovl_pattern=tls_clienthello_www_google_com_2'),
	'seqovl_pattern alias rewritten to blob section name');
assert(s.script.includes('pattern=tls_clienthello_www_google_com:'),
	'pattern alias rewritten to blob section name');
assert(s.script.includes('blob=tls_clienthello_www_google_com_2'),
	'blob alias rewritten to blob section name');
assert(s.script.includes('blob=myclone'),
	'clone output variable preserved');
assert(s.script.includes('fallback=fake_default_tls'),
	'live_tls fallback mapped to built-in');

console.log('OK: flowseal blob dependency parsing');
