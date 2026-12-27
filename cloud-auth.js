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
  if (data && data.session && data.session.user) await activateCloudUser(data.session.user);
  supabaseClient.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') {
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
      await supabaseClient.auth.signOut();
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
    document.getElementById('btnOpenUsers').classList.add('hidden');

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
  await activateCloudUser(data.user);
}

async function logoutUser() {
  await supabaseClient.auth.signOut();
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

// User accounts are created in Supabase Dashboard, never in browser-local storage.
function toggleUserModal() { alert('নতুন ইউজার Supabase Dashboard → Authentication → Users থেকে তৈরি করতে হবে।'); }
function createNewUser() { alert('নতুন ইউজার Supabase Dashboard → Authentication → Users থেকে তৈরি করতে হবে।'); }

bootstrap();
