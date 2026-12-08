// session.js — who is using this phone: pair code, phone ID and phone model.
// The researcher sets them on setup.html (saved on the phone), or in the address:
//   2d.html?p=P01&ph=HP1
// Values from the address are checked, then saved, so later pages keep them.
// If nothing is set, the steps still work and the log has empty codes.

const Session = (() => {
  const KEY = 'arsc.setup.v1';
  const PAIR = /^P(0[1-9]|1[0-5])$/;          // P01 … P15
  const PHONES = ['HP1', 'HP2', 'own'];       // 'own' = the student's own phone

  function cleanPair(v) {
    const s = String(v ?? '').trim().toUpperCase();
    return PAIR.test(s) ? s : null;
  }
  function cleanPhone(v) {
    const s = String(v ?? '').trim();
    const hit = PHONES.find((p) => p.toLowerCase() === s.toLowerCase());
    return hit || null;
  }
  function cleanModel(v) {
    return String(v ?? '').trim().slice(0, 60);
  }

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY)) || {};
      return {
        pairCode: cleanPair(s.pairCode) || '',
        phoneId: cleanPhone(s.phoneId) || '',
        phoneModel: cleanModel(s.phoneModel),
      };
    } catch (e) {
      return { pairCode: '', phoneId: '', phoneModel: '' };
    }
  }

  function save(s) {
    const clean = {
      pairCode: cleanPair(s.pairCode) || '',
      phoneId: cleanPhone(s.phoneId) || '',
      phoneModel: cleanModel(s.phoneModel),
    };
    try { localStorage.setItem(KEY, JSON.stringify(clean)); } catch (e) {}
    return clean;
  }

  function clear() {
    try { localStorage.removeItem(KEY); } catch (e) {}
  }

  // Address values win over saved ones, if they are valid.
  function fromAddress(current) {
    const q = new URLSearchParams(location.search);
    const p = cleanPair(q.get('p')), ph = cleanPhone(q.get('ph'));
    if (!p && !ph) return current;
    return save({ ...current, ...(p && { pairCode: p }), ...(ph && { phoneId: ph }) });
  }

  const current = fromAddress(load());

  // The pair code, very small in a corner, so the researcher can check it at a glance.
  function badge() {
    if (!current.pairCode) return;
    const el = document.createElement('div');
    el.className = 'pair-badge';
    el.textContent = current.pairCode;
    document.body.appendChild(el);
  }

  return { ...current, load, save, clear, cleanPair, cleanPhone, badge, PHONES };
})();
