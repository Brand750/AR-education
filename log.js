// log.js — saves log rows on the phone (localStorage) and uploads them to Firestore.
// The phone is the main store: log.html shows every row and gives CSV.
//
// A step saves a row three times at most, each with its own `event`:
//   prediction  the prediction question was answered
//   done        Done was tapped
//   left        the page closed before Done (what is known so far)
//   diagnose    Repairs step only: the right cause was chosen (one row per repair);
//               that step's `done` row is saved when each repair's fix check passes
// Every row also carries the pair code, phone ID and model (session.js), a
// sessionId (new each page load) and its own recordId.
//
// Upload: every row with a recordId waits in the queue until Firestore accepts
// it, then gets `uploadedAt` (not a CSV column). The queue is tried after each
// save, when the phone comes back online, and when a page loads. With the
// placeholders in config.js nothing is sent and rows simply wait.

const Log = (() => {
  // Columns in CSV order. New columns go at the end; existing ones never change.
  const COLUMNS = [
    'savedAt', 'step', 'mode', 'lang', 'prediction', 'predictionCorrect',
    'predictionSeconds', 'stepSeconds', 'fps', 'sensorLost', 'carLost', 'device',
    'coneExits', 'outsideSeconds',   // Blind spot step only; empty for other steps
    'pairCode', 'phoneId', 'phoneModel', 'sessionId', 'event', 'recordId',
    'thresholdCm', 'crossings', 'beepSeconds',   // Parking sensor step only; empty for other steps
    'repairId', 'diagnosis', 'diagnosisCorrect', 'diagnosisAttempts', 'fixSeconds',   // Repairs step only
  ];
  const EVENTS = ['prediction', 'done', 'left', 'diagnose'];

  function randomId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
  }

  // The phone's storage, or one passed in (test.html uses a pretend one).
  function browserStorage() {
    try { return window.localStorage; } catch (e) { return null; }
  }

  // ---- Firestore REST ----

  function isConfigured(fb) {
    return !!(fb && fb.projectId && fb.apiKey && !/PASTE/i.test(fb.projectId + fb.apiKey));
  }

  // One row -> a Firestore document. Every column is sent (null when empty),
  // so the security rules can require exactly these fields.
  function toFirestore(row) {
    const fields = {};
    for (const c of COLUMNS) {
      const v = row[c];
      if (v === null || v === undefined) fields[c] = { nullValue: null };
      else if (typeof v === 'boolean') fields[c] = { booleanValue: v };
      else if (typeof v === 'number' && Number.isInteger(v)) fields[c] = { integerValue: String(v) };
      else if (typeof v === 'number') fields[c] = { doubleValue: v };
      else fields[c] = { stringValue: String(v) };
    }
    return { fields };
  }

  // send(row, {keepalive}) -> Promise<{ ok, status }>; rejects when the phone is offline.
  // The document id is the recordId, so sending a row twice cannot make two
  // documents: the second try gets 409 (already there), which counts as uploaded.
  function firestoreSender(fb) {
    if (!isConfigured(fb)) return null;
    const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(fb.projectId)}` +
      `/databases/(default)/documents/${encodeURIComponent(fb.collection || 'logs')}`;
    return (row, { keepalive = false } = {}) =>
      fetch(`${base}?documentId=${encodeURIComponent(row.recordId)}&key=${encodeURIComponent(fb.apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(toFirestore(row)),
        keepalive,
      }).then((res) => ({ ok: res.ok || res.status === 409, status: res.status }));
  }

  function defaultSender() {
    return typeof AppConfig !== 'undefined' ? firestoreSender(AppConfig.firebase) : null;
  }

  // ---- The store ----

  function create({
    key = 'arsc.logs.v1',
    storage = browserStorage(),
    session = null,
    send = defaultSender(),
    uploadOnSave = true,
  } = {}) {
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
      const ok = write(list);
      if (ok && uploadOnSave) upload().catch(() => {});
      return ok;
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

    // ---- Upload queue ----

    // Rows saved before uploading existed have no recordId; they stay on the phone only.
    const pending = () => all().filter((r) => r.recordId && !r.uploadedAt);

    function counts() {
      const list = all();
      const uploaded = list.filter((r) => r.uploadedAt).length;
      const local = list.filter((r) => !r.recordId).length;
      return { saved: list.length, uploaded, waiting: list.length - uploaded - local, local };
    }

    function markUploaded(recordId) {
      const list = all();
      const r = list.find((x) => x.recordId === recordId);
      if (r && !r.uploadedAt) { r.uploadedAt = new Date().toISOString(); write(list); }
    }

    // Sends waiting rows one by one. Stops at the first network failure (offline);
    // a refused row (for example 403) is skipped and tried again next time.
    // Result: { sent, failed, offline, configured, lastStatus }
    let running = null;
    function upload() {
      if (!send) return Promise.resolve({ sent: 0, failed: 0, offline: false, configured: false });
      if (running) return running;
      running = (async () => {
        const result = { sent: 0, failed: 0, offline: false, configured: true, lastStatus: null };
        for (const r of pending()) {
          try {
            const res = await send(r);
            result.lastStatus = res.status;
            if (res.ok) { markUploaded(r.recordId); result.sent++; }
            else result.failed++;
          } catch (e) {
            result.offline = true;
            break;
          }
        }
        return result;
      })().finally(() => { running = null; });
      return running;
    }

    // While the page is closing there is no time to wait for answers: send every
    // waiting row at once with keepalive. They are marked uploaded on a later try
    // (Firestore answers 409 for a row it already has).
    function flush() {
      if (!send) return;
      for (const r of pending()) {
        try { send(r, { keepalive: true }).catch(() => {}); } catch (e) {}
      }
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
        const list = all();
        list.push(r);
        if (write(list)) flush();
      });
    }

    // Retry when the page loads and whenever the phone comes back online.
    function autoUpload() {
      window.addEventListener('online', () => upload().catch(() => {}));
      upload().catch(() => {});
    }

    function toCsv(list = all()) {
      const cell = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
      return [COLUMNS.join(',')]
        .concat(list.map((r) => COLUMNS.map((c) => cell(r[c])).join(',')))
        .join('\n');
    }

    return {
      all, save, clear, row, onLeave, toCsv, upload, flush, counts, pending, autoUpload,
      configured: !!send, sessionId, COLUMNS, EVENTS,
    };
  }

  const main = create();
  main.autoUpload();
  return { ...main, create, toFirestore, isConfigured, firestoreSender, COLUMNS, EVENTS };
})();
