'use strict';
'require view';
'require form';
'require fs';
'require ui';
'require uci';
'require view.zapret2.main as main';
'require view.zapret2.service as serviceTab';
'require view.zapret2.scripts as scriptsTab';
'require view.zapret2.lists as listsTab';
'require view.zapret2.autohostlist as autohostlistTab';
'require view.zapret2.blockcheck as blockcheckTab';
'require view.zapret2.domain_test as domainTestTab';
'require view.zapret2.rr_blockcheck2 as finderTab';
'require view.zapret2.payloadgen as payloadgenTab';
'require view.zapret2.debuglog as debuglogTab';
var _finderAvailable = false;
var _payloadgenAvailable = false;
var REPO_URL = 'https://github.com/ewgen198409/zapret2-openwrt-routerich';

// Load zapret2 CSS and preload the Ubuntu font before the view is rendered,
// otherwise the table is first painted with theme styles and then reflows.
var _zapret2StylesReady = main.injectStyles();

function restoreDefaults() {
	var bar = E('div', {
		'style': 'height: 8px; background: rgba(128,128,128,0.3); border-radius: 4px; overflow: hidden; margin: 0.5em 0 0.75em;'
	});
	var barFill = E('div', {
		'style': 'height: 100%; width: 0%; background: #469408; transition: width 0.3s ease;'
	});
	bar.appendChild(barFill);
	var log = E('pre', {
		'style': 'max-height: 220px; overflow-y: auto; margin: 0; padding: 8px; white-space: pre-wrap; font-size: 12px; background: rgba(0,0,0,0.35); border: 1px solid rgba(255,255,255,0.1);'
	}, '');
	var footer = E('div', { 'class': 'right', 'style': 'margin-top: 1em;' });

	function progress(line, percent) {
		log.textContent += line + '\n';
		log.scrollTop = log.scrollHeight;
		if (percent != null)
			barFill.style.width = percent + '%';
	}

	function fail(e) {
		barFill.style.background = '#c00';
		progress(_('ОШИБКА: ') + (e && e.message || e), null);
	}

	function runReset() {
		footer.innerHTML = '';
		progress(_('Сброс настроек...'), 5);

		return fs.exec('/usr/bin/pgrep', ['nfqws2']).then(function(pids) {
			var wasRunning = !!(pids && pids.code === 0 && (pids.stdout || '').trim());
			var chain = Promise.resolve();

			if (wasRunning) {
				chain = chain.then(function() {
					progress(_('Остановка сервиса...'), 15);
					return fs.exec('/etc/init.d/zapret2', ['stop']).then(function(res) {
						if (res && res.code !== 0)
							throw new Error(res.stderr || _('Failed to stop'));
						progress(_('Сервис остановлен'), 35);
					});
				});
			}
			chain = chain.then(function() {
				progress(_('Восстановление настроек по умолчанию...'), wasRunning ? 45 : 20);
				return fs.exec('/usr/bin/zapret2', ['reset']);
			}).then(function(res) {
				if (res && res.code !== 0)
					throw new Error(res.stderr || _('Failed to reset'));
				progress(_('Настройки сброшены к значениям по умолчанию'), wasRunning ? 70 : 55);
				if (wasRunning) {
					progress(_('Запуск сервиса...'), 80);
					return fs.exec('/etc/init.d/zapret2', ['start']).then(function(startRes) {
						if (startRes && startRes.code !== 0)
							throw new Error(startRes.stderr || _('Failed to start'));
						progress(_('Сервис запущен'), 95);
					});
				}
			}).then(function() {
				progress(_('Готово. Окно закроется через 2 секунды.'), 100);
				window.setTimeout(function() {
					ui.hideModal();
					window.location.reload();
				}, 2000);
			}).catch(fail);
			});
	}

	progress(_('Готово к сбросу.'), 0);
	footer.appendChild(E('button', {
		'class': 'btn cbi-button',
		'click': ui.hideModal
	}, _('Отмена')));
	footer.appendChild(document.createTextNode(' '));
	footer.appendChild(E('button', {
		'class': 'btn cbi-button cbi-button-negative',
		'click': runReset
	}, _('Сброс')));

	ui.showModal(_('Сброс настроек'), [
		E('p', {}, _('Все текущие настройки будут заменены настройками по умолчанию. Продолжить?')),
		bar,
		log,
		footer
	], 'cbi-modal');
}

function load() {
	return Promise.all([
		uci.load('zapret2'),
		main.loadServiceStatus(),
		main.loadListFiles(),
		main.loadBlobFiles(),
		main.loadLuaFiles(),
		main.loadVersion(),
		fs.exec('/opt/zapret2/zapret2-finder', ['--device-check']).then(function(res) {
			_finderAvailable = (res && res.code === 0);
		}).catch(function() {
			_finderAvailable = false;
		}),
		fs.exec('/opt/zapret2/zapret2-payloadgen', ['--device-check']).then(function(res) {
			_payloadgenAvailable = (res && res.code === 0);
		}).catch(function() {
			_payloadgenAvailable = false;
		}),
		L.resolveDefault(uci.load('network'))
	]);
}
function render(data) {
	var initStatus = data[1];
	var listFiles = data[2];
	var blobFiles = data[3];
	var luaFiles = data[4];
	var version = data[5];
	return main.syncFilesWithUCI(listFiles, blobFiles, luaFiles).then(function() {
		var description = _('DPI bypass tool with Lua scripting support.');
		if (version) {
			description += ' ' + _('Version') + ': ' + version;
		}
		var m = new form.Map('zapret2');
		m.tabbed = true;
		serviceTab.createServiceTab(m, initStatus);
		scriptsTab.createScriptsTab(m);
		listsTab.createListsTab(m);
		autohostlistTab.createAutohostlistTab(m);
		blockcheckTab.createBlockcheckTab(m);
		domainTestTab.createDomainTestTab(m);
		if (_finderAvailable) {
			finderTab.createFinderTab(m);
		}
		if (_payloadgenAvailable) {
			payloadgenTab.createPayloadgenTab(m);
		}
		debuglogTab.createDebuglogTab(m);
		main.initControllers();
		var origSave = m.save.bind(m);
		m.save = function() {
			main.reorderSections();
			return origSave();
		};
		var servicePanel = serviceTab.renderServiceControls(initStatus);

		return m.render().then(function(mapEl) {
			var tabMenu = mapEl.querySelector('.cbi-tabmenu');
			if (tabMenu) {
				tabMenu.querySelectorAll('li a').forEach(function(link) {
					if (link.textContent === 'strategy') {
						link.textContent = _('Zapret2');
					}
				});
			}
			window.setTimeout(function() {
				var oldBtn = document.querySelector('.cbi-page-actions .cbi-button-reset');
				if (!oldBtn)
					return;
				var btn = E('button', {
					'class': 'cbi-button cbi-button-reset',
					'click': function() { return restoreDefaults(); }
				}, _('Сброс на дефолтные настройки'));
				oldBtn.parentNode.replaceChild(btn, oldBtn);
			}, 0);

			return E('div', {}, [
				E('h2', {}, _('Zapret2')),
				E('div', { class: 'cbi-map-descr' }, [
					E('div', {}, description),
					E('div', { 'style': 'margin-top: 4px;' }, [
						_('Релиз подготовил') + ' ewgen198409 — ',
						E('a', {
							'href': REPO_URL,
							'target': '_blank',
							'rel': 'noopener noreferrer'
						}, REPO_URL)
					])
				]),
				servicePanel,
				mapEl
			]);
		});
	});
}
return view.extend({
	load: load,
	render: function(data) {
		return _zapret2StylesReady.then(function() {
			return render(data);
		});
	},
	handleReset: function() {
		return restoreDefaults();
	}
});
