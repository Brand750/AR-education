// echo.js — the Echo step. Both pages (ar.html and 2d.html) run this same code.
// Each page gives it two functions:
//   read()      -> { sensorSeen, carSeen, forward, sideways }   (shown cm, from core.js)
//   draw(view)  -> draws the pulse for that page
// Everything else — the question, the numbers, the wording, the log — is shared.

const EchoStep = (() => {
  function start({ mode, read, draw }) {
    const t = Txt.t;
    const CORRECT = 'later';

    const ui = document.createElement('div');
    ui.className = 'ui';
    ui.innerHTML = `
      <div class="numbers">
        <div class="num"><span class="label">${t.echoTime}</span><span class="value"><b id="n-ms">–</b> ${t.ms}</span></div>
        <div class="num"><span class="label">${t.distance}</span><span class="value"><b id="n-cm">–</b> ${t.cm}</span></div>
      </div>
      <div class="panel">
        <p id="instruction"></p>
        <button id="done" hidden>${t.done}</button>
      </div>
      <div class="scrim" id="predict">
        <div class="card">
          <p class="question">${t.predictQuestion}</p>
          ${Object.entries(t.predictOptions)
            .map(([key, label]) => `<button class="option" data-answer="${key}">${label}</button>`)
            .join('')}
        </div>
      </div>
      <div class="scrim" id="finish" hidden>
        <div class="card"><p class="question">${t.finished}</p></div>
      </div>`;
    document.body.appendChild(ui);

    const $ = (id) => ui.querySelector('#' + id);
    const elMs = $('n-ms'), elCm = $('n-cm'), elText = $('instruction'), elDone = $('done');

    let state = 'predict'; // predict -> intro -> explore -> done
    // The clock starts when the student can act: the first frame where both cards are seen
    // (in 2D that is the first frame), or the prediction tap if that comes first.
    let startedAt = null;
    let prediction = null, predictionSeconds = null;

    const smoother = Core.makeSmoother();
    const hold = Core.makeHold();
    let phase = 0;
    let frames = 0, activeMs = 0;
    const lost = { sensor: 0, car: 0 };
    let wasSeen = { sensor: false, car: false };
    let lastTick = null, lastNumbers = 0, lastText = '';
    let minCm = Infinity, maxCm = -Infinity;     // distances seen while exploring; "Selesai" waits for real movement

    ui.querySelectorAll('.option').forEach((btn) => {
      btn.addEventListener('click', () => {
        prediction = btn.dataset.answer;
        if (startedAt === null) startedAt = performance.now();
        predictionSeconds = (performance.now() - startedAt) / 1000;
        $('predict').hidden = true;
        state = 'intro';
        Log.save(Log.row('prediction', snapshot()));
      });
    });

    elDone.addEventListener('click', () => {
      state = 'done';
      Log.save(Log.row('done', snapshot()));
      elDone.hidden = true;
      $('finish').hidden = false;
    });

    // Closed before Done: save what is known so far.
    Log.onLeave(() => (state === 'done' ? null : Log.row('left', snapshot())));

    // The step's log fields, as they are now. Used for every event.
    function snapshot() {
      return {
        step: 'echo',
        mode,
        lang: Txt.lang,
        prediction,
        predictionCorrect: prediction === null ? null : prediction === CORRECT,
        predictionSeconds: predictionSeconds === null ? null : round(predictionSeconds, 1),
        stepSeconds: startedAt === null ? null : round((performance.now() - startedAt) / 1000, 1),
        fps: activeMs > 0 ? round((frames * 1000) / activeMs, 1) : null,
        sensorLost: lost.sensor,
        carLost: lost.car,
        device: navigator.userAgent,
      };
    }

    function round(v, digits) {
      const k = 10 ** digits;
      return Math.round(v * k) / k;
    }

    function setText(s) {
      if (s !== lastText) { elText.textContent = s; lastText = s; }
    }

    function tick(now) {
      requestAnimationFrame(tick);
      const dt = lastTick === null ? 0 : Math.min(now - lastTick, 100);
      lastTick = now;
      if (startedAt === null && state === 'predict') {
        const r = read();
        if (r.sensorSeen && r.carSeen) startedAt = now;
      }
      if (state === 'predict' || state === 'done') { draw({ pulse: null }); return; }

      const raw = read();
      frames++; activeMs += dt;
      if (wasSeen.sensor && !raw.sensorSeen) lost.sensor++;
      if (wasSeen.car && !raw.carSeen) lost.car++;
      wasSeen = { sensor: raw.sensorSeen, car: raw.carSeen };

      const both = raw.sensorSeen && raw.carSeen;
      const held = hold.update(both, both ? smoother.push(raw.forward, raw.sideways) : null, now);
      if (held.state === 'lost') smoother.reset();

      const m = held.value ? Core.measure(held.value.forward, held.value.sideways) : null;
      const reading = m && m.inRange;

      // The two numbers, refreshed ten times a second so they stay readable.
      if (now - lastNumbers > 100) {
        lastNumbers = now;
        elMs.textContent = reading ? m.echoMs.toFixed(1) : '–';
        elCm.textContent = reading ? Math.round(m.cm) : '–';
      }

      // The pulse only runs while there is a reading.
      let pulse = null;
      if (reading) {
        phase = Core.advancePulse(phase, dt, m.cm, state === 'intro');
        if (phase >= 1) {
          phase -= 1;
          if (state === 'intro') state = 'explore';
        }
        pulse = Core.pulseAt(phase);
      }

      // "Selesai" appears only once the car has really been moved closer and further.
      if (state === 'explore' && reading) {
        minCm = Math.min(minCm, m.cm);
        maxCm = Math.max(maxCm, m.cm);
        if (elDone.hidden && maxCm - minCm >= Core.CONFIG.DONE_ECHO_SPAN_CM) elDone.hidden = false;
      }

      // One instruction at a time.
      if (held.state === 'lost') {
        setText(!raw.sensorSeen && !raw.carSeen ? t.lostBoth : !raw.sensorSeen ? t.lostSensor : t.lostCar);
      } else if (m && !m.inRange) {
        setText(t.tooFar);
      } else if (state === 'intro') {
        setText(pulse && pulse.leg === 'out' ? t.introOut : t.introBack);
      } else {
        setText(t.explore);
      }

      draw({
        pulse,
        forward: held.value ? held.value.forward : null,
        sideways: held.value ? held.value.sideways : null,
        cm: m ? m.cm : null,
      });
    }
    requestAnimationFrame(tick);
  }

  return { start };
})();
