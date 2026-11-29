(function (PLUGIN_ID) {
  const shared = window.kintoneVisionPlugins[PLUGIN_ID];
  const form = document.querySelector('.js-submit-settings');
  const cancelButton = document.querySelector('.js-cancel-button');
  const saveButton =
    document.querySelector('.js-save-button') ||
    document.querySelector('.kintoneplugin-button-dialog-ok');
  const apiKey = document.querySelector('.js-apikey');
  const apiKeyState = document.querySelector('.js-apikey-state');
  const model = document.querySelector('.js-model');
  const reasoning = document.querySelector('.js-reasoning');
  const role = document.querySelector('.js-role');
  const fileField = document.querySelector('.js-file-field');
  const replyField = document.querySelector('.js-reply-field');
  const spaceId = document.querySelector('.js-space-id');
  const formState = document.querySelector('.js-form-state');
  const details = document.querySelector('.kvp-config-details');
  if (
    [
      form,
      cancelButton,
      saveButton,
      apiKey,
      model,
      reasoning,
      role,
      fileField,
      replyField,
      spaceId,
    ].some((element) => !element)
  ) {
    throw new Error('必須の設定要素が見つかりません。');
  }
  let saving = false;
  let proxyLoaded = false;
  let formLoaded = false;
  let formFailed = false;
  const config = kintone.plugin.app.getConfig(PLUGIN_ID) || {};
  const candidateValues = { fileField: [], replyField: [], spaceId: [] };
  const fieldLabels = {
    fileField: '添付ファイルフィールド',
    replyField: '出力フィールド',
    spaceId: 'ボタンを置くスペース',
  };
  const addOption = (select, value, label) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    select.appendChild(option);
  };
  const setFieldOptions = (select, key, options, saved) => {
    select.innerHTML = '';
    addOption(select, '', '選択してください');
    options.forEach((option) => addOption(select, option.value, option.label));
    candidateValues[key] = options.map((option) => option.value);
    if (!saved) {
      select.value = '';
      return;
    }
    if (!candidateValues[key].includes(saved)) {
      addOption(select, saved, saved + '（見つかりません）');
    }
    select.value = saved;
  };
  const fieldLabel = (code, property) =>
    property?.label ? property.label + '（' + code + '）' : code;
  const collectSpaces = (elements, result) => {
    const addSpacer = (field) => {
      if (!field || typeof field !== 'object') return;
      if (field.type !== 'SPACER' || !field.elementId) return;
      if (!result.includes(field.elementId)) result.push(field.elementId);
    };
    (elements || []).forEach((element) => {
      if (!element || typeof element !== 'object') return;
      if (element.type === 'ROW' && Array.isArray(element.fields))
        element.fields.forEach(addSpacer);
      if (element.type === 'GROUP' && Array.isArray(element.layout))
        collectSpaces(element.layout, result);
    });
    return result;
  };
  const collectCopyDestinations = (properties, result) => {
    Object.values(properties || {}).forEach((property) => {
      if (!property || typeof property !== 'object') return;
      (property.lookup?.fieldMappings || []).forEach((mapping) => {
        if (mapping?.field) result.add(mapping.field);
      });
      if (property.fields) collectCopyDestinations(property.fields, result);
    });
    return result;
  };
  const populateFields = (properties, layout) => {
    const copyDestinations = collectCopyDestinations(properties, new Set());
    const files = [];
    const replies = [];
    Object.entries(properties).forEach(([code, property]) => {
      if (!property || typeof property !== 'object') return;
      if (property.type === 'FILE')
        files.push({ value: code, label: fieldLabel(code, property) });
      if (
        property.type === 'SINGLE_LINE_TEXT' ||
        property.type === 'MULTI_LINE_TEXT'
      ) {
        if (property.expression) return;
        if (property.lookup) return;
        if (copyDestinations.has(code)) return;
        replies.push({ value: code, label: fieldLabel(code, property) });
      }
    });
    const spaces = [...new Set(collectSpaces(layout, []))].map((id) => ({
      value: id,
      label: id,
    }));
    setFieldOptions(fileField, 'fileField', files, config.fileField);
    setFieldOptions(replyField, 'replyField', replies, config.replyField);
    setFieldOptions(spaceId, 'spaceId', spaces, config.spaceId);
  };
  const updateApiKeyState = () => {
    if (!apiKeyState) return;
    apiKeyState.textContent = apiKey.value.trim() ? '設定済み' : '未設定';
  };
  const updateReasoning = (desired) => {
    const selectedModel = shared.normalizeModel(model.value);
    reasoning.innerHTML = '';
    shared.reasoningOptions(selectedModel).forEach((value) => {
      addOption(reasoning, value, value);
    });
    reasoning.value = shared.normalizeReasoning(selectedModel, desired);
  };
  saveButton.disabled = true;
  model.innerHTML = '';
  (shared.modelOptions || []).forEach((option) => {
    addOption(model, option.value, option.label);
  });
  model.value = shared.normalizeModel(config.model);
  updateReasoning(config.reasoningEffort);
  role.value = config.role || '';
  if (details && (config.role || '').trim()) details.open = true;
  try {
    const proxy = kintone.plugin.app.getProxyConfig(shared.endpoint, 'POST');
    const authorization =
      Object.entries(proxy?.headers || {}).find(
        ([name]) => name.toLowerCase() === 'authorization',
      )?.[1] || '';
    apiKey.value =
      authorization.replace(/^Bearer\s+/i, '').trim() || config.apikey || '';
    proxyLoaded = true;
  } catch (error) {
    saveButton.disabled = true;
    alert('APIキー設定を読み込めませんでした。画面を再読み込みしてください。');
  }
  updateApiKeyState();
  apiKey.addEventListener('input', updateApiKeyState);
  apiKey.addEventListener('change', updateApiKeyState);
  model.addEventListener('change', () => updateReasoning(reasoning.value));
  const withTimeout = (promise, milliseconds) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('timeout')),
        milliseconds,
      );
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          clearTimeout(timer);
          reject(error);
        },
      );
    });
  const apiUrl = (path) => kintone.api.url(path, true);
  const loadForm = async () => {
    if (formState) formState.textContent = 'フォーム情報を読み込み中...';
    try {
      const [fieldsResponse, layoutResponse] = await withTimeout(
        Promise.all([
          kintone.api(apiUrl('/k/v1/preview/app/form/fields.json'), 'GET', {
            app: kintone.app.getId(),
          }),
          kintone.api(apiUrl('/k/v1/preview/app/form/layout.json'), 'GET', {
            app: kintone.app.getId(),
          }),
        ]),
        15000,
      );
      populateFields(
        fieldsResponse?.properties || {},
        layoutResponse?.layout || [],
      );
      formLoaded = true;
      if (formState) {
        formState.textContent = '';
        formState.classList?.remove('kvp-config-hint-error');
      }
      if (proxyLoaded) saveButton.disabled = false;
    } catch (error) {
      formFailed = true;
      if (formState) {
        formState.textContent =
          'フォーム情報を取得できませんでした。画面を再読み込みしてください。';
        formState.classList?.add('kvp-config-hint-error');
      }
      saveButton.disabled = true;
    }
  };
  loadForm();
  const selectionProblem = () => {
    const checks = [
      [fileField, candidateValues.fileField, fieldLabels.fileField],
      [replyField, candidateValues.replyField, fieldLabels.replyField],
      [spaceId, candidateValues.spaceId, fieldLabels.spaceId],
    ];
    for (const [select, candidates, label] of checks) {
      const value = (select.value || '').trim();
      if (value && !candidates.includes(value)) {
        return (
          label + '「' + value + '」が見つかりません。選び直してください。'
        );
      }
    }
    return '';
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (saving || !proxyLoaded || !formLoaded || formFailed) return;
    const key = apiKey.value.trim();
    const selectedModel = shared.normalizeModel(model.value);
    const newConfig = {
      apiKeyConfigured: 'true',
      model: selectedModel,
      reasoningEffort: shared.normalizeReasoning(
        selectedModel,
        reasoning.value,
      ),
      role: role.value.trim(),
      fileField: fileField.value.trim(),
      replyField: replyField.value.trim(),
      spaceId: spaceId.value.trim(),
    };
    const missing = [
      [key, 'APIキー', 'を入力してください。'],
      [newConfig.fileField, fieldLabels.fileField, 'を選択してください。'],
      [newConfig.replyField, fieldLabels.replyField, 'を選択してください。'],
      [newConfig.spaceId, fieldLabels.spaceId, 'を選択してください。'],
    ].find(([value]) => !value);
    if (missing) {
      alert(missing[1] + missing[2]);
      return;
    }
    const problem = selectionProblem();
    if (problem) {
      alert(problem);
      return;
    }
    saving = true;
    saveButton.disabled = true;
    cancelButton.disabled = true;
    const onError = () => {
      saving = false;
      saveButton.disabled = false;
      cancelButton.disabled = false;
      alert(
        '設定の保存に失敗しました。画面を再読み込みして、もう一度お試しください。',
      );
    };
    try {
      // These kintone APIs expose success callbacks only; errors may contain the key.
      kintone.plugin.app.setProxyConfig(
        shared.endpoint,
        'POST',
        { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        {},
        () => {
          try {
            // Replace ordinary settings, removing the legacy apikey entry.
            kintone.plugin.app.setConfig(newConfig, () => {
              alert('設定が保存されました。アプリを更新してください。');
              window.location.href = '../../flow?app=' + kintone.app.getId();
            });
          } catch (error) {
            onError();
          }
        },
      );
    } catch (error) {
      onError();
    }
  });
  cancelButton.addEventListener('click', () => {
    if (!saving)
      window.location.href = '../../' + kintone.app.getId() + '/plugin/';
  });
})(kintone.$PLUGIN_ID);
