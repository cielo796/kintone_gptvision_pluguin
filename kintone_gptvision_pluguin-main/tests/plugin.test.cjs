const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const clone = value => structuredClone(value);
const success = (text = '画像の要約\n読み取った文字') => ({status: 'completed', output: [
  {type: 'reasoning', summary: []},
  {type: 'message', role: 'assistant', status: 'completed', content: [{type: 'output_text', text}]}
]});
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

function harness({mobile = false, config = {}, storage = new Map(), pluginId = 'vision-plugin'} = {}) {
  const baseConfig = {apiKeyConfigured: 'true', model: 'gpt-5.6-terra', reasoningEffort: 'medium',
    role: '', fileField: 'Attachment', replyField: 'Answer', spaceId: 'ai-button', ...config};
  const state = {appId: 42, recordId: 7, user: 'alice', config: baseConfig, record: {
    $id: {value: '7'}, $revision: {value: '4'},
    Answer: {type: 'MULTI_LINE_TEXT', value: '前の返信'},
    Other: {type: 'SINGLE_LINE_TEXT', value: '他のフィールド'},
    Attachment: {type: 'FILE', value: [
      {fileKey: 'first', name: 'first.png', contentType: 'image/png'},
      {fileKey: 'ignore', name: 'ignore.pdf', contentType: 'application/pdf'},
      {fileKey: 'second', name: 'second.jpg', contentType: 'image/jpeg'}
    ]}
  }};
  const events = new Map(), listeners = new Map(), timers = new Map();
  const buttons = [], notices = [], requests = [], downloads = [], alerts = [], logs = [];
  let timerId = 0;
  const location = new URL(mobile ? 'https://test.invalid/k/m/42/show?record=7' : 'https://test.invalid/k/42/show#record=7');
  class Element {
    constructor(props = {}) { Object.assign(this, props); this.handlers = {}; this.children = []; this.disabled = false; this.value = ''; }
    addEventListener(name, fn) { this.handlers[name] = fn; }
    appendChild(child) { this.children.push(child); child.isConnected = true; child.parent = this; }
    remove() { this.isConnected = false; if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); }
    set innerHTML(value) { this.children = []; }
  }
  class Button extends Element { constructor(props) { super(props); buttons.push(this); } }
  class Notice extends Element {
    constructor(props) { super(props); notices.push(this); }
    open() { this.opened = true; }
    close() { this.opened = false; }
  }
  const space = new Element();
  const recordApi = {get: () => ({record: clone(state.record)}), getId: () => state.recordId,
    getSpaceElement: id => id === state.config.spaceId ? space : null};
  const controls = Object.fromEntries(['js-submit-settings', 'js-cancel-button', 'kintoneplugin-button-dialog-ok',
    'js-apikey', 'js-model', 'js-reasoning', 'js-role', 'js-file-field', 'js-reply-field', 'js-space-id'].map(name => [name, new Element()]));
  const env = {state, storage, location, events, listeners, timers, buttons, notices, requests, downloads, alerts, logs, controls, space};
  env.proxy = async () => [JSON.stringify(success()), 200, {}];
  env.download = async () => ({ok: true, status: 200, blob: async () => ({})});
  const context = {
    URL, URLSearchParams, AbortController,
    console: {warn: (...args) => logs.push(args), error: (...args) => logs.push(args)},
    alert: message => alerts.push(message),
    sessionStorage: {getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key)},
    setTimeout: (fn, ms) => {const id = ++timerId; timers.set(id, {fn, ms}); return id;},
    clearTimeout: id => timers.delete(id),
    fetch: (url, options) => {downloads.push({url, options}); return env.download(url, options);},
    FileReader: class {readAsDataURL() {this.result = 'data:image/png;base64,aW1hZ2U='; this.onload();}},
    document: {querySelector: selector => controls[selector.slice(1)] ?? null, createElement: () => new Element()},
    window: {location, addEventListener: (name, fn) => listeners.set(name, fn)},
    Kuc: {Button, MobileButton: Button, Notification: Notice, MobileNotification: Notice},
    kintone: {$PLUGIN_ID: pluginId, getLoginUser: () => ({code: state.user}),
      api: {url: () => 'https://test.invalid/k/v1/file.json'},
      app: {record: recordApi, getId: () => state.appId},
      mobile: {app: {record: recordApi, getId: () => state.appId}},
      proxy: () => {throw new Error('Generic proxy must not be called');},
      plugin: {app: {getConfig: () => state.config, getProxyConfig: () => null,
        proxy: (...args) => {requests.push(args); return env.proxy(...args);}}},
      events: {on: (names, fn) => {for (const name of [].concat(names)) events.set(name, fn);}}
    }
  };
  vm.createContext(context);
  env.context = context;
  env.load = file => vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, {filename: file});
  env.load('src/js/common.js');
  env.api = context.window.kintoneVisionPlugins[pluginId];
  env.start = () => env.load(mobile ? 'src/js/mobile.js' : 'src/js/desktop.js');
  const prefix = mobile ? 'mobile.app' : 'app';
  env.event = (name, overrides = {}) => events.get(prefix + '.record.' + name)({
    type: prefix + '.record.' + name, appId: state.appId, recordId: state.recordId, record: clone(state.record), ...overrides
  });
  env.click = () => buttons.at(-1).handlers.click();
  env.timeout = () => [...timers.values()].find(timer => timer.ms === 180000).fn();
  return env;
}

test('model settings match the reference capabilities and preserve existing Terra', () => {
  const h = harness(), api = h.api;
  assert.equal(api.normalizeModel(), 'gpt-6-astra');
  for (const model of ['gpt-6-astra', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-5.5']) {
    assert.equal(api.normalizeModel(model), model);
    assert.equal(api.normalizeReasoning(model, 'invalid'), 'medium');
    assert.equal(api.reasoningOptions(model).includes('none'), model !== 'gpt-6-astra');
    assert.equal(api.reasoningOptions(model).includes('max'), model !== 'gpt-5.5');
  }
  assert.equal(api.normalizeModel('gpt-5.4'), 'gpt-5.6-terra');
  assert.equal(api.normalizeReasoning('gpt-6-astra', 'none'), 'low');
  assert.equal(api.normalizeReasoning('gpt-6-astra', 'minimal'), 'low');
  assert.equal(api.normalizeReasoning('gpt-5.6-terra', 'minimal'), 'none');
});

for (const mobile of [false, true]) {
  const platform = mobile ? 'mobile' : 'desktop';
  test(platform + ': image analysis, proxy authentication, edit handoff and manual save stay intact', async () => {
    const h = harness({mobile}); h.start(); h.event('detail.show');
    await h.click();
    assert.equal(h.requests.length, 1);
    const [id, endpoint, method, headers, body] = h.requests[0];
    assert.equal(id, 'vision-plugin'); assert.equal(method, 'POST');
    assert.equal(endpoint, 'https://api.openai.com/v1/responses');
    assert.deepEqual(JSON.parse(JSON.stringify(headers)), {'Content-Type': 'application/json'});
    assert.equal(h.downloads.length, 2);
    const payload = JSON.parse(body);
    assert.equal(payload.model, 'gpt-5.6-terra'); assert.equal(payload.reasoning.effort, 'medium');
    assert.match(payload.instructions, /要約と読み取れる文字/);
    assert.match(payload.instructions, /プレーンテキスト/);
    assert.deepEqual(payload.input[0].content.filter(part => part.type === 'input_image').map(part => part.image_url),
      ['data:image/png;base64,aW1hZ2U=', 'data:image/jpeg;base64,aW1hZ2U=']);
    assert.equal(payload.input[0].content[1].text, '画像1: first.png');
    assert.equal(payload.input[0].content[3].text, '画像2: second.jpg');
    assert.match(h.location.href, mobile ? /\/edit\?record=7$/ : /mode=edit/);
    assert.equal(h.state.record.Answer.value, '前の返信');
    const event = h.event('edit.show');
    assert.equal(event.record.Answer.value, '画像の要約\n読み取った文字');
    assert.equal(event.record.Other.value, '他のフィールド');
    assert.equal(h.state.record.Answer.value, '前の返信');
    assert.equal(h.storage.size, 0);
    assert.equal(h.event('edit.show').record.Answer.value, '前の返信');
  });
  test(platform + ': pending text is isolated by record, app, user, field and plugin; create does not consume it', async () => {
    const h = harness({mobile}); h.start(); h.event('detail.show'); await h.click();
    h.storage.set('aiGeneratedText', 'legacy-unscoped-result');
    assert.equal(h.event('edit.show', {recordId: 8}).record.Answer.value, '前の返信');
    assert.equal(h.event('edit.show', {appId: 99}).record.Answer.value, '前の返信');
    assert.equal(h.event('create.show', {recordId: undefined}).record.Answer.value, '前の返信');
    h.state.user = 'bob'; assert.equal(h.event('edit.show').record.Answer.value, '前の返信'); h.state.user = 'alice';
    const other = harness({mobile, storage: h.storage, pluginId: 'another-plugin'}); other.start();
    assert.equal(other.event('edit.show').record.Answer.value, '前の返信');
    const field = harness({mobile, storage: h.storage, config: {replyField: 'Other'}}); field.start();
    assert.equal(field.event('edit.show').record.Other.value, '他のフィールド');
    assert.equal(h.event('edit.show').record.Answer.value, '画像の要約\n読み取った文字');
  });
  test(platform + ': changed revision or output is never overwritten', async () => {
    for (const change of [record => {record.$revision.value = '5';}, record => {record.Answer.value = '別の編集';}]) {
      const h = harness({mobile}); h.start(); h.event('detail.show'); await h.click();
      change(h.state.record);
      const event = h.event('edit.show');
      assert.equal(event.record.Answer.value, h.state.record.Answer.value);
      assert.match(event.error, /自動入力を中止/); assert.equal(h.storage.size, 0);
    }
  });
  test(platform + ': missing revision metadata does not count as a record change', async () => {
    for (const missing of ['detail', 'edit', 'both']) {
      const h = harness({mobile});
      if (missing !== 'edit') delete h.state.record.$revision;
      h.start(); h.event('detail.show'); await h.click();
      if (missing === 'detail') h.state.record.$revision = {value: '4'};
      else delete h.state.record.$revision;
      const event = h.event('edit.show');
      assert.equal(event.error, undefined);
      assert.equal(event.record.Answer.value, '画像の要約\n読み取った文字');
      assert.equal(h.storage.size, 0);
    }
  });
  test(platform + ': detail event revision is retained when record.get omits it', async () => {
    for (const revision of ['4', '5']) {
      const h = harness({mobile});
      const detailRecord = clone(h.state.record);
      delete h.state.record.$revision;
      h.start(); h.event('detail.show', {record: detailRecord}); await h.click();
      h.state.record.$revision = {value: revision};
      const event = h.event('edit.show');
      assert.equal(event.record.Answer.value, revision === '4' ? '画像の要約\n読み取った文字' : '前の返信');
      if (revision === '5') assert.match(event.error, /自動入力を中止/);
    }
  });
  test(platform + ': missing revisions do not weaken the existing output value check', async () => {
    for (const phase of ['analysis', 'edit']) {
      const h = harness({mobile}); delete h.state.record.$revision;
      if (phase === 'analysis') h.proxy = async () => {
        h.state.record.Answer.value = '別の編集';
        return [JSON.stringify(success()), 200, {}];
      };
      h.start(); h.event('detail.show'); const page = h.location.href; await h.click();
      if (phase === 'edit') {
        h.state.record.Answer.value = '別の編集';
        const event = h.event('edit.show');
        assert.equal(event.record.Answer.value, '別の編集');
        assert.match(event.error, /自動入力を中止/);
      } else {
        assert.equal(h.location.href, page);
        assert.match(h.notices.at(-1).text, /自動入力を中止/);
      }
      assert.equal(h.storage.size, 0);
    }
  });
  test(platform + ': a field disabled by customization can receive the result without being unlocked', async () => {
    const h = harness({mobile}); h.start(); h.event('detail.show'); await h.click();
    h.state.record.Answer.disabled = true;
    const event = h.event('edit.show');
    assert.equal(event.error, undefined);
    assert.equal(event.record.Answer.value, '画像の要約\n読み取った文字');
    assert.equal(event.record.Answer.disabled, true);
    assert.equal(h.state.record.Answer.value, '前の返信');
  });
  test(platform + ': edit navigation cannot cancel an already completed result handoff', async () => {
    const h = harness({mobile});
    // Simulate navigation listeners running as soon as the edit URL is assigned.
    h.context.window.location = {
      get href() { return h.location.href; },
      set href(value) { h.location.href = value; h.listeners.get('hashchange')(); }
    };
    h.start(); h.event('detail.show'); await h.click();
    const editor = harness({mobile, storage: h.storage}); editor.start();
    const event = editor.event('edit.show');
    assert.equal(event.record.Answer.value, '画像の要約\n読み取った文字');
    assert.equal(editor.state.record.Answer.value, '前の返信');
    assert.equal(h.storage.size, 0);
  });
  test(platform + ': stale or malformed pending results are discarded', async () => {
    for (const corrupt of [() => '{', value => JSON.stringify({...JSON.parse(value), createdAt: 1}), () => 'null']) {
      const h = harness({mobile}); h.start(); h.event('detail.show'); await h.click();
      const [key, value] = [...h.storage][0]; h.storage.set(key, corrupt(value));
      assert.equal(h.event('edit.show').record.Answer.value, '前の返信'); assert.equal(h.storage.size, 0);
    }
  });
  test(platform + ': timeout never resends or applies late results', async () => {
    const h = harness({mobile}); let finish;
    h.proxy = () => new Promise(resolve => {finish = resolve;});
    h.start(); h.event('detail.show'); const page = h.location.href;
    const click = h.click(); await flush(); assert.equal(h.requests.length, 1);
    await h.click(); assert.equal(h.requests.length, 1);
    h.timeout(); await click;
    assert.match(h.notices.at(-1).text, /タイムアウト/); assert.equal(h.buttons.at(-1).disabled, false);
    finish([JSON.stringify(success('遅れた回答')), 200, {}]); await flush();
    assert.equal(h.requests.length, 1); assert.equal(h.storage.size, 0); assert.equal(h.location.href, page);
  });
  test(platform + ': navigation cancels pending work before API submission and after submission', async () => {
    for (const phase of ['download', 'proxy']) {
      const h = harness({mobile}); let finish;
      if (phase === 'download') {
        const download = new Promise(resolve => {finish = resolve;});
        h.download = () => download;
      }
      else h.proxy = () => new Promise(resolve => {finish = resolve;});
      h.start(); h.event('detail.show'); const click = h.click(); await flush();
      h.location.href = 'https://test.invalid/k/42/show#record=8'; h.state.recordId = 8;
      h.event('detail.show'); await click;
      finish(phase === 'download' ? {ok: true, blob: async () => ({})} : [JSON.stringify(success()), 200, {}]); await flush();
      assert.equal(h.storage.size, 0); assert.equal(h.requests.length, phase === 'download' ? 0 : 1);
      assert.match(h.location.href, /record=8$/);
      assert.equal(h.space.children.length, 1);
    }
  });
  test(platform + ': empty attachments, non-image files and empty output remain supported', async () => {
    const h = harness({mobile}); h.state.record.Answer.value = undefined;
    h.start(); h.event('detail.show'); await h.click();
    assert.equal(h.event('edit.show').record.Answer.value, '画像の要約\n読み取った文字');
    for (const files of [[], [{contentType: 'application/pdf'}]]) {
      const empty = harness({mobile}); empty.state.record.Attachment.value = files;
      empty.start(); empty.event('detail.show'); await empty.click();
      assert.equal(empty.requests.length, 0); assert.equal(empty.buttons.at(-1).disabled, false);
    }
  });
  test(platform + ': rejected, incomplete or malformed responses never reach the output', async () => {
    const cases = [
      ['{', 200], ['null', 200], [JSON.stringify({...success(), status: 'incomplete'}), 200],
      [JSON.stringify({...success(), status: 'failed'}), 200],
      [JSON.stringify({status: 'completed', output: [{type: 'message', role: 'assistant', content: [{type: 'refusal'}]}]}), 200],
      [JSON.stringify({status: 'completed', output: []}), 200],
      [JSON.stringify({status: 'completed', output: [{type: 'message', role: 'assistant', content: [{type: 'output_text', text: {bad: true}}]}]}), 200],
      ['sensitive-error-detail', 401], ['sensitive-error-detail', 403], ['sensitive-error-detail', 429], ['sensitive-error-detail', 500]
    ];
    for (const response of cases) {
      const h = harness({mobile}); h.proxy = async () => response;
      h.start(); h.event('detail.show'); const page = h.location.href; await h.click();
      assert.equal(h.location.href, page); assert.equal(h.storage.size, 0); assert.equal(h.requests.length, 1);
      assert.equal(h.buttons.at(-1).disabled, false); assert.equal(h.notices.at(-1).opened, true);
      assert.doesNotMatch(h.notices.at(-1).text, /sensitive-error-detail/);
    }
  });
  test(platform + ': official edit URL builder is used when available', async () => {
    const h = harness({mobile}); let parameters;
    h.context.kintone.buildPageUrl = async (...args) => {parameters = args; return 'https://test.invalid/generated-edit';};
    h.start(); h.event('detail.show'); await h.click();
    assert.equal(parameters[0], mobile ? 'APP_EDIT_MOBILE' : 'APP_EDIT');
    assert.deepEqual(JSON.parse(JSON.stringify(parameters[1])), {appId: '42', recordId: '7'});
    assert.equal(h.location.href, 'https://test.invalid/generated-edit');
  });
  test(platform + ': guest-space path is preserved by the fallback', async () => {
    const h = harness({mobile});
    h.location.href = mobile ? 'https://test.invalid/k/guest/12/m/42/show?record=7' : 'https://test.invalid/k/guest/12/42/show#record=7';
    h.start(); h.event('detail.show'); await h.click(); assert.match(h.location.pathname, /\/guest\/12\//);
  });
}

test('settings migrate the legacy key only to proxy config, in order, and guard duplicate saves', () => {
  const h = harness({config: {apikey: 'old-secret', apiKeyConfigured: undefined, reasoningEffort: 'high'}});
  const calls = []; let proxySaved;
  h.context.kintone.plugin.app.setProxyConfig = (...args) => {calls.push(['proxy', ...args]); proxySaved = args[4];};
  h.context.kintone.plugin.app.setConfig = (config, callback) => {calls.push(['config', clone(config)]); callback();};
  h.load('src/js/config.js');
  assert.equal(h.controls['js-apikey'].value, 'old-secret');
  assert.equal(h.controls['js-model'].value, 'gpt-5.6-terra');
  assert.equal(h.controls['js-reasoning'].value, 'high');
  const submit = () => h.controls['js-submit-settings'].handlers.submit({preventDefault() {}});
  submit(); submit(); assert.equal(calls.length, 1); assert.equal(h.alerts.length, 0);
  assert.equal(calls[0][3].Authorization, 'Bearer old-secret'); proxySaved();
  assert.equal(calls.length, 2); assert.equal(calls[1][1].apiKeyConfigured, 'true');
  assert.equal('apikey' in calls[1][1], false); assert.doesNotMatch(JSON.stringify(calls[1][1]), /old-secret/);
  assert.equal(calls[1][1].fileField, 'Attachment'); assert.equal(h.logs.length, 0);
});
test('proxy credentials take precedence and reading failures cannot overwrite settings', () => {
  const h = harness({config: {apikey: 'legacy-secret'}});
  h.context.kintone.plugin.app.getProxyConfig = () => ({headers: {authorization: 'Bearer proxy-secret'}});
  h.load('src/js/config.js'); assert.equal(h.controls['js-apikey'].value, 'proxy-secret');
  const failed = harness(); let writes = 0;
  failed.context.kintone.plugin.app.getProxyConfig = () => {throw new Error('secret-error');};
  failed.context.kintone.plugin.app.setConfig = () => {writes++;};
  failed.context.kintone.plugin.app.setProxyConfig = () => {writes++;};
  failed.load('src/js/config.js'); failed.controls['js-submit-settings'].handlers.submit({preventDefault() {}});
  assert.equal(writes, 0); assert.equal(failed.controls['kintoneplugin-button-dialog-ok'].disabled, true);
  assert.doesNotMatch(failed.alerts.join(), /secret-error/); assert.equal(failed.logs.length, 0);
});
test('legacy runtime requests require settings migration without sending the key', () => {
  const h = harness({config: {apiKeyConfigured: undefined, apikey: 'old-secret'}});
  h.start(); h.event('detail.show'); assert.equal(h.buttons.length, 0); assert.equal(h.requests.length, 0);
  assert.match(h.notices.at(-1).text, /保存し直して/);
});

test('each supported model sends the selected reasoning and preserves a custom image prompt', async () => {
  for (const model of ['gpt-6-astra', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-5.5']) {
    const h = harness({config: {model, reasoningEffort: 'max', role: '伝票の文字を抽出してください。'}});
    h.start(); h.event('detail.show'); await h.click();
    const payload = JSON.parse(h.requests[0][4]);
    assert.equal(payload.model, model);
    assert.equal(payload.reasoning.effort, model === 'gpt-5.5' ? 'medium' : 'max');
    assert.equal(payload.instructions, '伝票の文字を抽出してください。');
    assert.equal(payload.input[0].content.filter(part => part.type === 'input_image').length, 2);
  }
});

test('configuration validation and save failures never leak credentials', () => {
  for (const phase of ['required', 'proxy', 'config']) {
    const h = harness({config: {apikey: 'test-secret'}}); let ordinaryWrites = 0;
    h.context.kintone.plugin.app.setProxyConfig = (...args) => {
      if (phase === 'proxy') throw new Error('test-secret');
      args[4]();
    };
    h.context.kintone.plugin.app.setConfig = () => {ordinaryWrites++; throw new Error('test-secret');};
    h.load('src/js/config.js');
    if (phase === 'required') h.controls['js-file-field'].value = '';
    h.controls['js-submit-settings'].handlers.submit({preventDefault() {}});
    assert.equal(ordinaryWrites, phase === 'config' ? 1 : 0);
    assert.equal(h.controls['kintoneplugin-button-dialog-ok'].disabled, false);
    assert.doesNotMatch(h.alerts.join(), /test-secret/); assert.equal(h.logs.length, 0);
  }
});

test('the build refuses a different signing key and leaves the ZIP untouched', () => {
  const os = require('node:os');
  const crypto = require('node:crypto');
  const {spawnSync} = require('node:child_process');
  const tempRoot = path.resolve(os.tmpdir());
  const fixture = fs.mkdtempSync(path.join(tempRoot, 'vision-signing-test-'));
  try {
    fs.mkdirSync(path.join(fixture, 'scripts')); fs.mkdirSync(path.join(fixture, 'dist'));
    fs.copyFileSync(path.join(root, 'scripts/build-plugin.js'), path.join(fixture, 'scripts/build-plugin.js'));
    fs.writeFileSync(path.join(fixture, 'package.json'), JSON.stringify({kintonePluginId: 'ffmkgkhndpfhjcdpchldhfbigdjflifm'}));
    const {privateKey} = crypto.generateKeyPairSync('rsa', {modulusLength: 1024});
    fs.writeFileSync(path.join(fixture, 'private.ppk'), privateKey.export({type: 'pkcs1', format: 'pem'}));
    fs.writeFileSync(path.join(fixture, 'dist/plugin.zip'), 'existing-zip');
    const result = spawnSync(process.execPath, [path.join(fixture, 'scripts/build-plugin.js')], {encoding: 'utf8'});
    assert.equal(result.status, 1); assert.match(result.stderr, /No ZIP was replaced/);
    assert.equal(fs.readFileSync(path.join(fixture, 'dist/plugin.zip'), 'utf8'), 'existing-zip');
  } finally {
    if (path.dirname(path.resolve(fixture)) !== tempRoot || !path.basename(fixture).startsWith('vision-signing-test-')) throw new Error('Unexpected fixture path');
    fs.rmSync(fixture, {recursive: true, force: true});
  }
});
