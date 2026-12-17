# AR-education

AR Sensor Cards: students move printed cards under a phone camera to see how an ultrasonic sensor measures distance. This repository holds the prototype, a static page served by GitHub Pages.

Built so far: the tracking test page, the Echo step, the Blind spot step, the Parking sensor step and the Repairs step. Each step runs in two modes (real cards, or a finger on a flat screen).

## Pages

| Page | What it is |
|---|---|
| `index.html` | Researcher menu |
| `setup.html` | Researcher only: pair code (P01–P15), phone ID (HP1, HP2, own phone) and phone model, saved on the phone |
| `ar.html` | A step with cards (AR.js barcode markers, A-Frame) |
| `2d.html` | The same step with a finger, on a top view of the desk |
| `cards.html` | Printable card sheet, 6 cm and 8 cm markers |
| `tracking.html` | Tracking test: seen or lost, frame rate, lost count, distance; records the test table |
| `log.html` | Shows the log saved on the phone: N saved, M uploaded, Upload now, Copy as CSV |
| `test.html` | Checks for `core.js`, the log columns and the upload queue |

Both step pages open the Echo step. Add `?step=blind` for the Blind spot step, `?step=parking` for the Parking sensor step, or `?step=repair` for the Repairs step.

Set the pair code on `setup.html` before handing over the phone, or add it to the address: `2d.html?p=P01&ph=HP1`. The step pages show the pair code very small in the bottom corner. Without one, the steps still run and the log has an empty pair code.

Add `?lang=en` to a step page or the card sheet for English (`?step=blind&lang=en` for both). The default is Bahasa Indonesia.

## How it is built

One core, two inputs. `core.js` only sees the car's position measured from the sensor (forward and sideways). `ar.html` gets that position from two tracked cards; `2d.html` gets it from a dragged picture. `echo.js` runs the step itself (question, numbers, wording, log) and is the same file for both pages. `blind.js`, `parking.js` and `repair.js` do the same for the Blind spot, Parking sensor and Repairs steps.

| File | Job |
|---|---|
| `core.js` | Position in; distance, echo time and pulse timing out. Constants to set after the tracking test are at the top. |
| `echo.js` | The Echo step, shared by both modes |
| `blind.js` | The Blind spot step, shared by both modes: the sensor only hears inside a cone (15° each side); the car is heard while any part of its card is in the cone, so a car beside it gives no reading |
| `parking.js` | The Parking sensor step, shared by both modes: sense (distance), decide (closer than the line?), act (the buzzer beeps). The student places the car and taps to set the line (`thresholdCm`); the controller's one rule is `Core.isBeeping`, which stops only 1 cm back past the line so it does not chatter. Beeps are made with Web Audio (no sound file), started by the prediction tap. The Buzzer card (marker 4) is optional in AR; without it a small buzzer icon shakes on screen. Done appears after the car has crossed the line in and out twice |
| `repair.js` | The Repairs step, shared by both modes. It uses the Parking sensor set-up (cards, line, buzzer, controller box, beeper). Two broken devices back to back, each symptom → diagnose → fix → confirm. R1 "the buzzer never beeps": the line sits on the sensor's edge (0 cm), so no car can get closer (position). Fix: set the line again, then make it beep once. R2 "the buzzer keeps beeping": the controller rule is reversed, `{ when: 'far' }` (logic). Fix: tap the rule in the controller box to flip it to `near`, then car in (beep) and out (silence). The student must first move the car near (4 cm) and far (16 cm) before 'Cari penyebab' appears; a wrong cause gives one hint and another try. Only what happens after the fix counts (`Core.repairFixed`). Done appears after both repairs |
| `text.js` | Every word the student sees |
| `camera.js` | If the camera cannot be opened (denied or missing), one sentence and a button to the 2D page, same `?step=` and `?lang=`. Used by `ar.html` and `tracking.html` |
| `session.js` | Pair code, phone ID and phone model, from `setup.html` or the address |
| `log.js` | Saves log rows on the phone: one when the prediction is answered, one at Done, and one if the page closes before Done (`event` = `prediction`, `done`, `left`). Columns: the original 14, then `pairCode`, `phoneId`, `phoneModel`, `sessionId`, `event`, `recordId`, then `thresholdCm`, `crossings`, `beepSeconds` (Parking sensor step only), then `repairId`, `diagnosis` (first choice), `diagnosisCorrect` (first choice), `diagnosisAttempts`, `fixSeconds` (Repairs step only). The Repairs step has no prediction: it saves a `diagnose` row when the right cause is chosen and a `done` row when each fix check passes, one of each per repair. The phone is the main store; rows are also uploaded to Firestore through its REST API (no library), with a queue that retries after each save, when the phone is back online and on page load |
| `config.js` | Firestore project ID and web API key for the upload (placeholders until set; see `docs/firebase-setup.md`) |
| `app.css` | Student screen styles |
| `vendor/` | Fixed copies of A-Frame 1.6.0, AR.js 3.4.8 and its camera file, so nothing loads from another site |
| `markers/` | Barcode markers 1 (Sensor), 2 (Car), 4 (Buzzer) from the 3×3 Hamming set; every pair differs in four cells |

There is no build step.

## Run it

On a phone, open the GitHub Pages address in Chrome or Safari (a link opened inside a chat app may not get the camera).

On a laptop, from this folder:

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000`. The 2D page and the checks work on a laptop; the AR pages need a camera.

## Log upload

Rows stay on the phone and are also uploaded to Firestore once `config.js` has the project values. `docs/firebase-setup.md` has the steps to create the project, the security rules (create only, no reading from the web) and how to export the data to CSV.

## Tracking test

Print `cards.html` at 100% on matte paper and check the 10 cm line with a ruler. Open `tracking.html`, pick the marker size, type the condition, and press Record. Each 20-second recording adds a row; Copy table gives CSV.

Proposed pass line: each card seen in at least 90% of frames, at least 15 frames per second on the cheapest phone, and a reading that moves less than 1 cm while the cards are still. If it fails, use the 8 cm cards before anything else.

Test phones: Samsung Galaxy A55 (personal), and a Xiaomi Redmi Note as the cheapest target. Infinix or Motorola phones are possible extras.
