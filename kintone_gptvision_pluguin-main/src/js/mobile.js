(function (PLUGIN_ID) {
  window.kintoneVisionPlugins[PLUGIN_ID].start({
    recordApi: kintone.mobile.app.record,
    getAppId: () => kintone.mobile.app.getId(),
    prefix: 'mobile.app',
    Button: Kuc.MobileButton,
    Notification: Kuc.MobileNotification,
    mobile: true,
  });
})(kintone.$PLUGIN_ID);
