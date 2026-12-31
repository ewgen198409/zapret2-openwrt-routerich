'use strict';
'require baseclass';
'require dom';
'require form';
'require uci';
'require rpc';
'require fs';
'require ui';
'require poll';
'require view.zapret2.main as main';
'require view.zapret2.flowseal as flowseal';
var BLOBS_DIR = '/opt/zapret2/files/fake';
var CONFIG_ERROR_FILE = '/tmp/zapret2/config-error';
var _statusPollFn = null;
var _statusUpdateInProgress = false;
var _configErrorCheckInProgress = false;
var _lastConfigError = null;
var _uciAppliedListenerRegistered = false;

function configErrorContent(detail) {
	return E('div', {}, [
		E('p', {}, _('Zapret2 configuration generation failed')),
		E('pre', { 'style': 'white-space: pre-wrap; margin: 0;' }, detail)
	]);
}

function checkConfigError(forceNotification, applyContext) {
	if (_configErrorCheckInProgress) {
		return Promise.resolve('');
	}

	_configErrorCheckInProgress = true;
	return L.resolveDefault(fs.read(CONFIG_ERROR_FILE), '').then(function(configError) {
		var detail = (configError || '').trim();
		var changed = detail !== _lastConfigError;

		_lastConfigError = detail;
		if (!detail || (!forceNotification && !changed)) {
			return detail;
		}

		ui.addNotification(null, configErrorContent(detail), 'error');
		if (applyContext && ui.changes && typeof(ui.changes.displayStatus) === 'function') {
			ui.changes.displayStatus('warning', configErrorContent(detail));
		}

		return detail;
	}).finally(function() {
		_configErrorCheckInProgress = false;
	});
}

function registerConfigErrorWatcher() {
	if (_uciAppliedListenerRegistered) {
		return;
	}

	_uciAppliedListenerRegistered = true;
	document.addEventListener('uci-applied', function() {
		window.setTimeout(function() {
			checkConfigError(true, true);
		}, 500);
	});
}

function isValidHexMark(val) {
	if (!val) return false;
	return /^0x[0-9a-fA-F]{1,8}$/.test(val);
}
function parseQnumCounts(qnumInfo) {
	var mainCount = 0;
	var customCount = 0;
	if (qnumInfo && qnumInfo.trim()) {
		var lines = qnumInfo.trim().split('\n');
		lines.forEach(function(line) {
			var match = line.match(/qnum=(\d+)/);
			if (match) {
				var qnum = parseInt(match[1], 10);
				if (qnum < 1000) {
					mainCount++;
				} else {
					customCount++;
				}
			}
		});
	}
	return { main: mainCount, custom: customCount };
}
var callServiceStatus = rpc.declare({
	object: 'service',
	method: 'list',
	params: ['name'],
	expect: { '': {} }
});
function updateServiceStatus() {
	if (_statusUpdateInProgress) return Promise.resolve();
	_statusUpdateInProgress = true;
	return Promise.all([
		L.resolveDefault(fs.exec('/usr/bin/pgrep', ['nfqws2']), { stdout: '' }),
		L.resolveDefault(fs.exec('/bin/sh', ['-c',
			'for pid in $(pgrep nfqws2 2>/dev/null); do ' +
			'cat /proc/$pid/cmdline 2>/dev/null | tr "\\0" " " | grep -o "qnum=[0-9]*" | head -1; ' +
			'done'
		]), { stdout: '' }),
		L.resolveDefault(callServiceStatus('zapret2'), {})
	]).then(function(results) {
		var pids = (results[0].stdout || '').trim();
		var processCount = pids ? pids.split('\n').length : 0;
		var qnumInfo = (results[1].stdout || '').trim();
		var instances = (results[2] && results[2].zapret2 && results[2].zapret2.instances) || {};
		var instanceNames = Object.keys(instances);
		var totalInstances = instanceNames.length;
		var runningInstances = instanceNames.filter(function(name) {
			return !!instances[name].running;
		}).length;
		var running = processCount > 0 || runningInstances > 0;
		var counts = parseQnumCounts(qnumInfo);

		return checkConfigError(false, false).then(function(configError) {
			var healthy = totalInstances > 0
				? (runningInstances === totalInstances)
				: (processCount > 0);
			if ((configError || '').trim())
				healthy = false;

			var statusText;
			if (totalInstances > 0) {
				statusText = _('Running') + ': ' + runningInstances + '/' + totalInstances;
			} else if (running) {
				var parts = [];
				if (counts.main > 0)
					parts.push('main');
				if (counts.custom > 0)
					parts.push(counts.custom + ' custom ' + (counts.custom === 1 ? 'script' : 'scripts'));
				statusText = _('Running') + ': ' + (parts.length > 0
					? parts.join(' + ')
					: processCount + ' ' + (processCount === 1 ? 'instance' : 'instances'));
			} else {
				statusText = _('Inactive');
			}

			var statusLabel = document.getElementById('zapret2-status-label');
			if (statusLabel) {
				statusLabel.className = 'label';
				statusLabel.style.background = (running && healthy) ? '#4a8f1f' : '#c0392b';
				statusLabel.style.color = '#fff';
				statusLabel.textContent = statusText;
			}
			var startBtn = document.getElementById('zapret2-start-btn');
			var stopBtn = document.getElementById('zapret2-stop-btn');
			if (startBtn) {
				startBtn.disabled = running;
				startBtn.classList.remove('spinning');
			}
			if (stopBtn) {
				stopBtn.disabled = !running;
				stopBtn.classList.remove('spinning');
			}
		});
	}).finally(function() {
		_statusUpdateInProgress = false;
	});
}
function updateStrategyStatus(showDetails) {
	var label = document.getElementById('zapret2-strategy-status');
	if (!label)
		return Promise.resolve();

	return fs.exec('/usr/bin/zapret2', ['validate-strategies']).then(function(res) {
		if (res && res.code !== 0)
			throw new Error(res.stderr || _('Strategy check failed'));
		var data = JSON.parse(res.stdout || '{}');
		var total = Number(data.total) || 0;
		var ok = Number(data.ok) || 0;
		var healthy = total > 0 && ok === total;
		label.textContent = _('Strategies') + ': ' + ok + '/' + total;
		label.style.background = healthy ? '#4a8f1f' : '#c0392b';
		label.style.color = '#fff';
		var errors = (data.errors || []).map(function(item) {
			return item.name + ': ' + item.error;
		});
		label.title = errors.length ? errors.join('\n') : _('All strategies verified');
		if (showDetails && errors.length) {
			ui.addTimeLimitedNotification(null,
				E('pre', { 'style': 'white-space:pre-wrap;margin:0;' }, errors.join('\n')), 8000, 'error');
		}
	}).catch(function(e) {
		label.textContent = _('Strategies') + ': -';
		label.style.background = '#c0392b';
		label.style.color = '#fff';
		label.title = _('Strategy check failed') + ': ' + (e && e.message || e);
	});
}
document.addEventListener('zapret2-strategies-changed', function() {
	updateStrategyStatus();
});
var callInitAction = rpc.declare({
	object: 'luci',
	method: 'setInitAction',
	params: [ 'name', 'action' ],
	expect: { result: false }
});
var callUciRename = rpc.declare({
	object: 'uci',
	method: 'rename',
	params: [ 'config', 'section', 'name' ],
	reject: true
});
function applyPendingStrategyRename(map) {
	var pending = map && map.__zapret2PendingStrategyRename;

	if (!pending)
		return Promise.resolve();

	delete map.__zapret2PendingStrategyRename;
	return callUciRename(pending.config, pending.oldName, pending.newName).then(function() {
		uci.unload(pending.config);
		return uci.load(pending.config);
	});
}
function showActionError(action, error) {
	var readError = (action === 'start' || action === 'reload')
		? L.resolveDefault(fs.read(CONFIG_ERROR_FILE), '')
		: Promise.resolve('');

	return readError.then(function(configError) {
		var detail = (configError || '').trim();
		if (!detail && error)
			detail = error.message || String(error);
		if (!detail)
			detail = _('Service action failed');
		_lastConfigError = detail;

		ui.addNotification(null, E('div', {}, [
			E('p', {}, _('Zapret2 action failed') + ': ' + action),
			E('pre', { 'style': 'white-space: pre-wrap; margin: 0;' }, detail)
		]), 'error');
	});
}
function runInitAction(button, action, onSuccess) {
	button.classList.add('spinning');
	button.disabled = true;

	return callInitAction('zapret2', action).then(function(result) {
		if (result !== true)
			throw new Error(_('Init script returned an error'));
		return Promise.resolve(onSuccess ? onSuccess() : null).then(function() {
			if (action === 'start' || action === 'restart' || action === 'reload')
				return updateStrategyStatus();
		});
	}).catch(function(error) {
		return showActionError(action, error);
	}).finally(function() {
		button.classList.remove('spinning');
		button.disabled = false;
		updateServiceStatus();
	});
}
function renderServiceStatus(initStatus, processCount, qnumInfo) {
	var enabled = initStatus.zapret2 && initStatus.zapret2.enabled;
	var running = false;
	var totalCount = 0;
	if (processCount > 0) {
		totalCount = processCount;
		running = true;
	}
	var counts = parseQnumCounts(qnumInfo);
	var mainCount = counts.main;
	var customCount = counts.custom;
	var restartBtn = E('button', {
		'class': 'btn cbi-button cbi-button-apply',
		'click': function() {
			runInitAction(this, 'reload', function() {
				window.location.reload();
			});
		}
	}, _('Restart'));
	var startBtn = E('button', {
		'id': 'zapret2-start-btn',
		'class': 'btn cbi-button cbi-button-positive',
		'click': function() {
			runInitAction(this, 'start', updateServiceStatus);
		}
	}, _('Start'));
	startBtn.disabled = running;
	var stopBtn = E('button', {
		'id': 'zapret2-stop-btn',
		'class': 'btn cbi-button cbi-button-reset',
		'click': function() {
			runInitAction(this, 'stop', updateServiceStatus);
		}
	}, _('Stop'));
	stopBtn.disabled = !running;
	var toggleBtn = E('button', {
		'class': enabled ? 'btn cbi-button cbi-button-reset' : 'btn cbi-button cbi-button-apply',
		'click': function() {
			this.classList.add('spinning');
			this.disabled = true;
			var action = enabled ? 'disable' : 'enable';
			callInitAction('zapret2', action).then(function() {
				window.location.reload();
			});
		}
	}, enabled ? _('Disable Autostart') : _('Enable Autostart'));
	var statusText;
	if (running) {
		var parts = [];
		if (mainCount > 0) {
			parts.push('main');
		}
		if (customCount > 0) {
			parts.push(customCount + ' custom ' + (customCount === 1 ? 'script' : 'scripts'));
		}
		if (parts.length > 0) {
			statusText = _('Running') + ': ' + parts.join(' + ');
		} else {
			statusText = _('Running') + ': ' + totalCount + ' ' + (totalCount === 1 ? 'instance' : 'instances');
		}
	} else {
		statusText = _('Inactive');
	}
	return E('div', { 'class': 'cbi-section', 'style': 'margin-bottom: 1em;' }, [
		E('table', { 'class': 'table' }, [
			E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td left', 'width': '33%' }, _('Status')),
				E('td', { 'class': 'td right' },
					E('span', {
						'id': 'zapret2-status-label',
						'class': 'label',
						'style': 'background:' + (running ? '#4a8f1f' : '#c0392b') + ';color:#fff;'
					}, statusText)
				)
			]),
			E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td left' }, _('Autostart')),
				E('td', { 'class': 'td right' },
					E('span', {
						'class': 'label',
						'style': 'background:' + (enabled ? '#4a8f1f' : '#c0392b') + ';color:#fff;'
					}, enabled ? _('Enabled') : _('Disabled'))
				)
			])
		]),
		E('div', { 'style': 'display: flex; flex-wrap: wrap; justify-content: space-between; gap: 5px; margin-top: 1em;' }, [
			E('div', {}, [ toggleBtn ]),
			E('div', {}, [ restartBtn, ' ', startBtn, ' ', stopBtn ])
		])
	]);
}
function renderBlobsModal(options) {
	options = options || {};
	var blobs = (uci.sections('zapret2', 'blob') || []).slice();
	if (options.extraBlobs)
		blobs = blobs.concat(options.extraBlobs);
	blobs.sort(function(a, b) {
		var an = options.displayName ? options.displayName(a) : a['.name'];
		var bn = options.displayName ? options.displayName(b) : b['.name'];
		return an.localeCompare(bn);
	});
	var checkboxes = [];
	var rows = blobs.map(function(blob) {
		var displayName = options.displayName ? options.displayName(blob) : blob['.name'];
		var isEnabled = options.isSelected ? options.isSelected(blob) : blob.enabled === '1';
		var sectionName = blob['.name'];
		var checkbox = E('input', {
			'type': 'checkbox',
			'checked': isEnabled ? 'checked' : null,
			'data-section': sectionName,
			'data-original': isEnabled ? '1' : '0',
			'change': function() {
				if (!options.maxSelected || !this.checked) return;
				var selected = checkboxes.filter(function(item) {
					return item.checkbox.checked;
				}).length;
				if (selected > options.maxSelected) {
					this.checked = false;
					ui.addNotification(null, E('p', {},
						_('You can select at most %d blobs.').replace('%d', options.maxSelected)), 'warning');
				}
			}
		});
		checkboxes.push({ checkbox: checkbox, blob: blob });
		return E('tr', { 'class': 'tr' }, [
			E('td', { 'class': 'td center', 'style': 'width: 50px;' }, checkbox),
			E('td', { 'class': 'td left' }, displayName)
		]);
	});
	if (rows.length === 0) {
		rows.push(E('tr', { 'class': 'tr' }, [
			E('td', { 'class': 'td left', 'colspan': '2' }, _('No blob files found in ') + BLOBS_DIR)
		]));
	}
	var description = options.description || [
		E('p', {}, _('Select blobs to load into nfqws2 at startup.')),
		E('p', {}, _('Use blob names in strategies with --lua-desync=fake:blob=<name>:... syntax'))
	];
	var contentItems = description.slice();
	if (options.showPath !== false) {
		contentItems.push(E('p', { 'style': 'margin-top: 0.5em;' }, [
			_('Path') + ': ', E('code', {}, BLOBS_DIR)
		]));
	}
	contentItems.push(E('div', { 'style': 'max-height: 400px; overflow-y: auto; margin-top: 1em;' }, [
			E('table', { 'class': 'table', 'style': 'width: 100%;' }, [
				E('tr', { 'class': 'tr cbi-section-table-titles' }, [
					E('th', { 'class': 'th center', 'style': 'width: 50px;' }, _('Enable')),
					E('th', { 'class': 'th left' }, _('Name'))
				])
			].concat(rows))
		]));
	var content = E('div', {}, contentItems);
	ui.showModal(options.title || _('Blob Files'), [
		content,
		E('div', { 'style': 'display: flex; flex-wrap: wrap; justify-content: space-between; gap: 5px; margin-top: 1em;' }, [
			E('button', {
				'class': 'btn cbi-button',
				'click': ui.hideModal
			}, _('Cancel')),
			E('button', {
				'class': 'btn cbi-button-positive',
				'click': function() {
					var selected = checkboxes.filter(function(item) {
						return item.checkbox.checked;
					}).map(function(item) { return item.blob; });
					if (options.onSave) {
						if (options.onSave(selected) === false) return;
					} else {
						checkboxes.forEach(function(item) {
							uci.set('zapret2', item.blob['.name'], 'enabled',
								item.checkbox.checked ? '1' : '0');
						});
						main.reorderSections();
					}
					uci.save().then(function() {
						ui.changes.init();
						ui.hideModal();
					});
				}
			}, _('Save'))
		])
	], 'cbi-modal');
}
var STRATEGY_BACKUP_DIR = '/opt/zapret2/backups';

function strategyBackupFilename() {
	var d = new Date();
	var p = function(n) { return (n < 10 ? '0' : '') + n; };
	return 'strategies_' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) +
		'_' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '.json';
}

function collectStrategySections() {
	return (uci.sections('zapret2', 'strategy') || []).map(function(sec) {
		var opts = {};
		for (var key in sec) {
			if (key.charAt(0) !== '.')
				opts[key] = sec[key];
		}
		return { name: sec['.name'], options: opts };
	});
}

function backupStrategies() {
	var payload = JSON.stringify({
		app: 'zapret2',
		created: new Date().toISOString(),
		strategies: collectStrategySections()
	}, null, 2);
	var path = STRATEGY_BACKUP_DIR + '/' + strategyBackupFilename();
	return fs.exec('/bin/mkdir', ['-p', STRATEGY_BACKUP_DIR])
		.then(function() { return fs.write(path, payload); })
		.then(function() {
			ui.addTimeLimitedNotification(null,
				E('p', {}, _('Strategies backed up to') + ': ' + path), 8000, 'info');
		})
		.catch(function(e) {
			ui.addNotification(null, E('p', {}, _('Backup failed: ') + (e && e.message || e)), 'error');
		});
}

function renderStrategyRestoreModal(map) {
	var rowsEl = E('div', {
		'style': 'max-height: 320px; overflow-y: auto; border: 1px solid rgba(128,128,128,0.3); padding: 6px;'
	});
	var selected = null;

	function renderBackupRows() {
		var refreshing = rowsEl.childNodes.length > 0;
		return fs.list(STRATEGY_BACKUP_DIR).then(function(files) {
			var names = (files || []).map(function(f) { return f.name; })
				.filter(function(n) { return /^strategies_.*\.json$/.test(n); })
				.sort().reverse();
			if (!names.length) {
				if (refreshing)
					ui.hideModal();
				ui.addNotification(null, E('p', {}, _('No strategy backups found')), 'error');
				return false;
			}
			if (names.indexOf(selected) < 0)
				selected = names[0];
			rowsEl.innerHTML = '';
			names.forEach(function(name, i) {
				var input = E('input', {
					'type': 'radio', 'name': 'strategy_backup', 'value': name,
					'id': 'strategy_backup_' + i,
					'checked': name === selected ? 'checked' : null,
					'change': function() { selected = name; }
				});
				var deleteBtn = E('button', {
					'class': 'btn cbi-button cbi-button-negative',
					'style': 'margin-left:auto; padding:1px 8px;',
					'title': _('Delete backup'),
					'click': function(ev) {
						ev.preventDefault();
						if (!confirm(_('Delete backup') + ' ' + name + '?'))
							return;
						fs.remove(STRATEGY_BACKUP_DIR + '/' + name).then(function() {
							if (selected === name) selected = null;
							ui.addTimeLimitedNotification(null,
								E('p', {}, _('Backup deleted') + ': ' + name), 5000, 'info');
							return renderBackupRows();
						}).catch(function(e) {
							ui.addNotification(null,
								E('p', {}, _('Delete failed: ') + (e && e.message || e)), 'error');
						});
					}
				}, _('Delete'));
				rowsEl.appendChild(E('div', {
					'style': 'display:flex; align-items:center; gap:6px; padding:3px 0;'
				}, [
					input, ' ', E('label', { 'for': 'strategy_backup_' + i }, name), deleteBtn
				]));
			});
		});
	}

	renderBackupRows().then(function(ok) {
		if (ok === false)
			return;
		ui.showModal(_('Restore strategies'), [
			E('div', {}, [
				E('p', {}, _('Select a backup to restore:')),
				rowsEl
			]),
			E('div', { 'style': 'display: flex; justify-content: space-between; gap: 5px; margin-top: 1em;' }, [
				E('button', { 'class': 'btn cbi-button', 'click': ui.hideModal }, _('Cancel')),
				E('button', {
					'class': 'btn cbi-button-positive',
					'click': function() {
						var checked = document.querySelector('input[name="strategy_backup"]:checked');
						if (!checked) return;
						var path = STRATEGY_BACKUP_DIR + '/' + checked.value;
						fs.read(path).then(function(text) {
							var data = JSON.parse(text);
							var items = data.strategies || [];
							(uci.sections('zapret2', 'strategy') || []).forEach(function(sec) {
								uci.remove('zapret2', sec['.name']);
							});
							items.forEach(function(item) {
								uci.add('zapret2', 'strategy', item.name);
								Object.keys(item.options || {}).forEach(function(key) {
									uci.set('zapret2', item.name, key, item.options[key]);
								});
							});
							ui.hideModal();
							return map.save().then(function() {
								return map.load();
							}).then(function() {
								return map.reset();
							});
						}).then(function() {
							ui.changes.init();
							updateStrategyStatus();
							ui.addTimeLimitedNotification(null,
								E('p', {}, _('Strategies restored from') + ': ' + checked.value), 8000, 'info');
						}).catch(function(e) {
							ui.addNotification(null, E('p', {}, _('Restore failed: ') + (e && e.message || e)), 'error');
						});
					}
				}, _('Restore'))
			])
		], 'cbi-modal');
	}).catch(function(e) {
		ui.addNotification(null, E('p', {}, _('Cannot list backups: ') + (e && e.message || e)), 'error');
	});
}

function renderLuaModal(map) {
	var scripts = uci.sections('zapret2', 'luascript') || [];
	scripts.sort(function(a, b) {
		return a['.name'].localeCompare(b['.name']);
	});
	var checkboxes = [];
	var rows = scripts.map(function(script) {
		var displayName = script['.name'];
		var isEnabled = script.enabled === '1';
		var sectionName = script['.name'];
		var checkbox = E('input', {
			'type': 'checkbox',
			'checked': isEnabled ? 'checked' : null,
			'data-section': sectionName,
			'data-original': isEnabled ? '1' : '0'
		});
		checkboxes.push(checkbox);
		return E('tr', { 'class': 'tr' }, [
			E('td', { 'class': 'td center', 'style': 'width: 50px;' }, checkbox),
			E('td', { 'class': 'td left' }, displayName)
		]);
	});
	if (rows.length === 0) {
		rows.push(E('tr', { 'class': 'tr' }, [
			E('td', { 'class': 'td left', 'colspan': '2' }, _('No additional Lua scripts found in ') + main.LUA_DIR)
		]));
	}
	var content = E('div', {}, [
		E('p', {}, _('Select additional Lua scripts to load into nfqws2 at startup.')),
		E('p', {}, _('Base scripts (lib, antidpi, auto) are always loaded.')),
		E('p', { 'style': 'margin-top: 0.5em;' }, [
			_('Path') + ': ',
			E('code', {}, main.LUA_DIR)
		]),
		E('div', { 'style': 'max-height: 400px; overflow-y: auto; margin-top: 1em;' }, [
			E('table', { 'class': 'table', 'style': 'width: 100%;' }, [
				E('tr', { 'class': 'tr cbi-section-table-titles' }, [
					E('th', { 'class': 'th center', 'style': 'width: 50px;' }, _('Enable')),
					E('th', { 'class': 'th left' }, _('Name'))
				])
			].concat(rows))
		])
	]);
	ui.showModal(_('Lua Scripts'), [
		content,
		E('div', { 'style': 'display: flex; flex-wrap: wrap; justify-content: space-between; gap: 5px; margin-top: 1em;' }, [
			E('button', {
				'class': 'btn cbi-button',
				'click': ui.hideModal
			}, _('Cancel')),
			E('button', {
				'class': 'btn cbi-button-positive',
				'click': function() {
					checkboxes.forEach(function(cb) {
						var section = cb.getAttribute('data-section');
						var newValue = cb.checked ? '1' : '0';
						uci.set('zapret2', section, 'enabled', newValue);
					});
					main.reorderSections();
					uci.save().then(function() {
						ui.changes.init();
						ui.hideModal();
					});
				}
			}, _('Save'))
		])
	], 'cbi-modal');
}
function renderSettingsSection() {
	var G = 'display: grid; grid-template-columns: repeat(auto-fill, minmax(380px, 1fr)); gap: 6px 32px; width: 100%;';

	function cb(id, label, uciKey, checked) {
		var textSpan = E('span');
		textSpan.innerHTML = ' ' + label;
		return E('label', { 'class': 'bc2-checkbox' }, [
			E('input', {
				'type': 'checkbox',
				'id': id,
				'checked': checked ? 'checked' : null,
				'change': function() {
					uci.set('zapret2', 'main', uciKey, this.checked ? '1' : '0');
				}
			}),
			textSpan
		]);
	}

	function sel(id, uciKey, defaultVal, options) {
		var currentVal = uci.get('zapret2', 'main', uciKey) || defaultVal;
		var selectEl = E('select', {
			'class': 'cbi-input-select',
			'id': id,
			'change': function() {
				uci.set('zapret2', 'main', uciKey, this.value);
			}
		});
		options.forEach(function(opt) {
			selectEl.appendChild(E('option', {
				'value': opt[0],
				'selected': (opt[0] === currentVal) ? 'selected' : null
			}, opt[1]));
		});
		return selectEl;
	}

	function inp(id, uciKey, defaultVal, validateFn) {
		return E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'id': id,
			'value': uci.get('zapret2', 'main', uciKey) || defaultVal,
			'placeholder': defaultVal,
			'change': function() {
				if (validateFn) {
					if (validateFn(this.value)) {
						this.classList.remove('cbi-input-invalid');
						uci.set('zapret2', 'main', uciKey, this.value);
					} else {
						this.classList.add('cbi-input-invalid');
					}
				} else {
					uci.set('zapret2', 'main', uciKey, this.value);
				}
			}
		});
	}

	function networkDropdown(id, uciKey) {
		var current = (uci.get('zapret2', 'main', uciKey) || '').trim();
		var selected = current ? current.split(/\s+/) : [];
		var choices = {};

		uci.sections('network', 'interface', function(section) {
			var name = section['.name'];
			if (!name || name === 'loopback')
				return;

			choices[name] = name;
		});

		selected.forEach(function(name) {
			if (!choices[name])
				choices[name] = name;
		});

		var dropdown = new ui.Dropdown(selected, choices, {
			id: id,
			multiple: true,
			optional: true,
			sort: true,
			create: false,
			display_items: 3,
			dropdown_items: 8,
			select_placeholder: E('em', _('unspecified'))
		}).render();

		dropdown.addEventListener('cbi-dropdown-change', function(ev) {
			var values = ev.detail.instance.getValue();
			uci.set('zapret2', 'main', uciKey, L.toArray(values).join(' '));
		});

		return dropdown;
	}

	function field(label, inputEl) {
		return E('div', { 'style': 'display: flex; align-items: center; gap: 8px;' }, [
			E('span', { 'style': 'width: 180px; min-width: 180px; flex-shrink: 0;' }, label),
			E('div', { 'style': 'flex: 1;' }, inputEl)
		]);
	}

	function header(text) {
		return E('div', { 'style': 'font-weight: bold; font-size: 90%; padding: 8px 0 2px; grid-column: 1 / -1;' }, text);
	}

	var ipv6Enabled = uci.get('zapret2', 'main', 'enable_ipv6') === '1';
	var enableIpv6Setting = cb('setting_enable_ipv6', _('Enable IPv6'), 'enable_ipv6', ipv6Enabled);
	var wan6Field = field(_('WAN6 Networks') + ': ', networkDropdown('setting_openwrt_wan6', 'openwrt_wan6'));
	wan6Field.style.display = ipv6Enabled ? 'flex' : 'none';
	enableIpv6Setting.querySelector('input').addEventListener('change', function() {
		wan6Field.style.display = this.checked ? 'flex' : 'none';
	});

	var grid = E('div', { 'style': G }, [

		// General
		header(_('General')),
		cb('setting_debug', _('Debug Mode'), 'debug',
			uci.get('zapret2', 'main', 'debug') === '1'),
		cb('setting_postnat', _('POSTNAT'), 'postnat',
			uci.get('zapret2', 'main', 'postnat') !== '0'),
		enableIpv6Setting,
		cb('setting_filter_ttl_expired_icmp', _('Filter TTL Expired ICMP'), 'filter_ttl_expired_icmp',
			uci.get('zapret2', 'main', 'filter_ttl_expired_icmp') !== '0'),
		field(_('Flow Offloading') + ': ', sel('setting_flowoffload', 'flowoffload', 'donttouch', [
			['donttouch', _('Don\'t touch')], ['none', _('Disabled')],
			['software', _('Software')], ['hardware', _('Hardware')]
		])),
		field(_('LAN Networks') + ': ', networkDropdown('setting_openwrt_lan', 'openwrt_lan')),
		field(_('WAN4 Networks') + ': ', networkDropdown('setting_openwrt_wan4', 'openwrt_wan4')),
		wan6Field,

		// Marks
		header(_('Marks')),
		field(_('Desync Mark') + ': ', inp('setting_desync_mark', 'desync_mark', '0x40000000', isValidHexMark)),
		field(_('Desync Mark Postnat') + ': ', inp('setting_desync_mark_postnat', 'desync_mark_postnat', '0x20000000', isValidHexMark)),
		field(_('Filter Mark') + ': ', inp('setting_filter_mark', 'filter_mark', '', function(v) { return !v || isValidHexMark(v); })),

		// Ports
		header(_('Ports')),
		field(_('TCP Ports') + ': ', inp('setting_nfqws_ports_tcp', 'nfqws_ports_tcp', '80,443')),
		field(_('UDP Ports') + ': ', inp('setting_nfqws_ports_udp', 'nfqws_ports_udp', '443')),
		field(_('TCP Ports Without Outgoing Limit') + ': ', inp('setting_nfqws_ports_tcp_keepalive', 'nfqws_ports_tcp_keepalive', '')),
		field(_('UDP Ports Without Outgoing Limit') + ': ', inp('setting_nfqws_ports_udp_keepalive', 'nfqws_ports_udp_keepalive', '')),

		// NFQWS
		header(_('NFQWS')),
		field(_('Outgoing Packet Limit') + ': ', inp('setting_nfqws_tcp_pkt_out', 'nfqws_tcp_pkt_out', '25')),
		field(_('Incoming Packet Limit') + ': ', inp('setting_nfqws_tcp_pkt_in', 'nfqws_tcp_pkt_in', '5')),
		field(_('Lua GC Interval') + ': ', inp('setting_lua_gc', 'lua_gc', '600')),
		field(_('Connection Tracking Timeouts') + ': ', inp('setting_ctrack_timeouts', 'ctrack_timeouts', '60:300:60:60'))
	]);

	var container = E('div', { 'class': 'cbi-section', 'style': 'margin-top: 2em;' }, [
		E('h3', {}, _('Settings')),
		grid,
		E('div', { 'style': 'margin-top: 1em;' })
	]);

	return container;
}
return baseclass.extend({
	showBlobsModal: renderBlobsModal,
	renderServiceControls: function(initStatus) {
		var processCount = main.getProcessCount();
		var qnumInfo = main.getQnumInfo();
		var panel = renderServiceStatus(initStatus, processCount, qnumInfo);
		if (!_statusPollFn) {
			_statusPollFn = updateServiceStatus;
			poll.add(_statusPollFn, 5);
		}
		registerConfigErrorWatcher();
		checkConfigError(false, false);
		return panel;
	},
	createServiceTab: function(map, initStatus) {
		main.injectStyles();
		var s, o;
		var processCount = main.getProcessCount();
		var qnumInfo = main.getQnumInfo();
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
		s = map.section(form.GridSection, 'strategy', _('Settings'));
		s.tabName = _('Zapret2');
		s.addremove = true;
		s.anonymous = false;
		s.sortable = true;
		s.nodescriptions = true;
		var handleStrategyModalSave = s.handleModalSave;
		s.handleModalSave = function(modalMap, ev) {
			var mapNode = this.getActiveModalMap();
			var activeMap = mapNode ? dom.findClassInstance(mapNode) : null;
			var modalActiveMap;
			var saveTasks;

			if (!activeMap)
				return handleStrategyModalSave.apply(this, arguments);

			modalActiveMap = activeMap;
			saveTasks = Promise.resolve().then(function() {
				return modalActiveMap.save(null, true);
			}).then(function() {
				return applyPendingStrategyRename(modalActiveMap);
			});
			while (activeMap.parent) {
				activeMap = activeMap.parent;
				saveTasks = saveTasks
					.then(L.bind(activeMap.load, activeMap))
					.then(L.bind(activeMap.reset, activeMap));
			}

			return saveTasks
				.then(L.bind(this.handleModalCancel, this, modalMap, ev, true))
				.catch(function(error) {
					delete modalActiveMap.__zapret2PendingStrategyRename;
					ui.addNotification(null, E('p', {},
						(error && error.message) ? error.message : _('Save error')), 'error');
				})
				.then(function() {
					delete this.map.__zapret2NewStrategy;
				}.bind(this));
		};
		// Show YouTube WS mode only while the strategy references googlevideo.com.
		// Show the googlevideo preset checkbox only when creating a new strategy
		// and no existing strategy already targets --hostlist-domains=googlevideo.com.
		function syncYoutubeWsFields(root) {
			if (!root || !root.querySelectorAll) return;
			var fields = root.querySelectorAll('.cbi-value[data-name="youtube_ws_mode"]');
			for (var i = 0; i < fields.length; i++) {
				var modal = fields[i].closest('.modal');
				var input = modal && modal.querySelector('.cbi-value[data-name="script"] textarea');
				if (!input) continue;
				fields[i].style.display =
					String(input.value).indexOf('googlevideo.com') !== -1 ? '' : 'none';
			}
			var hasGooglevideoStrategy = false;
			var strategies = uci.sections('zapret2', 'strategy') || [];
			for (var s = 0; s < strategies.length; s++) {
				var scriptText = strategies[s].script || '';
				if (L.toArray(scriptText).join('\n').indexOf('--hostlist-domains=googlevideo.com') !== -1) {
					hasGooglevideoStrategy = true;
					break;
				}
			}
			var presetFields = root.querySelectorAll('.cbi-value[data-name="_googlevideo_preset"]');
			for (var j = 0; j < presetFields.length; j++) {
				var fieldRef = presetFields[j].getAttribute('data-field') || '';
				var sectionId = fieldRef.split('.')[2];
				var isNew = !!(map.__zapret2NewStrategy && sectionId === map.__zapret2NewStrategy);
				presetFields[j].style.display =
					(isNew && !hasGooglevideoStrategy) ? '' : 'none';
			}
		}
		document.addEventListener('input', function(ev) {
			if (!ev.target.matches ||
			    !ev.target.matches('.modal .cbi-value[data-name="script"] textarea'))
				return;
			syncYoutubeWsFields(ev.target.closest('.modal'));
		});
		new MutationObserver(function(records) {
			for (var i = 0; i < records.length; i++) {
				var added = records[i].addedNodes;
				for (var j = 0; j < added.length; j++) {
					var el = added[j];
					if (!el || el.nodeType !== 1 || !el.closest) continue;
					var modal = el.closest('.modal');
					if (modal) syncYoutubeWsFields(modal);
				}
			}
		}).observe(document.body, { childList: true, subtree: true });

		function applyGooglevideoPreset(flag) {
			var modal = flag && flag.closest ? flag.closest('.modal') : null;
			if (!modal || !flag.checked) return;
			var nameField = modal.querySelector('.cbi-value[data-name="_name"]');
			var nameParts = nameField && nameField.getAttribute('data-field')
				? nameField.getAttribute('data-field').split('.') : [];
			var sectionId = nameParts.length > 2 ? nameParts[2] : null;
			var existingGooglevideo = uci.get('zapret2', 'GooglevideoWS');
			if (existingGooglevideo && sectionId !== 'GooglevideoWS') {
				if (!modal.__zapret2GooglevideoWarned) {
					modal.__zapret2GooglevideoWarned = true;
					ui.addNotification(null, E('p', {},
						_('Strategy "GooglevideoWS" already exists. Remove it before enabling this option on another strategy.')),
						'error');
				}
				return;
			}
			var nameInput = nameField && nameField.querySelector('input[type="text"]');
			if (nameInput) nameInput.value = 'GooglevideoWS';
			var scriptInput = modal.querySelector('.cbi-value[data-name="script"] textarea');
			var modeSelect = modal.querySelector('.cbi-value[data-name="youtube_ws_mode"] select');
			var generated = youtubeWsScript(modeSelect ? modeSelect.value : 'disabled');
			if (generated) {
				if (scriptInput) {
					scriptInput.value = generated;
					scriptInput.dispatchEvent(new Event('input', { bubbles: true }));
				}
			} else if (scriptInput &&
			           scriptInput.value.indexOf('--hostlist-domains=googlevideo.com') === -1) {
				scriptInput.value = (scriptInput.value ? scriptInput.value + '\n' : '') +
					'--hostlist-domains=googlevideo.com';
				scriptInput.dispatchEvent(new Event('input', { bubbles: true }));
			}
			syncYoutubeWsFields(modal);
		}
		document.addEventListener('change', function(ev) {
			if (!ev.target.matches) return;
			if (ev.target.matches('.modal .cbi-value[data-name="_googlevideo_preset"] input[type="checkbox"]')) {
				applyGooglevideoPreset(ev.target);
			} else if (ev.target.matches('.modal .cbi-value[data-name="youtube_ws_mode"] select')) {
				var modal = ev.target.closest('.modal');
				var flag = modal && modal.querySelector('.cbi-value[data-name="_googlevideo_preset"] input[type="checkbox"]');
				if (flag && flag.checked) applyGooglevideoPreset(flag);
			}
		});

		var originalRender = s.render;
		s.render = function() {
			var self = this;
			return originalRender.apply(this, arguments).then(function(el) {
				var strategiesHeader = E('h3', {
					'style': 'margin-top: 0.5em; margin-bottom: 0.5em;'
				}, _('Strategies'));
				el.insertBefore(strategiesHeader, el.firstChild);
				var settingsEl = renderSettingsSection();
				el.appendChild(settingsEl);
				el.querySelectorAll('a[href="#"]').forEach(function(link) {
					if (link.textContent === 'strategy') {
						link.textContent = _('Settings');
					}
				});
				// Sync data-name from td cells to th headers for CSS responsive hiding
				var firstRow = el.querySelector('tr.cbi-section-table-row');
				var headerRow = el.querySelector('tr.cbi-section-table-titles');
				if (headerRow) {
					var headerCells = headerRow.querySelectorAll('th.cbi-section-table-cell');
					var targetCell = headerCells[headerCells.length - 1];
					if (targetCell) {
						targetCell.style.position = 'relative';
						targetCell.style.paddingRight = '120px';
						targetCell.appendChild(E('span', {
							'id': 'zapret2-strategy-status',
							'class': 'label',
							'style': 'position:absolute;right:12px;top:50%;transform:translateY(-50%);background:#c0392b;color:#fff;white-space:nowrap;cursor:pointer;',
							'title': _('Checking strategies...'),
							'click': function() { updateStrategyStatus(true); }
						}, _('Strategies') + ': -'));
					}
				}
				if (firstRow && headerRow) {
					var tds = firstRow.querySelectorAll('td[data-name]');
					var ths = headerRow.querySelectorAll('th.cbi-section-table-cell');
					tds.forEach(function(td) {
						var name = td.getAttribute('data-name');
						var idx = Array.prototype.indexOf.call(td.parentNode.children, td);
						if (ths[idx])
							ths[idx].setAttribute('data-name', name);
					});
				}
				window.setTimeout(function() { updateStrategyStatus(); }, 0);
				return el;
			});
		};
		s.renderSectionAdd = function(extra_class) {
			var el = form.GridSection.prototype.renderSectionAdd.apply(this, arguments);
			var sectionMap = this.map;
			var blobsBtn = E('button', {
				'class': 'btn cbi-button',
				'click': function(ev) {
					ev.preventDefault();
					renderBlobsModal();
				}
			}, _('Blobs'));
			blobsBtn.style.marginLeft = '10px';
			el.appendChild(blobsBtn);
			var luaBtn = E('button', {
				'class': 'btn cbi-button',
				'click': function(ev) {
					ev.preventDefault();
					renderLuaModal(sectionMap);
				}
			}, _('Lua'));
			luaBtn.style.marginLeft = '10px';
			el.appendChild(luaBtn);
			var tools = E('div', { 'class': 'zapret2-strategy-tools', 'style': 'display:flex; gap:6px; margin-left:auto;' });
			var flowsealBtn = E('button', {
				'class': 'btn cbi-button cbi-button-action',
				'style': 'margin-left: 10px;',
				'title': _('Import and adapt Flowseal strategies'),
				'click': function(ev) {
					ev.preventDefault();
					flowseal.openFlowsealModal(sectionMap);
				}
			}, _('Flowseal'));
			tools.appendChild(flowsealBtn);
			var backupBtn = E('button', {
				'class': 'btn cbi-button',
				'title': _('Backup current strategies'),
				'click': function(ev) {
					ev.preventDefault();
					backupStrategies();
				}
			}, _('Backup'));
			tools.appendChild(backupBtn);
			var restoreBtn = E('button', {
				'class': 'btn cbi-button',
				'title': _('Restore strategies from a backup'),
				'click': function(ev) {
					ev.preventDefault();
					renderStrategyRestoreModal(sectionMap);
				}
			}, _('Restore'));
			tools.appendChild(restoreBtn);
			el.appendChild(tools);
			el.style.display = 'flex';
			el.style.width = '100%';
			el.style.alignItems = 'center';
			Array.prototype.forEach.call(el.children, function(child) {
				if (child !== tools)
					child.style.flex = '0 0 auto';
			});
			var nameInput = el.querySelector('input.cbi-section-create-name');
			if (nameInput)
				nameInput.style.width = '160px';
			tools.style.flex = '0 0 auto';
			tools.style.marginLeft = 'auto';
			return el;
		};
		s.handleAdd = function(ev, name) {
			var config = this.uciconfig || this.map.config;
			var result = main.validateStrategyName(name, config, null);
			if (result !== true) {
				ui.addNotification(null, E('p', result), 'error');
				return Promise.resolve();
			}
			this.map.__zapret2NewStrategy = name.trim();
			return Promise.resolve(form.GridSection.prototype.handleAdd.apply(this, [ev, name.trim()])).then(function() {
				return updateStrategyStatus();
			});
		};
		s.handleRemove = function(section_id, ev) {
			var map = this.map;
			uci.remove('zapret2', section_id);
			return map.save().then(function() {
				return updateStrategyStatus();
			});
		};
		s.renderRowActions = function(section_id) {
			var tdEl = form.GridSection.prototype.renderRowActions.apply(this, [section_id]);
			var gridSection = this;
			var copyBtn = E('button', {
				'class': 'btn cbi-button cbi-button-action',
				'title': _('Copy strategy')
			}, _('Copy'));
			copyBtn.addEventListener('click', function(ev) {
				ev.preventDefault();
				ev.stopPropagation();
				var config = gridSection.uciconfig || gridSection.map.config;
				var newName = section_id + '_copy';
				var counter = 1;
				while (uci.get(config, newName)) {
					newName = section_id + '_copy' + counter;
					counter++;
				}
				var sections = uci.sections(config, 'strategy');
				var sourceSection = null;
				for (var i = 0; i < sections.length; i++) {
					if (sections[i]['.name'] === section_id) {
						sourceSection = sections[i];
						break;
					}
				}
				uci.add(config, 'strategy', newName);
				if (sourceSection) {
					for (var key in sourceSection) {
						if (key.charAt(0) !== '.') {
							uci.set(config, newName, key, sourceSection[key]);
						}
					}
				}
				return gridSection.map.save().then(function() {
					return gridSection.map.load();
				}).then(function() {
					return gridSection.map.reset();
				}).then(function() {
					return updateStrategyStatus();
				});
			});
			var btnContainer = tdEl.lastElementChild || tdEl;
			if (btnContainer.querySelector) {
				var existingBtns = btnContainer.querySelectorAll('button');
				if (existingBtns.length > 0) {
					var lastBtn = existingBtns[existingBtns.length - 1];
					lastBtn.parentNode.insertBefore(copyBtn, lastBtn);
					lastBtn.parentNode.insertBefore(document.createTextNode(' '), lastBtn);
				} else {
					btnContainer.appendChild(copyBtn);
				}
			} else {
				tdEl.appendChild(copyBtn);
			}
			return tdEl;
		};
		o = s.option(form.Value, '_name', _('Name'));
		o.modalonly = true;
		o.rmempty = false;
		o.validate = function(section_id, value) {
			var config = this.section.uciconfig || this.map.config;
			return main.validateStrategyName(value, config, section_id);
		};
		o.cfgvalue = function(section_id) {
			return section_id;
		};
		o.write = function(section_id, value) {
			if (value && value !== section_id) {
				var config = this.section.uciconfig || this.map.config;
				this.map.__zapret2PendingStrategyRename = {
					config: config,
					oldName: section_id,
					newName: value
				};
			}
		};
		o = s.option(form.Flag, 'enabled', _('Enabled'));
		o.editable = true;
		o.default = '1';
		o.rmempty = false;
		o = s.option(form.Value, 'port', _('Port'));
		o.placeholder = '443 or 80,443 or ~443 or 1000-2000';
		o.default = '443';
		o.validate = function(section_id, value) {
			if (!value || value.length === 0)
				return _('Port is required');
			if (!/^~?[0-9,\-]+$/.test(value))
				return _('Only digits, comma, hyphen and ~ allowed');
			var clean = value.replace(/^~/, '');
			var parts = clean.split(',');
			for (var i = 0; i < parts.length; i++) {
				var part = parts[i].trim();
				if (part.indexOf('-') !== -1) {
					var range = part.split('-');
					if (range.length !== 2)
						return _('Invalid port range format');
					var start = parseInt(range[0], 10);
					var end = parseInt(range[1], 10);
					if (isNaN(start) || isNaN(end) || start < 1 || start > 65535 || end < 1 || end > 65535 || start > end)
						return _('Port must be between 1 and 65535');
				} else {
					var port = parseInt(part, 10);
					if (isNaN(port) || port < 1 || port > 65535)
						return _('Port must be between 1 and 65535');
				}
			}
			return true;
		};
		o = s.option(form.MultiValue, 'filter_l3', _('Filter L3'),
			_('IP version filter'));
		o.value('ipv4', 'IPv4');
		o.value('ipv6', 'IPv6');
		o.default = 'ipv4';
		o.rmempty = false;
		o.validate = function(section_id, value) {
			if (!value || value.length === 0)
				return _('At least one IP version must be selected');
			return true;
		};
		o = s.option(form.MultiValue, 'protocol', _('Protocol'),
			_('Select one or both protocols for this strategy'));
		o.value('tcp', 'TCP');
		o.value('udp', 'UDP');
		o.default = 'tcp';
		o.rmempty = false;
		o.validate = function(section_id, value) {
			if (!value || value.length === 0)
				return _('At least one protocol must be selected');
			return true;
		};
		o = s.option(form.MultiValue, 'filter_l7', _('Filter L7'),
			_('Layer 7 protocol detection'));
		o.value('all', _('All'));
		o.value('unknown', _('Unknown'));
		o.value('known', _('Known'));
		o.value('tls', 'TLS');
		o.value('http', 'HTTP');
		o.value('quic', 'QUIC');
		o.value('dns', 'DNS');
		o.value('stun', 'STUN');
		o.value('wireguard', 'WireGuard');
		o.value('dht', 'DHT');
		o.value('discord', 'Discord');
		o.value('xmpp', 'XMPP');
		o.value('mtproto', 'MTProto');
		o.rmempty = true;
		o = s.option(form.ListValue, 'youtube_ws_mode', _('YouTube WS mode'),
			_('For googlevideo.com strategies: replaces NFQWS Options with the generated GooglevideoWS profile'));
		o.value('disabled', _('Disabled'));
		o.value('ws-disorder', 'ws-disorder');
		o.value('ws-disorder2', 'ws-disorder2');
		o.value('ws-fake', 'ws-fake');
		o.default = 'disabled';
		o.rmempty = false;
		o.modalonly = true;
		o = s.option(form.Flag, '_googlevideo_preset', _('Стратегия для googlevideo'),
			_('Rename strategy to GooglevideoWS and add --hostlist-domains=googlevideo.com'));
		o.rmempty = true;
		o.modalonly = true;
		o.default = '0';
		o.enabled = '1';
		o.disabled = '0';
		o.cfgvalue = function(section_id) {
			var script = uci.get('zapret2', section_id, 'script') || '';
			return (section_id === 'GooglevideoWS' &&
				String(script).indexOf('--hostlist-domains=googlevideo.com') !== -1)
				? '1' : '0';
		};
		o.write = function(section_id, value) {
			// UI-only flag: never written to UCI, consumed by script.write below.
			var enabled = (value === '1' || value === true || value === 'true');
			this.map.__zapret2GooglevideoFlag = enabled;
			this.map.__zapret2GooglevideoRename = enabled &&
				section_id !== 'GooglevideoWS' && !uci.get('zapret2', 'GooglevideoWS');
		};
		o = s.option(form.DummyValue, '_lists', _('Lists'));
		o.modalonly = false;
		o.textvalue = function(section_id) {
			var hosts = L.toArray(uci.get('zapret2', section_id, 'hostlist'));
			var ipsets = L.toArray(uci.get('zapret2', section_id, 'ipset'));
			var hostsExclude = L.toArray(uci.get('zapret2', section_id, 'hostlist_exclude'));
			var ipsetsExclude = L.toArray(uci.get('zapret2', section_id, 'ipset_exclude'));
			var parts = [];
			function shortNames(values, prefix) {
				return values.map(function(v) {
					return v.replace(/^list_/, '').replace(prefix, '');
				});
			}
			if (hosts.length > 0)
				parts.push('host: ' + shortNames(hosts, /^hosts_/).join(', '));
			if (hostsExclude.length > 0)
				parts.push('exclude: ' + shortNames(hostsExclude, /^hosts_/).join(', '));
			if (ipsets.length > 0)
				parts.push('ipset: ' + shortNames(ipsets, /^ipset_/).join(', '));
			if (ipsetsExclude.length > 0)
				parts.push('ipset exclude: ' + shortNames(ipsetsExclude, /^ipset_/).join(', '));
			var cell = E('div', { 'style': 'white-space: pre-line;' },
				parts.length > 0 ? parts.join('\n') : '-');
			var wsMode = uci.get('zapret2', section_id, 'youtube_ws_mode');
			if (wsMode && wsMode !== 'disabled') {
				var wsOff = (section_id === 'GooglevideoWS' &&
					String(uci.get('zapret2', section_id, 'enabled')) === '0');
				cell.appendChild(E('div', { 'style': 'margin-top: 3px;' },
					E('span', {
						'class': 'label',
						'style': wsOff ? 'background:#777;color:#fff;' : 'background:#4a8f1f;color:#fff;'
					}, 'ws: ' + wsMode + (wsOff ? ' (off)' : ''))));
			}
			return cell;
		};

		o = s.option(form.MultiValue, 'hostlist', _('Host lists'),
			_('Select domain lists (zapret_hosts_*.txt) to apply this strategy to'));
		o.rmempty = true;
		o.modalonly = true;
		o.optional = true;
		o.load = function(section_id) {
			this.keylist = [];
			this.vallist = [];
			main.populateListOptions(this, 'zapret_hosts_', 'hosts_', _('-- No host lists available --'));
			return form.MultiValue.prototype.load.apply(this, [section_id]);
		};
		o.validate = function(section_id, value) {
			var exclude = L.toArray(uci.get('zapret2', section_id, 'hostlist_exclude'));
			var include = L.toArray(value);
			for (var i = 0; i < include.length; i++) {
				if (exclude.indexOf(include[i]) !== -1)
					return _('List "%s" is in both include and exclude').replace('%s', include[i]);
			}
			return true;
		};
		o = s.option(form.MultiValue, 'ipset', _('IP sets'),
			_('Select IP sets (zapret_ipset_*.txt) to apply this strategy to'));
		o.rmempty = true;
		o.modalonly = true;
		o.optional = true;
		o.load = function(section_id) {
			this.keylist = [];
			this.vallist = [];
			main.populateListOptions(this, 'zapret_ipset_', 'ipset_', _('-- No IP sets available --'));
			return form.MultiValue.prototype.load.apply(this, [section_id]);
		};
		o.validate = function(section_id, value) {
			var exclude = L.toArray(uci.get('zapret2', section_id, 'ipset_exclude'));
			var include = L.toArray(value);
			for (var i = 0; i < include.length; i++) {
				if (exclude.indexOf(include[i]) !== -1)
					return _('List "%s" is in both include and exclude').replace('%s', include[i]);
			}
			return true;
		};
		o = s.option(form.MultiValue, 'hostlist_exclude', _('Exclude lists'),
			_('Select domain lists (zapret_hosts_*.txt) to EXCLUDE from this strategy'));
		o.rmempty = true;
		o.modalonly = true;
		o.optional = true;
		o.load = function(section_id) {
			this.keylist = [];
			this.vallist = [];
			main.populateListOptions(this, 'zapret_hosts_', 'hosts_', _('-- No host lists available --'));
			return form.MultiValue.prototype.load.apply(this, [section_id]);
		};
		o.validate = function(section_id, value) {
			var include = L.toArray(uci.get('zapret2', section_id, 'hostlist'));
			var exclude = L.toArray(value);
			for (var i = 0; i < exclude.length; i++) {
				if (include.indexOf(exclude[i]) !== -1)
					return _('List "%s" is in both include and exclude').replace('%s', exclude[i]);
			}
			return true;
		};
		o = s.option(form.MultiValue, 'ipset_exclude', _('Exclude IP sets'),
			_('Select IP sets (zapret_ipset_*.txt) to EXCLUDE from this strategy'));
		o.rmempty = true;
		o.modalonly = true;
		o.optional = true;
		o.load = function(section_id) {
			this.keylist = [];
			this.vallist = [];
			main.populateListOptions(this, 'zapret_ipset_', 'ipset_', _('-- No IP sets available --'));
			return form.MultiValue.prototype.load.apply(this, [section_id]);
		};
		o.validate = function(section_id, value) {
			var include = L.toArray(uci.get('zapret2', section_id, 'ipset'));
			var exclude = L.toArray(value);
			for (var i = 0; i < exclude.length; i++) {
				if (include.indexOf(exclude[i]) !== -1)
					return _('List "%s" is in both include and exclude').replace('%s', exclude[i]);
			}
			return true;
		};
		o = s.option(form.Flag, 'autohostlist', _('Autohostlist'),
			_('Enable automatic host detection for this strategy'));
		o.rmempty = true;
		o.modalonly = true;
		o.default = '0';
		o.enabled = '1';
		o.disabled = '0';
		o = s.option(form.Flag, 'autohostlist_debuglog', _('Autohostlist Debug Log'),
			_('Enable debug logging for autohostlist to /opt/zapret2/ipset/zapret_hosts_auto_debug.log'));
		o.rmempty = true;
		o.modalonly = true;
		o.default = '0';
		o.enabled = '1';
		o.disabled = '0';
		o.depends('autohostlist', '1');
		o = s.option(form.TextValue, 'script', _('NFQWS Options'),
			_('Additional nfqws command line options for this strategy'));
		o.rows = 20;
		o.monospace = true;
		o.rmempty = true;
		o.modalonly = true;
		// youtube_ws_mode is written before script; let it replace the script on save.
		var writeScript = o.write;
		o.write = function(section_id, value) {
			var config = this.uciconfig || this.section.uciconfig || this.map.config;
			var mode = this.map.data.get(config, section_id, 'youtube_ws_mode');
			var preset = !!this.map.__zapret2GooglevideoFlag;
			var generated = youtubeWsScript(mode);
			if (generated || preset) {
				var finalValue = generated || String(value || '');
				if (!generated && preset &&
				    finalValue.indexOf('--hostlist-domains=googlevideo.com') === -1)
					finalValue = (finalValue ? finalValue + '\n' : '') +
						'--hostlist-domains=googlevideo.com';
				if (preset && this.map.__zapret2GooglevideoRename)
					this.map.__zapret2PendingStrategyRename = {
						config: config, oldName: section_id, newName: 'GooglevideoWS'
					};
				return writeScript.call(this, section_id, finalValue);
			}
			return writeScript.apply(this, arguments);
		};
	}
});
