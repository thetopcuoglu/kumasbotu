const admin = require('firebase-admin');
const path = require('path');

let db = null;

function initFirebase() {
  if (admin.apps.length > 0) return admin.apps[0];

  const serviceAccountPath = path.resolve(process.env.FIREBASE_SERVICE_ACCOUNT_PATH);

  admin.initializeApp({
    credential: admin.credential.cert(serviceAccountPath),
    databaseURL: process.env.FIREBASE_DATABASE_URL,
  });

  db = admin.firestore();
  console.log('✅ Firebase bağlantısı kuruldu.');
  return admin.app();
}

function getDb() {
  if (!db) throw new Error('Firebase henüz başlatılmadı. initFirebase() çağrılmalı.');
  return db;
}

module.exports = { initFirebase, getDb };
