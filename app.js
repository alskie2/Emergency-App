// SafeLink Dashboard - app.js
// Handles: Contacts, Location, SOS (SMS + Email), Map, Settings

// ── EmailJS — hardcoded credentials, never lost on refresh ───────────
const EMAILJS_PUBLIC_KEY  = 'Ws6EKJEDDipEPsZ2x';
const EMAILJS_SERVICE_ID  = 'service_u81gcti';
const EMAILJS_TEMPLATE_ID = 'template_stqrep4';

const COLORS = ['#7c3aed', '#ec4899', '#06b6d4', '#f59e0b', '#10b981', '#3b82f6'];
let userLat = null, userLng = null;
let userAddress = 'Getting location...';
let sosHoldTimer = null;
let sosHoldRequired = 2000; // 2 seconds hold
let mapInstance = null;
let _watchId = null;

// =====================================================================
//  PAGE NAVIGATION
// =====================================================================

function syncBottomNav(el) {
  document.querySelectorAll('.bottom-nav-item').forEach(n => n.classList.remove('active'));
  if (el) el.classList.add('active');
}

function goPage(pageName, navEl) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

  const pageEl = document.getElementById('page-' + pageName);
  if (pageEl) pageEl.classList.add('active');
  if (navEl) navEl.classList.add('active');

  const titles = {
    dashboard: ['Dashboard', 'Welcome back - you are not alone.'],
    contacts:  ['Trusted Contacts', 'Manage your emergency contacts'],
    map:       ['Safety Map', 'Find nearby safe spaces and resources'],
    profile:   ['My Profile', 'Manage your account and preferences'],
    settings:  ['Settings', 'Configure your SafeLink experience']
  };

  const [title, subtitle] = titles[pageName] || ['SafeLink', ''];
  document.getElementById('page-title').textContent = title;
  document.getElementById('page-sub').textContent   = subtitle;

  if (pageName === 'map') {
    setTimeout(() => {
      if (!mapInstance) initMapPage();
      else mapInstance.invalidateSize();
    }, 200);
  } else if (pageName === 'contacts') {
    loadContactsList();
  }
}

// =====================================================================
//  LOCATION TRACKING
// =====================================================================

function initLocation() {
  if (!navigator.geolocation) {
    updateLocationDisplay('Geolocation unavailable', null, null);
    setLocStatus('error');
    return;
  }
  setLocStatus('loading');
  _requestLocation(false);
}

// Called by the Refresh button in the location card
function refreshLocation() {
  setLocStatus('loading');
  const btn = document.getElementById('loc-refresh-btn');
  if (btn) { btn.disabled = true; btn.textContent = '...'; }
  _requestLocation(true);
}

function _requestLocation(isManual) {
  // Fast pass first (allow cached, low accuracy - very quick on mobile)
  navigator.geolocation.getCurrentPosition(
    pos => _onLocationSuccess(pos, isManual),
    () => {
      // Fallback: high accuracy (takes longer)
      navigator.geolocation.getCurrentPosition(
        pos => _onLocationSuccess(pos, isManual),
        err => {
          console.error('Geolocation error:', err);
          updateLocationDisplay('Allow location access in settings', null, null);
          setLocStatus('error');
          const btn = document.getElementById('loc-refresh-btn');
          if (btn) { btn.disabled = false; btn.textContent = 'Refresh'; }
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
      );
    },
    { enableHighAccuracy: false, timeout: 5000, maximumAge: 30000 }
  );

  // Continuous background watch (set up once)
  if (!_watchId) {
    _watchId = navigator.geolocation.watchPosition(
      pos => {
        userLat = pos.coords.latitude;
        userLng = pos.coords.longitude;
        updateLocationDisplay(
          userLat.toFixed(4) + ', ' + userLng.toFixed(4),
          userLat, userLng
        );
        setLocStatus('ok');
      },
      null,
      { enableHighAccuracy: true }
    );
  }
}

function _onLocationSuccess(position, isManual) {
  userLat = position.coords.latitude;
  userLng = position.coords.longitude;
  updateLocationDisplay(
    userLat.toFixed(4) + ', ' + userLng.toFixed(4),
    userLat, userLng
  );
  setLocStatus('ok');
  reverseGeocode(userLat, userLng);
  const btn = document.getElementById('loc-refresh-btn');
  if (btn) { btn.disabled = false; btn.textContent = 'Refresh'; }
  if (isManual) showToast('OK', 'Location updated!');
}

function setLocStatus(state) {
  const statusEl = document.getElementById('loc-status');
  if (!statusEl) return;
  if (state === 'loading') {
    statusEl.textContent  = 'Getting GPS...';
    statusEl.style.color  = '#f59e0b';
  } else if (state === 'ok') {
    statusEl.textContent  = 'Location Active';
    statusEl.style.color  = 'var(--green)';
  } else {
    statusEl.textContent  = 'Location Error';
    statusEl.style.color  = 'var(--danger2)';
  }
}

function reverseGeocode(lat, lng) {
  fetch(
    'https://nominatim.openstreetmap.org/reverse?format=json&lat=' + lat + '&lon=' + lng
  )
    .then(r => r.json())
    .then(data => {
      const address =
        data.address?.city    ||
        data.address?.county  ||
        data.address?.town    ||
        data.address?.village ||
        (lat.toFixed(2) + ', ' + lng.toFixed(2));
      userAddress = address;
      updateLocationDisplay(address, lat, lng);
    })
    .catch(err => console.error('Reverse geocoding failed:', err));
}

function updateLocationDisplay(address, lat, lng) {
  const addrEl  = document.getElementById('loc-address');
  const coordEl = document.getElementById('loc-coords');
  if (addrEl)            addrEl.textContent  = address;
  if (coordEl && lat && lng)
    coordEl.textContent = lat.toFixed(4) + ', ' + lng.toFixed(4);
}

// =====================================================================
//  CONTACTS MANAGEMENT
// =====================================================================

async function loadContactsList() {
  try {
    if (!window._userId) return;
    const contacts = await DB.getContacts(window._userId);
    renderContactsList(contacts);
    renderMiniContacts(contacts);
    const countEl = document.getElementById('contact-count');
    if (countEl) countEl.textContent = contacts.length;
  } catch (err) {
    console.error('Failed to load contacts:', err);
    showToast('ERR', 'Failed to load contacts: ' + err.message);
  }
}

async function addContact() {
  const nameEl  = document.getElementById('contact-name');
  const phoneEl = document.getElementById('contact-phone');
  const emailEl = document.getElementById('contact-email');
  const relEl   = document.getElementById('contact-rel');
  const btnEl   = document.getElementById('add-contact-btn');

  if (!nameEl || !phoneEl || !relEl || !btnEl) {
    showToast('ERR', 'Form error - reload page');
    return;
  }

  const name    = nameEl.value.trim();
  const phone   = phoneEl.value.trim();
  const email   = emailEl ? emailEl.value.trim() : '';
  const rel     = relEl.value || 'Contact';
  const trustedEl = document.getElementById('contact-trusted');
  const trusted = trustedEl ? trustedEl.checked : false;

  if (!name || !phone) {
    showToast('WARN', 'Please fill in name and phone number');
    return;
  }
  if (!window._userId) {
    showToast('ERR', 'Not logged in');
    return;
  }

  btnEl.disabled    = true;
  btnEl.textContent = 'Adding...';

  const timeoutId = setTimeout(() => {
    btnEl.disabled    = false;
    btnEl.textContent = 'Add Contact';
    showToast('ERR', 'Request timed out - check internet & try again');
  }, 30000);

  try {
    await DB.addContact(window._userId, { name, phone, email, rel, trusted });
    clearTimeout(timeoutId);
    nameEl.value  = '';
    phoneEl.value = '';
    if (emailEl) emailEl.value = '';
    relEl.value   = '';
    const trustedCbx = document.getElementById('contact-trusted');
    if (trustedCbx) trustedCbx.checked = false;
    await loadContactsList();
    showToast('OK', name + ' added to your trusted contacts!');
  } catch (err) {
    clearTimeout(timeoutId);
    showToast('ERR', 'Failed: ' + (err.message || 'Unknown error'));
  } finally {
    btnEl.disabled    = false;
    btnEl.textContent = 'Add Contact';
  }
}

async function removeContact(contactId) {
  if (!confirm('Remove this contact?')) return;
  if (!window._userId) { showToast('ERR', 'Not logged in'); return; }
  try {
    await DB.removeContact(window._userId, contactId);
    await loadContactsList();
    showToast('OK', 'Contact removed');
  } catch (err) {
    showToast('ERR', 'Failed to remove contact: ' + err.message);
  }
}

// ── EDIT CONTACT ──────────────────────────────────────────────────────────────
// Fills the add-contact form with existing data and switches to update mode.
function editContact(contactId) {
  const contacts = window._cachedContacts || [];
  const c = contacts.find(x => x.id === contactId);
  if (!c) { showToast('ERR', 'Contact not found'); return; }

  // Fill form fields
  document.getElementById('contact-name').value  = c.name  || '';
  document.getElementById('contact-phone').value = c.phone || '';
  document.getElementById('contact-email').value = c.email || '';
  document.getElementById('contact-rel').value   = c.rel   || 'Friend';

  // Set trusted checkbox
  const trustedEl = document.getElementById('contact-trusted');
  if (trustedEl) trustedEl.checked = !!c.trusted;

  // Switch button to Update mode
  const btn = document.getElementById('add-contact-btn');
  if (btn) {
    btn.textContent        = 'Update Contact';
    btn.dataset.editId     = contactId;
    btn.onclick            = () => saveEditContact(contactId);
  }
  const cancelBtn = document.getElementById('cancel-edit-btn');
  if (cancelBtn) cancelBtn.style.display = 'block';

  // Scroll form into view
  document.getElementById('contact-name').scrollIntoView({ behavior: 'smooth', block: 'center' });
  document.getElementById('contact-name').focus();
  showToast('OK', 'Editing ' + c.name + ' — make changes and tap Update');
}

function cancelEdit() {
  document.getElementById('contact-name').value  = '';
  document.getElementById('contact-phone').value = '';
  document.getElementById('contact-email').value = '';
  document.getElementById('contact-rel').value   = '';
  const trustedEl = document.getElementById('contact-trusted');
  if (trustedEl) trustedEl.checked = false;
  const btn = document.getElementById('add-contact-btn');
  if (btn) {
    btn.textContent    = 'Add Contact';
    btn.dataset.editId = '';
    btn.onclick        = () => addContact();
  }
  const cancelBtn = document.getElementById('cancel-edit-btn');
  if (cancelBtn) cancelBtn.style.display = 'none';
}

async function saveEditContact(contactId) {
  const nameEl  = document.getElementById('contact-name');
  const phoneEl = document.getElementById('contact-phone');
  const emailEl = document.getElementById('contact-email');
  const relEl   = document.getElementById('contact-rel');
  const trustedEl = document.getElementById('contact-trusted');
  const btnEl   = document.getElementById('add-contact-btn');

  const name    = nameEl.value.trim();
  const phone   = phoneEl.value.trim();
  const email   = emailEl ? emailEl.value.trim() : '';
  const rel     = relEl.value || 'Friend';
  const trusted = trustedEl ? trustedEl.checked : false;

  if (!name || !phone) { showToast('WARN', 'Name and phone are required'); return; }

  btnEl.disabled    = true;
  btnEl.textContent = 'Saving…';

  try {
    await DB.updateContact(window._userId, contactId, { name, phone, email, rel, trusted });
    cancelEdit();
    await loadContactsList();
    showToast('OK', name + ' updated!');
  } catch (err) {
    showToast('ERR', 'Failed to update: ' + (err.message || 'Unknown error'));
  } finally {
    btnEl.disabled    = false;
    btnEl.textContent = 'Update Contact';
  }
}

function renderContactsList(contacts) {
  // Cache contacts for edit lookup
  window._cachedContacts = contacts;

  const container = document.getElementById('contacts-list');
  if (!container) return;

  if (contacts.length === 0) {
    container.innerHTML =
      '<div class="empty-state">' +
      '<div style="font-size:24px;margin-bottom:8px">👤</div>' +
      '<div style="font-size:14px;margin-bottom:4px">No contacts yet</div>' +
      '<div style="font-size:12px">Add your first trusted contact above</div>' +
      '</div>';
    return;
  }

  container.innerHTML = contacts.map((c, i) => {
    // Trusted badge
    const trustedBadge = c.trusted
      ? '<span style="font-size:10px;background:rgba(50,198,122,0.15);color:var(--green);border:1px solid rgba(50,198,122,0.3);border-radius:4px;padding:2px 7px;margin-left:6px;font-weight:700;letter-spacing:0.3px">TRUSTED</span>'
      : '<span style="font-size:10px;background:rgba(255,255,255,0.05);color:var(--text-3);border:1px solid var(--border);border-radius:4px;padding:2px 7px;margin-left:6px;font-weight:600">NOT ALERTED</span>';

    // Email indicator (small, below name)
    const emailRow = c.email
      ? '<div style="font-size:11px;color:var(--text-3);margin-top:1px">' + c.email + '</div>'
      : '<div style="font-size:11px;color:var(--text-3);margin-top:1px;opacity:0.5">No email</div>';

    return (
      '<div class="contact-card" style="' +
        'background:var(--surface);border:1px solid ' + (c.trusted ? 'rgba(50,198,122,0.2)' : 'var(--border)') + ';' +
        'border-radius:10px;padding:12px;display:flex;align-items:center;gap:10px;margin-bottom:8px;' +
      '">' +
        '<div style="' +
          'width:38px;height:38px;border-radius:9px;background:' + COLORS[i % COLORS.length] + ';' +
          'display:flex;align-items:center;justify-content:center;' +
          'font-family:Barlow Condensed,sans-serif;font-size:16px;font-weight:700;color:#fff;flex-shrink:0' +
        '">' + c.name[0].toUpperCase() + '</div>' +
        '<div style="flex:1;min-width:0">' +
          '<div style="display:flex;align-items:center;flex-wrap:wrap;gap:2px">' +
            '<span style="font-size:14px;font-weight:600;color:var(--text-1)">' + c.name + '</span>' +
            trustedBadge +
          '</div>' +
          '<div style="font-size:12px;color:var(--text-2);margin-top:2px">' + c.phone + '</div>' +
          emailRow +
          '<div style="font-size:11px;color:var(--text-3);margin-top:1px;font-weight:500">' + c.rel + '</div>' +
        '</div>' +
        '<div style="display:flex;gap:6px;flex-shrink:0">' +
          '<button onclick="editContact(\'' + c.id + '\')" title="Edit" style="' +
            'width:34px;height:34px;border-radius:8px;border:1px solid var(--border-mid);' +
            'background:transparent;color:var(--text-2);cursor:pointer;' +
            'display:flex;align-items:center;justify-content:center;font-size:14px' +
          '">✏️</button>' +
          '<button onclick="removeContact(\'' + c.id + '\')" title="Remove" style="' +
            'width:34px;height:34px;border-radius:8px;border:1px solid rgba(232,56,42,0.3);' +
            'background:rgba(232,56,42,0.07);color:var(--red);cursor:pointer;' +
            'display:flex;align-items:center;justify-content:center;font-size:14px' +
          '">✕</button>' +
        '</div>' +
      '</div>'
    );
  }).join('');
}

function renderMiniContacts(contacts) {
  const container = document.getElementById('mini-contacts-list');
  if (!container) return;

  // On the dashboard, only show trusted contacts
  const trusted = contacts.filter(c => c.trusted);

  if (contacts.length === 0) {
    container.innerHTML =
      '<div class="empty-state" style="font-size:12px;text-align:center;padding:14px">' +
      'No contacts yet — <span style="color:var(--blue);cursor:pointer" ' +
      'onclick="goPage(\'contacts\', document.querySelector(\'[data-page=contacts]\'))">add one</span></div>';
    return;
  }

  if (trusted.length === 0) {
    container.innerHTML =
      '<div class="empty-state" style="font-size:12px;text-align:center;padding:14px">' +
      'No trusted contacts yet — mark contacts as <strong style="color:var(--green)">Trusted</strong> to show them here and include in SOS alerts.</div>';
    return;
  }

  container.innerHTML = trusted.slice(0, 3).map((c, i) =>
    '<div style="' +
      'background:var(--surface);border:1px solid rgba(50,198,122,0.2);border-radius:10px;' +
      'padding:10px 12px;display:flex;align-items:center;gap:10px;margin-bottom:6px' +
    '">' +
      '<div style="' +
        'width:34px;height:34px;border-radius:8px;background:' + COLORS[i % COLORS.length] + ';' +
        'display:flex;align-items:center;justify-content:center;' +
        'font-family:Barlow Condensed,sans-serif;font-size:14px;font-weight:700;color:#fff;flex-shrink:0' +
      '">' + c.name[0].toUpperCase() + '</div>' +
      '<div style="flex:1;min-width:0">' +
        '<div style="font-size:13px;font-weight:600;color:var(--text-1);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + c.name + '</div>' +
        '<div style="font-size:11px;color:var(--text-3);font-weight:500">' + c.rel + '</div>' +
      '</div>' +
      '<span style="font-size:10px;font-weight:700;letter-spacing:0.4px;color:var(--green)">SOS ✓</span>' +
    '</div>'
  ).join('') +
  (trusted.length > 3 ? '<div style="font-size:11px;color:var(--text-3);text-align:center;padding:6px">+' + (trusted.length - 3) + ' more trusted contacts</div>' : '');
}

// =====================================================================
//  SOS EMERGENCY ALERT
// =====================================================================

function startSOS() {
  const sosBtn = document.getElementById('sos-btn');
  sosBtn.classList.add('pressing');
  sosHoldTimer = setTimeout(() => triggerSOS(), sosHoldRequired);
}

function cancelHold() {
  if (sosHoldTimer) { clearTimeout(sosHoldTimer); sosHoldTimer = null; }
  document.getElementById('sos-btn').classList.remove('pressing');
}

async function triggerSOS() {
  document.getElementById('sos-btn').classList.remove('pressing');
  document.getElementById('sos-overlay').classList.add('show');

  try {
    const contacts = await DB.getContacts(window._userId);
    const settings = await DB.getSettings(window._userId);

    if (contacts.length === 0) {
      showToast('WARN', 'Add emergency contacts first!');
      document.getElementById('sos-overlay').classList.remove('show');
      return;
    }

    // Only alert trusted contacts; fall back to ALL if none are marked trusted
    const trustedContacts = contacts.filter(c => c.trusted);
    const alertContacts   = trustedContacts.length > 0 ? trustedContacts : contacts;

    if (trustedContacts.length === 0) {
      showToast('WARN', 'No trusted contacts set — alerting all contacts');
    }

    const lat       = userLat || 0;
    const lng       = userLng || 0;
    const addr      = userAddress || 'Location unknown';
    const userName  = settings.userName || 'SafeLink User';
    const now       = new Date().toLocaleString('en-PH', { dateStyle:'medium', timeStyle:'short' });
    const mapsLink  = 'https://maps.google.com/?q=' + lat.toFixed(6) + ',' + lng.toFixed(6);
    const coordText = lat.toFixed(6) + ', ' + lng.toFixed(6);

    // Mark checklist
    document.getElementById('chk-msg').classList.add('done');
    document.getElementById('chk-loc').classList.add('done');
    document.getElementById('chk-loc-val').textContent = coordText;

    // ── SMS: short, no URL links (PH SMS filter safe) ─────────────────
    const sosPrefix = (settings.sosMsg || 'EMERGENCY! I need help.').replace(/[^\x20-\x7E]/g, '').trim();
    const smsText   =
      sosPrefix + ' ' + userName + ' needs help! ' +
      'Area: ' + addr + '. ' +
      'GPS: ' + coordText + '. ' +
      'Time: ' + now + '.';
    const smsBody = encodeURIComponent(smsText);

    function toLocalPH(phone) {
      const c = phone.replace(/\s+/g, '');
      if (c.startsWith('+63')) return '0' + c.slice(3);
      if (c.startsWith('63'))  return '0' + c.slice(2);
      return c;
    }

    // Open SMS app for each trusted contact (staggered)
    alertContacts.forEach((contact, i) => {
      setTimeout(() => {
        window.open('sms:' + toLocalPH(contact.phone) + '?body=' + smsBody, '_blank');
      }, i * 1500);
    });

    const statusEl = document.getElementById('act-sms-status');
    statusEl.textContent =
      'SMS opened for ' + alertContacts.length + ' contact' + (alertContacts.length !== 1 ? 's' : '') + ' - tap Send!';
    statusEl.classList.add('ok');

    // ── GMAIL via EmailJS: auto-send, no user action needed ─────────────
    const emailStatusEl = document.getElementById('act-email-status');
    const gmailToggle   = document.getElementById('gmail-toggle-chk');
    const gmailEnabled  = gmailToggle ? gmailToggle.checked : true;
    const isOnline      = navigator.onLine;

    if (!gmailEnabled) {
      if (emailStatusEl) {
        emailStatusEl.textContent = 'Gmail skipped (toggled off)';
        emailStatusEl.style.color = 'var(--muted)';
      }

    } else if (!isOnline) {
      if (emailStatusEl) {
        emailStatusEl.textContent = 'No internet — Gmail skipped';
        emailStatusEl.style.color = '#f59e0b';
      }

    } else {
      const emailContacts = alertContacts.filter(c => c.email && c.email.trim());

      if (emailContacts.length === 0) {
        if (emailStatusEl) {
          emailStatusEl.textContent = 'No email addresses saved — add in Contacts';
          emailStatusEl.style.color = '#f59e0b';
        }
      } else {
        // Force re-init EmailJS right before sending (guarantees it's ready)
        try { emailjs.init({ publicKey: EMAILJS_PUBLIC_KEY }); } catch(e) {}

        if (emailStatusEl) {
          emailStatusEl.textContent = 'Sending Gmail alerts...';
          emailStatusEl.style.color = '';
        }

        // Send one email per contact
        const emailPromises = emailContacts.map(contact =>
          emailjs.send(EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, {
            to_email:      contact.email.trim(),
            to_name:       contact.name,
            from_name:     userName,
            location_area: addr,
            gps_coords:    coordText,
            maps_link:     mapsLink,
            alert_time:    now
          })
        );

        Promise.allSettled(emailPromises).then(results => {
          const sent   = results.filter(r => r.status === 'fulfilled').length;
          const failed = results.filter(r => r.status === 'rejected').length;

          if (emailStatusEl) {
            if (failed === 0) {
              emailStatusEl.textContent = '✅ Gmail sent to ' + sent + ' contact' + (sent !== 1 ? 's' : '') + '!';
              emailStatusEl.classList.add('ok');
              emailStatusEl.style.color = '';
            } else if (sent > 0) {
              emailStatusEl.textContent = sent + ' sent, ' + failed + ' failed';
              emailStatusEl.style.color = '#f59e0b';
            } else {
              emailStatusEl.textContent = 'Gmail failed — check console for details';
              emailStatusEl.style.color = 'var(--danger2, #f87171)';
            }
          }

          results.forEach((r, i) => {
            if (r.status === 'rejected') {
              const reason = r.reason?.text || r.reason?.message || JSON.stringify(r.reason);
              console.error('❌ EmailJS error for', emailContacts[i]?.email, ':', reason);
              showToast('ERR', 'Email error: ' + reason);
            }
          });
        });
      }
    }

    showToast('SOS', 'SOS sent via SMS! Gmail sending in background...');

  } catch (err) {
    console.error('SOS trigger failed:', err);
    showToast('ERR', 'Failed to send alert');
  }
}

function closeOverlay() {
  document.getElementById('sos-overlay').classList.remove('show');
  document.getElementById('chk-msg').classList.remove('done');
  document.getElementById('chk-loc').classList.remove('done');
  document.getElementById('act-sms-status').textContent = 'Sending...';
  document.getElementById('act-sms-status').classList.remove('ok');
  const emailEl = document.getElementById('act-email-status');
  if (emailEl) {
    emailEl.textContent = 'Sending...';
    emailEl.classList.remove('ok');
    emailEl.style.color = '';
  }
  // Re-enable Gmail toggle for next SOS
  const toggle = document.getElementById('gmail-toggle-chk');
  if (toggle) toggle.checked = true;
}

// =====================================================================
//  MAP PAGE
// =====================================================================

function initMapPage() {
  if (!userLat || !userLng) {
    document.getElementById('map-container').innerHTML =
      '<div style="padding:40px;text-align:center;color:var(--muted)">Waiting for location...</div>';
    return;
  }
  const mapEl = document.getElementById('map-container');
  mapEl.innerHTML = '<div id="map-leaflet" style="width:100%;height:100%"></div>';
  mapInstance = L.map('map-leaflet').setView([userLat, userLng], 14);
  L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
    attribution: 'OpenStreetMap', maxZoom: 19
  }).addTo(mapInstance);
  L.circleMarker([userLat, userLng], {
    radius: 8, color: '#7c3aed', weight: 3, opacity: 1, fillOpacity: 0.8
  }).bindPopup('You are here').addTo(mapInstance);
  loadNearbyPlaces(userLat, userLng);
}

async function loadNearbyPlaces(lat, lng) {
  try {
    const q   = '[bbox:' + (lng-0.05) + ',' + (lat-0.05) + ',' + (lng+0.05) + ',' + (lat+0.05) + '];' +
                '(node["amenity"~"shelter|police"];way["amenity"~"shelter|police"];);out center;';
    const url = 'https://overpass-api.de/api/interpreter?data=' + encodeURIComponent(q);
    const res = await fetch(url);
    const data = await res.json();
    data.elements?.forEach(el => {
      const elat  = el.center?.lat || el.lat;
      const elng  = el.center?.lon || el.lon;
      const name  = el.tags?.name  || 'Safe Space';
      const type  = el.tags?.amenity || 'facility';
      const color = type === 'shelter' ? '#22c55e' : '#3b82f6';
      if (elat && elng && mapInstance) {
        L.circleMarker([elat, elng], { radius:6, color:color, weight:2, fillOpacity:0.7 })
          .bindPopup('<strong>' + name + '</strong><br>' + type).addTo(mapInstance);
      }
    });
  } catch (err) {
    console.error('Failed to load nearby places:', err);
  }
}

// =====================================================================
//  SETTINGS
// =====================================================================

async function loadSettings() {
  try {
    const settings = await DB.getSettings(window._userId);
    if (settings.userName)         document.getElementById('user-name-setting').value = settings.userName;
    if (settings.sosMsg)           document.getElementById('sos-message').value        = settings.sosMsg;
    if (settings.ownerPhone)       document.getElementById('owner-phone').value        = settings.ownerPhone;
    if (settings.semaphoreKey)     document.getElementById('semaphore-key').value      = settings.semaphoreKey;
    if (settings.emailjsPubkey)    document.getElementById('emailjs-pubkey').value     = settings.emailjsPubkey;
    if (settings.emailjsService)   document.getElementById('emailjs-service').value    = settings.emailjsService;
    if (settings.emailjsTemplate)  document.getElementById('emailjs-template').value   = settings.emailjsTemplate;
    // Init EmailJS if already configured
    // EmailJS is initialized once in window.load — no re-init needed here
  } catch (err) {
    console.error('Failed to load settings:', err);
  }
}

async function saveSettings() {
  const btnEl = document.getElementById('save-settings-btn') ||
                document.querySelector('[onclick="saveSettings()"]');
  if (btnEl) { btnEl.disabled = true; btnEl.textContent = 'Saving...'; }
  try {
    const emailjsPubkey   = document.getElementById('emailjs-pubkey')?.value.trim()    || '';
    const emailjsService  = document.getElementById('emailjs-service')?.value.trim()   || '';
    const emailjsTemplate = document.getElementById('emailjs-template')?.value.trim()  || '';

    // Re-init EmailJS if public key was updated
    // EmailJS already initialized at page load

    const settings = {
      userName:        document.getElementById('user-name-setting')?.value || '',
      sosMsg:          document.getElementById('sos-message')?.value       || '',
      ownerPhone:      document.getElementById('owner-phone')?.value       || '',
      semaphoreKey:    document.getElementById('semaphore-key')?.value     || '',
      emailjsPubkey,
      emailjsService,
      emailjsTemplate
    };
    await DB.saveSettings(window._userId, settings);
    showToast('OK', 'Settings saved!');
  } catch (err) {
    console.error('Save settings failed:', err);
    showToast('ERR', 'Failed to save settings');
  } finally {
    if (btnEl) { btnEl.disabled = false; btnEl.textContent = 'Save Settings'; }
  }
}

// =====================================================================
//  LOGOUT
// =====================================================================

async function handleLogout() {
  if (!confirm('Are you sure you want to logout?')) return;
  try {
    await DB.logout();
    window.location.href = 'index.html';
  } catch (err) {
    console.error('Logout failed:', err);
    showToast('ERR', 'Logout failed');
  }
}

// =====================================================================
//  TOAST NOTIFICATIONS
// =====================================================================

function showToast(icon, message) {
  const toastEl = document.getElementById('toast');
  if (!toastEl) return;
  document.getElementById('toast-icon').textContent = icon;
  document.getElementById('toast-msg').textContent  = message;
  toastEl.classList.add('show');
  setTimeout(() => toastEl.classList.remove('show'), 3500);
}

// =====================================================================
//  INITIALIZATION
// =====================================================================

window.addEventListener('load', async () => {
  // ── Init EmailJS immediately — hardcoded, never depends on DB ────────
  try {
    emailjs.init({ publicKey: EMAILJS_PUBLIC_KEY });
    console.log('✅ EmailJS ready');
  } catch(e) {
    console.error('❌ EmailJS init failed:', e);
  }

  await new Promise(resolve => setTimeout(resolve, 500));
  if (window._userId) {
    try {
      initLocation();
      await loadContactsList();
      await loadSettings();
      goPage('dashboard', document.querySelector('.nav-item:nth-child(1)'));
    } catch (err) {
      console.error('App initialization failed:', err);
      showToast('ERR', 'Failed to load app data');
    }
  }
});