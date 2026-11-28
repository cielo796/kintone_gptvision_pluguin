const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const clone = (value) => structuredClone(value);
const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

const MODEL_TABLE = [
  ['gpt-6.1-sol', 'GPT-6.1 Sol', ['low', 'medium', 'high', 'xhigh', 'max']],
  ['gpt-6.2-sol', 'GPT-6.2 Sol', ['low', 'medium', 'high', 'xhigh', 'max']],
  ['gpt-6.2-astra', 'GPT-6.2 Astra', ['low', 'medium', 'high', 'xhigh', 'max']],
  [
    'gpt-6.1-terra',
    'GPT-6.1 Terra',
    ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
  ],
  ['gpt-6-astra', 'GPT-6 Astra', ['low', 'medium', 'high', 'xhigh', 'max']],
  ['gpt-6-sol', 'GPT-6 Sol', ['none', 'low', 'medium', 'high', 'xhigh', 'max']],
  [
    'gpt-6-luna',
    'GPT-6 Luna（推奨）',
    ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
  ],
];
const modelOptions = MODEL_TABLE.map(([value, label]) => ({ value, label }));
const models = modelOptions.map((option) => option.value);
const defaultModel = 'gpt-6-luna';
const normalizeModel = (model) => (models.includes(model) ? model : defaultModel);
const reasoningOptions = (model) =>
  MODEL_TABLE.find(([value]) => value === model)?.[2] ||
  reasoningOptions(defaultModel);
const normalizeReasoning = (model, effort) => {
  let desired = effort === 'minimal' ? 'none' : effort;
  const options = reasoningOptions(model);
  if (desired === 'none' && !options.includes('none')) desired = 'low';
  return options.includes(desired) ? desired : 'medium';
};
// Mirrors only the public object described in SPEC-v5 section 2. common.js is
// deliberately not loaded because another worker is editing it at the same time.
const shared = {
  start() {},
  endpoint: 'https://api.openai.com/v1/responses',
  defaultModel,
  models,
  modelOptions,
  normalizeModel,
  reasoningOptions,
  normalizeReasoning,
};

const DEFAULT_CONFIG = {
  apiKeyConfigured: 'true',
  model: 'gpt-6-luna',
  reasoningEffort: 'medium',
  role: '',
  fileField: 'Attachment',
  replyField: 'Answer',
  spaceId: 'Button',
};
const DEFAULT_FIELDS = {
  Attachment: { type: 'FILE', label: '添付ファイル' },
  Answer: { type: 'MULTI_LINE_TEXT', label: '回答' },
  Title: { type: 'SINGLE_LINE_TEXT', label: 'タイトル' },
};
const DEFAULT_LAYOUT = [
  {
    type: 'ROW',
    fields: [
      { type: 'SINGLE_LINE_TEXT', code: 'Title' },
      { type: 'SPACER', elementId: 'Button', size: {} },
    ],
  },
];

class Element {
  constructor(tag = 'div', props = {}) {
    Object.assign(this, props);
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.options = [];
    this.handlers = {};
    this.value = '';
    this.disabled = false;
    this.textContent = '';
    this.className = '';
    this.open = false;
    const classes = new Set();
    this.classList = {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      contains: (name) => classes.has(name),
      toggle: (name, force) => {
        const enabled = force === undefined ? !classes.has(name) : force;
        if (enabled) classes.add(name);
        else classes.delete(name);
        return enabled;
      },
    };
  }
  addEventListener(name, fn) {
    (this.handlers[name] = this.handlers[name] || []).push(fn);
  }
  appendChild(child) {
    this.children.push(child);
    if (this.tagName === 'SELECT') this.options.push(child);
    child.parentNode = this;
    return child;
  }
  removeChild(child) {
    this.children = this.children.filter((item) => item !== child);
    if (this.tagName === 'SELECT')
      this.options = this.options.filter((item) => item !== child);
  }
  dispatch(name, event = {}) {
    for (const fn of this.handlers[name] || [])
      fn({ preventDefault() {}, ...event });
  }
  set innerHTML(value) {
    if (!value) {
      this.children = [];
      this.options = [];
    }
  }
  get innerHTML() {
    return '';
  }
}

const CONTROL_SELECTORS = [
  '.js-submit-settings',
  '.js-cancel-button',
  '.js-save-button',
  '.js-apikey',
  '.js-apikey-state',
  '.js-model',
  '.js-reasoning',
  '.js-role',
  '.js-file-field',
  '.js-reply-field',
  '.js-space-id',
  '.js-form-state',
  '.kvp-config-details',
];
const controlTag = (selector) => {
  if (
    [
      '.js-model',
      '.js-reasoning',
      '.js-file-field',
      '.js-reply-field',
      '.js-space-id',
    ].includes(selector)
  )
    return 'select';
  if (selector === '.js-role') return 'textarea';
  if (selector === '.js-apikey') return 'input';
  if (selector === '.js-submit-settings') return 'form';
  if (selector === '.js-cancel-button' || selector === '.js-save-button')
    return 'button';
  if (selector === '.kvp-config-details') return 'details';
  return 'div';
};

function harness({
  config = {},
  fields = DEFAULT_FIELDS,
  layout = DEFAULT_LAYOUT,
  proxy = null,
  proxyError = false,
  apiMode = 'success',
  deferProxy = false,
  failProxy = false,
  failConfig = false,
} = {}) {
  const state = {
    appId: 42,
    config: { ...DEFAULT_CONFIG, ...config },
    fields,
    layout,
    proxy,
    proxyError,
    apiMode,
    deferProxy,
    failProxy,
    failConfig,
    alerts: [],
    logs: [],
    proxyCalls: [],
    writes: [],
    apiCalls: [],
    pending: [],
    timers: new Map(),
    location: { href: 'https://test.invalid/k/admin/app/42/plugin/' },
  };
  let timerId = 0;
  const controls = {};
  CONTROL_SELECTORS.forEach((selector) => {
    controls[selector] = new Element(controlTag(selector));
  });
  controls['.js-save-button'].disabled = true;
  const api = (url, method, params) => {
    state.apiCalls.push([url, method, params]);
    if (state.apiMode === 'fail')
      return Promise.reject(new Error('api-secret'));
    if (state.apiMode === 'pending')
      return new Promise((resolve, reject) => {
        state.pending.push({ url, resolve, reject });
      });
    return Promise.resolve(
      url.includes('/layout.json')
        ? { layout: state.layout }
        : { properties: state.fields },
    );
  };
  api.url = (pathname) => 'https://test.invalid' + pathname;
  const context = {
    console: {
      log: (...args) => state.logs.push(args),
      warn: (...args) => state.logs.push(args),
      error: (...args) => state.logs.push(args),
    },
    alert: (message) => state.alerts.push(message),
    setTimeout: (fn, ms) => {
      const id = ++timerId;
      state.timers.set(id, { fn, ms });
      return id;
    },
    clearTimeout: (id) => state.timers.delete(id),
    document: {
      querySelector: (selector) => controls[selector] || null,
      createElement: (tag) => new Element(tag),
    },
    window: {
      location: state.location,
      kintoneVisionPlugins: { 'vision-plugin': shared },
    },
    kintone: {
      $PLUGIN_ID: 'vision-plugin',
      app: { getId: () => state.appId },
      api,
      plugin: {
        app: {
          getConfig: () => state.config,
          getProxyConfig: () => {
            if (state.proxyError) throw new Error('proxy-secret');
            return state.proxy;
          },
          setProxyConfig: (...args) => {
            state.proxyCalls.push(args);
            if (state.failProxy) throw new Error('proxy-secret');
            if (!state.deferProxy) args[4]();
          },
          setConfig: (value, callback) => {
            state.writes.push(clone(value));
            if (state.failConfig) throw new Error('config-secret');
            if (callback) callback();
          },
        },
      },
    },
  };
  vm.createContext(context);
  const env = { state, controls, context };
  env.load = () =>
    vm.runInContext(
      fs.readFileSync(path.join(root, 'src/js/config.js'), 'utf8'),
      context,
      { filename: 'src/js/config.js' },
    );
  env.submit = () => controls['.js-submit-settings'].dispatch('submit');
  env.completeProxy = () => state.proxyCalls.at(-1)[4]();
  env.resolveApi = () => {
    for (const call of state.pending.splice(0)) {
      call.resolve(
        call.url.includes('/layout.json')
          ? { layout: state.layout }
          : { properties: state.fields },
      );
    }
  };
  env.timeout = () => {
    const timer = [...state.timers.values()].find((item) => item.ms === 15000);
    assert.ok(timer, 'expected a 15 second form timeout');
    timer.fn();
  };
  return env;
}

const values = (select) => select.options.map((option) => option.value);
const labels = (select) => select.options.map((option) => option.textContent);

test('settings migrate the legacy key only to proxy config, in order, and guard duplicate saves', async () => {
  const h = harness({
    config: {
      apikey: 'old-secret',
      apiKeyConfigured: undefined,
      reasoningEffort: 'high',
      model: 'gpt-6.1-terra',
    },
    deferProxy: true,
  });
  h.load();
  await flush();
  assert.equal(h.controls['.js-apikey'].value, 'old-secret');
  assert.equal(h.controls['.js-model'].value, 'gpt-6.1-terra');
  assert.equal(h.controls['.js-reasoning'].value, 'high');
  h.submit();
  h.submit();
  assert.equal(h.state.proxyCalls.length, 1);
  assert.equal(h.state.writes.length, 0);
  assert.equal(h.state.alerts.length, 0);
  assert.equal(h.state.proxyCalls[0][2].Authorization, 'Bearer old-secret');
  h.completeProxy();
  assert.equal(h.state.writes.length, 1);
  assert.equal(h.state.writes[0].apiKeyConfigured, 'true');
  assert.equal('apikey' in h.state.writes[0], false);
  assert.doesNotMatch(JSON.stringify(h.state.writes[0]), /old-secret/);
  assert.equal(h.state.writes[0].fileField, 'Attachment');
  assert.equal(h.state.writes[0].replyField, 'Answer');
  assert.equal(h.state.writes[0].spaceId, 'Button');
  assert.match(h.state.alerts.at(-1), /設定が保存されました/);
  assert.equal(h.state.location.href, '../../flow?app=42');
  assert.equal(h.state.logs.length, 0);
});

test('proxy credentials take precedence and reading failures cannot overwrite settings', async () => {
  const h = harness({
    config: { apikey: 'legacy-secret' },
    proxy: { headers: { authorization: 'Bearer proxy-secret' } },
  });
  h.load();
  await flush();
  assert.equal(h.controls['.js-apikey'].value, 'proxy-secret');
  assert.equal(h.controls['.js-apikey-state'].textContent, '設定済み');

  const failed = harness({ config: { apikey: 'legacy-secret' }, proxyError: true });
  failed.load();
  await flush();
  assert.equal(failed.controls['.js-save-button'].disabled, true);
  assert.match(failed.state.alerts.join(), /APIキー設定を読み込めませんでした/);
  failed.controls['.js-apikey'].value = 'manual-secret';
  failed.submit();
  assert.equal(failed.state.proxyCalls.length, 0);
  assert.equal(failed.state.writes.length, 0);
  assert.doesNotMatch(failed.state.alerts.join(), /proxy-secret|manual-secret/);
  assert.equal(failed.state.logs.length, 0);
});

test('configuration validation and save failures never leak credentials', async () => {
  for (const phase of ['required', 'proxy', 'config']) {
    const h = harness({
      config: { apikey: 'test-secret' },
      failProxy: phase === 'proxy',
      failConfig: phase === 'config',
    });
    h.load();
    await flush();
    if (phase === 'required') h.controls['.js-file-field'].value = '';
    h.submit();
    assert.equal(h.state.writes.length, phase === 'config' ? 1 : 0);
    assert.equal(h.controls['.js-save-button'].disabled, false);
    assert.doesNotMatch(h.state.alerts.join(), /test-secret/);
    assert.equal(h.state.logs.length, 0);
  }
});

test('field dropdowns list only eligible fields and include grouped spaces', async () => {
  const fields = {
    Attachment: { type: 'FILE', label: '添付ファイル' },
    OtherFile: { type: 'FILE', label: 'その他' },
    Answer: { type: 'MULTI_LINE_TEXT', label: '回答' },
    Note: { type: 'SINGLE_LINE_TEXT', label: 'メモ' },
    Plain: { type: 'SINGLE_LINE_TEXT', label: '空式', expression: '' },
    Calc: {
      type: 'SINGLE_LINE_TEXT',
      label: '計算',
      expression: 'SUM(1)',
    },
    Lookup: {
      type: 'SINGLE_LINE_TEXT',
      label: '参照',
      lookup: { fieldMappings: [{ field: 'Copied' }] },
    },
    Copied: { type: 'SINGLE_LINE_TEXT', label: 'コピー先' },
    MappedTop: { type: 'SINGLE_LINE_TEXT', label: '表内参照のコピー先' },
    Table: {
      type: 'SUBTABLE',
      label: 'テーブル',
      fields: {
        InTable: { type: 'SINGLE_LINE_TEXT', label: '表内' },
        InTableLookup: {
          type: 'SINGLE_LINE_TEXT',
          label: '表内参照',
          lookup: { fieldMappings: [{ field: 'MappedTop' }] },
        },
      },
    },
  };
  const layout = [
    {
      type: 'ROW',
      fields: [
        { type: 'SINGLE_LINE_TEXT', code: 'Title' },
        { type: 'SPACER', elementId: 'TopButton', size: {} },
      ],
    },
    {
      type: 'GROUP',
      code: 'group',
      layout: [
        {
          type: 'ROW',
          fields: [{ type: 'SPACER', elementId: 'GroupButton' }],
        },
      ],
    },
    {
      type: 'SUBTABLE',
      code: 'Table',
      fields: [
        { type: 'SINGLE_LINE_TEXT', code: 'C1' },
        { type: 'SPACER', elementId: 'TableButton' },
      ],
    },
    { type: 'ROW', fields: [{ type: 'SPACER', elementId: 'TopButton' }] },
    { type: 'SPACER', elementId: 'StrayButton' },
  ];
  const h = harness({
    config: { fileField: '', replyField: '', spaceId: '' },
    fields,
    layout,
  });
  h.load();
  await flush();
  assert.deepEqual(values(h.controls['.js-file-field']), [
    '',
    'Attachment',
    'OtherFile',
  ]);
  assert.deepEqual(labels(h.controls['.js-file-field']), [
    '選択してください',
    '添付ファイル（Attachment）',
    'その他（OtherFile）',
  ]);
  assert.deepEqual(values(h.controls['.js-reply-field']), [
    '',
    'Answer',
    'Note',
    'Plain',
  ]);
  assert.deepEqual(values(h.controls['.js-space-id']), [
    '',
    'TopButton',
    'GroupButton',
  ]);
  assert.equal(h.controls['.js-file-field'].value, '');
  assert.equal(h.controls['.js-reply-field'].value, '');
  assert.equal(h.controls['.js-space-id'].value, '');
});

test('spaces come only from SPACER entries inside ROW fields, including groups', async () => {
  const layout = [
    {
      type: 'ROW',
      fields: [
        { type: 'SINGLE_LINE_TEXT', code: 'TITLE' },
        { type: 'SPACER', elementId: 'RowButton', size: {} },
      ],
    },
    {
      type: 'GROUP',
      code: 'G1',
      layout: [
        {
          type: 'ROW',
          fields: [{ type: 'SPACER', elementId: 'GroupButton' }],
        },
      ],
    },
    {
      type: 'SUBTABLE',
      code: 'T1',
      fields: [
        { type: 'SINGLE_LINE_TEXT', code: 'C1' },
        { type: 'SPACER', elementId: 'TableButton' },
      ],
    },
    { type: 'SPACER', elementId: 'StrayButton' },
  ];
  const h = harness({ config: { spaceId: '' }, layout });
  h.load();
  await flush();
  assert.deepEqual(values(h.controls['.js-space-id']), [
    '',
    'RowButton',
    'GroupButton',
  ]);
});

test('saved values missing from the form are shown and cannot be saved until reselected', async () => {
  const h = harness({
    config: { apikey: 'missing-value-secret', fileField: 'GoneFile', spaceId: 'GoneSpace' },
  });
  h.load();
  await flush();
  assert.equal(h.controls['.js-file-field'].value, 'GoneFile');
  assert.equal(
    labels(h.controls['.js-file-field']).at(-1),
    'GoneFile（見つかりません）',
  );
  assert.equal(h.controls['.js-space-id'].value, 'GoneSpace');
  assert.equal(
    labels(h.controls['.js-space-id']).at(-1),
    'GoneSpace（見つかりません）',
  );
  h.submit();
  assert.match(
    h.state.alerts.at(-1),
    /添付ファイルフィールド「GoneFile」が見つかりません。選び直してください。/,
  );
  assert.equal(h.state.proxyCalls.length, 0);
  assert.equal(h.state.writes.length, 0);
  h.controls['.js-file-field'].value = 'Attachment';
  h.controls['.js-space-id'].value = 'Button';
  h.submit();
  assert.equal(h.state.proxyCalls.length, 1);
});

test('saving stays disabled until form information loads and after a load failure', async () => {
  const pending = harness({ apiMode: 'pending' });
  pending.load();
  await flush();
  assert.equal(pending.controls['.js-save-button'].disabled, true);
  assert.match(pending.controls['.js-form-state'].textContent, /読み込み中/);
  pending.resolveApi();
  await flush();
  assert.equal(pending.controls['.js-save-button'].disabled, false);
  assert.equal(pending.controls['.js-form-state'].textContent, '');

  const failed = harness({ apiMode: 'fail' });
  failed.load();
  await flush();
  assert.equal(failed.controls['.js-save-button'].disabled, true);
  assert.equal(
    failed.controls['.js-form-state'].textContent,
    'フォーム情報を取得できませんでした。画面を再読み込みしてください。',
  );
  assert.equal(
    failed.controls['.js-form-state'].classList.contains(
      'kvp-config-hint-error',
    ),
    true,
  );

  const timedOut = harness({ apiMode: 'pending' });
  timedOut.load();
  await flush();
  timedOut.timeout();
  await flush();
  assert.equal(timedOut.controls['.js-save-button'].disabled, true);
  assert.match(
    timedOut.controls['.js-form-state'].textContent,
    /取得できませんでした/,
  );

  const noProxy = harness({ proxyError: true });
  noProxy.load();
  await flush();
  assert.equal(noProxy.controls['.js-save-button'].disabled, true);
  assert.equal(noProxy.controls['.js-form-state'].textContent, '');
});

test('new and unknown model settings fall back to GPT-6 Luna with medium reasoning', async () => {
  const h = harness({ config: { model: undefined, reasoningEffort: undefined } });
  h.load();
  await flush();
  assert.equal(h.controls['.js-model'].value, 'gpt-6-luna');
  assert.equal(h.controls['.js-reasoning'].value, 'medium');
  assert.deepEqual(values(h.controls['.js-model']), models);
  assert.deepEqual(
    labels(h.controls['.js-model']),
    modelOptions.map((option) => option.label),
  );

  const legacy = harness({
    config: { model: 'gpt-5.6-terra', reasoningEffort: 'none' },
  });
  legacy.load();
  await flush();
  assert.equal(legacy.controls['.js-model'].value, 'gpt-6-luna');
  assert.equal(legacy.controls['.js-reasoning'].value, 'none');
});

test('changing the model rebuilds the reasoning choices and normalizes the selection', async () => {
  const h = harness({
    config: { model: 'gpt-6-luna', reasoningEffort: 'none' },
  });
  h.load();
  await flush();
  assert.deepEqual(values(h.controls['.js-reasoning']), [
    'none',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
  ]);
  assert.equal(h.controls['.js-reasoning'].value, 'none');

  h.controls['.js-model'].value = 'gpt-6.2-astra';
  h.controls['.js-model'].dispatch('change');
  assert.deepEqual(values(h.controls['.js-reasoning']), [
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
  ]);
  assert.equal(h.controls['.js-reasoning'].value, 'low');

  h.controls['.js-model'].value = 'gpt-6.1-terra';
  h.controls['.js-model'].dispatch('change');
  assert.deepEqual(values(h.controls['.js-reasoning']), [
    'none',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
  ]);
  assert.equal(h.controls['.js-reasoning'].value, 'low');

  h.controls['.js-reasoning'].value = 'max';
  h.controls['.js-model'].value = 'gpt-6-astra';
  h.controls['.js-model'].dispatch('change');
  assert.equal(h.controls['.js-reasoning'].value, 'max');
});

test('API key state text follows the input and loaded proxy credentials', async () => {
  const h = harness({ config: { apikey: '' }, proxy: null });
  h.load();
  await flush();
  assert.equal(h.controls['.js-apikey-state'].textContent, '未設定');
  h.controls['.js-apikey'].value = 'sk-test';
  h.controls['.js-apikey'].dispatch('input');
  assert.equal(h.controls['.js-apikey-state'].textContent, '設定済み');
  h.controls['.js-apikey'].value = '   ';
  h.controls['.js-apikey'].dispatch('input');
  assert.equal(h.controls['.js-apikey-state'].textContent, '未設定');

  const stored = harness({
    config: { apikey: '' },
    proxy: { headers: { Authorization: 'Bearer stored-key' } },
  });
  stored.load();
  await flush();
  assert.equal(stored.controls['.js-apikey-state'].textContent, '設定済み');
});

test('saved system prompt opens the details section', async () => {
  const saved = harness({ config: { role: '伝票を読み取る' } });
  saved.load();
  await flush();
  assert.equal(saved.controls['.kvp-config-details'].open, true);
  assert.equal(saved.controls['.js-role'].value, '伝票を読み取る');

  const empty = harness({ config: { role: '' } });
  empty.load();
  await flush();
  assert.equal(empty.controls['.kvp-config-details'].open, false);
});

test('cancel navigates back to the plugin list and is ignored while saving', async () => {
  const h = harness({
    config: { apikey: 'cancel-secret' },
    deferProxy: true,
  });
  h.load();
  await flush();
  h.controls['.js-cancel-button'].dispatch('click');
  assert.equal(h.state.location.href, '../../42/plugin/');

  h.state.location.href = 'https://test.invalid/k/admin/app/42/plugin/';
  h.submit();
  h.controls['.js-cancel-button'].dispatch('click');
  assert.equal(
    h.state.location.href,
    'https://test.invalid/k/admin/app/42/plugin/',
  );
});

test('config.html and config.css follow the v5 structure and reference values', () => {
  const html = fs.readFileSync(path.join(root, 'src/html/config.html'), 'utf8');
  for (const token of [
    'class="kvp-config"',
    'kvp-config-hero',
    '画像解析プラグイン設定',
    '添付ファイルの画像を OpenAI で解析し、結果を指定したフィールドに書き込みます。',
    'class="js-submit-settings"',
    'kvp-config-card',
    '基本設定',
    'class="js-apikey"',
    'autocomplete="new-password"',
    'js-apikey-state',
    'class="js-model"',
    'class="js-file-field"',
    'class="js-reply-field"',
    'class="js-space-id"',
    'js-form-state',
    'kvp-config-details',
    '詳細設定（任意）',
    'AIの動作',
    'class="js-reasoning"',
    'class="js-role"',
    'class="js-cancel-button',
    'class="js-save-button',
    'type="submit"',
    'disabled',
  ]) {
    assert.ok(html.includes(token), 'config.html should include ' + token);
  }
  assert.doesNotMatch(html, /settings-card|kintoneplugin-input-text|kuc-/i);

  const css = fs.readFileSync(path.join(root, 'src/css/config.css'), 'utf8');
  for (const token of [
    '.kvp-config {',
    'max-width: 960px;',
    'grid-template-columns: 200px 1fr;',
    'border-radius: 10px;',
    '#2a72ad',
    '@media (max-width: 768px)',
  ]) {
    assert.ok(css.includes(token), 'config.css should include ' + token);
  }
});
