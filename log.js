// log.js — saves log rows on the phone (localStorage). log.html shows them and gives CSV.
//
// A step saves a row three times at most, each with its own `event`:
//   prediction  the prediction question was answered
//   done        Done was tapped
//   left        the page closed before Done (what is known so far)
// Every row also carries the pair code, phone ID and model (session.js), a
// sessionId (new each page load) and its own recordId.

const Log = (() => {
  // Columns in CSV order. New columns go at the end; existing ones never change.
  const COLUMNS = [
    'savedAt', 'step', 'mode', 'lang', 'prediction', 'predictionCorrect',
    'predictionSeconds', 'stepSeconds', 'fps', 'sensorLost', 'carLost', 'device',
    'coneExits', 'outsideSeconds',   // Blind spot step only; empty for other steps
    'pairCode', 'phoneId', 'phoneModel', 'sessionId', 'event', 'recordId',
  ];
  const EVENTS = ['prediction', 'done', 'left'];

  function randomId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
  }

  // The phone's storage, or one passed in (test.html uses a pretend one).
  function browserStorage() {
    try { return window.localStorage; } catch (e) { return null; }
  }

  function create({ key = 'arsc.logs.v1', storage = browserStorage(), session = null } = {}) {
    const sessionId = randomId();

    function all() {
      try { return JSON.parse(storage.getItem(key)) || []; }
      catch (e) { return []; }
    }

    function write(list) {
      try { storage.setItem(key, JSON.stringify(list)); return true; }
      catch (e) { return false; }
    }

    function save(record) {
      const list = all();
      list.push(record);
      return write(list);
    }

    function clear() {
      try { storage.removeItem(key); } catch (e) {}
    }

    // A full row: the step's own fields plus the codes and ids.
    function row(event, fields) {
      const s = session || (typeof Session !== 'undefined' ? Session : {});
      return {
        savedAt: new Date().toISOString(),
        ...fields,
        pairCode: s.pairCode || '',
        phoneId: s.phoneId || '',
        phoneModel: s.phoneModel || '',
        sessionId,
        event,
        recordId: randomId(),
      };
    }

    // Saves a `left` row when the page closes, once. makeRow() returns null if
    // there is nothing to save (the step was finished).
    function onLeave(makeRow) {
      let saved = false;
      window.addEventListener('pagehide', () => {
        if (saved) return;
        const r = makeRow();
        if (!r) return;
        saved = true;
        save(r);
      });
    }

    function toCsv(list = all()) {
      const cell = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
      return [COLUMNS.join(',')]
        .concat(list.map((r) => COLUMNS.map((c) => cell(r[c])).join(',')))
        .join('\n');
    }

    return { all, save, clear, row, onLeave, toCsv, sessionId, COLUMNS, EVENTS };
  }

  return { ...create(), create, COLUMNS, EVENTS };
})();
