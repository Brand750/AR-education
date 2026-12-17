// config.js — where log rows are uploaded (Firestore, through its REST API; no Firebase library).
// Paste the two values from the Firebase console here; docs/firebase-setup.md has the steps.
// While these are placeholders, nothing is uploaded: rows stay on the phone and wait in the queue.
//
// The apiKey of a Firebase web app is not a secret (every visitor's browser sees it).
// What protects the data are the Firestore security rules: create only, no reading.

const AppConfig = {
  firebase: {
    projectId: 'PASTE-PROJECT-ID',
    apiKey: 'PASTE-WEB-API-KEY',
    collection: 'logs',
  },
};
