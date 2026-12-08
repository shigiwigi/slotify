import { initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, GoogleAuthProvider } from "firebase/auth";
import { connectDatabaseEmulator, getDatabase } from "firebase/database";

const env = import.meta.env;
export const useEmulators = env.VITE_USE_FIREBASE_EMULATORS === "true";
const firebaseConfig = useEmulators
  ? {
      apiKey: "demo-slotify-local-key",
      projectId: "demo-slotify",
      databaseURL: "http://127.0.0.1:9000?ns=demo-slotify-default-rtdb",
    }
  : {
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
      databaseURL: env.VITE_FIREBASE_DATABASE_URL,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      appId: env.VITE_FIREBASE_APP_ID,
    };

export const firebaseConfigured = Object.values(firebaseConfig).every(Boolean);
const app = firebaseConfigured ? initializeApp(firebaseConfig) : null;
export const auth = app ? getAuth(app) : null;
export const rtdb = app ? getDatabase(app) : null;
export const googleProvider = new GoogleAuthProvider();

if (app && useEmulators) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099");
  connectDatabaseEmulator(rtdb, "127.0.0.1", 9000);
}
