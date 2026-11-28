(function (PLUGIN_ID) {
  const endpoint = 'https://api.openai.com/v1/responses';
  const defaultModel = 'gpt-6-astra';
  const models = [
    'gpt-6-astra',
    'gpt-5.6-sol',
    'gpt-5.6-terra',
    'gpt-5.6-luna',
    'gpt-5.5',
  ];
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
  // Existing unsupported model settings previously ran on Terra; preserve that fallback.
  const normalizeModel = (model) => {
    if (models.includes(model)) return model;
    return model ? 'gpt-5.6-terra' : defaultModel;
  };
  const reasoningOptions = (model) => {
    const options = ['low', 'medium', 'high', 'xhigh'];
    if (model !== 'gpt-6-astra') options.unshift('none');
    if (model !== 'gpt-5.5') options.push('max');
    return options;
  };
  const normalizeReasoning = (model, effort) => {
    let desired = effort === 'minimal' ? 'none' : effort;
    if (model === 'gpt-6-astra' && desired === 'none') desired = 'low';
    return reasoningOptions(model).includes(desired) ? desired : 'medium';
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
    return {
      model,
      instructions: (config.role || '').trim() || defaultPrompt,
      input: [{ role: 'user', content }],
      reasoning: { effort: normalizeReasoning(model, config.reasoningEffort) },
      metadata: { source: 'kintone-image-plugin' },
    };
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
  function start({
    recordApi,
    getAppId,
    prefix,
    Button,
    Notification,
    mobile,
  }) {
    const config = kintone.plugin.app.getConfig(PLUGIN_ID) || {};
    let current;
    function dispose() {
      if (!current) return;
      current.active = false;
      current.cancel?.();
      clearTimeout(current.noticeTimer);
      current.notification.close();
      current.button?.remove();
      current = null;
    }
    function notify(session, text, duration = 4000) {
      clearTimeout(session.noticeTimer);
      session.notification.text = text;
      session.notification.open();
      if (duration)
        session.noticeTimer = setTimeout(
          () => session.notification.close(),
          duration,
        );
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
      const space = recordApi.getSpaceElement(config.spaceId);
      if (!space) return event;
      const session = {
        active: true,
        busy: false,
        revision: revisionOf(event.record),
        notification: new Notification({ text: '', duration: -1 }),
      };
      current = session;
      if (
        config.apiKeyConfigured !== 'true' ||
        ['fileField', 'replyField', 'spaceId'].some((key) => !config[key])
      ) {
        notify(
          session,
          '管理者がプラグイン設定を保存し直して、アプリを更新してください。APIキーの保存方式が更新されています。',
          0,
        );
        return event;
      }
      const button = new Button({
        text: '画像を解析',
        type: 'submit',
        id: 'ai-image-button',
        className: 'js-openai-image-button',
        visible: true,
      });
      session.button = button;
      space.appendChild(button);
      button.addEventListener('click', async () => {
        if (!session.active || session.busy) return;
        session.busy = true;
        button.disabled = true;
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
          const initialRevision = revisionOf(initial) || session.revision;
          const output = initial[config.replyField];
          if (!output || typeof valueOf(output) !== 'string')
            fail(
              '出力フィールドを利用できません。フィールドの設定と権限を確認してください。',
            );
          const files = initial[config.fileField]?.value;
          if (!Array.isArray(files) || !files.length) {
            alert('添付ファイルがありません。画像を追加してください。');
            return;
          }
          const initialFiles = JSON.stringify(files);
          notify(session, '画像を取得しています...', 0);
          const images = await buildImages(files, controller.signal);
          checkCurrent();
          if (!images.length) {
            notify(session, '添付ファイルに画像がありません。', 2000);
            return;
          }
          notify(session, 'AIが回答を生成しています...', 0);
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
          clearTimeout(session.noticeTimer);
          session.notification.close();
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
            notify(session, errorMessage(error));
          else {
            clearTimeout(session.noticeTimer);
            session.notification.close();
          }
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
    normalizeModel,
    reasoningOptions,
    normalizeReasoning,
  };
})(kintone.$PLUGIN_ID);
