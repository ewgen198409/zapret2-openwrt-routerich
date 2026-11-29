'use strict';
'require baseclass';
'require form';
'require fs';
'require ui';
'require view.zapret2.main as main';

var PAYLOADGEN = '/opt/zapret2/zapret2-payloadgen';

function actionOption(option, initialValue) {
	option.cfgvalue = function() { return initialValue; };
	option.write = function() {};
	option.remove = function() {};
	return option;
}

function resultText(result, fallback) {
	var text = result && (result.stderr || result.stdout);
	return text && text.trim() ? text.trim() : fallback;
}

return baseclass.extend({
	createPayloadgenTab: function(map) {
			var section, domain, browser, type, tlsVersion, tlsHeader, compact, replace, generate;

		section = map.section(form.TypedSection, '_payloadgen_tab',
			_('Payload generator'),
			_('Create a TLS ClientHello or QUIC Initial blob with the selected browser profile.'));
		section.anonymous = true;
		section.addremove = false;
		section.cfgsections = function() { return ['_payloadgen']; };

		domain = actionOption(section.option(form.Value, '_payloadgen_domain',
			_('Domain')), '');
		domain.placeholder = 'example.org';
		domain.rmempty = true;

		browser = actionOption(section.option(form.ListValue, '_payloadgen_browser',
			_('Browser profile')), 'yandex');
		browser.value('firefox', 'Firefox');
		browser.value('chrome', 'Chrome');
		browser.value('yandex', 'Yandex Browser');

		type = actionOption(section.option(form.ListValue, '_payloadgen_type',
			_('Payload type')), 'tls');
		type.value('tls', 'TLS ClientHello');
		type.value('quic', 'QUIC Initial');

		tlsVersion = actionOption(section.option(form.ListValue,
			'_payloadgen_tls_version', _('TLS version')), 'profile');
		tlsVersion.value('profile', _('Browser profile default'));
		tlsVersion.value('1.2', 'TLS 1.2');
		tlsVersion.value('1.3', 'TLS 1.3');
		tlsVersion.depends('_payloadgen_type', 'tls');

		tlsHeader = actionOption(section.option(form.Value,
			'_payloadgen_tls_header', _('TLS record header'),
			_('Hex bytes to replace the beginning of the TLS record, for example 16 03 03. Leave empty to keep the browser profile header.')), '16 03 03');
		tlsHeader.rmempty = true;
		tlsHeader.depends('_payloadgen_type', 'tls');

		compact = actionOption(section.option(form.Flag, '_payloadgen_compact',
			_('Compact TLS blob'),
			_('Removes the large post-quantum key share. The blob is smaller, but no longer exactly matches the selected browser fingerprint.')), '0');
		compact.default = '0';
		compact.rmempty = false;
		compact.depends('_payloadgen_type', 'tls');

		replace = actionOption(section.option(form.Flag, '_payloadgen_replace',
			_('Replace existing file')), '0');
		replace.default = '0';
		replace.rmempty = false;

		generate = section.option(form.Button, '_payloadgen_generate', _('Generate blob'));
		generate.inputtitle = _('Generate');
		generate.inputstyle = 'apply';
		generate.onclick = function(event, sectionId) {
			var domainValue = (domain.formvalue(sectionId) || '').trim();
			var typeValue = type.formvalue(sectionId);
			var args;
			var button = event.currentTarget;

			if (!domainValue) {
				ui.addNotification(null, E('p', {}, _('Enter a domain.')), 'error');
				return;
			}

			args = [
				'--domain', domainValue,
				'--browser', browser.formvalue(sectionId),
				'--type', typeValue
			];
			if (typeValue === 'tls')
				args.push('--tls-version', tlsVersion.formvalue(sectionId));
			if (typeValue === 'tls')
				args.push('--tls-header', tlsHeader.formvalue(sectionId) || '');
			if (typeValue === 'tls' && compact.formvalue(sectionId) === '1')
				args.push('--compact');
			if (replace.formvalue(sectionId) === '1')
				args.push('--force');

			button.disabled = true;
			return fs.exec(PAYLOADGEN, args).then(function(result) {
				if (!result || result.code !== 0) {
					ui.addNotification(null, E('pre', {},
						resultText(result, _('Payload generation failed.'))), 'error');
					return;
				}

				ui.addTimeLimitedNotification(null, E('pre', {},
					resultText(result, _('Blob created.'))), 10000, 'info');
				return fs.list(main.BLOBS_DIR).then(function(files) {
					main.syncBlobsWithUCI(files);
				}, function() {});
			}).catch(function(error) {
				ui.addNotification(null, E('p', {},
					error.message || _('Payload generation failed.')), 'error');
			}).finally(function() {
				button.disabled = false;
			});
		};
	}
});
