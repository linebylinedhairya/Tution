// Firebase web configuration for the TuitionOS project "tution-os".
// These web config values identify the project; Firestore Security Rules protect the data.
export const firebaseConfig = {
  apiKey: "AIzaSyCAiSglOidYYXb3_yk3C6O94Kgki455G_4",
  authDomain: "tution-os.firebaseapp.com",
  projectId: "tution-os",
  storageBucket: "tution-os.firebasestorage.app",
  messagingSenderId: "408604226012",
  appId: "1:408604226012:web:a6a265a9dcec56a0639f19"
};

export const isFirebaseConfigured = !Object.values(firebaseConfig).some(value =>
  String(value).startsWith("PASTE_") || String(value).includes("YOUR_")
);
