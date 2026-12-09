// repair.js — the Repairs step. Both pages (ar.html and 2d.html) run this same code.
// It reuses the Parking sensor set-up: the same cards, line, buzzer and controller box, and the
// same read() and draw() from each page (see parking.js). The beeper is ParkingStep.makeBeeper.
//
// Two broken devices, back to back. Each goes symptom -> diagnose -> fix -> confirm:
//   R1 "the buzzer never beeps":  the line sits on the sensor's edge (a position fault).
//       Fix: set the line again (place the car, tap), then make it beep once.
//   R2 "the buzzer keeps beeping": the rule is reversed, { when: 'far' } (a logic fault).
//       Fix: tap the rule in the controller box to flip it, then car in (beep) and out (silence).
// Log: a `diagnose` row when the right cause is chosen, a `done` row when the fix check passes,
// one of each per repair; `left` if the page closes before both repairs are fixed.

const RepairStep = (() => {
  // The right answer for each repair (keys of the options in text.js).
  const CORRECT = { R1: 'line', R2: 'rule' };

  function start({ mode, read, draw }) {
    const t = Txt.t, p = Txt.t.parking, k = Txt.t.repair;
    document.title = k.title;

    const ui = document.createElement('div');
    ui.className = 'ui parking repair';
    ui.innerHTML = `
      <div class="numbers">
        <div class="num"><span class="label">${t.distance}</span><span class="value"><b id="n-cm">–</b> ${t.cm}</span></div>
        <div class="num"><span class="label">${p.threshold}</span><span class="value"><b id="n-line">–</b> ${t.cm}</span></div>
      </div>
      <div class="bottom">
        <div class="controller-row" id="controller-row" hidden>
          <div class="controller" id="controller">
            <span class="label">${p.controller}</span>
            <span class="rule" id="rule"></span>
          </div>
          <img class="buzzer-icon" id="buzzer-icon" src="models/top/buzzer.png" alt="${t.buzzer}" hidden>
        </div>
        <div class="panel">
          <p id="instruction"></p>
          <button id="find" hidden>${k.findButton}</button>
          <button id="set" hidden>${p.setButton}</button>
          <button id="next" hidden>${k.nextButton}</button>
          <button id="done" hidden>${t.done}</button>
        </div>
      </div>
      <div class="scrim" id="intro">
        <div class="card">
          <p class="note" id="intro-label"></p>
          <p class="question" id="intro-symptom"></p>
          <p class="note">${k.intro}</p>
          <button id="try">${k.startButton}</button>
        </div>
      </div>
      <div class="scrim" id="diagnose" hidden>
        <div class="card">
          <p class="note" id="diag-symptom"></p>
          <p class="question">${k.diagnoseQuestion}</p>
          <div class="options" id="options"></div>
          <p class="hint" id="hint" hidden></p>
        </div>
      </div>
      <div class="scrim" id="finish" hidden>
        <div class="card"><p class="question">${k.finished}</p></div>
      </div>`;
    document.body.appendChild(ui);

    const $ = (id) => ui.querySelector('#' + id);
    const elCm = $('n-cm'), elLine = $('n-line'), elText = $('instruction');
    const elFind = $('find'), elSet = $('set'), elNext = $('next'), elDone = $('done');
    const elRow = $('controller-row'), elController = $('controller'), elRule = $('rule'), elIcon = $('buzzer-icon');

    // The step clock starts when the student can act: the first frame where both cards are
    // seen (in 2D, the first frame), or the first "Try the device" tap if that comes first.
    let startedAt = null;
    let finished = false;              // Done was tapped

    const smoother = Core.makeSmoother();
    const hold = Core.makeHold();
    const beeper = ParkingStep.makeBeeper();
    let phase = 0;
    let frames = 0, activeMs = 0;
    const lost = { sensor: 0, car: 0 };
    let wasSeen = { sensor: false, car: false };
    let lastTick = null, lastNumbers = 0, lastText = '', lastRule = null;
    let currentCm = null;

    // One repair at a time. state: intro -> symptom -> diagnose -> fix -> check -> fixed
    // (R2's check goes back to fix if the rule is flipped back).
    let r = null;
    const ids = ['R1', 'R2'];

    function newRepair(id) {
      const device = Core.brokenDevice(id);
      return {
        id,
        state: 'intro',
        threshold: device.threshold,
        rule: device.rule,
        lineSet: false,                       // R1: has the student set the line again?
        wasBeeping: null,
        crossings: Core.makeCrossingCounter(),
        minCm: null, maxCm: null,             // the distances seen while trying the broken device
        firstChoice: null, attempts: 0,
        fixStartedAt: null, fixSeconds: null,
      };
    }

    function openRepair(id) {
      r = newRepair(id);
      const w = k[id];
      $('intro-label').textContent = w.label;
      $('intro-symptom').textContent = w.symptom;
      $('diag-symptom').textContent = w.symptom;
      $('hint').hidden = true;
      $('options').innerHTML = Object.entries(w.options)
        .map(([key, label]) => `<button class="option" data-answer="${key}">${label}</button>`)
        .join('');
      $('options').querySelectorAll('.option').forEach((btn) => btn.addEventListener('click', () => choose(btn)));
      elNext.hidden = true;
      elRow.hidden = true;
      $('intro').hidden = false;
    }

    $('try').addEventListener('click', () => {
      beeper.unlock();   // iOS only plays sound after a tap
      if (startedAt === null) startedAt = performance.now();
      $('intro').hidden = true;
      elRow.hidden = false;
      r.state = 'symptom';
    });

    elFind.addEventListener('click', () => {
      if (r.state !== 'symptom') return;
      r.state = 'diagnose';
      elFind.hidden = true;
      $('diagnose').hidden = false;
    });

    function choose(btn) {
      if (r.state !== 'diagnose') return;
      const answer = btn.dataset.answer;
      r.attempts++;
      if (r.firstChoice === null) r.firstChoice = answer;
      if (answer !== CORRECT[r.id]) {
        // One short hint, then choose again. The wrong option cannot be picked twice.
        btn.disabled = true;
        const hint = $('hint');
        hint.textContent = `${k.wrong} ${k[r.id].hint}`;
        hint.hidden = false;
        return;
      }
      $('diagnose').hidden = true;
      r.state = 'fix';
      r.fixStartedAt = performance.now();
      Log.save(Log.row('diagnose', snapshot()));
    }

    // R1 fix: set the line again where the car stands (as in the Parking sensor step).
    elSet.addEventListener('click', () => {
      if (!r || r.id !== 'R1' || r.state !== 'fix' || !Core.canSetThreshold(currentCm)) return;
      r.threshold = currentCm;
      r.lineSet = true;
      // The car is on the line when it is set, which counts as outside.
      r.wasBeeping = false;
      r.crossings.reset(false);
      r.state = 'check';
    });

    // R2 fix: tap the rule to flip it. Only once the cause is found; tapping again flips it back.
    elController.addEventListener('click', () => {
      if (!r || r.id !== 'R2' || (r.state !== 'fix' && r.state !== 'check')) return;
      r.rule = Core.flipRule(r.rule);
      r.wasBeeping = null;
      r.crossings.reset();    // only crossings after this flip count
      r.state = r.rule.when === 'near' ? 'check' : 'fix';
    });

    elNext.addEventListener('click', () => { if (r.state === 'fixed' && r.id === 'R1') openRepair('R2'); });

    elDone.addEventListener('click', () => {
      if (r.state !== 'fixed' || r.id !== 'R2') return;
      finished = true;
      elDone.hidden = true;
      $('finish').hidden = false;
    });

    // Closed before both repairs are fixed: save what is known about the current one.
    Log.onLeave(() => (finished || (r.id === 'R2' && r.state === 'fixed') ? null : Log.row('left', snapshot())));

    // The step's log fields for the current repair. Columns from the earlier steps that do
    // not apply here stay empty.
    function snapshot() {
      return {
        step: 'repair',
        mode,
        lang: Txt.lang,
        prediction: null,
        predictionCorrect: null,
        predictionSeconds: null,
        stepSeconds: startedAt === null ? null : round((performance.now() - startedAt) / 1000, 1),
        fps: activeMs > 0 ? round((frames * 1000) / activeMs, 1) : null,
        sensorLost: lost.sensor,
        carLost: lost.car,
        device: navigator.userAgent,
        thresholdCm: round(r.threshold, 1),                 // the line at the moment of the row
        repairId: r.id,
        diagnosis: r.firstChoice,                            // first choice only
        diagnosisCorrect: r.firstChoice === null ? null : r.firstChoice === CORRECT[r.id],
        diagnosisAttempts: r.attempts,                       // choices until the right one
        fixSeconds: r.fixSeconds === null ? null : round(r.fixSeconds, 1),   // right cause chosen -> fix check passed
      };
    }

    function round(v, digits) {
      const m = 10 ** digits;
      return Math.round(v * m) / m;
    }

    function setText(s) {
      if (s !== lastText) { elText.textContent = s; lastText = s; }
    }

    function show(el, on) { if (el.hidden === on) el.hidden = !on; }

    function tick(now) {
      requestAnimationFrame(tick);
      const dt = lastTick === null ? 0 : Math.min(now - lastTick, 100);
      lastTick = now;
      if (startedAt === null && r.state === 'intro') {
        const s = read();
        if (s.sensorSeen && s.carSeen) startedAt = now;
      }
      // No device while a card covers the screen, so nothing beeps behind a question.
      if (finished || r.state === 'intro' || r.state === 'diagnose') {
        beeper.update(false);
        elIcon.hidden = true;
        elController.classList.remove('on');
        draw({ pulse: null, threshold: null, beeping: false, lineOnTop: true });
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

      if (r.state === 'symptom' && reading) {
        r.minCm = r.minCm === null ? m.cm : Math.min(r.minCm, m.cm);
        r.maxCm = r.maxCm === null ? m.cm : Math.max(r.maxCm, m.cm);
      }

      // Sense, decide with the device's rule as it is now, act.
      const beeping = Core.ruleBeeps(r.rule, currentCm, r.threshold, r.wasBeeping);
      const answer = reading ? beeping : null;     // no reading: neither in nor out
      r.wasBeeping = answer;
      if (r.state === 'check') {
        const c = r.crossings.push(answer);
        const fixed = Core.repairFixed(r.id, {
          lineSet: r.lineSet, threshold: r.threshold, rule: r.rule, inward: c.inward, outward: c.outward,
        });
        if (fixed) {
          r.state = 'fixed';
          r.fixSeconds = (now - r.fixStartedAt) / 1000;
          Log.save(Log.row('done', snapshot()));
        }
      }
      beeper.update(beeping);
      elController.classList.toggle('on', beeping);
      elController.classList.toggle('tappable', r.id === 'R2' && (r.state === 'fix' || r.state === 'check'));
      if (r.rule.when !== lastRule) {
        lastRule = r.rule.when;
        elRule.textContent = r.rule.when === 'near' ? p.rule : k.ruleFar;
      }
      elIcon.hidden = raw.buzzerSeen !== false;
      elIcon.classList.toggle('shake', beeping);

      // Buttons: only the one the current instruction asks for.
      const seen = Core.sawSymptom(r.minCm, r.maxCm);
      show(elFind, r.state === 'symptom' && seen);
      show(elSet, r.id === 'R1' && r.state === 'fix');
      show(elNext, r.id === 'R1' && r.state === 'fixed');
      show(elDone, r.id === 'R2' && r.state === 'fixed');

      // The two numbers, refreshed ten times a second so they stay readable.
      if (now - lastNumbers > 100) {
        lastNumbers = now;
        elCm.textContent = reading ? Math.round(m.cm) : '–';
        elLine.textContent = Math.round(r.threshold);
        elSet.disabled = !Core.canSetThreshold(currentCm);
      }

      let pulse = null;
      if (reading) {
        phase = Core.advancePulse(phase, dt, m.cm, false);
        if (phase >= 1) phase -= 1;
        pulse = Core.pulseAt(phase);
      }

      // One instruction at a time.
      const w = k[r.id];
      if (held.state === 'lost') {
        setText(!raw.sensorSeen && !raw.carSeen ? t.lostBoth : !raw.sensorSeen ? t.lostSensor : t.lostCar);
      } else if (m && !m.inRange) {
        setText(t.tooFar);
      } else if (r.state === 'symptom') {
        setText(seen ? k.symptomSeen : k.symptomMove);
      } else if (r.state === 'fix') {
        setText(r.id === 'R1' ? p.setLine : w.tapRule);
      } else if (r.state === 'check') {
        setText(w.check);
      } else {
        setText(k.fixed);
      }

      draw({
        pulse,
        forward: held.value ? held.value.forward : null,
        sideways: held.value ? held.value.sideways : null,
        cm: m ? m.cm : null,
        threshold: r.threshold,
        beeping,
        lineOnTop: true,   // the R1 line sits on the sensor card's edge; draw it over the card
      });
    }

    openRepair(ids[0]);
    requestAnimationFrame(tick);
  }

  return { start };
})();
