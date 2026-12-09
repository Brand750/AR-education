# Firebase setup for the log upload

The app saves every log row on the phone first. It also uploads each row to a Firestore collection called `logs`, so the data survives a lost or reset phone. Upload uses the Firestore REST API with `fetch`; there is no Firebase library in the app.

Until the two values in `config.js` are filled in, nothing is uploaded and rows wait in the queue on the phone. `log.html` shows "N saved, M uploaded".

Time needed: about 15 minutes. The free Spark plan is enough (its daily limit is 20,000 writes; a full study is a few hundred rows). Steps written on 9 Dec 2026 from the console as known then. If a button has moved, look for the same words nearby.

## 1. Create the project

1. Open <https://console.firebase.google.com> with the Google account that should own the data.
2. **Create a project** (or **Add project**). Name: for example `ar-sensor-cards`. Google Analytics: **off** (not needed).
3. Write down the **Project ID** shown under the name (for example `ar-sensor-cards-1a2b3`). It can differ from the name.

## 2. Add a web app to get the API key

1. On the project overview page, click the **Web** icon (`</>`).
2. App nickname: `AR Sensor Cards`. Do **not** tick Firebase Hosting (the app stays on GitHub Pages).
3. Click **Register app**. The page shows a `firebaseConfig` block. Copy only two values: `apiKey` and `projectId`. You can skip the "Add Firebase SDK" step; the app does not use it.

## 3. Create the Firestore database

1. Left menu: **Build → Firestore Database → Create database**.
2. Edition **Standard** if asked. Location: **asia-southeast2 (Jakarta)**, the closest to the students. This cannot be changed later.
3. Start in **production mode** (everything locked). The next step opens only what the app needs.

## 4. Paste the security rules

In **Firestore Database → Rules**, replace everything with the rules below and click **Publish**.

What they allow: a browser can **create** a document in `logs`, only with exactly the log fields (the columns in `log.js`), with a valid event, pair code and phone ID, and with the document ID equal to its `recordId`. What they forbid: any reading, updating or deleting from the web, and any other collection. You still see everything in the console, because the console uses your Google login, not these rules.

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

    match /logs/{recordId} {
      allow create: if isLogRow(request.resource.data, recordId);
      allow read, update, delete: if false;
    }

    // Everything else is closed.
    match /{document=**} {
      allow read, write: if false;
    }

    function isLogRow(d, id) {
      let cols = ['savedAt', 'step', 'mode', 'lang', 'prediction', 'predictionCorrect',
                  'predictionSeconds', 'stepSeconds', 'fps', 'sensorLost', 'carLost', 'device',
                  'coneExits', 'outsideSeconds',
                  'pairCode', 'phoneId', 'phoneModel', 'sessionId', 'event', 'recordId',
                  'thresholdCm', 'crossings', 'beepSeconds',
                  'repairId', 'diagnosis', 'diagnosisCorrect', 'diagnosisAttempts', 'fixSeconds'];
      return d.keys().hasAll(cols) && d.keys().hasOnly(cols)
        && d.recordId == id
        && d.event in ['prediction', 'done', 'left', 'diagnose']
        && d.savedAt is string && d.savedAt.size() <= 40
        && d.step is string && d.step.size() <= 20
        && d.mode in ['ar', '2d']
        && d.lang in ['id', 'en']
        && d.pairCode is string && d.pairCode.matches('(P(0[1-9]|1[0-5]))?')
        && d.phoneId in ['', 'HP1', 'HP2', 'own']
        && d.phoneModel is string && d.phoneModel.size() <= 60
        && d.sessionId is string && d.sessionId.size() <= 64
        && d.device is string && d.device.size() <= 500;
    }
  }
}
```

The other fields (prediction, numbers, counts) are not checked one by one; they can be empty (`null`) in a `left` row. If a new step adds a column later, add it to `cols` here in the same commit, or the upload of that step is refused (HTTP 403).

## 5. Paste the values into the app

Open `config.js` and replace the two placeholders:

```js
const AppConfig = {
  firebase: {
    projectId: 'ar-sensor-cards-1a2b3',   // from step 1 or 2
    apiKey: 'AIza…',                      // from step 2
    collection: 'logs',
  },
};
```

The web API key is not a secret: every visitor's browser sees it, and Firebase expects it to be public. The rules in step 4 are what protect the data. It is fine to commit `config.js`.

Optional hardening: in <https://console.cloud.google.com/apis/credentials> (same project), open the "Browser key", set **Application restrictions → Websites** to `https://brand750.github.io/*` and `http://localhost:8000/*`, and **API restrictions** to **Cloud Firestore API**. Then only your pages can use the key.

## 6. Check that it works

1. Run `python3 -m http.server 8000` in the repo folder and open `http://localhost:8000/2d.html`.
2. Answer the prediction, then open `http://localhost:8000/log.html`. It should say `1 saved, 1 uploaded` (wait a few seconds or tap **Upload now**).
3. In the console, **Firestore Database → Data → logs**: one document whose ID is the row's `recordId`.
4. Tap **Upload now** again: no errors. (A row the server already has answers 409, which the app counts as uploaded. Worth seeing once with the real project.)

If `log.html` says "refused (HTTP 403)", the rules did not accept the row: check that the rules were published and that `config.js` has the right project ID. "HTTP 404" usually means the database was not created (step 3) or the project ID is wrong. Firestore's **Rules → Rules Playground** can test a create on `/logs/test` with sample fields.

## 7. Export the data to CSV for analysis

There are two copies of every row. Use whichever is easier; they share the same columns and `recordId`, so they can be merged without duplicates.

**A. From each phone (no setup).** Open `log.html` on the phone, tap **Copy as CSV**, paste into a file. This has every row, uploaded or not. Do this at the end of each session day as a backup.

**B. From Firestore (all phones at once).** The Firebase console has no CSV button, and the security rules block reading from the web. Read with your own Google login instead, which the rules do not apply to:

1. Install the Google Cloud CLI once: `brew install --cask google-cloud-sdk`, then `gcloud auth login` with the project owner account.
2. Save this as `firestore_to_csv.py` (standard Python 3, nothing to install) and run `python3 firestore_to_csv.py YOUR-PROJECT-ID > logs.csv`.

```python
# Downloads every document in `logs` and writes CSV with the same columns as log.html.
import csv, json, subprocess, sys, urllib.parse, urllib.request

COLUMNS = ['savedAt', 'step', 'mode', 'lang', 'prediction', 'predictionCorrect',
           'predictionSeconds', 'stepSeconds', 'fps', 'sensorLost', 'carLost', 'device',
           'coneExits', 'outsideSeconds',
           'pairCode', 'phoneId', 'phoneModel', 'sessionId', 'event', 'recordId',
           'thresholdCm', 'crossings', 'beepSeconds',
           'repairId', 'diagnosis', 'diagnosisCorrect', 'diagnosisAttempts', 'fixSeconds']

project = sys.argv[1]
token = subprocess.check_output(['gcloud', 'auth', 'print-access-token'], text=True).strip()
base = f'https://firestore.googleapis.com/v1/projects/{project}/databases/(default)/documents/logs'

def value(field):
    v = next(iter(field.values()))           # {'stringValue': 'x'} -> 'x'
    if isinstance(v, bool):
        return 'true' if v else 'false'      # same spelling as the phone CSV
    return '' if v is None else v

rows, page = [], None
while True:
    url = base + '?pageSize=300' + (f'&pageToken={urllib.parse.quote(page)}' if page else '')
    req = urllib.request.Request(url, headers={'Authorization': f'Bearer {token}'})
    data = json.load(urllib.request.urlopen(req))
    for doc in data.get('documents', []):
        f = doc.get('fields', {})
        rows.append({c: value(f[c]) if c in f else '' for c in COLUMNS})
    page = data.get('nextPageToken')
    if not page:
        break

rows.sort(key=lambda r: (r['pairCode'], r['savedAt']))
w = csv.DictWriter(sys.stdout, COLUMNS)
w.writeheader()
w.writerows(rows)
print(f'{len(rows)} rows', file=sys.stderr)
```

For analysis: one pair can have several rows per step. Use `event = done` for completed steps; `prediction` rows give the prediction even if the pair never finished; `left` rows show where pairs stopped. `sessionId` groups the rows of one page load.

## What still needs checking with the real project

- That a row reaches Firestore from a phone on the tutoring centre's Wi-Fi or mobile data.
- That the `left` row sent while the page closes (fetch with `keepalive`) arrives. If it does not, it is still on the phone and goes up on the next page load.
- That a repeated upload answers 409 and not 403 with these rules.
