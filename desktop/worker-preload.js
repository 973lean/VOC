// Worker windows: runs before the page's own scripts, in the page's world (contextIsolation is off for these windows),
// like the extension's TikTok content script. The script checks for itself that it is on a TikTok page the app opened.
if (/(^|\.)tiktok\.com$/.test(location.hostname)) {
  /* eslint-disable */
  // A copy of extension/content/tiktok-capture.js (a unit test checks they match).
  /* Runs in the page's own world before TikTok's scripts, only on pages the extension opened (their address ends in
     #ctc=<id>). It records the comment data TikTok's page loads, so a grab that has to scroll still gets every
     comment's full details and date. Your own TikTok browsing is left alone. */
  (function () {
    if (!/[#&]ctc=/.test(location.hash) || window.__ctcCap) return;
    var cap = window.__ctcCap = [];
    var isFeed = function (u) { return /\/api\/comment\/list\//.test(String(u)); };
    var origFetch = window.fetch;
    window.__ctcFetch = origFetch;
    window.fetch = function () {
      var a = arguments, u = a[0] && a[0].url ? a[0].url : String(a[0]);
      return origFetch.apply(this, a).then(function (res) {
        if (isFeed(u)) { try { res.clone().json().then(function (j) { cap.push({ url: u, json: j }); }, function () {}); } catch (e) {} }
        return res;
      });
    };
    var open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u) { this.__ctcUrl = u; return open.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function () {
      var x = this;
      if (isFeed(x.__ctcUrl)) x.addEventListener("load", function () { try { cap.push({ url: String(x.__ctcUrl), json: JSON.parse(x.responseText) }); } catch (e) {} });
      return send.apply(this, arguments);
    };
  })();
  
}
