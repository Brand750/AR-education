// camera.js — when the camera cannot be opened (access denied, no camera, or no browser support),
// show one short sentence and a button to the 2D page, keeping ?step= and ?lang=.
// Load it in <head> after text.js, before the AR scene starts, so AR.js's `camera-error` is caught.

(() => {
  let shown = false;

  function twoDHref() {
    const from = new URLSearchParams(location.search), to = new URLSearchParams();
    for (const key of ['step', 'lang']) if (from.get(key)) to.set(key, from.get(key));
    const q = to.toString();
    return '2d.html' + (q ? '?' + q : '');
  }

  function show() {
    if (shown) return;
    if (!document.body) { document.addEventListener('DOMContentLoaded', show, { once: true }); return; }
    shown = true;
    const box = document.createElement('div');
    box.id = 'camera-fail';
    box.lang = Text.lang;
    box.setAttribute('role', 'alert');
    box.style.cssText =
      'position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;' +
      'padding:16px;background:rgba(22,32,46,0.55);font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;';
    box.innerHTML = `
      <div style="background:#fff;color:#16202e;border-radius:16px;padding:20px;width:min(100%,420px);
                  display:flex;flex-direction:column;gap:14px;">
        <p style="margin:0;font-size:20px;line-height:1.35;"></p>
        <a style="display:block;text-align:center;text-decoration:none;font-size:18px;border-radius:10px;
                  padding:12px 18px;background:#1f6fd0;color:#fff;"></a>
      </div>`;
    box.querySelector('p').textContent = Text.t.cameraFailed;
    const link = box.querySelector('a');
    link.textContent = Text.t.open2d;
    link.href = twoDHref();
    document.body.appendChild(box);
  }

  // AR.js's own error box would sit under ours in English; hide it.
  const style = document.createElement('style');
  style.textContent = '#error-popup { display: none !important; }';
  document.head.appendChild(style);

  // AR.js sends this when getUserMedia fails (denied, no camera) or is missing.
  window.addEventListener('camera-error', show);
  // Also check ourselves: no camera support at all (old browser, or a page not on https).
  const md = navigator.mediaDevices;
  if (!md || !md.getUserMedia) show();
})();
