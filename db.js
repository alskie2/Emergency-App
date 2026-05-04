/**
 * ============================================================
 *  SafeLink DB — Firebase Realtime Database + Auth
 * ============================================================
 *  Uses Firebase Realtime Database (not Firestore)
 *  Depends on: firebase-config.js (loaded before this file)
 *
 *  Realtime Database structure:
 *    users/{uid}/profile     → { email, name, settings }
 *    users/{uid}/contacts    → { contactId: { name, phone, rel, createdAt } }
 * ============================================================
 */

const DB = (() => {

  let _auth = null;
  let _db   = null;

  // ── INIT ──────────────────────────────────────────────────
  function init() {
    try {
      console.log('🔄 Initializing Firebase...');
      console.log('Config:', FIREBASE_CONFIG);
      
      // Check if already initialized
      if (firebase.apps.length > 0) {
        console.log('ℹ️ Firebase already initialized');
        _auth = firebase.auth();
        _db = firebase.database();
        return true;
      }
      
      firebase.initializeApp(FIREBASE_CONFIG);
      _auth = firebase.auth();
      _db = firebase.database();
      
      // Enable offline persistence for better reliability
      try {
        _db.ref('.info/connected').on('value', (snapshot) => {
          if (snapshot.val() === true) {
            console.log('✅ Connected to Firebase Database');
          } else {
            console.warn('⚠️ Disconnected from Firebase Database');
          }
        });
      } catch (e) {
        console.warn('Could not enable persistence:', e);
      }
      
      // Test connection
      console.log('✅ Firebase initialized');
      console.log('Database URL:', _db.ref().toString());
      
      return true;
    } catch (e) {
      console.error('❌ Firebase init failed:', e);
      console.error('Error details:', {
        message: e.message,
        code: e.code,
        name: e.name
      });
      return false;
    }
  }

  // ── AUTH ──────────────────────────────────────────────────

  async function register(email, password, name) {
    try {
      const cred = await _auth.createUserWithEmailAndPassword(email.trim(), password);
      const uid = cred.user.uid;
      
      // Create user profile in Realtime Database
      await _db.ref(`users/${uid}/profile`).set({
        email: email.trim().toLowerCase(),
        name:  name.trim(),
        createdAt: firebase.database.ServerValue.TIMESTAMP,
        settings: {
          twilioSid:       '',
          twilioToken:     '',
          twilioFrom:      '',
          userName:        name.trim(),
          sosMsg:          '🚨 EMERGENCY! I need help. My location:',
          ownerPhone:      '',
          semaphoreKey:    '',
          emailjsPubkey:   '',
          emailjsService:  '',
          emailjsTemplate: ''
        }
      });
      
      console.log('✅ User registered:', uid);
      return { ok: true, user: cred.user };
    } catch (e) {
      console.error('❌ Register failed:', e);
      return { ok: false, error: _friendlyError(e.code) };
    }
  }

  async function login(email, password) {
    try {
      const cred = await _auth.signInWithEmailAndPassword(email.trim(), password);
      console.log('✅ User logged in:', cred.user.uid);
      return { ok: true, user: cred.user };
    } catch (e) {
      console.error('❌ Login failed:', e);
      return { ok: false, error: _friendlyError(e.code) };
    }
  }

  async function logout() {
    await _auth.signOut();
    console.log('✅ User logged out');
  }

  function getAuthUser() {
    return new Promise(resolve => {
      const unsub = _auth.onAuthStateChanged(user => { 
        unsub(); 
        console.log('Auth user check:', user ? user.uid : 'none');
        resolve(user); 
      });
    });
  }

  async function requireAuth() {
    const user = await getAuthUser();
    if (!user) { 
      console.warn('⚠️ Not authenticated - redirecting to login');
      window.location.href = 'index.html'; 
      return null; 
    }
    return user;
  }

  // ── PROFILE ───────────────────────────────────────────────

  async function getUserProfile(uid) {
    try {
      const snap = await _db.ref(`users/${uid}/profile`).once('value');
      console.log('Profile loaded:', uid);
      return snap.val();
    } catch (e) {
      console.error('Failed to get profile:', e);
      return null;
    }
  }

  // ── CONTACTS ──────────────────────────────────────────────

  async function getContacts(uid) {
    try {
      console.log('📋 Getting contacts for:', uid);
      const snap = await _db.ref(`users/${uid}/contacts`).once('value');
      const data = snap.val();
      
      if (!data) {
        console.log('No contacts found');
        return [];
      }
      
      // Convert Firebase object to array
      const contacts = Object.keys(data).map(id => ({
        id: id,
        ...data[id]
      }));
      
      console.log('✅ Contacts loaded:', contacts.length, contacts);
      return contacts;
    } catch (e) {
      console.error('❌ Failed to get contacts:', e);
      return [];
    }
  }

  async function addContact(uid, contact) {
    try {
      const contactId = Date.now().toString(); // Use timestamp as ID
      
      const newContact = {
        ...contact,
        createdAt: firebase.database.ServerValue.TIMESTAMP
      };
      
      console.log('➕ DB: Adding contact:', contactId, newContact);
      
      if (!_db) {
        throw new Error('Database not initialized');
      }
      
      // Save to database
      const ref = _db.ref(`users/${uid}/contacts/${contactId}`);
      console.log('📍 DB: Setting ref:', `users/${uid}/contacts/${contactId}`);
      
      await ref.set(newContact);
      
      console.log('✅ DB: Contact added successfully');
      return { id: contactId, ...contact };
    } catch (e) {
      console.error('❌ DB: Failed to add contact:', e);
      console.error('Error details:', {
        message: e.message,
        code: e.code,
        name: e.name
      });
      throw e;
    }
  }

  async function updateContact(uid, contactId, contact) {
    try {
      console.log('✏️ DB: Updating contact:', contactId, contact);
      if (!_db) throw new Error('Database not initialized');
      await _db.ref(`users/${uid}/contacts/${contactId}`).update(contact);
      console.log('✅ DB: Contact updated');
    } catch (e) {
      console.error('❌ DB: Failed to update contact:', e);
      throw e;
    }
  }

  async function removeContact(uid, contactId) {
    try {
      console.log('🗑️ Removing contact:', contactId);
      await _db.ref(`users/${uid}/contacts/${contactId}`).remove();
      console.log('✅ Contact removed');
    } catch (e) {
      console.error('❌ Failed to remove contact:', e);
      throw e;
    }
  }

  // ── SETTINGS ──────────────────────────────────────────────

  async function getSettings(uid) {
    try {
      const profile = await getUserProfile(uid);
      const defaultSettings = {
        twilioSid:       '',
        twilioToken:     '',
        twilioFrom:      '',
        userName:        '',
        sosMsg:          '🚨 EMERGENCY! I need help. My location:',
        ownerPhone:      '',
        semaphoreKey:    '',
        emailjsPubkey:   '',
        emailjsService:  '',
        emailjsTemplate: ''
      };
      
      return {
        ...defaultSettings,
        ...(profile?.settings || {})
      };
    } catch (e) {
      console.error('Failed to get settings:', e);
      return {
        twilioSid:       '',
        twilioToken:     '',
        twilioFrom:      '',
        userName:        '',
        sosMsg:          '🚨 EMERGENCY! I need help. My location:',
        ownerPhone:      '',
        semaphoreKey:    '',
        emailjsPubkey:   '',
        emailjsService:  '',
        emailjsTemplate: ''
      };
    }
  }

  async function saveSettings(uid, settings) {
    try {
      console.log('💾 Saving settings:', settings);
      await _db.ref(`users/${uid}/profile/settings`).update(settings);
      console.log('✅ Settings saved');
    } catch (e) {
      console.error('❌ Failed to save settings:', e);
      throw e;
    }
  }

  // ── ERROR HELPER ──────────────────────────────────────────

  function _friendlyError(code) {
    const errors = {
      'auth/email-already-in-use':   'An account with this email already exists.',
      'auth/invalid-email':          'Invalid email address.',
      'auth/weak-password':          'Password must be at least 6 characters.',
      'auth/user-not-found':         'No account found with this email.',
      'auth/wrong-password':         'Incorrect password.',
      'auth/too-many-requests':      'Too many attempts. Try again later.',
      'auth/network-request-failed': 'Network error — check your connection.',
    };
    
    return errors[code] || 'Something went wrong. Please try again.';
  }

  return {
    init,
    register, login, logout, getAuthUser, requireAuth,
    getUserProfile,
    getContacts, addContact, updateContact, removeContact,
    getSettings, saveSettings
  };

})();