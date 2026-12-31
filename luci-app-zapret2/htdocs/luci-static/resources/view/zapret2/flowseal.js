'use strict';
'require baseclass';
'require fs';
'require ui';
'require uci';

var GH_TREE = 'https://api.github.com/repos/Flowseal/zapret-discord-youtube/git/trees/main?recursive=1';
var GH_RAW = 'https://raw.githubusercontent.com/Flowseal/zapret-discord-youtube/main/';
var JSDELIVR_META = 'https://data.jsdelivr.com/v1/package/gh/Flowseal/zapret-discord-youtube@main';
var RAW_MIRRORS = [
	function(path) { return GH_RAW + encodeURI(path); },
	function(path) { return 'https://cdn.jsdelivr.net/gh/Flowseal/zapret-discord-youtube@main/' +
		encodeURI(path).replace(/\./g, '%2E'); },
	function(path) { return 'https://raw.githack.com/Flowseal/zapret-discord-youtube/main/' + encodeURI(path); }
];
var TMP_TREE = '/tmp/flowseal_tree.json';
var TMP_BAT = '/tmp/flowseal_strategy.bat';
var FAKE_DIR = '/opt/zapret2/files/fake';

// Aliases from Flowseal lua/blobs.lua -> file name in its bin/ directory.
var BLOB_ALIASES = {
	ACTIVE_DISCORD: 'ACTIVE_DISCORD_UDP.bin',
	ACTIVE_GAME: 'ACTIVE_GAME_UDP.bin',
	quic_4pda: 'quic_initial_4pda_to.bin',
	quic_5ka: 'quic_initial_5ka_ru.bin',
	quic_lemana: 'quic_initial_lemana_pro.bin',
	quic_rutube: 'quic_initial_rutube_ru.bin',
	quic_steam_chat: 'quic_initial_steam_chat_com.bin',
	quic_steamcomm: 'quic_initial_steamcommunity_com.bin',
	quic_steamstatic: 'quic_initial_steamstatic_com.bin',
	quic_tencent: 'quic_initial_tencent_com.bin',
	quic_google: 'quic_initial_www_google_com.bin',
	quic_google2: 'quic_initial_www_google_com_2.bin',
	quic_google3: 'quic_initial_www_google_com_3.bin',
	stun: 'stun.bin',
	stun2: 'stun2.bin',
	tls_4pda: 'tls_clienthello_4pda_to.bin',
	tls_5ka: 'tls_clienthello_5ka_ru.bin',
	tls_awswaf: 'tls_clienthello_awswaf_com.bin',
	tls_onetrust: 'tls_clienthello_max_ru.bin',
	tls_sochi_park: 'tls_clienthello_sochi_park.bin',
	tls_steam_chat: 'tls_clienthello_steam_chat_com.bin',
	tls_steamstatic: 'tls_clienthello_steamstatic_com.bin',
	tls_teamspeak: 'tls_clienthello_teamspeak_com.bin',
	tls_google: 'tls_clienthello_www_google_com.bin',
	tls_google2: 'tls_clienthello_www_google_com_2.bin',
	tls_google3: 'tls_clienthello_www_google_com_3.bin',
	tls_sferum: 'tls_clienthello_www_sferum_ru.bin',
	// Flowseal generates this blob at runtime; our nfqws2 uses cloned_tls.
	live_tls: 'cloned_tls'
};

var LIST_MAP = {
	'list-general.txt': 'list_hosts_user',
	'list-google.txt': 'list_hosts_youtube',
	'list-exclude.txt': 'list_hosts_user_exclude',
	'ipset-exclude.txt': 'list_zapret_ip_exclude',
	'ipset-all.txt': 'list_zapret_ip_exclude',
	'list-general-user.txt': 'list_hosts_user',
	'list-exclude-user.txt': 'list_hosts_user_exclude',
	'ipset-exclude-user.txt': 'list_zapret_ip_exclude'
};

function splitArgs(str) {
	var out = [], cur = '', quote = null;
	for (var i = 0; i < str.length; i++) {
		var c = str.charAt(i);
		if (quote) {
			if (c === quote) quote = null;
			else cur += c;
		} else if (c === '"' || c === "'") {
			quote = c;
		} else if (/\s/.test(c)) {
			if (cur) { out.push(cur); cur = ''; }
		} else {
			cur += c;
		}
	}
	if (cur) out.push(cur);
	return out;
}

function basename(value) {
	return String(value || '').replace(/^.*[\\/]/, '').replace(/^%[^%]+%/, '');
}

function blobSectionName(file) {
	var name = file.replace(/\.bin$/i, '').replace(/^blob_/, '');
	return name.replace(/[^A-Za-z0-9]/g, '_');
}

function isBuiltinBlob(alias) {
	return /^(?:fake_default_(?:tls|http|quic)|cloned_tls)$/.test(alias) ||
		/^0x[0-9A-Fa-f]+$/.test(alias) || /^zero\d*$/.test(alias);
}

function emptyOptions() {
	return {
		name: null, port: '', protocol: [], hostlist: [], hostlist_exclude: [],
		ipset_exclude: [], script: [], imports: [], blobs: {}, blobDefs: [],
		youtube_ws_mode: 'disabled'
	};
}

function mergeOptions(dst, src) {
	if (src.name) dst.name = src.name;
	if (src.youtube_ws_mode && src.youtube_ws_mode !== 'disabled')
		dst.youtube_ws_mode = src.youtube_ws_mode;
	if (src.port) dst.port = src.port;
	src.protocol.forEach(function(p) { if (dst.protocol.indexOf(p) < 0) dst.protocol.push(p); });
	['hostlist', 'hostlist_exclude', 'ipset_exclude'].forEach(function(key) {
		src[key].forEach(function(v) { if (dst[key].indexOf(v) < 0) dst[key].push(v); });
	});
	src.script.forEach(function(line) { dst.script.push(line); });
	src.blobDefs.forEach(function(d) { if (dst.blobDefs.indexOf(d) < 0) dst.blobDefs.push(d); });
	Object.keys(src.blobs).forEach(function(b) { dst.blobs[b] = true; });
	return dst;
}

function processBatTokens(tokens, log) {
	var opt = emptyOptions();
	tokens.forEach(function(t) {
		if (/^--name=/.test(t)) { opt.name = t.replace(/^--name=/, ''); return; }
		if (/^--filter-tcp=/.test(t)) {
			opt.port = t.replace(/^--filter-tcp=/, ''); opt.protocol.push('tcp'); return;
		}
		if (/^--filter-udp=/.test(t)) {
			opt.port = opt.port || t.replace(/^--filter-udp=/, ''); opt.protocol.push('udp'); return;
		}
		if (/^--hostlist=/.test(t)) {
			var sec = LIST_MAP[basename(t.replace(/^--hostlist=/, ''))];
			if (sec) opt.hostlist.push(sec); else log('unknown hostlist: ' + basename(t.replace(/^--hostlist=/, '')));
			return;
		}
		if (/^--hostlist-exclude=/.test(t)) {
			var sec2 = LIST_MAP[basename(t.replace(/^--hostlist-exclude=/, ''))];
			if (sec2) opt.hostlist_exclude.push(sec2); else log('unknown hostlist-exclude: ' + basename(t.replace(/^--hostlist-exclude=/, '')));
			return;
		}
		if (/^--ipset-exclude=/.test(t)) {
			var sec3 = LIST_MAP[basename(t.replace(/^--ipset-exclude=/, ''))];
			if (sec3) opt.ipset_exclude.push(sec3); else log('unknown ipset-exclude: ' + basename(t.replace(/^--ipset-exclude=/, '')));
			return;
		}
		if (/^--blob=/.test(t)) {
			if (opt.blobDefs.indexOf(t) < 0)
				opt.blobDefs.push(t);
			return;
		}
		if (/^--template=/.test(t))
			return;
		if (/^--import=/.test(t)) {
			opt.imports.push(t.replace(/^--import=/, '')); return;
		}
		if (/^--lua-init=/.test(t) || /^--lua-desync=[^:]+:/.test(t) && /blobs\.lua/.test(t)) {
			log('skipped Windows-only lua option: ' + t); return;
		}
		if (/^--wf-tcp|^--wf-udp|^--new$/.test(t))
			return;
		// %YoutubeWSProfile% / %YoutubeWSOptions% are generated by uci2config.
		if (/^%[A-Za-z0-9_]+%$/.test(t)) {
			log('skipped placeholder: ' + t);
			return;
		}
		var isClone = /^--lua-desync=tls_client_hello_clone\b/.test(t);
		var replaced = t.replace(/\b(blob|pattern|seqovl_pattern|fallback)=([A-Za-z0-9_]+)/g,
			function(_m, key, alias) {
				var bare = alias.replace(/^blob_/, '');
				var file = BLOB_ALIASES[alias] || BLOB_ALIASES[bare] || bare;
				// For tls_client_hello_clone, blob= names the output variable, not a file.
				if (isClone && key === 'blob') {
					return (file === 'cloned_tls') ? 'blob=cloned_tls' : _m;
				}
				if (isBuiltinBlob(file)) {
					log('built-in blob: ' + file + ' (no download)');
					if (file === 'cloned_tls' && isClone && key === 'fallback')
						return 'fallback=fake_default_tls';
					return key + '=' + file;
				}
				if (!/\.bin$/i.test(file)) file += '.bin';
				opt.blobs[file] = true;
				return key + '=' + blobSectionName(file);
			});
		// Normalize remaining references such as seqovl_pattern=blob_<name>.
		replaced = replaced.replace(/\bblob_([A-Za-z0-9_]+)\b/g, '$1');
		opt.script.push(replaced);
	});
	return opt;
}

// Pure parser, exported for tests as well.
function parseBat(text, log) {
	log = log || function() {};
	var joined = String(text).replace(/\r/g, '')
		.replace(/\^[ \t]*\n/g, ' ')
		.split('\n').map(function(line) { return line.trim(); })
		.filter(function(line) {
			return line && !/^(?:@?echo(?:\s|:|=|\.|\(|$)|chcp(?:\s|$)|cd(?:\s|$)|call(?:\s|$)|set(?:\s|$)|exit(?:\s|$)|start(?:\s|$)|title(?:\s|$)|color(?:\s|$)|cls(?:\s|$)|pause(?:\s|$)|::|rem(?:\s|$))/i.test(line);
		})
		.join('\n');
	var blocks = joined.split(/--new\b/).map(splitArgs);
	var templateTokens = {};
	var strategyTokens = [];

	// Templates are defined in blocks without --name; collect them first so
	// --import can reference templates declared later in the file as well.
	blocks.forEach(function(tokens) {
		var template = null, hasName = false;
		tokens.forEach(function(t) {
			if (/^--template=/.test(t)) template = t.replace(/^--template=/, '');
			if (/^--name=/.test(t)) hasName = true;
		});
		if (template && !hasName) {
			templateTokens[template] = tokens;
			log('registered template ' + template);
		} else {
			strategyTokens.push(tokens);
		}
	});

	var templateCache = {};
	function resolveTemplate(name, seen) {
		if (templateCache[name]) return templateCache[name];
		if (!templateTokens[name]) {
			log('unknown template: ' + name);
			return emptyOptions();
		}
		if (seen[name]) {
			log('template loop: ' + name);
			return emptyOptions();
		}
		seen[name] = true;
		var opt = processBatTokens(templateTokens[name], log);
		var merged = emptyOptions();
		opt.imports.forEach(function(im) { mergeOptions(merged, resolveTemplate(im, seen)); });
		mergeOptions(merged, opt);
		delete seen[name];
		templateCache[name] = merged;
		return merged;
	}

	var strategies = [];
	strategyTokens.forEach(function(tokens) {
		var opt = processBatTokens(tokens, log);
		var merged = emptyOptions();
		opt.imports.forEach(function(im) { mergeOptions(merged, resolveTemplate(im, {})); });
		mergeOptions(merged, opt);

		if (!merged.name && merged.script.length === 0)
			return;
		if (!merged.name) {
			log('skipped block without --name (not a strategy)');
			return;
		}
		if (/gamefilter|discord|\bip\b/i.test(merged.name)) {
			log('skipped excluded strategy: ' + merged.name);
			return;
		}
		if (/%/.test(merged.port)) {
			log('skipped strategy with unresolved port variable: ' + merged.port);
			return;
		}
		var safeName = merged.name.replace(/[^A-Za-z0-9_]/g, '_').replace(/^([0-9])/, 's$1');
		strategies.push({
			name: safeName,
			port: merged.port || '443',
			protocol: merged.protocol.length ? merged.protocol : ['tcp'],
			filter_l3: ['ipv4'],
			filter_l7: merged.protocol.indexOf('udp') !== -1 && merged.protocol.indexOf('tcp') === -1 ? [] : ['tls'],
			hostlist: merged.hostlist,
			hostlist_exclude: merged.hostlist_exclude,
			ipset_exclude: merged.ipset_exclude,
			script: merged.script.join('\n'),
			blobs: Object.keys(merged.blobs),
			blobDefs: merged.blobDefs.slice()
		});
	});
	return strategies;
}

function fetchText(url, tmp, log) {
	log('fetching ' + url);
	return fs.exec('/usr/bin/curl', ['-sSL', '--fail', '--max-time', '30', '-o', tmp, url])
		.then(function(res) {
			if (res.code !== 0)
				throw new Error('download failed (curl ' + res.code + '): ' + url);
			return fs.read(tmp);
		});
}

function fetchFile(path, tmp, log) {
	var chain = Promise.reject(new Error('no mirror tried'));
	RAW_MIRRORS.forEach(function(makeUrl) {
		chain = chain.catch(function(prevErr) {
			var url = makeUrl(path);
			log('trying ' + url);
			return fetchText(url, tmp, log).catch(function(e) {
				log('mirror failed: ' + url + ' (' + (e && e.message || e) + ')');
				throw e;
			});
		});
	});
	return chain;
}

// Blobs are binary; curl must write them directly to disk. Reading them
// through fs.read()/fs.write() corrupts the payload.
function downloadBinary(path, dest, log) {
	var chain = Promise.reject(new Error('no mirror tried'));
	RAW_MIRRORS.forEach(function(makeUrl) {
		chain = chain.catch(function(prevErr) {
			var url = makeUrl(path);
			log('trying ' + url);
			return fs.exec('/usr/bin/curl', [
				'-sSL', '--fail', '--max-time', '30', '-o', dest, url
			]).then(function(res) {
				if (res.code !== 0)
					throw new Error('download failed (curl ' + res.code + '): ' + url);
				return fs.exec('/bin/chmod', ['644', dest]);
			}).then(function(res) {
				if (res && res.code !== 0)
					throw new Error('chmod failed (' + res.code + '): ' + dest);
			}).catch(function(e) {
				log('mirror failed: ' + url + ' (' + (e && e.message || e) + ')');
				throw e;
			});
		});
	});
	return chain;
}

function collectJsdelivr(files, prefix, out) {
	(files || []).forEach(function(f) {
		var full = prefix + f.name;
		if (f.type === 'directory' || Array.isArray(f.files))
			collectJsdelivr(f.files, full + '/', out);
		else
			out.push(full);
	});
}

function isGeneralBat(path) {
	var filename = String(path).replace(/\\/g, '/').split('/').pop();
	return /^general.*\.bat$/i.test(filename);
}

function fetchStrategyList(log) {
	return fetchText(GH_TREE, TMP_TREE, log).then(function(text) {
		var data = JSON.parse(text);
		var names = (data.tree || []).filter(function(x) {
			return x.type === 'blob' && isGeneralBat(x.path);
		}).map(function(x) { return x.path; }).sort();
		if (!names.length) throw new Error('no general*.bat in GitHub tree');
		return names;
	}).catch(function(e) {
		log('GitHub API failed, trying jsDelivr: ' + (e && e.message || e));
		return fetchText(JSDELIVR_META, TMP_TREE, log).then(function(text) {
			var out = [];
			collectJsdelivr(JSON.parse(text).files, '', out);
			var names = out.filter(isGeneralBat).sort();
			if (!names.length) throw new Error('no general*.bat in jsDelivr tree');
			return names;
		});
	});
}

function uniqueSection(name) {
	var base = name, n = 1;
	while (uci.get('zapret2', name)) {
		name = base + '_' + n;
		n++;
	}
	return name;
}

function applyStrategies(files, map, log, wsMode) {
	var all = [];
	var filesPresent = null;
	return fs.list(FAKE_DIR).then(function(list) {
		filesPresent = {};
		(list || []).forEach(function(f) { filesPresent[f.name] = true; });
		var chain = Promise.resolve();
		files.forEach(function(path) {
			chain = chain.then(function() {
				return fetchFile(path, TMP_BAT, log).then(function(text) {
					log('parsing ' + path);
					var parsed = parseBat(text, log);
					log('  found ' + parsed.length + ' strategy(ies)');
					all = all.concat(parsed);
				});
			});
		});
		return chain;
	}).then(function() {
		if (!all.length) throw new Error('no strategies were parsed');
		var defs = [];
		all.forEach(function(s) {
			s.blobDefs.forEach(function(d) { if (defs.indexOf(d) < 0) defs.push(d); });
		});
		if (defs.length) {
			all[0].script = defs.join('\n') + '\n' + all[0].script;
			log('registered ' + defs.length + ' inline blob definition(s)');
		}
		var needed = {};
		all.forEach(function(s) { s.blobs.forEach(function(f) { needed[f] = true; }); });
		var names = Object.keys(needed);
		var chain = Promise.resolve();
		names.forEach(function(file) {
			var dest = FAKE_DIR + '/' + file;
			chain = chain.then(function() {
				return L.resolveDefault(fs.stat(dest), null).then(function(stat) {
					if (stat && stat.size >= 64) {
						filesPresent[file] = true;
						return;
					}
					log('downloading ' + (stat ? 'invalid' : 'missing') + ' blob ' + file);
					return downloadBinary('bin/' + file, dest, log).then(function() {
						filesPresent[file] = true;
					});
				});
			});
		});
		return chain;
	}).then(function() {
		var blobs = {};
		all.forEach(function(s) {
			s.blobs.forEach(function(file) {
				var section = blobSectionName(file);
				if (!blobs[section]) {
					blobs[section] = { file: file, section: section };
				}
			});
		});
		Object.keys(blobs).forEach(function(key) {
			var b = blobs[key];
			if (!uci.get('zapret2', b.section)) {
				uci.add('zapret2', 'blob', b.section);
			} else {
				log('reusing blob ' + b.section);
			}
			uci.set('zapret2', b.section, 'path', FAKE_DIR + '/' + b.file);
			uci.set('zapret2', b.section, 'enabled', '1');
			log('registered blob ' + b.section);
		});

		prepareYouTubeWs(all, wsMode, log);

		(uci.sections('zapret2', 'strategy') || []).forEach(function(sec) {
			uci.remove('zapret2', sec['.name']);
		});
		log('removed existing strategies');
		all.forEach(function(s) {
			var sec = uniqueSection(s.name);
			uci.add('zapret2', 'strategy', sec);
			uci.set('zapret2', sec, 'port', s.port);
			uci.set('zapret2', sec, 'protocol', s.protocol);
			uci.set('zapret2', sec, 'filter_l3', s.filter_l3);
			if (s.filter_l7.length) uci.set('zapret2', sec, 'filter_l7', s.filter_l7);
			if (s.hostlist.length) uci.set('zapret2', sec, 'hostlist', s.hostlist);
			if (s.hostlist_exclude.length) uci.set('zapret2', sec, 'hostlist_exclude', s.hostlist_exclude);
			if (s.ipset_exclude.length) uci.set('zapret2', sec, 'ipset_exclude', s.ipset_exclude);
			uci.set('zapret2', sec, 'script', s.script);
			uci.set('zapret2', sec, 'youtube_ws_mode', s.youtube_ws_mode || 'disabled');
			log('added strategy ' + sec);
		});
		return map.save().then(function() { return map.load(); }).then(function() { return map.reset(); });
	}).then(function() {
		ui.changes.init();
		document.dispatchEvent(new Event('zapret2-strategies-changed'));
		log('applied ' + all.length + ' strategies successfully');
	});
}

function prepareYouTubeWs(strategies, mode, log) {
	log = log || function() {};
	if (!mode || mode === 'disabled')
		return strategies;
	var candidate = -1;
	for (var i = 0; i < strategies.length; i++) {
		var script = Array.isArray(strategies[i].script)
			? strategies[i].script.join('\n')
			: String(strategies[i].script || '');
		if (script.indexOf('googlevideo.com') !== -1) {
			candidate = i;
			break;
		}
	}
	// Older Flowseal variants may not spell out the hostlist in the strategy.
	if (candidate < 0) {
		for (var j = 0; j < strategies.length; j++) {
			if (/^(Googlevideo|YVideo)/i.test(strategies[j].name || '')) {
				candidate = j;
				break;
			}
		}
	}
	if (candidate >= 0) {
		strategies[candidate].youtube_ws_mode = mode;
		// The selected Flowseal mode is authoritative. The UCI generator
		// replaces this script with the generated GooglevideoWS profile.
		strategies[candidate].name = 'GooglevideoWS';
		strategies[candidate].script = youtubeWsScript(mode);
		log('YouTube WS mode for GooglevideoWS: ' + mode);
	}
	return strategies;
}

function youtubeWsScript(mode) {
	var actions;
	switch (mode) {
	case 'ws-disorder':
		actions = '--lua-desync=multidisorder:pos=1,midsld-1:ip_id=zero';
		break;
	case 'ws-disorder2':
		actions = '--lua-desync=multidisorder:pos=1,sld+2,midsld+2,endhost-3:ip_id=zero';
		break;
	case 'ws-fake':
		actions = '--lua-desync=fake:blob=gz:tcp_seq=-10000:tcp_ack=-66000:ip_id=zero:repeats=5\n' +
			'--lua-desync=multidisorder:pos=1,midsld:ip_id=zero';
		break;
	default:
		return null;
	}
	return '--hostlist-domains=googlevideo.com\n' +
		'--payload=all\n' +
		'--lua-desync=wssize_first_retry --lua-desync=wssize_fixer:wsize=1:scale=1\n' +
		'--payload=tls_client_hello\n' +
		actions;
}

function openFlowsealModal(map) {
	var listEl = E('div', { 'style': 'max-height:260px; overflow-y:auto; border:1px solid rgba(128,128,128,0.3); padding:6px;' }, _('Loading strategies from GitHub...'));
	var progress = E('pre', {
		'id': 'flowseal_progress',
		'style': 'max-height:220px; overflow-y:auto; margin-top:1em; padding:8px; background:rgba(0,0,0,0.35); border:1px solid rgba(255,255,255,0.1); font-size:12px; white-space:pre-wrap;'
	}, '');
	var applyBtn = E('button', { 'class': 'btn cbi-button-positive', 'disabled': true }, _('Apply'));
	var wsSelect = E('select', { 'class': 'cbi-input-select', 'id': 'flowseal_ws_mode' }, [
		E('option', { 'value': 'disabled' }, _('YouTube WS: Disabled')),
		E('option', { 'value': 'ws-disorder' }, 'YouTube WS: ws-disorder'),
		E('option', { 'value': 'ws-disorder2' }, 'YouTube WS: ws-disorder2'),
		E('option', { 'value': 'ws-fake' }, 'YouTube WS: ws-fake')
	]);

	function log(line) {
		progress.textContent += line + '\n';
		progress.scrollTop = progress.scrollHeight;
	}

	ui.showModal(_('Flowseal strategies'), [
		E('p', { 'style': 'color:#f88;' }, _('Warning: current strategies will be deleted. Make a backup first!')),
		listEl,
		E('div', { 'style': 'margin-top:0.75em;' }, [
			E('label', { 'for': 'flowseal_ws_mode' }, _('YouTube WS mode') + ': '), wsSelect
		]),
		progress,
		E('div', { 'style': 'display:flex; justify-content:space-between; gap:5px; margin-top:1em;' }, [
			E('button', { 'class': 'btn cbi-button', 'click': ui.hideModal }, _('Cancel')),
			applyBtn
		])
	], 'cbi-modal');

	fetchStrategyList(log).then(function(names) {
		if (!names.length) throw new Error('no general*.bat found in Flowseal repository');
		listEl.innerHTML = '';
		names.forEach(function(path, i) {
			var rb = E('input', {
				'type': 'radio', 'name': 'flowseal_strategy', 'value': path,
				'id': 'flowseal_' + i, 'checked': i === 0 ? 'checked' : null
			});
			listEl.appendChild(E('div', { 'style': 'padding:3px 0;' }, [
				rb, ' ', E('label', { 'for': 'flowseal_' + i }, path.replace(/^.*\//, ''))
			]));
		});
		applyBtn.disabled = false;
		log('found ' + names.length + ' strategies');
	}).catch(function(e) {
		listEl.innerHTML = '';
		log('ERROR: ' + (e && e.message || e));
	});

	applyBtn.addEventListener('click', function() {
		var checked = listEl.querySelector('input[name="flowseal_strategy"]:checked');
		if (!checked) {
			log('ERROR: no strategy selected');
			return;
		}
		var selected = [checked.value];
		applyBtn.disabled = true;
		applyStrategies(selected, map, log, wsSelect.value).then(function() {
			window.setTimeout(ui.hideModal, 1200);
		}).catch(function(e) {
			log('ERROR: ' + (e && e.message || e));
			applyBtn.disabled = false;
		});
	});
}

var Flowseal = {
	openFlowsealModal: openFlowsealModal,
	parseBat: parseBat,
	prepareYouTubeWs: prepareYouTubeWs
};

return baseclass.extend(Flowseal);
