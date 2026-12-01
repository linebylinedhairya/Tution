import { firebaseConfig, isFirebaseConfigured } from './firebase-config.js';

const V = '11.10.0';
const base = `https://www.gstatic.com/firebasejs/${V}`;

let app = null, auth = null, db = null;
let authApi = {}, storeApi = {};
// Firebase is downloaded ONLY when the project is configured, so the demo
// preview never depends on the network.
if (isFirebaseConfigured) {
  const [a, au, fs] = await Promise.all([
    import(`${base}/firebase-app.js`),
    import(`${base}/firebase-auth.js`),
    import(`${base}/firebase-firestore.js`)
  ]);
  app = a.initializeApp(firebaseConfig);
  auth = au.getAuth(app);
  db = fs.getFirestore(app);
  authApi = au; storeApi = fs;
}
export { app, auth, db, isFirebaseConfigured, authApi, storeApi };
