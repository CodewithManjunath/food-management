import * as admin from "firebase-admin";
import { createRequire } from "module";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const serviceAccountPath = path.join(__dirname, "serviceAccountKey.json");

// Firebase Admin v13+ ESM export handling
const initializeApp = admin.initializeApp;
const cert = admin.cert;

let firebaseApp;

if (fs.existsSync(serviceAccountPath)) {
  try {
    const serviceAccount = require(serviceAccountPath);
    firebaseApp = initializeApp({
      credential: cert(serviceAccount)
    });
    console.log("Firebase Admin initialized with service account.");
  } catch (e) {
    console.error("Firebase Admin initialization error:", e.message);
  }
} else {
  console.warn("Firebase serviceAccountKey.json not found. Firebase features will be disabled.");
  try {
    firebaseApp = initializeApp();
    console.log("Firebase Admin initialized with default settings.");
  } catch (e) {
    console.warn("Firebase Admin initialized with limited access.");
  }
}

export default admin.default || admin;
