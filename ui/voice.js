/* NeuroOS ears and Mac bridge: turns your speech into text for the chat box, and talks to the Mac app.
 * The app itself never speaks or plays sounds on its own.
 */
window.IS_MAC = /Mac/i.test(navigator.platform || navigator.userAgent);
window.MOD = window.IS_MAC ? '⌘' : 'Ctrl+';                // how this computer names its shortcut key
if (!window.IS_MAC) document.querySelectorAll('kbd, [title]').forEach((e) => { if (e.tagName === 'KBD') e.textContent = e.textContent.replace('⌘', 'Ctrl+'); if (e.title) e.title = e.title.replace('⌘', 'Ctrl+'); });
(() => {
  'use strict';
  const native = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.neuron;      // inside NeuroOS.app
  const tell = (msg) => native && native.postMessage(msg);
  const subs = [];
  const fire = (type, data) => subs.forEach((f) => f(type, data));
  const FILL = /(^|[\s,])(?:um+|uh+|erm+|hmm+|you know,|i mean,)(?=[\s,.]|$)/gi;
  const tidy = (t) => { t = t.replace(FILL, '$1').replace(/\b(\w+)( \1\b)+/gi, '$1').replace(/\s+([,.!?])/g, '$1').replace(/\s+/g, ' ').trim(); return t ? t[0].toUpperCase() + t.slice(1) : t; };
  let ear = null;
  /* opts: onText(text), onEnd(text, error) */
  function listen(opts) {
    stopListening();
    let text = '', closed = false;
    const finish = (err) => { if (closed) return; closed = true; if (ear === me) ear = null; fire('listening', false); opts.onEnd(tidy(text), err); };
    const got = (t) => { if (closed) return; text = t; opts.onText(tidy(t)); };
    const me = { stop() {}, got, finish };
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (native) { me.stop = () => { tell({ do: 'listen-stop' }); setTimeout(finish, 350); }; tell({ do: 'listen', lang: navigator.language || 'en-US' }); }
    else if (SR) {
      const r = new SR(); r.continuous = true; r.interimResults = true; r.lang = navigator.language || 'en-US';
      r.onresult = (e) => got([...e.results].map((x) => x[0].transcript).join(' '));
      r.onerror = (e) => { if (e.error !== 'no-speech' && e.error !== 'aborted') finish(e.error === 'not-allowed' ? 'Allow the microphone for this page, then try again' : e.error === 'network' ? 'Speech recognition needs an internet connection' : e.error); };
      r.onend = () => finish();
      me.stop = () => r.stop();
      try { r.start(); } catch (e) { finish(e.message); return; }
    } else { finish('This browser has no speech recognition. Use Chrome, Safari or the NeuroOS app'); return; }
    ear = me; fire('listening', true);
  }
  function stopListening() { if (ear) ear.stop(); }
  window.NeuronNative = { heard: (t) => ear && ear.got(t), ended: (err) => ear && ear.finish(err || undefined), image: (b64, type) => fire('image', { b64, type }) };

  let wasFull = false;
  function fullscreen(on) {
    if (native) { tell({ do: 'fullscreen', on }); return; }
    const d = document, el = d.documentElement;
    try {
      if (on && !d.fullscreenElement && el.requestFullscreen) { wasFull = true; el.requestFullscreen({ navigationUI: 'hide' }).catch(() => { wasFull = false; }); }
      if (!on && wasFull && d.fullscreenElement) d.exitFullscreen().catch(() => {});
    } catch { /* not allowed here */ }
    if (!on) wasFull = false;
  }
  if (native && document.getElementById('gate') && localStorage.getItem('neuro.intro') !== 'off' && sessionStorage.getItem('neuro.switch') !== '1') tell({ do: 'fullscreen', on: true });

  window.NeuronVoice = { listen, stopListening, get listening() { return !!ear; }, on: (f) => subs.push(f), fullscreen, native: !!native, tell };
})();
