(function (PLUGIN_ID) {
  // eslint-disable-next-line strict -- kintone loads this file as a classic script.
  'use strict';

  const endpoint = 'https://api.openai.com/v1/responses';
  const defaultModel = 'gpt-6-luna';
  const modelTable = [
    { value: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', supportsNone: false },
    {
      value: 'gpt-6.2-sol',
      label: 'GPT-6.2 Sol',
      supportsNone: false,
      developerMessage: true,
    },
    {
      value: 'gpt-6.2-astra',
      label: 'GPT-6.2 Astra',
      supportsNone: false,
      developerMessage: true,
    },
    { value: 'gpt-6.1-terra', label: 'GPT-6.1 Terra', supportsNone: true },
    { value: 'gpt-6-astra', label: 'GPT-6 Astra', supportsNone: false },
    { value: 'gpt-6-sol', label: 'GPT-6 Sol', supportsNone: true },
    { value: defaultModel, label: 'GPT-6 Luna（推奨）', supportsNone: true },
  ];
  const modelOptions = modelTable.map(({ value, label }) => ({ value, label }));
  const models = modelTable.map(({ value }) => value);
  const defaultPrompt = [
    '添付画像を解析し、内容の要約と読み取れる文字を日本語で出力してください。',
    '複数枚ある場合は、ファイル名を見出しにして順番に出力してください。',
    '回答はプレーンテキストのみで返してください。',
  ].join('\n');
  const pendingLifetime = 10 * 60 * 1000;
  class UserError extends Error {}
  class CancelledError extends Error {}
  const fail = (message) => {
    throw new UserError(message);
  };
  const errorMessage = (error) =>
    error instanceof UserError
      ? error.message
      : '処理に失敗しました。設定と通信状況を確認して、もう一度お試しください。';
  const normalizeModel = (model) =>
    models.includes(model) ? model : defaultModel;
  const reasoningOptions = (model) => {
    const normalized = normalizeModel(model);
    const options = ['low', 'medium', 'high', 'xhigh', 'max'];
    if (modelTable.find(({ value }) => value === normalized).supportsNone)
      options.unshift('none');
    return options;
  };
  const normalizeReasoning = (model, effort) => {
    const options = reasoningOptions(model);
    const desired = effort === 'minimal' ? 'none' : effort;
    if (options.includes(desired)) return desired;
    return desired === 'none' ? 'low' : 'medium';
  };
  function requestData(config, images) {
    const model = normalizeModel(config.model);
    const content = [
      { type: 'input_text', text: '添付画像を解析してください。' },
    ];
    images.forEach((image, index) => {
      content.push({
        type: 'input_text',
        text: '画像' + (index + 1) + ': ' + image.name,
      });
      content.push({
        type: 'input_image',
        image_url: 'data:' + image.contentType + ';base64,' + image.base64,
      });
    });
    const prompt = (config.role || '').trim() || defaultPrompt;
    const payload = {
      model,
      input: [{ role: 'user', content }],
      reasoning: { effort: normalizeReasoning(model, config.reasoningEffort) },
      metadata: { source: 'kintone-image-plugin' },
    };
    if (modelTable.find(({ value }) => value === model).developerMessage) {
      payload.input.unshift({ role: 'developer', content: prompt });
    } else {
      payload.instructions = prompt;
    }
    return payload;
  }
  function readResponse(body, status) {
    if (status === 401)
      fail('API認証に失敗しました。管理者にAPIキーの確認を依頼してください。');
    if (status === 403)
      fail('AIモデルを利用する権限がありません。管理者に確認してください。');
    if (status === 429)
      fail(
        'APIの利用制限に達しました。時間をおくか、管理者に利用上限を確認してください。',
      );
    if (status >= 500)
      fail(
        'AIサービスでエラーが発生しました。時間をおいて再度お試しください。',
      );
    if (status !== 200)
      fail(
        'APIリクエストが拒否されました。モデルと設定内容を確認してください。',
      );
    let response;
    try {
      response = JSON.parse(body);
    } catch (error) {
      fail('AIサービスから正しいJSON形式の応答を受信できませんでした。');
    }
    if (!response || typeof response !== 'object' || Array.isArray(response))
      fail('AIサービスの応答形式が不正です。');
    if (response.status === 'incomplete')
      fail(
        '回答が途中で終了しました。画像の枚数や思考設定を見直してください。',
      );
    if (response.status !== 'completed' || response.error)
      fail('回答の生成が正常に完了しませんでした。');
    if (response.output !== undefined && !Array.isArray(response.output))
      fail('AIサービスの応答形式が不正です。');
    const messages = (response.output || []).filter(
      (item) => item?.type === 'message' && item.role === 'assistant',
    );
    if (messages.some((message) => !Array.isArray(message.content)))
      fail('AIサービスの回答本文の形式が不正です。');
    if (
      messages.some(
        (message) => message.status && message.status !== 'completed',
      )
    )
      fail('回答が途中で終了しました。');
    const parts = messages.flatMap((message) => message.content);
    if (parts.some((part) => part?.type === 'refusal'))
      fail('AIがこの画像の解析を拒否しました。画像の内容を確認してください。');
    const textParts = parts.filter((part) => part?.type === 'output_text');
    if (textParts.some((part) => typeof part.text !== 'string'))
      fail('AIサービスの回答本文の形式が不正です。');
    let text =
      typeof response.output_text === 'string'
        ? response.output_text.trim()
        : '';
    if (textParts.length)
      text = textParts
        .map((part) => part.text)
        .join('\n')
        .trim();
    if (!text) fail('AIの回答テキストが取得できませんでした。');
    return text;
  }
  async function requestResponse(payload) {
    let result;
    try {
      // Authentication is added by kintone's server. Do not auto-retry.
      result = await kintone.plugin.app.proxy(
        PLUGIN_ID,
        endpoint,
        'POST',
        { 'Content-Type': 'application/json' },
        JSON.stringify(payload),
      );
    } catch (error) {
      fail(
        'API通信に失敗しました。通信状況とプラグイン設定を確認してください。',
      );
    }
    if (!Array.isArray(result)) fail('AIサービスの応答形式が不正です。');
    return readResponse(result[0], result[1]);
  }
  const readBlobAsBase64 = (blob) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const base64 = result.split(',')[1] || '';
        if (!base64) reject(new UserError('画像の読み込みに失敗しました。'));
        else resolve(base64);
      };
      reader.onerror = () =>
        reject(new UserError('画像の読み込みに失敗しました。'));
      reader.readAsDataURL(blob);
    });
  async function buildImages(files, signal) {
    return Promise.all(
      files
        .filter((file) => file?.contentType?.startsWith('image/'))
        .map(async (file) => {
          const url =
            kintone.api.url('/k/v1/file', true) +
            '?fileKey=' +
            encodeURIComponent(file.fileKey);
          const response = await fetch(url, {
            method: 'GET',
            headers: { 'X-Requested-With': 'XMLHttpRequest' },
            signal,
          });
          if (!response.ok)
            fail('ファイルの取得に失敗しました (HTTP ' + response.status + ')');
          return {
            name: file.name || 'image',
            contentType: file.contentType,
            base64: await readBlobAsBase64(await response.blob()),
          };
        }),
    );
  }
  const valueOf = (field) => field?.value ?? '';
  const revisionOf = (record) => String(record.$revision?.value ?? '');
  // Missing metadata is not evidence that the record changed between screens.
  const revisionsDiffer = (before, after) =>
    Boolean(before && after && before !== after);
  const pendingKey = (appId, recordId, field) =>
    JSON.stringify([
      'kintone-image-result',
      PLUGIN_ID,
      kintone.getLoginUser().code,
      String(appId),
      String(recordId),
      field,
    ]);
  function storeResult(config, appId, recordId, record, text, revision) {
    const key = pendingKey(appId, recordId, config.replyField);
    sessionStorage.setItem(
      key,
      JSON.stringify({
        text,
        previousValue: valueOf(record[config.replyField]),
        revision,
        createdAt: Date.now(),
      }),
    );
    return key;
  }
  function applyResult(config, event) {
    if (!event.recordId || !config.replyField) return event;
    const key = pendingKey(event.appId, event.recordId, config.replyField);
    const raw = sessionStorage.getItem(key);
    if (!raw) return event;
    sessionStorage.removeItem(key);
    let pending;
    try {
      pending = JSON.parse(raw);
    } catch (error) {
      return event;
    }
    if (
      !pending ||
      typeof pending.text !== 'string' ||
      !pending.text.trim() ||
      !Number.isFinite(pending.createdAt) ||
      Date.now() < pending.createdAt ||
      Date.now() - pending.createdAt > pendingLifetime
    )
      return event;
    const output = event.record[config.replyField];
    if (
      !output ||
      revisionsDiffer(pending.revision, revisionOf(event.record)) ||
      valueOf(output) !== pending.previousValue
    ) {
      event.error =
        'レコードまたは出力フィールドが変更されたため、解析結果の自動入力を中止しました。再度解析してください。';
      return event;
    }
    // disabled controls manual editing, not event-based assignment. kintone
    // still enforces field permissions; leave the disabled flag unchanged.
    output.value = pending.text;
    return event;
  }
  async function buildEditUrl(page, appId, recordId, mobile) {
    if (typeof kintone.buildPageUrl === 'function') {
      return kintone.buildPageUrl(mobile ? 'APP_EDIT_MOBILE' : 'APP_EDIT', {
        appId: String(appId),
        recordId: String(recordId),
      });
    }
    // Preserve the current path (including a guest space) on older kintone versions.
    const url = new URL(page);
    if (mobile) {
      url.pathname = url.pathname.replace(/\/show\/?$/, '/edit');
      url.search = '?record=' + encodeURIComponent(recordId);
      url.hash = '';
    } else {
      const hash = new URLSearchParams(url.hash.slice(1));
      hash.set('record', recordId);
      hash.set('mode', 'edit');
      url.hash = hash.toString();
    }
    return url.href;
  }
  function start({ recordApi, getAppId, prefix, mobile, getHeaderSpace }) {
    const config = kintone.plugin.app.getConfig(PLUGIN_ID) || {};
    let current;
    function dispose() {
      if (!current) return;
      current.active = false;
      current.cancel?.();
      current.panel.remove();
      current = null;
    }
    function showMessage(message, text, type) {
      message.textContent = text || '';
      message.className = type
        ? 'kvp-message kvp-message-' + type
        : 'kvp-message';
      message.hidden = !text;
    }
    ['pagehide', 'popstate', 'hashchange'].forEach((name) => {
      window.addEventListener(name, () => current?.cancel?.());
    });
    kintone.events.on(
      [prefix + '.record.index.show', prefix + '.record.create.show'],
      (event) => {
        dispose();
        return event;
      },
    );
    kintone.events.on(prefix + '.record.edit.show', (event) => {
      dispose();
      try {
        return applyResult(config, event);
      } catch (error) {
        event.error =
          '解析結果を読み込めませんでした。ブラウザーの保存領域の設定を確認してください。';
        return event;
      }
    });
    kintone.events.on(prefix + '.record.detail.show', (event) => {
      dispose();
      const settingsError =
        config.apiKeyConfigured !== 'true' ||
        !config.fileField ||
        !config.replyField ||
        !config.spaceId
          ? '管理者がプラグイン設定を保存し直して、アプリを更新してください。APIキーの保存方式が更新されています。'
          : '';
      const space = config.spaceId
        ? recordApi.getSpaceElement(config.spaceId)
        : null;
      let container = space;
      if (!container) {
        try {
          container = getHeaderSpace();
        } catch (error) {
          return event;
        }
        if (!container) return event;
      }
      const panel = document.createElement('div');
      panel.className = mobile ? 'kvp-panel kvp-mobile' : 'kvp-panel';
      const message = document.createElement('p');
      message.setAttribute('role', 'status');
      message.setAttribute('aria-live', 'polite');
      showMessage(message);
      const session = {
        active: true,
        busy: false,
        panel,
      };
      current = session;
      container.appendChild(panel);
      if (!space) {
        panel.appendChild(message);
        showMessage(
          message,
          settingsError ||
            `スペース「${config.spaceId}」が見つかりません。管理者に設定確認を依頼してください。`,
          'error',
        );
        return event;
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'kvp-ask';
      button.textContent = '画像を解析';
      panel.appendChild(button);
      panel.appendChild(message);
      if (settingsError) {
        button.disabled = true;
        showMessage(message, settingsError, 'error');
        return event;
      }
      const detailRevision = revisionOf(event.record);
      button.addEventListener('click', async () => {
        if (!session.active || session.busy) return;
        session.busy = true;
        button.disabled = true;
        button.textContent = '解析中…';
        showMessage(message);
        const page = window.location.href;
        const appId = getAppId();
        const recordId = recordApi.getId();
        const controller = new AbortController();
        const request = { valid: true };
        let timer;
        let storageKey;
        const release = () => {
          session.cancel = null;
          session.busy = false;
          button.disabled = false;
          button.textContent = '画像を解析';
        };
        const checkCurrent = () => {
          if (
            !request.valid ||
            !session.active ||
            current !== session ||
            window.location.href !== page ||
            String(getAppId()) !== String(appId) ||
            String(recordApi.getId()) !== String(recordId) ||
            !button.isConnected ||
            recordApi.getSpaceElement(config.spaceId) !== space
          )
            throw new CancelledError();
        };
        const cancellation = new Promise((resolve, reject) => {
          session.cancel = () => {
            request.valid = false;
            controller.abort();
            reject(new CancelledError());
          };
          timer = setTimeout(() => {
            request.valid = false;
            controller.abort();
            reject(
              new UserError(
                '解析がタイムアウトしました。遅れて届く回答は反映しません。時間をおいて再度お試しください。',
              ),
            );
          }, 180000);
        });
        const perform = async () => {
          const initial = recordApi.get()?.record;
          if (!appId || !recordId || !initial)
            fail('レコードを取得できませんでした。画面を開き直してください。');
          const initialRevision = revisionOf(initial) || detailRevision;
          const output = initial[config.replyField];
          if (!output || typeof valueOf(output) !== 'string')
            fail(
              '出力フィールドを利用できません。フィールドの設定と権限を確認してください。',
            );
          const files = initial[config.fileField]?.value;
          if (!Array.isArray(files) || !files.length) {
            showMessage(
              message,
              '添付ファイルがありません。画像を追加してください。',
              'warning',
            );
            return;
          }
          const initialFiles = JSON.stringify(files);
          showMessage(message, '画像を取得しています...', 'info');
          const images = await buildImages(files, controller.signal);
          checkCurrent();
          if (!images.length) {
            showMessage(message, '添付ファイルに画像がありません。', 'warning');
            return;
          }
          showMessage(message, 'AIが回答を生成しています...', 'info');
          const text = await requestResponse(requestData(config, images));
          checkCurrent();
          const editUrl = await buildEditUrl(page, appId, recordId, mobile);
          checkCurrent();
          const latest = recordApi.get()?.record;
          if (
            !latest ||
            revisionsDiffer(initialRevision, revisionOf(latest)) ||
            valueOf(latest[config.replyField]) !== valueOf(output) ||
            JSON.stringify(latest[config.fileField]?.value) !== initialFiles
          ) {
            fail(
              '解析中にレコードが変更されたため、自動入力を中止しました。再度解析してください。',
            );
          }
          try {
            storageKey = storeResult(
              config,
              appId,
              recordId,
              initial,
              text,
              initialRevision,
            );
          } catch (error) {
            fail(
              '解析結果を一時保存できませんでした。ブラウザーの保存領域の設定を確認してください。',
            );
          }
          showMessage(message);
          // The response is complete. Our own navigation must not cancel the
          // request and delete the result before edit.show can consume it.
          clearTimeout(timer);
          session.cancel = null;
          window.location.href = editUrl;
        };
        try {
          await Promise.race([perform(), cancellation]);
        } catch (error) {
          if (storageKey) sessionStorage.removeItem(storageKey);
          if (
            !(error instanceof CancelledError) &&
            session.active &&
            current === session
          )
            showMessage(message, errorMessage(error), 'error');
          else showMessage(message);
        } finally {
          request.valid = false;
          controller.abort();
          clearTimeout(timer);
          release();
        }
      });
      return event;
    });
  }
  window.kintoneVisionPlugins = window.kintoneVisionPlugins || {};
  window.kintoneVisionPlugins[PLUGIN_ID] = {
    start,
    endpoint,
    defaultModel,
    models,
    modelOptions,
    normalizeModel,
    reasoningOptions,
    normalizeReasoning,
  };
})(kintone.$PLUGIN_ID);
