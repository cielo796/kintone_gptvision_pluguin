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
const settingsMessage = '管理者がプラグイン設定を保存し直して、アプリを更新してください。APIキーの保存方式が更新されています。';
const supportedModels = [
  ['gpt-6.1-sol', 'GPT-6.1 Sol', false],
  ['gpt-6.2-sol', 'GPT-6.2 Sol', false],
  ['gpt-6.2-astra', 'GPT-6.2 Astra', false],
  ['gpt-6.1-terra', 'GPT-6.1 Terra', true],
  ['gpt-6-astra', 'GPT-6 Astra', false],
  ['gpt-6-sol', 'GPT-6 Sol', true],
  ['gpt-6-luna', 'GPT-6 Luna（推奨）', true],
];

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
  const requests = [], downloads = [], alerts = [], logs = [];
  let timerId = 0;
  const location = new URL(mobile ? 'https://test.invalid/k/m/42/show?record=7' : 'https://test.invalid/k/42/show#record=7');
  class Element {
    constructor(tag, connected = false) {
      this.tagName = tag.toUpperCase();
      this.connected = connected;
      this.handlers = {};
      this.attributes = new Map();
      this.children = [];
      this.disabled = false;
    }
    get isConnected() { return this.parent?.isConnected ?? this.connected; }
    setAttribute(name, value) { this.attributes.set(name, value); }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    addEventListener(name, fn) { this.handlers[name] = fn; }
    appendChild(child) {
      child.remove();
      this.children.push(child);
      child.parent = this;
    }
    remove() {
      if (!this.parent) return;
      this.parent.children = this.parent.children.filter(child => child !== this);
      this.parent = null;
    }
  }
  const space = new Element('div', true);
  const header = new Element('div', true);
  const recordApi = {get: () => ({record: clone(state.record)}), getId: () => state.recordId,
    getSpaceElement: id => id === 'ai-button' ? space : null,
    getHeaderMenuSpaceElement: () => !mobile ? env.getHeaderSpace() : null};
  const env = {
    state, storage, location, listeners, timers, requests, downloads, alerts, logs, space, header,
    getHeaderSpace: () => header,
    get button() { return space.children[0]?.children[0]; },
    get message() { return space.children[0]?.children[1]; }
  };
  env.proxy = async () => [JSON.stringify(success()), 200, {}];
  env.download = async () => ({ok: true, status: 200, blob: async () => ({})});
  const context = {
    URL, URLSearchParams, AbortController,
    console: {log: (...args) => logs.push(args), warn: (...args) => logs.push(args), error: (...args) => logs.push(args)},
    alert: message => alerts.push(message),
    sessionStorage: {getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key)},
    setTimeout: (fn, ms) => {const id = ++timerId; timers.set(id, {fn, ms}); return id;},
    clearTimeout: id => timers.delete(id),
    fetch: (url, options) => {downloads.push({url, options}); return env.download(url, options);},
    FileReader: class {readAsDataURL() {this.result = 'data:image/png;base64,aW1hZ2U='; this.onload();}},
    document: {createElement: tag => new Element(tag)},
    window: {location, addEventListener: (name, fn) => listeners.set(name, fn)},
    kintone: {$PLUGIN_ID: pluginId, getLoginUser: () => ({code: state.user}),
      api: {url: () => 'https://test.invalid/k/v1/file.json'},
      app: {record: recordApi, getId: () => state.appId},
      mobile: {app: {record: recordApi, getId: () => state.appId,
        getHeaderSpaceElement: () => mobile ? env.getHeaderSpace() : null}},
      proxy: () => {throw new Error('Generic proxy must not be called');},
      plugin: {app: {getConfig: () => state.config,
        proxy: (...args) => {requests.push(args); return env.proxy(...args);}}},
      events: {on: (names, fn) => {for (const name of [].concat(names)) events.set(name, fn);}}
    }
  };
  vm.createContext(context);
  env.context = context;
  const load = file => vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, {filename: file});
  load('src/js/common.js');
  env.api = context.window.kintoneVisionPlugins[pluginId];
  env.start = () => load(mobile ? 'src/js/mobile.js' : 'src/js/desktop.js');
  const prefix = mobile ? 'mobile.app' : 'app';
  env.dispatch = event => events.get(event.type)(event);
  env.event = (name, overrides = {}) => env.dispatch({
    type: prefix + '.record.' + name, appId: state.appId, recordId: state.recordId, record: clone(state.record), ...overrides
  });
  env.click = () => env.button.handlers.click?.();
  env.timeout = () => [...timers.values()].find(timer => timer.ms === 180000).fn();
  return env;
}

for (const mobile of [false, true]) {
  const platform = mobile ? 'mobile' : 'desktop';
  const panelClass = mobile ? 'kvp-panel kvp-mobile' : 'kvp-panel';

  test(platform + ': model table and reasoning normalize to the v5 options', () => {
    const h = harness({mobile});
    h.start();
    const {api} = h;
    assert.equal(api.defaultModel, 'gpt-6-luna');
    assert.deepEqual(Array.from(api.models), supportedModels.map(([value]) => value));
    assert.deepEqual(Array.from(api.modelOptions, option => ({...option})),
      supportedModels.map(([value, label]) => ({value, label})));
    for (const [model, , supportsNone] of supportedModels) {
      const efforts = ['low', 'medium', 'high', 'xhigh', 'max'];
      if (supportsNone) efforts.unshift('none');
      assert.equal(api.normalizeModel(model), model);
      assert.deepEqual(Array.from(api.reasoningOptions(model)), efforts);
      for (const effort of efforts) assert.equal(api.normalizeReasoning(model, effort), effort);
      for (const effort of ['none', 'minimal']) {
        assert.equal(api.normalizeReasoning(model, effort), supportsNone ? 'none' : 'low');
      }
      for (const effort of ['', undefined, 'invalid']) {
        assert.equal(api.normalizeReasoning(model, effort), 'medium');
      }
    }
    for (const model of [undefined, '', 'unknown', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-5.5', 'gpt-5.4']) {
      assert.equal(api.normalizeModel(model), 'gpt-6-luna');
      assert.deepEqual(Array.from(api.reasoningOptions(model)), Array.from(api.reasoningOptions('gpt-6-luna')));
      assert.equal(api.normalizeReasoning(model, 'minimal'), 'none');
    }
  });

  test(platform + ': each model sends its reasoning and uses the correct prompt format', async () => {
    const customPrompt = '伝票の文字を抽出してください。';
    for (const [model] of supportedModels) {
      const usesDeveloper = ['gpt-6.2-sol', 'gpt-6.2-astra'].includes(model);
      for (const role of [customPrompt, ' ']) {
        const h = harness({mobile, config: {model, reasoningEffort: 'max', role}});
        h.start();
        h.event('detail.show');
        await h.click();
        const payload = JSON.parse(h.requests[0][4]);
        assert.equal(payload.model, model);
        assert.equal(payload.reasoning.effort, 'max');
        assert.deepEqual(payload.metadata, {source: 'kintone-image-plugin'});
        assert.deepEqual(payload.input.map(message => message.role), usesDeveloper ? ['developer', 'user'] : ['user']);
        assert.equal(Object.hasOwn(payload, 'instructions'), !usesDeveloper);
        const prompt = usesDeveloper ? payload.input[0].content : payload.instructions;
        if (role === customPrompt) assert.equal(prompt, customPrompt);
        else assert.match(prompt, /要約と読み取れる文字[\s\S]*プレーンテキスト/);
        const {content} = payload.input.at(-1);
        assert.deepEqual(content.map(part => part.type),
          ['input_text', 'input_text', 'input_image', 'input_text', 'input_image']);
        assert.equal(content[1].text, '画像1: first.png');
        assert.equal(content[3].text, '画像2: second.jpg');
      }
    }
  });

  test(platform + ': native panel reports progress and keeps errors visible until the next click', async () => {
    const h = harness({mobile});
    let finishDownload, finishProxy;
    const download = new Promise(resolve => {finishDownload = resolve;});
    h.download = () => download;
    h.proxy = () => new Promise(resolve => {finishProxy = resolve;});
    h.start();
    h.event('detail.show');
    const [panel] = h.space.children;
    const {button, message} = h;
    assert.equal(panel.tagName, 'DIV');
    assert.equal(panel.className, panelClass);
    assert.deepEqual(panel.children, [button, message]);
    assert.equal(button.tagName, 'BUTTON');
    assert.equal(button.type, 'button');
    assert.equal(button.className, 'kvp-ask');
    assert.equal(button.textContent, '画像を解析');
    assert.equal(button.disabled, false);
    assert.equal(message.tagName, 'P');
    assert.equal(message.getAttribute('role'), 'status');
    assert.equal(message.getAttribute('aria-live'), 'polite');
    assert.equal(message.textContent, '');
    assert.equal(message.hidden, true);

    const click = h.click();
    assert.equal(button.textContent, '解析中…');
    assert.equal(button.disabled, true);
    assert.equal(message.textContent, '画像を取得しています...');
    assert.equal(message.className, 'kvp-message kvp-message-info');
    assert.equal(message.hidden, false);
    finishDownload({ok: true, blob: async () => ({})});
    await flush();
    assert.equal(message.textContent, 'AIが回答を生成しています...');
    assert.equal(message.className, 'kvp-message kvp-message-info');
    finishProxy(['sensitive-error-detail', 401]);
    await click;

    assert.equal(button.textContent, '画像を解析');
    assert.equal(button.disabled, false);
    assert.equal(message.textContent, 'API認証に失敗しました。管理者にAPIキーの確認を依頼してください。');
    assert.equal(message.className, 'kvp-message kvp-message-error');
    assert.equal(message.hidden, false);
    assert.equal(h.timers.size, 0);

    h.state.record.Attachment.value = [];
    await h.click();
    assert.equal(message.textContent, '添付ファイルがありません。画像を追加してください。');
    assert.equal(message.className, 'kvp-message kvp-message-warning');
    assert.equal(h.timers.size, 0);
  });

  test(platform + ': record events remove the panel and detail redisplay does not duplicate it', () => {
    const h = harness({mobile});
    h.start();
    h.event('detail.show');
    const original = h.space.children[0];
    h.event('detail.show');
    assert.equal(original.isConnected, false);
    assert.equal(h.space.children.length, 1);
    for (const event of ['index.show', 'create.show', 'edit.show']) {
      h.event(event);
      assert.equal(h.space.children.length, 0);
      h.event('detail.show');
      assert.equal(h.space.children.length, 1);
      assert.equal(h.message.hidden, true);
    }
  });

  test(platform + ': missing space shows only a header error when a header is available', () => {
    const h = harness({mobile, config: {spaceId: 'missing-space'}});
    h.start();
    h.event('detail.show');
    assert.equal(h.space.children.length, 0);
    assert.equal(h.header.children.length, 1);
    const [panel] = h.header.children;
    assert.equal(panel.className, panelClass);
    assert.equal(panel.children.length, 1);
    const [message] = panel.children;
    assert.equal(message.tagName, 'P');
    assert.equal(message.className, 'kvp-message kvp-message-error');
    assert.equal(message.textContent, 'スペース「missing-space」が見つかりません。管理者に設定確認を依頼してください。');
    assert.equal(message.hidden, false);
    h.event('detail.show');
    assert.equal(panel.isConnected, false);
    assert.equal(h.header.children.length, 1);
  });

  test(platform + ': unavailable or throwing header lookup returns the event without adding a panel', () => {
    for (const getHeaderSpace of [() => undefined, () => { throw new Error('Header unavailable'); }]) {
      const h = harness({mobile, config: {spaceId: 'missing-space'}});
      h.start();
      const event = h.event('detail.show');
      assert.equal(h.header.children.length, 1);
      h.getHeaderSpace = getHeaderSpace;
      assert.equal(h.dispatch(event), event);
      assert.equal(h.header.children.length, 0);
      assert.equal(h.space.children.length, 0);
    }
  });

  test(platform + ': incomplete settings take precedence in the header when there is no space', () => {
    for (const config of [{spaceId: ''}, {spaceId: undefined},
      {spaceId: 'missing-space', apiKeyConfigured: 'false'},
      {spaceId: 'missing-space', fileField: ''}, {spaceId: 'missing-space', replyField: ''}]) {
      const h = harness({mobile, config});
      h.start();
      h.event('detail.show');
      assert.equal(h.space.children.length, 0);
      assert.equal(h.header.children.length, 1);
      const [panel] = h.header.children;
      assert.equal(panel.className, panelClass);
      assert.equal(panel.children.length, 1);
      const [message] = panel.children;
      assert.equal(message.tagName, 'P');
      assert.equal(message.className, 'kvp-message kvp-message-error');
      assert.equal(message.textContent, settingsMessage);
      assert.equal(message.hidden, false);
    }
  });

  test(platform + ': incomplete settings or a legacy key disable analysis', async () => {
    for (const config of [{apiKeyConfigured: undefined}, {fileField: ''}, {replyField: ''},
      {apiKeyConfigured: undefined, apikey: 'old-secret'}]) {
      const h = harness({mobile, config});
      h.start();
      h.event('detail.show');
      assert.equal(h.button.disabled, true);
      assert.equal(h.message.className, 'kvp-message kvp-message-error');
      assert.equal(h.message.textContent, settingsMessage);
      assert.equal(h.message.hidden, false);
      await h.click();
      assert.equal(h.requests.length, 0);
      assert.equal(h.downloads.length, 0);
      assert.equal(h.logs.length, 0);
    }
  });

  test(platform + ': browser navigation events cancel work without removing the panel', async () => {
    for (const event of ['pagehide', 'popstate', 'hashchange']) {
      const h = harness({mobile});
      let finish;
      h.proxy = () => new Promise(resolve => {finish = resolve;});
      h.start();
      h.event('detail.show');
      const [panel] = h.space.children;
      const page = h.location.href;
      const click = h.click();
      await flush();
      assert.equal(h.requests.length, 1);
      h.listeners.get(event)();
      await click;
      assert.deepEqual(h.space.children, [panel]);
      assert.equal(h.button.disabled, false);
      assert.equal(h.message.hidden, true);
      assert.equal(h.downloads[0].options.signal.aborted, true);
      finish([JSON.stringify(success()), 200, {}]);
      await flush();
      assert.equal(h.storage.size, 0);
      assert.equal(h.location.href, page);
    }
  });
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
    assert.equal(payload.model, 'gpt-6-luna'); assert.equal(payload.reasoning.effort, 'medium');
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
        assert.match(h.message.textContent, /自動入力を中止/);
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
    assert.match(h.message.textContent, /タイムアウト/); assert.equal(h.button.disabled, false);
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
    for (const [files, warning] of [
      [[], '添付ファイルがありません。画像を追加してください。'],
      [[{contentType: 'application/pdf'}], '添付ファイルに画像がありません。'],
    ]) {
      const empty = harness({mobile}); empty.state.record.Attachment.value = files;
      empty.start(); empty.event('detail.show'); await empty.click();
      assert.equal(empty.requests.length, 0);
      assert.equal(empty.button.disabled, false);
      assert.equal(empty.message.textContent, warning);
      assert.equal(empty.message.className, 'kvp-message kvp-message-warning');
      assert.equal(empty.message.hidden, false);
      assert.equal(empty.alerts.length, 0);
      assert.equal(empty.timers.size, 0);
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
      assert.equal(h.button.disabled, false); assert.equal(h.message.hidden, false);
      assert.equal(h.message.className, 'kvp-message kvp-message-error');
      assert.equal(h.alerts.length, 0);
      assert.equal(h.logs.length, 0);
      assert.doesNotMatch(h.message.textContent, /sensitive-error-detail/);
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
