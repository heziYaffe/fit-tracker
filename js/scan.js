/* פיט — camera barcode scanner (v54). Native BarcodeDetector when the
   browser has it (Android Chrome); otherwise zxing-wasm, vendored in
   js/vendor/zxing and loaded only when the scanner first opens (~1 MB,
   cached by the service worker after that). Only retail codes (EAN/UPC). */
(function (root) {
  'use strict';

  const BASE = 'js/vendor/zxing/';
  let zxing = null;     // Promise<ZXingWASM>
  let native = null;    // Promise<BarcodeDetector|null>

  function supported() {
    return !!(root.navigator && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && root.isSecureContext !== false;
  }

  function loadZxing() {
    if (zxing) return zxing;
    zxing = new Promise(function (resolve, reject) {
      if (root.ZXingWASM) { resolve(root.ZXingWASM); return; }
      const s = document.createElement('script');
      s.src = BASE + 'zxing-reader.js?v=3.1.8';
      s.async = true;
      s.onload = function () {
        const Z = root.ZXingWASM;
        if (!Z) { reject(new Error('zxing')); return; }
        Z.prepareZXingModule({
          overrides: { locateFile: function (path, prefix) { return /\.wasm$/.test(path) ? BASE + 'zxing_reader.wasm?v=3.1.8' : prefix + path; } },
          fireImmediately: true
        });
        resolve(Z);
      };
      s.onerror = function () { zxing = null; reject(new Error('zxing')); };
      document.head.appendChild(s);
    });
    return zxing;
  }

  function nativeDetector() {
    if (native) return native;
    native = Promise.resolve(null);
    if (root.BarcodeDetector && BarcodeDetector.getSupportedFormats) {
      native = BarcodeDetector.getSupportedFormats().then(function (f) {
        return f.indexOf('ean_13') >= 0 ? new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] }) : null;
      }).catch(function () { return null; });
    }
    return native;
  }

  function validCode(code) {
    const F = root.FitFood;
    return F && F.validBarcode ? F.validBarcode(code) : /^\d{8,13}$/.test(String(code || ''));
  }

  // One frame (ImageData or a canvas) → a code or ''.
  function decode(src) {
    return nativeDetector().then(function (det) {
      if (det) {
        return det.detect(src).then(function (r) {
          const hit = (r || []).map(function (x) { return x.rawValue; }).find(validCode);
          return hit || '';
        }).catch(function () { return ''; });
      }
      return loadZxing().then(function (Z) {
        const img = src.getContext ? src.getContext('2d').getImageData(0, 0, src.width, src.height) : src;
        return Z.readBarcodes(img, { formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE'], tryHarder: true, maxNumberOfSymbols: 1 }).then(function (r) {
          const hit = (r || []).filter(function (x) { return x.isValid !== false; }).map(function (x) { return x.text; }).find(validCode);
          return hit || '';
        });
      });
    });
  }

  function errorKind(e) {
    const n = e && e.name;
    if (n === 'NotAllowedError' || n === 'SecurityError' || n === 'PermissionDeniedError') return 'denied';
    if (n === 'NotFoundError' || n === 'OverconstrainedError' || n === 'DevicesNotFoundError') return 'nocamera';
    if (n === 'NotReadableError' || n === 'TrackStartError') return 'busy';
    return 'error';
  }

  // Starts the camera in `video` and calls onCode(code) once.
  // onState('live' | 'denied' | 'nocamera' | 'busy' | 'error' | 'unsupported').
  function start(video, onCode, onState) {
    let stream = null, stopped = false, timer = null, busy = false;
    const canvas = document.createElement('canvas');
    function stop() {
      stopped = true;
      clearTimeout(timer);
      if (stream) stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { /* ignore */ } });
      stream = null;
      if (video) { try { video.srcObject = null; } catch (e) { /* ignore */ } }
    }
    function tick() {
      if (stopped) return;
      timer = setTimeout(tick, 220);
      if (busy || !video.videoWidth) return;
      busy = true;
      // the middle band, scaled to ≤ 960 px wide: fast and enough for EAN
      const vw = video.videoWidth, vh = video.videoHeight;
      const cw = Math.min(960, vw), sh = Math.round(vh * 0.6), sy = Math.round((vh - sh) / 2);
      canvas.width = cw;
      canvas.height = Math.round(sh * cw / vw);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(video, 0, sy, vw, sh, 0, 0, canvas.width, canvas.height);
      decode(canvas).then(function (code) {
        busy = false;
        if (code && !stopped) { stop(); onCode(code); }
      }, function () { busy = false; if (!stopped) { stop(); onState('error'); } });
    }
    if (!supported()) { setTimeout(function () { onState('unsupported'); }, 0); return { stop: stop }; }
    // load the decoder while the camera starts
    nativeDetector().then(function (d) { if (!d) loadZxing().catch(function () {}); });
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      .then(function (s) {
        if (stopped) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
        stream = s;
        video.setAttribute('playsinline', '');
        video.muted = true;
        video.srcObject = s;
        const p = video.play();
        if (p && p.catch) p.catch(function () {});
        onState('live');
        tick();
      }, function (e) { if (!stopped) onState(errorKind(e)); });
    return { stop: stop };
  }

  root.FitScan = { supported: supported, start: start, decode: decode, loadZxing: loadZxing, errorKind: errorKind };
})(typeof window !== 'undefined' ? window : globalThis);
