/**
 * Dans l'app Android, CapacitorHttp détourne fetch et XMLHttpRequest vers le natif,
 * y compris les requêtes de Daily (recherche de la salle). Ce module rend à Daily
 * le réseau normal du WebView, comme sur le web. Le reste de l'app ne change pas.
 */
const isDaily = (input) => {
  try {
    const url = new URL(input?.url || String(input), window.location.href);
    return /(^|\.)daily\.co$/i.test(url.hostname);
  } catch {
    return false;
  }
};

export function useWebNetworkForDaily() {
  if (typeof window === "undefined" || window.__baaroDailyNetwork) return;
  window.__baaroDailyNetwork = true;

  const webFetch = window.CapacitorWebFetch;
  if (webFetch) {
    const patchedFetch = window.fetch;
    window.fetch = (input, init) =>
      isDaily(input) ? webFetch.call(window, input, init) : patchedFetch.call(window, input, init);
  }

  const web = window.CapacitorWebXMLHttpRequest;
  const PatchedXHR = window.XMLHttpRequest;
  if (!web?.open || PatchedXHR === web.fullObject) return; // pas de détournement actif

  const METHODS = ["send", "setRequestHeader", "abort", "getAllResponseHeaders", "getResponseHeader"];
  function BaaroXHR() {
    const xhr = new PatchedXHR();
    xhr.open = function open(method, url, ...rest) {
      const direct = isDaily(url);
      METHODS.forEach((name) => {
        if (direct) this[name] = web[name];
        else delete this[name];
      });
      return (direct ? web.open : web.prototype.open).call(this, method, url, ...rest);
    };
    return xhr;
  }
  BaaroXHR.prototype = web.prototype;
  Object.assign(BaaroXHR, { UNSENT: 0, OPENED: 1, HEADERS_RECEIVED: 2, LOADING: 3, DONE: 4 });
  window.XMLHttpRequest = BaaroXHR;
}
