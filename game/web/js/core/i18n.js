/* i18n:唯一读取 window.I18N 的模块。i18n.js 以经典脚本先行加载。 */
export function tt(msg) {
  return (window.I18N && I18N.lang !== "zh") ? I18N.translateText(msg) : msg;
}

export function loc(root) {
  if (window.I18N) I18N.localizeDom(root || document.body);
}