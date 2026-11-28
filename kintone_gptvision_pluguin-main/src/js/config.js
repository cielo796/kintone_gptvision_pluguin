(function (PLUGIN_ID) {
  const shared = window.kintoneVisionPlugins[PLUGIN_ID];
  const form = document.querySelector('.js-submit-settings');
  const cancelButton = document.querySelector('.js-cancel-button');
  const saveButton = document.querySelector('.kintoneplugin-button-dialog-ok');
  const apiKey = document.querySelector('.js-apikey');
  const model = document.querySelector('.js-model');
  const reasoning = document.querySelector('.js-reasoning');
  const role = document.querySelector('.js-role');
  const fileField = document.querySelector('.js-file-field');
  const replyField = document.querySelector('.js-reply-field');
  const spaceId = document.querySelector('.js-space-id');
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
  const config = kintone.plugin.app.getConfig(PLUGIN_ID) || {};
  const updateReasoning = (desired) => {
    reasoning.innerHTML = '';
    shared.reasoningOptions(model.value).forEach((value) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value === 'none' ? 'none（最小）' : value;
      reasoning.appendChild(option);
    });
    reasoning.value = shared.normalizeReasoning(model.value, desired);
  };
  model.innerHTML = '';
  shared.models.forEach((value) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value;
    model.appendChild(option);
  });
  model.value = shared.normalizeModel(config.model);
  updateReasoning(config.reasoningEffort);
  role.value = config.role || '';
  fileField.value = config.fileField || '';
  replyField.value = config.replyField || '';
  spaceId.value = config.spaceId || '';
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
  model.addEventListener('change', () => updateReasoning(reasoning.value));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (saving || !proxyLoaded) return;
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
      [key, 'APIキー'],
      [newConfig.fileField, '添付ファイルフィールドコード'],
      [newConfig.replyField, '出力フィールドコード'],
      [newConfig.spaceId, 'スペースID'],
    ].find(([value]) => !value);
    if (missing) {
      alert(missing[1] + 'を入力してください。');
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
