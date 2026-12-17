// core.js — the shared logic for both modes (cards and finger).
// It only ever sees the car's position measured from the sensor:
// how far forward and how far sideways, in shown "cm".
// It never knows whether that position came from a tracked card or a finger.

const Core = (() => {
  const CONFIG = {
    // --- set after the tracking test ---
    MARKER_CM: 6,        // printed width of the black marker square
    CARD_CM: 7.2,        // card width: marker plus the white margin on both sides
    SCALE: 1,            // shown cm per real cm on the desk
    SMOOTH_FRAMES: 8,    // readings averaged for a steady number
    HOLD_MS: 600,        // keep the last value this long after a card is lost
    CONE_EDGE_CM: 1,     // the car card must pass the cone's edge by this many cm before the reading flips

    // --- the lesson ---
    RANGE_CM: 30,        // furthest distance the sensor reads
    CONE_HALF_DEG: 15,   // the sensor hears this far to each side of straight ahead
    SOUND_CM_PER_MS: 34.3,
    SLOWDOWN: 2000,      // the pulse on screen is this many times slower than real sound
    INTRO_SLOWDOWN: 3,   // the first "there and back" pulse is slower still
    MIN_CYCLE_MS: 700,   // shortest pulse loop, so it never flickers

    // --- when "Selesai" appears ---
    DONE_ECHO_SPAN_CM: 10,     // Echo: the distance must have moved this much (largest minus smallest seen)
    DONE_BLIND_REENTRIES: 1,   // Blind spot: times the car must leave the cone and come back in

    // --- Parking sensor step ---
    THRESHOLD_EDGE_CM: 1,      // once beeping, the car must be this far back past the line before it stops
    THRESHOLD_MIN_CM: 2,       // the line cannot be set closer than this (the car must be able to cross it)
    DONE_PARKING_CROSSINGS: 2, // Parking: times the car must cross the line inward and back out
    BEEP_PERIOD_MS: 300,       // one beep every 300 ms while the car is past the line
    BEEP_MS: 120,              // each beep lasts 120 ms
    BEEP_HZ: 2000,             // beep pitch

    // --- Repairs step ---
    REPAIR_R1_LINE_CM: 0,      // R1 broken device: the line sits on the sensor's edge, so no car can get closer
    REPAIR_R2_LINE_CM: 10,     // R2 broken device: a sensible line, but the rule is reversed
    SYMPTOM_NEAR_CM: 4,        // the student sees the fault once the car has been this close...
    SYMPTOM_FAR_CM: 16,        // ...and this far (one pass through the range)
  };

  // Centre-to-centre position of the two cards -> gap between their edges.
  // Both inputs use this, so "0 cm" always means the cards touch.
  function gapFromCentres(forward, sideways, cardWidth) {
    const d = Math.hypot(forward, sideways);
    if (d <= cardWidth || d === 0) return { forward: 0, sideways: 0 };
    const k = (d - cardWidth) / d;
    return { forward: forward * k, sideways: sideways * k };
  }

  // Tracked marker units (1 unit = one marker width) -> shown cm.
  function fromTracked(forwardUnits, sidewaysUnits) {
    const gap = gapFromCentres(
      forwardUnits * CONFIG.MARKER_CM,
      sidewaysUnits * CONFIG.MARKER_CM,
      CONFIG.CARD_CM
    );
    return { forward: gap.forward * CONFIG.SCALE, sideways: gap.sideways * CONFIG.SCALE };
  }

  function echoMs(cm) {
    return (2 * cm) / CONFIG.SOUND_CM_PER_MS; // there and back
  }

  // Position in, the two numbers out.
  function measure(forward, sideways) {
    const cm = Math.hypot(forward, sideways);
    return {
      cm,
      echoMs: echoMs(cm),
      inRange: cm <= CONFIG.RANGE_CM,
      angleDeg: bearingDeg(forward, sideways),
    };
  }

  // Which way the car is from the sensor: 0 = straight ahead, 90 = directly to the side.
  function bearingDeg(forward, sideways) {
    return (Math.atan2(sideways, forward) * 180) / Math.PI;
  }

  // How far the car card is outside the cone, in cm, measured square to the cone's edge.
  // Zero or less means some part of the card is inside, so the sound can bounce off it.
  // forward, sideways: the car card's centre from the sensor card's centre, in shown cm.
  // The card counts as wide as CARD_CM to each side of its centre's line (its sideways half-width);
  // the cone starts at the sensor's centre and only points forward.
  function coneOutsideCm(forward, sideways) {
    if (forward <= 0) return Infinity;
    const h = (CONFIG.CONE_HALF_DEG * Math.PI) / 180;
    const nearSide = Math.abs(sideways) - (CONFIG.CARD_CM * CONFIG.SCALE) / 2;
    return nearSide * Math.cos(h) - forward * Math.sin(h);
  }

  // The sensor hears an echo only if the car is in range and part of its card is inside the cone.
  // cm: the distance (gap between the cards). forward, sideways: the car card's centre, as above.
  // wasInside is the last answer (true or false; null if there is none). It makes the
  // cone's edge sticky by CONE_EDGE_CM, so a car resting on the edge does not flicker.
  function hears(cm, forward, sideways, wasInside = null) {
    const margin = wasInside === null ? 0 : wasInside ? CONFIG.CONE_EDGE_CM : -CONFIG.CONE_EDGE_CM;
    const inRange = cm <= CONFIG.RANGE_CM;
    const inCone = coneOutsideCm(forward, sideways) <= margin;
    return { inRange, inCone, heard: inRange && inCone };
  }

  // Parking sensor: the controller's one rule, "closer than the line -> beep".
  // distance, threshold: in cm (null when there is no reading or no line yet).
  // wasBeeping: the last answer (true or false; null if there is none).
  // It starts the moment the car is closer than the line, and stops only once the car is
  // THRESHOLD_EDGE_CM back past it, so a car resting on the line does not chatter.
  function isBeeping(distance, threshold, wasBeeping = null) {
    if (distance === null || threshold === null || distance === undefined || threshold === undefined) return false;
    if (wasBeeping === true) return distance < threshold + CONFIG.THRESHOLD_EDGE_CM;
    return distance < threshold;
  }

  // Can the line be set at this distance? Needs a reading, and room for the car to cross it.
  function canSetThreshold(distance) {
    return distance !== null && distance !== undefined &&
      distance >= CONFIG.THRESHOLD_MIN_CM && distance <= CONFIG.RANGE_CM;
  }

  // Counts how often the car crossed the line. Feed it one beeping answer per frame
  // (null when there is no reading: a lost card is not a crossing).
  // inward: times the beeping started; outward: times it stopped.
  // reset(start): forget the last answer, or set it (false = the car starts outside the line).
  function makeCrossingCounter() {
    let last = null, inward = 0, outward = 0;
    return {
      push(beeping) {
        if (beeping !== null && last !== null && beeping !== last) {
          if (beeping) inward++; else outward++;
        }
        last = beeping;
        return { inward, outward };
      },
      reset(start = null) { last = start; },
      get inward() { return inward; },
      get outward() { return outward; },
    };
  }

  // ---- Repairs step: the controller rule as data ----
  // A rule is { when: 'near' } ("closer than the line -> beep", the working device)
  // or { when: 'far' } ("further than the line -> beep", the R2 broken device).
  const RULE_WHEN = ['near', 'far'];

  function isRule(rule) {
    return !!rule && typeof rule === 'object' && RULE_WHEN.includes(rule.when);
  }

  // The other rule: near <-> far. It is what the student's tap on the controller box does.
  function flipRule(rule) {
    return { when: rule && rule.when === 'near' ? 'far' : 'near' };
  }

  // Does the controller beep? Same as isBeeping for 'near'. For 'far' it is the mirror:
  // beeps once the car is further than the line, stops only THRESHOLD_EDGE_CM back inside it.
  // Anything that is not a rule never beeps.
  function ruleBeeps(rule, distance, threshold, wasBeeping = null) {
    if (!isRule(rule)) return false;
    if (rule.when === 'near') return isBeeping(distance, threshold, wasBeeping);
    if (distance === null || threshold === null || distance === undefined || threshold === undefined) return false;
    if (wasBeeping === true) return distance > threshold - CONFIG.THRESHOLD_EDGE_CM;
    return distance > threshold;
  }

  // The broken device each repair starts with.
  function brokenDevice(id) {
    if (id === 'R1') return { threshold: CONFIG.REPAIR_R1_LINE_CM, rule: { when: 'near' } };
    if (id === 'R2') return { threshold: CONFIG.REPAIR_R2_LINE_CM, rule: { when: 'far' } };
    return null;
  }

  // Has the student seen the fault? The car has been near the sensor and far from it.
  // minCm, maxCm: the smallest and largest distance read so far (null if none).
  function sawSymptom(minCm, maxCm) {
    return minCm !== null && maxCm !== null && minCm !== undefined && maxCm !== undefined &&
      minCm <= CONFIG.SYMPTOM_NEAR_CM && maxCm >= CONFIG.SYMPTOM_FAR_CM;
  }

  // Is the repair proven? Only what happened after the fix counts (the caller resets the
  // crossing counter at the fix), so a beep before it can never pass.
  //   R1: the student set the line again (a line that can be crossed) and then the car crossed it inward.
  //   R2: the rule is 'near' and, since the flip, the car has crossed the line inward and outward.
  // s: { lineSet, threshold, rule, inward, outward }
  function repairFixed(id, s) {
    if (!s || !isRule(s.rule) || s.rule.when !== 'near') return false;
    if (id === 'R1') return s.lineSet === true && canSetThreshold(s.threshold) && s.inward >= 1;
    if (id === 'R2') return s.inward >= 1 && s.outward >= 1;
    return false;
  }

  // The slow-motion pulse. phase runs 0..1 through one loop:
  // 0–0.45 going out, 0.45–0.9 coming back, 0.9–1 a short rest.
  const OUT_END = 0.45, BACK_END = 0.9;

  function cycleMs(cm, intro) {
    const travel = echoMs(cm) * CONFIG.SLOWDOWN * (intro ? CONFIG.INTRO_SLOWDOWN : 1);
    return Math.max(CONFIG.MIN_CYCLE_MS * (intro ? CONFIG.INTRO_SLOWDOWN : 1), travel / BACK_END);
  }

  // Returns the new phase; it can pass 1, the caller wraps it and counts the loop.
  function advancePulse(phase, dtMs, cm, intro) {
    return phase + dtMs / cycleMs(cm, intro);
  }

  // along: 0 at the sensor, 1 at the car.
  function pulseAt(phase) {
    const p = phase - Math.floor(phase);
    if (p < OUT_END) return { leg: 'out', along: p / OUT_END };
    if (p < BACK_END) return { leg: 'back', along: 1 - (p - OUT_END) / (BACK_END - OUT_END) };
    return { leg: 'rest', along: 0 };
  }

  // Average the last n positions.
  function makeSmoother(n = CONFIG.SMOOTH_FRAMES) {
    let buf = [];
    return {
      push(forward, sideways) {
        buf.push([forward, sideways]);
        if (buf.length > n) buf.shift();
        let f = 0, s = 0;
        for (const [a, b] of buf) { f += a; s += b; }
        return { forward: f / buf.length, sideways: s / buf.length };
      },
      reset() { buf = []; },
    };
  }

  // When a card is lost, hold the last value briefly, then report "lost".
  function makeHold(holdMs = CONFIG.HOLD_MS) {
    let last = null, lostAt = null;
    return {
      update(seen, value, now) {
        if (seen) { last = value; lostAt = null; return { state: 'live', value }; }
        if (last === null) return { state: 'lost', value: null };
        if (lostAt === null) lostAt = now;
        if (now - lostAt <= holdMs) return { state: 'held', value: last };
        return { state: 'lost', value: null };
      },
    };
  }

  return {
    CONFIG, gapFromCentres, fromTracked, echoMs, measure, bearingDeg, coneOutsideCm, hears,
    cycleMs, advancePulse, pulseAt, makeSmoother, makeHold,
    isBeeping, canSetThreshold, makeCrossingCounter,
    isRule, flipRule, ruleBeeps, brokenDevice, sawSymptom, repairFixed,
  };
})();
