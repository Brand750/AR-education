// parking.js — the Parking sensor step. Both pages (ar.html and 2d.html) run this same code.
// It is built like echo.js. Each page gives it the same two functions:
//   read()      -> { sensorSeen, carSeen, buzzerSeen, forward, sideways }   (shown cm, from core.js)
//                  buzzerSeen: is the Buzzer card (AR) or picture (2D) on screen? If not, a small
//                  buzzer icon is shown on the screen instead.
//   draw(view)  -> draws the pulse, the line and the buzzer for that page
// The lesson: the device senses (distance), decides (closer than the line?) and acts (beeps).

const ParkingStep = (() => {
  // Short beeps made by the browser (Web Audio), no sound file. iOS only plays sound
  // after a tap, so unlock() is called from the prediction tap.
  function makeBeeper() {
    const C = Core.CONFIG;
    let ctx = null, next = 0;

    function unlock() {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        if (!ctx) ctx = new AC();
        if (ctx.state === 'suspended') ctx.resume();
        // A silent blip inside the tap, so iOS lets later beeps play.
        const o = ctx.createOscillator(), g = ctx.createGain();
        g.gain.value = 0;
        o.connect(g); g.connect(ctx.destination);
        o.start(); o.stop(ctx.currentTime + 0.01);
      } catch (e) { ctx = null; }
    }

    function beep(t) {
      const len = C.BEEP_MS / 1000;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = C.BEEP_HZ;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.2, t + 0.005);
      g.gain.setValueAtTime(0.2, t + len - 0.015);
      g.gain.linearRampToValueAtTime(0, t + len);
      o.connect(g); g.connect(ctx.destination);
      o.start(t); o.stop(t + len + 0.01);
    }

    // Called every frame. Schedules the beeps of the next 0.1 s while `on`.
    function update(on) {
      if (!ctx) return;
      if (!on) { next = 0; return; }
      if (ctx.state !== 'running') { ctx.resume(); return; }
      const now = ctx.currentTime;
      if (next < now) next = now;
      while (next < now + 0.1) {
        beep(next);
        next += C.BEEP_PERIOD_MS / 1000;
      }
    }

    return { unlock, update };
  }

  function start({ mode, read, draw }) {
    const t = Txt.t, k = Txt.t.parking;
    const C = Core.CONFIG;
    const CORRECT = 'beep';
    document.title = k.title;

    const ui = document.createElement('div');
    ui.className = 'ui parking';
    ui.innerHTML = `
      <div class="numbers">
        <div class="num"><span class="label">${t.distance}</span><span class="value"><b id="n-cm">–</b> ${t.cm}</span></div>
        <div class="num"><span class="label">${k.threshold}</span><span class="value"><b id="n-line">–</b> ${t.cm}</span></div>
      </div>
      <div class="bottom">
        <div class="controller-row" id="controller-row" hidden>
          <div class="controller" id="controller">
            <span class="label">${k.controller}</span>
            <span class="rule">${k.rule}</span>
          </div>
          <img class="buzzer-icon" id="buzzer-icon" src="models/top/buzzer.png" alt="${t.buzzer}" hidden>
          <button class="quiet" id="reset" hidden>${k.resetButton}</button>
        </div>
        <div class="panel">
          <p id="instruction"></p>
          <button id="set" hidden>${k.setButton}</button>
          <button id="done" hidden>${t.done}</button>
        </div>
      </div>
      <div class="scrim" id="predict">
        <div class="card">
          <p class="question">${k.predictQuestion}</p>
          ${Object.entries(k.predictOptions)
            .map(([key, label]) => `<button class="option" data-answer="${key}">${label}</button>`)
            .join('')}
        </div>
      </div>
      <div class="scrim" id="finish" hidden>
        <div class="card"><p class="question">${k.finished}</p></div>
      </div>`;
    document.body.appendChild(ui);

    const $ = (id) => ui.querySelector('#' + id);
    const elCm = $('n-cm'), elLine = $('n-line'), elText = $('instruction');
    const elSet = $('set'), elReset = $('reset'), elDone = $('done');
    const elRow = $('controller-row'), elController = $('controller'), elIcon = $('buzzer-icon');

    let state = 'predict'; // predict -> set -> explore -> done (explore can go back to set)
    // The clock starts when the student can act: the first frame where both cards are seen
    // (in 2D that is the first frame), or the prediction tap if that comes first.
    let startedAt = null;
    let prediction = null, predictionSeconds = null;

    const smoother = Core.makeSmoother();
    const hold = Core.makeHold();
    const crossings = Core.makeCrossingCounter();
    const beeper = makeBeeper();
    let phase = 0;
    let frames = 0, activeMs = 0;
    const lost = { sensor: 0, car: 0 };
    let wasSeen = { sensor: false, car: false };
    let lastTick = null, lastNumbers = 0, lastText = '';
    let thresholdCm = null;          // the line, in cm from the sensor; null until it is set
    let wasBeeping = null;           // null = no reading yet
    let beepMs = 0;
    let currentCm = null;            // the reading the Set button would store

    ui.querySelectorAll('.option').forEach((btn) => {
      btn.addEventListener('click', () => {
        beeper.unlock();
        prediction = btn.dataset.answer;
        if (startedAt === null) startedAt = performance.now();
        predictionSeconds = (performance.now() - startedAt) / 1000;
        $('predict').hidden = true;
        elRow.hidden = false;
        toSet();
        Log.save(Log.row('prediction', snapshot()));
      });
    });

    function toSet() {
      state = 'set';
      thresholdCm = null;
      wasBeeping = null;
      crossings.reset();
      elSet.hidden = false;
      elReset.hidden = true;
    }

    elSet.addEventListener('click', () => {
      if (state !== 'set' || !Core.canSetThreshold(currentCm)) return;
      thresholdCm = currentCm;
      // The car is on the line when it is set, which counts as outside: the first push in is a crossing.
      wasBeeping = false;
      crossings.reset(false);
      state = 'explore';
      elSet.hidden = true;
      elReset.hidden = false;
    });

    elReset.addEventListener('click', () => { if (state === 'explore') toSet(); });

    elDone.addEventListener('click', () => {
      state = 'done';
      Log.save(Log.row('done', snapshot()));
      elDone.hidden = true;
      elReset.hidden = true;
      $('finish').hidden = false;
    });

    // Closed before Done: save what is known so far.
    Log.onLeave(() => (state === 'done' ? null : Log.row('left', snapshot())));

    // The step's log fields, as they are now. Used for every event.
    function snapshot() {
      return {
        step: 'parking',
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
        thresholdCm: thresholdCm === null ? null : round(thresholdCm, 1),   // the last line set
        crossings: crossings.inward,                                        // times the car crossed the line inward
        beepSeconds: round(beepMs / 1000, 1),                               // time the buzzer was beeping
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
      // No line, no buzzer before the prediction: it would give the answer away.
      if (state === 'predict' || state === 'done') {
        beeper.update(false);
        elIcon.hidden = true;
        draw({ pulse: null, threshold: null, beeping: false });
        return;
      }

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
      currentCm = reading ? m.cm : null;

      // Decide: closer than the line? Then act: beep.
      let beeping = false;
      if (state === 'explore') {
        beeping = Core.isBeeping(currentCm, thresholdCm, wasBeeping);
        const answer = reading ? beeping : null;     // no reading: neither in nor out
        const c = crossings.push(answer);
        wasBeeping = answer;
        if (beeping) beepMs += dt;
        if (elDone.hidden && c.inward >= C.DONE_PARKING_CROSSINGS && c.outward >= C.DONE_PARKING_CROSSINGS) {
          elDone.hidden = false;
        }
      }
      beeper.update(beeping);
      elController.classList.toggle('on', beeping);
      elIcon.hidden = raw.buzzerSeen !== false;
      elIcon.classList.toggle('shake', beeping);

      // The two numbers, refreshed ten times a second so they stay readable.
      if (now - lastNumbers > 100) {
        lastNumbers = now;
        elCm.textContent = reading ? Math.round(m.cm) : '–';
        elLine.textContent = thresholdCm === null ? '–' : Math.round(thresholdCm);
        elSet.disabled = !Core.canSetThreshold(currentCm);
      }

      // The pulse runs while there is a reading, as in the Echo step.
      let pulse = null;
      if (reading) {
        phase = Core.advancePulse(phase, dt, m.cm, false);
        if (phase >= 1) phase -= 1;
        pulse = Core.pulseAt(phase);
      }

      // One instruction at a time.
      if (held.state === 'lost') {
        setText(!raw.sensorSeen && !raw.carSeen ? t.lostBoth : !raw.sensorSeen ? t.lostSensor : t.lostCar);
      } else if (m && !m.inRange) {
        setText(t.tooFar);
      } else if (state === 'set') {
        setText(k.setLine);
      } else {
        setText(beeping ? k.exploreInside : k.exploreOutside);
      }

      draw({
        pulse,
        forward: held.value ? held.value.forward : null,
        sideways: held.value ? held.value.sideways : null,
        cm: m ? m.cm : null,
        threshold: thresholdCm,
        beeping,
      });
    }
    requestAnimationFrame(tick);
  }

  return { start, makeBeeper };   // makeBeeper is also used by repair.js
})();
