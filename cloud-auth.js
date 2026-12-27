// Voter Search Pro — Supabase Auth + server-side voter records
const SUPABASE_URL = 'https://xencejubzdpuwbjnttiu.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_kkSL8ew3MCQOiZOYHk-6Iw_Hgm_CfIf';
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

function setAuthMode() {}

function updateNetBadge() {
  const el = document.getElementById('netBadge');
  if (el) el.textContent = navigator.onLine ? '● অনলাইন' : '● অফলাইন — সার্ভার সংযোগ নেই';
}
window.addEventListener('online', updateNetBadge);
window.addEventListener('offline', updateNetBadge);
updateNetBadge();

async function bootstrap() {
  // Remove old device-only demo data. The current app reads voter records only from Supabase.
  try { indexedDB.deleteDatabase('VoterSearchProDB'); } catch (_) {}
  const { data, error } = await supabaseClient.auth.getSession();
  if (error) console.error('Supabase session:', error.message);
  if (data && data.session && data.session.user) {
    try {
      await claimThisDevice();
      await activateCloudUser(data.session.user);
      startSessionMonitor();
    } catch (claimError) {
      await supabaseClient.auth.signOut({ scope: 'local' });
      showLoginError(claimError.message || 'এই ডিভাইসে লগইন অনুমোদিত নয়।');
    }
  }
  supabaseClient.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') {
      stopSessionMonitor();
      currentUser = null;
      votersData = [];
      document.getElementById('appShell').classList.add('hidden');
      document.getElementById('authModal').classList.remove('hidden');
    }
  });
}

async function loadCloudVoters() {
  const rows = [];
  const pageSize = 1000;
  const parallelPages = 6;

  // Fetch up to six pages concurrently instead of waiting for 18 sequential requests.
  for (let offset = 0; ; offset += pageSize * parallelPages) {
    const starts = Array.from(
      { length: parallelPages },
      (_, index) => offset + index * pageSize
    );
    const pages = await Promise.all(starts.map(async (start) => {
      const { data, error } = await supabaseClient.from('voters')
        .select('id,serial,voter_no,name,father,mother,occupation,dob,gender,ward,code,post,address,area_code,upazila').order('id', { ascending: true }).range(start, start + pageSize - 1);
      if (error) throw error;
      return data || [];
    }));

    for (const data of pages) {
      rows.push(...data.map((r) => ({
        id: r.id, serial: r.serial, voterNo: r.voter_no, name: r.name,
        father: r.father, mother: r.mother, occupation: r.occupation,
        dob: r.dob, gender: r.gender, ward: r.ward, code: r.code,
        post: r.post, address: r.address, areaCode: r.area_code, upazila: r.upazila
      })));
    }

    if (pages[pages.length - 1].length < pageSize) break;
  }
  return rows;
}

function toCloudVoter(v) {
  return {
    serial: String(v.serial || ''), voter_no: String(v.voterNo || ''),
    name: String(v.name || ''), father: String(v.father || ''),
    mother: String(v.mother || ''), occupation: String(v.occupation || ''),
    dob: String(v.dob || ''), gender: String(v.gender || ''),
    ward: String(v.ward || ''), code: String(v.code || ''),
    post: String(v.post || ''), address: String(v.address || ''),
    area_code: String(v.areaCode || ''), upazila: String(v.upazila || 'নড়াইল সদর')
  };
}

async function activateCloudUser(user) {
  try {
    const { data: profile, error } = await supabaseClient.from('profiles')
      .select('display_name, role, is_active').eq('user_id', user.id).single();
    if (error || !profile || !profile.is_active) {
      await supabaseClient.auth.signOut({ scope: 'local' });
      const box = document.getElementById('authError');
      box.textContent = 'আপনার অ্যাকাউন্ট সক্রিয় নয় অথবা অনুমতি পাওয়া যায়নি। অ্যাডমিনের সঙ্গে যোগাযোগ করুন।';
      box.classList.remove('hidden');
      return;
    }
    currentUser = {
      id: user.id, email: user.email, name: profile.display_name || user.email,
      role: profile.role, active: profile.is_active
    };
    usersData = [];

    // Open the app as soon as authentication/profile checks pass.
    // Voter records load immediately afterwards, without keeping the login screen open.
    votersData = [];
    showApp();
    document.getElementById('statusHeadline').textContent = '☁️ ভোটার তথ্য লোড হচ্ছে...';
    document.getElementById('statusSubline').textContent = 'লগইন সফল। সার্ভার থেকে তথ্য আনা হচ্ছে।';
    const usersButton = document.getElementById('btnOpenUsers');
    if (usersButton) usersButton.disabled = false;

    votersData = await loadCloudVoters();
    populateWardDropdown();
    updateBannerText();
    applyFilters();
    document.getElementById('statusSubline').textContent = 'সার্ভার থেকে তথ্য লোড হয়েছে।';
  } catch (err) {
    console.error(err);
    const message = 'সার্ভার থেকে তথ্য লোড করা যায়নি: ' + (err.message || 'সংযোগ সমস্যা');
    const subline = document.getElementById('statusSubline');
    if (currentUser && subline) {
      subline.textContent = message;
    } else {
      const box = document.getElementById('authError');
      box.textContent = message;
      box.classList.remove('hidden');
    }
  }
}

async function handleLogin(e) {
  e.preventDefault();
  const email = document.getElementById('authUsername').value.trim();
  const password = document.getElementById('authPassword').value;
  const box = document.getElementById('authError');
  box.classList.add('hidden');
  const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
  if (error) {
    box.textContent = 'ইমেইল বা পাসওয়ার্ড সঠিক নয়, অথবা ইমেইল নিশ্চিত করা হয়নি।';
    box.classList.remove('hidden');
    return;
  }
  try {
    await claimThisDevice();
    await activateCloudUser(data.user);
    startSessionMonitor();
  } catch (claimError) {
    await supabaseClient.auth.signOut({ scope: 'local' });
    box.textContent = claimError.message || 'এই ডিভাইসে লগইন অনুমোদিত নয়।';
    box.classList.remove('hidden');
  }
}

async function logoutUser() {
  stopSessionMonitor();
  await supabaseClient.auth.signOut({ scope: 'local' });
  currentUser = null;
  votersData = [];
  document.getElementById('appShell').classList.add('hidden');
  document.getElementById('authModal').classList.remove('hidden');
  document.getElementById('authForm').reset();
}

function updateBannerText() {
  const count = votersData.length;
  document.getElementById('statusHeadline').textContent = '☁️ সার্ভারে মোট ' + count + 'টি ভোটার রয়েছে';
  document.getElementById('statusSubline').textContent = 'সার্ভার থেকে তথ্য লোড হয়েছে।';
}


// Load large file tools only when an admin actually chooses a matching file.
const uploadScriptPromises = {};
function loadUploadScript(src, globalName) {
  if (window[globalName]) return Promise.resolve();
  if (!uploadScriptPromises[src]) {
    uploadScriptPromises[src] = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.onload = resolve;
      script.onerror = () => {
        delete uploadScriptPromises[src];
        reject(new Error('প্রয়োজনীয় ফাইল লাইব্রেরি লোড হয়নি: ' + src));
      };
      document.head.appendChild(script);
    });
  }
  return uploadScriptPromises[src];
}

async function ensureUploadLibraries(fileName) {
  const lower = String(fileName || '').toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    await loadUploadScript('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js', 'XLSX');
    return;
  }
  if (lower.endsWith('.zip')) {
    await loadUploadScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js', 'JSZip');
    await loadUploadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js', 'pdfjsLib');
    await loadUploadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js', 'Tesseract');
  } else if (lower.endsWith('.pdf')) {
    await loadUploadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js', 'pdfjsLib');
    await loadUploadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js', 'Tesseract');
  }
  if (window.pdfjsLib) {
    pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }
}

async function handleDataFileUpload(e) {
  if (!currentUser || currentUser.role !== 'admin') return;
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  if (file.size > MAX_FILE_SIZE_BYTES) {
    alert('ফাইলের সাইজ ১৫ MB-এর বেশি। ছোট ফাইল ব্যবহার করুন।');
    e.target.value = '';
    return;
  }
  const lower = file.name.toLowerCase();
  const isExcel = lower.endsWith('.xlsx') || lower.endsWith('.xls');
  try {
    setUploadProgress(true, 'প্রয়োজনীয় লাইব্রেরি প্রস্তুত হচ্ছে...', 5);
    await ensureUploadLibraries(file.name);
    setUploadProgress(true, 'ফাইল পড়া হচ্ছে: ' + file.name, 10);
    let records = [];
    if (lower.endsWith('.zip')) records = await processZipArchive(file);
    else if (lower.endsWith('.pdf')) records = await processPdfBuffer(await file.arrayBuffer(), file.name, 10, 90);
    else if (lower.endsWith('.json')) records = parseJsonContent(await file.text());
    else if (lower.endsWith('.csv')) records = parseSimpleCSV(await file.text());
    else if (isExcel) records = await parseExcelFile(file);
    else throw new Error('ZIP, PDF, JSON, CSV অথবা Excel ফাইল দিন।');
    if (!records || !records.length) throw new Error('কোনো বৈধ ভোটার রেকর্ড পাওয়া যায়নি।');
    if (isExcel && !confirm('Excel ফাইলে ' + records.length + 'টি বৈধ ভোটার পাওয়া গেছে। সার্ভারের বর্তমান সব রেকর্ড প্রতিস্থাপন করবেন?')) return;
    if (!isExcel && !confirm(records.length + 'টি রেকর্ড সার্ভারে যুক্ত করবেন?')) return;

    if (isExcel) {
      setUploadProgress(true, 'পুরোনো সার্ভার তালিকা সরানো হচ্ছে...', 1);
      const { error } = await supabaseClient.from('voters').delete().gte('id', 0);
      if (error) throw error;
    }
    for (let i = 0; i < records.length; i += 400) {
      const batch = records.slice(i, i + 400).map(toCloudVoter);
      const { error } = await supabaseClient.from('voters').insert(batch);
      if (error) throw new Error('ব্যাচ ' + (Math.floor(i / 400) + 1) + ' আপলোড ব্যর্থ: ' + error.message);
      const done = Math.min(i + batch.length, records.length);
      setUploadProgress(true, done + ' / ' + records.length + 'টি রেকর্ড সার্ভারে আপলোড হচ্ছে...', done / records.length * 100);
    }
    votersData = await loadCloudVoters();
    populateWardDropdown();
    updateBannerText();
    applyFilters();
    document.getElementById('statusSubline').textContent = records.length + 'টি রেকর্ড সার্ভারে সংরক্ষিত হয়েছে।';
    alert('সফল! ' + records.length + 'টি ভোটার সার্ভারে সংরক্ষিত হয়েছে।');
  } catch (err) {
    console.error(err);
    alert('আপলোডে সমস্যা হয়েছে: ' + err.message + '\nExcel প্রতিস্থাপনের সময় ব্যর্থ হলে সার্ভারে আংশিক ডেটা থাকতে পারে।');
  } finally {
    setUploadProgress(false);
    e.target.value = '';
  }
}

async function addNewVoterRecord(e) {
  e.preventDefault();
  if (!currentUser || currentUser.role !== 'admin') return;
  const v = {
    serial: document.getElementById('nvSerial').value.trim(),
    voterNo: document.getElementById('nvVoterNo').value.trim(),
    name: document.getElementById('nvName').value.trim(),
    gender: document.getElementById('nvGender').value,
    father: document.getElementById('nvFather').value.trim(),
    mother: document.getElementById('nvMother').value.trim(),
    occupation: document.getElementById('nvOccupation').value.trim(),
    dob: document.getElementById('nvDob').value.trim(),
    ward: document.getElementById('nvWard').value.trim(),
    code: document.getElementById('nvCode').value.trim(),
    post: document.getElementById('nvPost').value.trim(),
    address: document.getElementById('nvAddress').value.trim()
  };
  const { error } = await supabaseClient.from('voters').insert(toCloudVoter(v));
  if (error) { alert('সংরক্ষণ হয়নি: ' + error.message); return; }
  votersData = await loadCloudVoters();
  document.getElementById('newVoterForm').reset();
  populateWardDropdown(); updateBannerText(); applyFilters();
  alert('নতুন ভোটার সার্ভারে যুক্ত হয়েছে।');
}

async function deleteVoterRecord(id) {
  if (!currentUser || currentUser.role !== 'admin' || !confirm('এই ভোটারকে সার্ভার থেকে মুছবেন?')) return;
  const { error } = await supabaseClient.from('voters').delete().eq('id', id);
  if (error) { alert('মুছতে সমস্যা: ' + error.message); return; }
  votersData = await loadCloudVoters();
  populateWardDropdown(); updateBannerText(); applyFilters();
}

async function clearAllVotersData() {
  if (!currentUser || currentUser.role !== 'admin' || !confirm('সার্ভারের সব ভোটার ডেটা স্থায়ীভাবে মুছবেন?')) return;
  const { error } = await supabaseClient.from('voters').delete().gte('id', 0);
  if (error) { alert('মুছতে সমস্যা: ' + error.message); return; }
  votersData = [];
  populateWardDropdown(); updateBannerText(); applyFilters();
  alert('সার্ভারের সব ভোটার ডেটা মুছে ফেলা হয়েছে।');
}

// A browser-profile identifier is used as the device key; browsers do not expose a reliable hardware ID.
function getDeviceId() {
  const key = 'vsp_authorized_device_v1';
  try {
    let id = localStorage.getItem(key);
    if (!id) {
      id = (crypto.randomUUID ? crypto.randomUUID() : 'vsp-' + Date.now() + '-' + Math.random().toString(36).slice(2));
      localStorage.setItem(key, id);
    }
    return id;
  } catch (_) {
    let id = sessionStorage.getItem(key);
    if (!id) {
      id = 'vsp-' + Date.now() + '-' + Math.random().toString(36).slice(2);
      sessionStorage.setItem(key, id);
    }
    return id;
  }
}

function showLoginError(message) {
  const box = document.getElementById('authError');
  if (!box) return;
  box.textContent = message;
  box.classList.remove('hidden');
}

async function callAdminApi(action, extra = {}) {
  const { data, error } = await supabaseClient.functions.invoke('admin-users', {
    body: { action, deviceId: getDeviceId(), ...extra }
  });
  if (error) {
    let detail = null;
    try { detail = await error.context.json(); } catch (_) {}
    const e = new Error((detail && detail.error) || error.message || 'সার্ভার অনুরোধ ব্যর্থ হয়েছে।');
    e.status = error.context && error.context.status;
    e.code = detail && detail.code;
    throw e;
  }
  if (data && data.error) throw new Error(data.error);
  return data || {};
}

async function claimThisDevice() {
  await callAdminApi('claim_device');
}

let sessionMonitor = null;
async function checkCurrentSession() {
  if (!currentUser) return;
  try {
    await callAdminApi('validate_session');
  } catch (err) {
    if (err.status === 403 || err.status === 401) {
      stopSessionMonitor();
      await supabaseClient.auth.signOut({ scope: 'local' });
      currentUser = null;
      votersData = [];
      document.getElementById('appShell').classList.add('hidden');
      showLoginError(err.message || 'এই ডিভাইসের অনুমতি বাতিল হয়েছে।');
    } else {
      console.warn('Session check temporarily unavailable:', err.message);
    }
  }
}
function startSessionMonitor() {
  stopSessionMonitor();
  sessionMonitor = setInterval(checkCurrentSession, 30000);
}
function stopSessionMonitor() {
  if (sessionMonitor) clearInterval(sessionMonitor);
  sessionMonitor = null;
}

function escapeUserHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

async function toggleUserModal(show) {
  if (!currentUser || currentUser.role !== 'admin') return;
  const modal = document.getElementById('userModal');
  modal.classList.toggle('hidden', !show);
  if (show) await refreshUserList();
}

async function refreshUserList() {
  try {
    const result = await callAdminApi('list_users');
    usersData = result.users || [];
    renderUserList();
  } catch (err) {
    alert('ইউজার তালিকা আনা যায়নি: ' + err.message);
  }
}

async function createNewUser(e) {
  e.preventDefault();
  if (!currentUser || currentUser.role !== 'admin') return;
  const email = document.getElementById('newUName').value.trim();
  const password = document.getElementById('newUPass').value;
  const name = document.getElementById('newUFullName').value.trim();
  try {
    await callAdminApi('create_user', { email, password, displayName: name });
    document.getElementById('createUserForm').reset();
    alert('নতুন ইউজার তৈরি হয়েছে।');
    await refreshUserList();
  } catch (err) {
    alert('ইউজার তৈরি হয়নি: ' + err.message);
  }
}

async function toggleUserActive(userId) {
  if (!currentUser || currentUser.role !== 'admin') return;
  const target = usersData.find((u) => u.id === userId);
  if (!target || target.role === 'admin') return;
  const next = !target.active;
  if (!confirm((target.email || target.name) + (next ? ' অ্যাকাউন্ট চালু করবেন?' : ' অ্যাকাউন্ট ব্লক করবেন?'))) return;
  try {
    await callAdminApi('set_active', { userId, active: next });
    await refreshUserList();
  } catch (err) {
    alert('অ্যাকাউন্টের অবস্থা পরিবর্তন হয়নি: ' + err.message);
  }
}

async function releaseUserDevice(userId) {
  if (!currentUser || currentUser.role !== 'admin') return;
  const target = usersData.find((u) => u.id === userId);
  if (!target || target.role === 'admin') return;
  if (!confirm((target.email || target.name) + '–এর বর্তমান ডিভাইস অনুমতি বাতিল করে নতুন ডিভাইসে লগইনের অনুমতি দেবেন?')) return;
  try {
    await callAdminApi('release_device', { userId });
    await refreshUserList();
    alert('ডিভাইস অনুমতি রিসেট হয়েছে। এখন নতুন ডিভাইস থেকে লগইন করা যাবে।');
  } catch (err) {
    alert('ডিভাইস রিসেট হয়নি: ' + err.message);
  }
}

async function removeUserAccount(userId) {
  if (!currentUser || currentUser.role !== 'admin') return;
  const target = usersData.find((u) => u.id === userId);
  if (!target || target.role === 'admin') return;
  if (!confirm((target.email || target.name) + ' ইউজারকে স্থায়ীভাবে মুছে ফেলবেন? এই কাজ ফেরানো যাবে না।')) return;
  try {
    await callAdminApi('delete_user', { userId });
    await refreshUserList();
  } catch (err) {
    alert('ইউজার মুছে ফেলা যায়নি: ' + err.message);
  }
}

function renderUserList() {
  const box = document.getElementById('userListContainer');
  if (!box) return;
  if (!usersData.length) {
    box.innerHTML = '<div class="empty-box">কোনো ইউজার পাওয়া যায়নি।</div>';
    return;
  }
  box.innerHTML = usersData.map((u) => {
    const id = escapeUserHtml(u.id);
    const email = escapeUserHtml(u.email);
    const name = escapeUserHtml(u.name || u.email);
    const state = u.active ? 'সক্রিয়' : 'ব্লক';
    const device = u.deviceAuthorized ? 'একটি ডিভাইস অনুমোদিত' : 'ডিভাইস এখনো নির্ধারিত নয়';
    const isAdmin = u.role === 'admin';
    return `
      <div class="user-row">
        <div class="user-row-info">
          <strong>${name}</strong>
          <div>${email}</div>
          <div class="user-meta">অবস্থা: ${state} • ${device}</div>
        </div>
        <div class="user-row-actions">
          <span class="role-pill ${isAdmin ? 'admin-pill' : 'user-pill'}">${isAdmin ? 'Admin' : 'User'}</span>
          ${isAdmin ? '' : `
            <button type="button" class="act-btn" onclick="toggleUserActive('${id}')">${u.active ? 'ব্লক করুন' : 'চালু করুন'}</button>
            <button type="button" class="act-btn" onclick="releaseUserDevice('${id}')">ডিভাইস রিসেট</button>
            <button type="button" class="act-btn del" onclick="removeUserAccount('${id}')">মুছুন</button>
          `}
        </div>
      </div>`;
  }).join('');
}

bootstrap();
