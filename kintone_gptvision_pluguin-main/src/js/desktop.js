(function (PLUGIN_ID) {
  window.kintoneVisionPlugins[PLUGIN_ID].start({
    recordApi: kintone.app.record,
    getAppId: () => kintone.app.getId(),
    prefix: 'app',
    Button: Kuc.Button,
    Notification: Kuc.Notification,
    mobile: false,
  });
})(kintone.$PLUGIN_ID);
