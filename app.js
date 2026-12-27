const DB_NAME = 'VoterSearchProDB';
const DB_VERSION = 1;
const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024; // সর্বোচ্চ ১৫ MB

let db;
let votersData = [];
let usersData = [];
let currentUser = null;
let authMode = 'admin';
let selectedGender = '';

if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(console.error);
  });
}

function updateNetBadge() {
  const el = document.getElementById('netBadge');
  if (!el) return;
  el.textContent = navigator.onLine ? '● অনলাইন (অফলাইন সেভ)' : '● সম্পূর্ণ অফলাইন';
}
window.addEventListener('online', updateNetBadge);
window.addEventListener('offline', updateNetBadge);
updateNetBadge();

function openDatabase() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const database = e.target.result;
      if (!database.objectStoreNames.contains('voters')) {
        database.createObjectStore('voters', { keyPath: 'id', autoIncrement: true });
      }
      if (!database.objectStoreNames.contains('users')) {
        database.createObjectStore('users', { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains('meta')) {
        database.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    req.onsuccess = (e) => resolve(e.target.result);
    req.onerror = (e) => reject(e.target.error);
  });
}

function getAllFromStore(storeName) {
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => resolve([]);
  });
}

function putInStore(storeName, value) {
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve(true);
  });
}

function addInStore(storeName, value) {
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).add(value);
    tx.oncomplete = () => resolve(true);
  });
}

function addManyInStore(storeName, items) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    items.forEach((item) => store.add(item));
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error('ডেটা সংরক্ষণ ব্যর্থ'));
    tx.onabort = () => reject(tx.error || new Error('ডেটা সংরক্ষণ বাতিল হয়েছে'));
  });
}

// সম্পূর্ণ নতুন তালিকা এক ট্রানজ্যাকশনে বসায়; ব্যর্থ হলে পুরোনো তালিকা অক্ষত থাকে।
function replaceAllVoters(items) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('voters', 'readwrite');
    const store = tx.objectStore('voters');
    store.clear();
    items.forEach((item) => store.add(item));
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error('নতুন ডেটা সংরক্ষণ ব্যর্থ'));
    tx.onabort = () => reject(tx.error || new Error('আমদানি বাতিল হয়েছে; আগের ডেটা অপরিবর্তিত আছে'));
  });
}

function deleteFromStore(storeName, key) {
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve(true);
  });
}

function clearStore(storeName) {
  return new Promise((resolve) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).clear();
    tx.oncomplete = () => resolve(true);
  });
}

async function bootstrap() {
  db = await openDatabase();
  const existingUsers = await getAllFromStore('users');
  if (existingUsers.length === 0) {
    for (const u of DEFAULT_USERS) {
      await putInStore('users', u);
    }
  }

  const existingVoters = await getAllFromStore('voters');
  if (existingVoters.length === 0) {
    await addManyInStore('voters', SEED_VOTERS);
  }

  usersData = await getAllFromStore('users');
  votersData = await getAllFromStore('voters');

  const savedSession = sessionStorage.getItem('vsp_session');
  if (savedSession) {
    const parsed = JSON.parse(savedSession);
    const freshUser = usersData.find((u) => u.id === parsed.id);
    if (freshUser && freshUser.active) {
      currentUser = freshUser;
      showApp();
      return;
    }
  }
}

function setAuthMode(mode) {
  authMode = mode;
  document.getElementById('tabLoginAdmin').classList.toggle('active', mode === 'admin');
  document.getElementById('tabLoginUser').classList.toggle('active', mode === 'user');
  document.getElementById('authIdLabel').textContent =
    mode === 'admin' ? 'অ্যাডমিন ইউজারনেম / আইডি' : 'ইউজার আইডি';
  document.getElementById('authError').classList.add('hidden');
}


function togglePasswordVisibility() {
  const input = document.getElementById('authPassword');
  const button = document.getElementById('togglePassword');
  if (!input || !button) return;
  const showing = input.type === 'password';
  input.type = showing ? 'text' : 'password';
  button.textContent = showing ? 'লুকান' : 'দেখুন';
  button.setAttribute('aria-label', showing ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখুন');
  button.setAttribute('aria-pressed', String(showing));
}

async function handleLogin(e) {
  e.preventDefault();
  usersData = await getAllFromStore('users');
  const username = document.getElementById('authUsername').value.trim();
  const password = document.getElementById('authPassword').value.trim();
  const errBox = document.getElementById('authError');

  const found = usersData.find(
    (u) => u.id.toLowerCase() === username.toLowerCase() && u.pass === password
  );

  if (!found) {
    errBox.textContent = 'ভুল ইউজার আইডি বা পাসওয়ার্ড দিয়েছেন।';
    errBox.classList.remove('hidden');
    return;
  }

  if (!found.active) {
    errBox.textContent = 'আপনার অ্যাকাউন্টটি অ্যাডমিন কর্তৃক নিষ্ক্রিয়/বাদ দেওয়া হয়েছে।';
    errBox.classList.remove('hidden');
    return;
  }

  if (authMode === 'admin' && found.role !== 'admin') {
    errBox.textContent = 'এই অ্যাকাউন্টটি অ্যাডমিন নয়। "ইউজার লগইন" ট্যাব ব্যবহার করুন।';
    errBox.classList.remove('hidden');
    return;
  }

  currentUser = found;
  sessionStorage.setItem('vsp_session', JSON.stringify(found));
  errBox.classList.add('hidden');
  showApp();
}

function logoutUser() {
  currentUser = null;
  sessionStorage.removeItem('vsp_session');
  document.getElementById('appShell').classList.add('hidden');
  document.getElementById('authModal').classList.remove('hidden');
  document.getElementById('authForm').reset();
}

function showApp() {
  document.getElementById('authModal').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');

  const isAdmin = currentUser.role === 'admin';
  const rolePill = document.getElementById('rolePill');
  rolePill.textContent = isAdmin ? 'অ্যাডমিন' : 'ইউজার (শুধু সার্চ)';
  rolePill.className = `role-pill ${isAdmin ? 'admin-pill' : 'user-pill'}`;

  document.getElementById('adminDataControls').classList.toggle('hidden', !isAdmin);
  document.getElementById('btnOpenUsers').classList.toggle('hidden', !isAdmin);
  document.querySelector('.btn-json')?.classList.toggle('hidden', !isAdmin);
  if (!isAdmin) {
    document.getElementById('adminAddVoterSection').classList.add('hidden');
  }

  populateWardDropdown();
  updateBannerText();
  applyFilters();
}

function updateBannerText() {
  const count = votersData.length;
  document.getElementById('statusHeadline').textContent =
    `✅ শেষ — ${count}টি ভোটার যোগ হয়েছে`;
}

function setUploadProgress(visible, text = '', pct = 0) {
  const card = document.getElementById('uploadProgressCard');
  const btn = document.getElementById('btnChooseFile');
  card.classList.toggle('hidden', !visible);
  if (btn) btn.disabled = visible;
  if (visible) {
    document.getElementById('uploadProgressText').textContent = text;
    document.getElementById('uploadProgressPct').textContent = `${Math.round(pct)}%`;
    document.getElementById('uploadProgressBar').value = Math.round(pct);
  }
}

async function handleDataFileUpload(e) {
  if (!currentUser || currentUser.role !== 'admin') return;
  const file = e.target.files[0];
  if (!file) return;

  if (file.size > MAX_FILE_SIZE_BYTES) {
    const sizeMB = (file.size / (1024 * 1024)).toFixed(2);
    alert(`ফাইলের সাইজ ${sizeMB} MB — সর্বোচ্চ ১৫ MB পর্যন্ত ফাইল আপলোড করা যাবে!`);
    e.target.value = '';
    return;
  }

  const lowerName = file.name.toLowerCase();

  try {
    setUploadProgress(true, `ফাইল পড়া হচ্ছে: ${file.name}...`, 10);
    let extractedRecords = [];

    if (lowerName.endsWith('.zip')) {
      extractedRecords = await processZipArchive(file);
    } else if (lowerName.endsWith('.pdf')) {
      const buffer = await file.arrayBuffer();
      extractedRecords = await processPdfBuffer(buffer, file.name, 15, 95);
    } else if (lowerName.endsWith('.json')) {
      const text = await file.text();
      extractedRecords = parseJsonContent(text);
    } else if (lowerName.endsWith('.csv')) {
      const text = await file.text();
      extractedRecords = parseSimpleCSV(text);
    } else if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
      extractedRecords = await parseExcelFile(file);
    } else {
      alert('শুধুমাত্র ZIP, PDF, JSON, CSV অথবা Excel (.xlsx/.xls) ফাইল আপলোড করা যাবে।');
      return;
    }

    if (!extractedRecords || extractedRecords.length === 0) {
      alert('ফাইলটি থেকে কোনো ভোটার তথ্য পাওয়া যায়নি। ফাইল ফরম্যাট বা লেখা যাচাই করুন।');
      return;
    }

    const isExcelImport = lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls');
    if (isExcelImport && !confirm(`Excel ফাইলে ${extractedRecords.length}টি বৈধ ভোটার পাওয়া গেছে।\n\nএতে বর্তমান ${votersData.length}টি ভোটার রেকর্ড প্রতিস্থাপন করে নতুন তালিকা বসানো হবে।\n\nশুধু এই ডিভাইসের ডেটাবেস পরিবর্তিত হবে; GitHub-এ ভোটার ডেটা আপলোড হবে না।\n\nচালিয়ে যাবেন?`)) return;

    setUploadProgress(true, `${extractedRecords.length}টি ভোটার অফলাইন ডেটাবেসে সেভ হচ্ছে...`, 97);
    if (isExcelImport) await replaceAllVoters(extractedRecords);
    else await addManyInStore('voters', extractedRecords);
    votersData = await getAllFromStore('voters');
    populateWardDropdown();
    updateBannerText();
    applyFilters();

    document.getElementById('statusSubline').textContent =
      isExcelImport
        ? `নতুন Excel তালিকা: ${extractedRecords.length}টি ভোটার প্রতিস্থাপন করে সংরক্ষিত হয়েছে।`
        : `সর্বশেষ আপলোড: "${file.name}" থেকে ${extractedRecords.length}টি ভোটার অফলাইনে সেভ হয়েছে।`;
    alert(isExcelImport
      ? `সফল! ${extractedRecords.length}টি ভোটার নতুন তালিকা হিসেবে সংরক্ষিত হয়েছে।`
      : `সফল! "${file.name}" থেকে ${extractedRecords.length}টি ভোটার তথ্য যুক্ত হয়েছে।`);
  } catch (err) {
    console.error(err);
    alert('ফাইল প্রসেস করতে সমস্যা হয়েছে: ' + err.message);
  } finally {
    setUploadProgress(false);
    e.target.value = '';
  }
}

async function processZipArchive(zipFile) {
  if (!window.JSZip) throw new Error('JSZip লাইব্রেরি লোড হয়নি।');
  const zip = await JSZip.loadAsync(zipFile);
  const entryNames = Object.keys(zip.files).filter((name) => {
    const entry = zip.files[name];
    if (entry.dir || name.startsWith('__MACOSX/')) return false;
    const low = name.toLowerCase();
    return low.endsWith('.pdf') || low.endsWith('.json') || low.endsWith('.csv');
  });

  if (entryNames.length === 0) {
    throw new Error('ZIP ফাইলের ভেতরে কোনো PDF, JSON বা CSV ফাইল পাওয়া যায়নি।');
  }

  let combined = [];
  for (let i = 0; i < entryNames.length; i++) {
    const name = entryNames[i];
    const low = name.toLowerCase();
    const startPct = 10 + (i / entryNames.length) * 80;
    const endPct = 10 + ((i + 1) / entryNames.length) * 80;
    setUploadProgress(true, `ZIP ফাইল (${i + 1}/${entryNames.length}): ${name}`, startPct);

    if (low.endsWith('.pdf')) {
      const buf = await zip.files[name].async('arraybuffer');
      const recs = await processPdfBuffer(buf, name, startPct, endPct);
      combined = combined.concat(recs);
    } else if (low.endsWith('.json')) {
      const txt = await zip.files[name].async('string');
      combined = combined.concat(parseJsonContent(txt));
    } else if (low.endsWith('.csv')) {
      const txt = await zip.files[name].async('string');
      combined = combined.concat(parseSimpleCSV(txt));
    }
  }
  return combined;
}

function isGarbledBanglaText(text) {
  if (!text || text.length < 40) return true;
  const garbledMatches = text.match(/[\uFFFDïîìí]|(?:^|\s)[িেৈোৌ]/g) || [];
  return garbledMatches.length > 3;
}

async function processPdfBuffer(arrayBuffer, fileName, startPct = 15, endPct = 90) {
  if (!window.pdfjsLib) throw new Error('PDF.js লাইব্রেরি লোড হয়নি।');
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  let fullText = '';
  let ocrWorker = null;

  for (let p = 1; p <= pdf.numPages; p++) {
    const pct = startPct + ((p - 1) / pdf.numPages) * (endPct - startPct);
    setUploadProgress(true, `${fileName} — পৃষ্ঠা ${p}/${pdf.numPages} পড়া হচ্ছে...`, pct);

    const page = await pdf.getPage(p);
    const textContent = await page.getTextContent();
    const embedded = textContent.items.map((it) => it.str).join(' ').trim();

    if (!isGarbledBanglaText(embedded)) {
      fullText += '\n' + embedded + '\n';
    } else if (window.Tesseract) {
      setUploadProgress(true, `${fileName} — পৃষ্ঠা ${p}/${pdf.numPages} বাংলা OCR চলছে...`, pct);
      const viewport = page.getViewport({ scale: 2.0 });
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvasContext: ctx, viewport }).promise;

      if (!ocrWorker) {
        ocrWorker = await Tesseract.createWorker('ben+eng');
      }
      const { data: { text } } = await ocrWorker.recognize(canvas);
      fullText += '\n' + text + '\n';
    } else {
      fullText += '\n' + embedded + '\n';
    }
  }

  if (ocrWorker) {
    await ocrWorker.terminate();
  }

  return parseVoterTextToRecords(fullText, fileName);
}

function cleanBanglaOcrText(str = '') {
  return str
    .replace(/\uFFFD/g, '')
    .replace(/জর্হ\s*তিরখ/g, 'জন্ম তারিখ')
    .replace(/বিশ্বস/g, 'বিশ্বাস')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseVoterTextToRecords(rawText, sourceName = '') {
  const normalizedText = cleanBanglaOcrText(rawText)
    .replace(/(ক্রমিক\s*(?:নং|নম্বর)?\s*[:ঃ-]?|Serial\s*[:ঃ-]?)/gi, '\n$1')
    .replace(/(ভোটার\s*(?:নং|নম্বর|আইডি)?\s*[:ঃ-]?|Voter\s*(?:No|ID)|NID\s*[:ঃ-]?)/gi, '\n$1')
    .replace(/((?:পিতা|পিতার\s*নাম|স্বামী|স্বামীর\s*নাম|Father|Husband)\s*[:ঃ-]?)/gi, '\nপিতা: ')
    .replace(/((?:মাতা|মাতার\s*নাম|Mother)\s*[:ঃ-]?)/gi, '\nমাতা: ')
    .replace(/((?:পেশা|Occupation)\s*[:ঃ-]?)/gi, '\nপেশা: ')
    .replace(/((?:জন্ম\s*তারিখ|জন্ম\s*তাং|DOB)\s*[:ঃ-]?)/gi, '\nজন্ম তারিখ: ')
    .replace(/((?:ওয়ার্ড|ওয়ার্ড\s*নং|ওয়ার্ড\s*নম্বর|Ward)\s*[:ঃ-]?)/gi, '\nওয়ার্ড: ')
    .replace(/((?:ঠিকানা|Address)\s*[:ঃ-]?)/gi, '\nঠিকানা: ');

  const headerWardMatch =
    normalizedText.match(/(?:ওয়ার্ড|ওয়ার্ড\s*নং|ওয়ার্ড\s*নম্বর|Ward)\s*[:ঃ-]?\s*([০-৯0-9]+)/i) ||
    sourceName.match(/(?:ward|ওয়ার্ড)[\s_-]*([০-৯0-9]+)/i);
  const defaultWard = headerWardMatch ? headerWardMatch[1].trim() : '';

  const blocks = normalizedText.split(/(?=\n?\s*(?:নাম|Name)\s*[:ঃ-]|(?:\n|^)\s*(?:ক্রমিক|Serial)\s*[:ঃ-]?)/gi);
  const records = [];

  blocks.forEach((block, idx) => {
    const cleanBlock = block.trim();
    if (!cleanBlock) return;

    const nameMatch = cleanBlock.match(
      /(?:নাম|Name)\s*[:ঃ-]?\s*([^\n]+?)(?=\s*(?:\n|ভোটার|পিতা|মাতা|পেশা|জন্ম\s*তারিখ|ওয়ার্ড|ঠিকানা|$))/i
    );
    const voterNoMatch = cleanBlock.match(
      /(?:ভোটার\s*(?:নং|নম্বর|আইডি)?|Voter\s*(?:No|ID)|NID)\s*[:ঃ-]?\s*([০-৯0-9]+)/i
    );
    const fatherMatch = cleanBlock.match(
      /পিতা\s*[:ঃ-]\s*([^\n]+?)(?=\s*(?:\n|মাতা|পেশা|জন্ম\s*তারিখ|ওয়ার্ড|ঠিকানা|$))/i
    );
    const motherMatch = cleanBlock.match(
      /মাতা\s*[:ঃ-]\s*([^\n]+?)(?=\s*(?:\n|পেশা|জন্ম\s*তারিখ|ওয়ার্ড|ঠিকানা|$))/i
    );
    const occupationMatch = cleanBlock.match(
      /পেশা\s*[:ঃ-]\s*([^\n]+?)(?=\s*(?:\n|জন্ম\s*তারিখ|ওয়ার্ড|ঠিকানা|$))/i
    );
    const dobMatch = cleanBlock.match(
      /জন্ম\s*তারিখ\s*[:ঃ-]\s*([০-৯0-9\/\-\.]+)/i
    );
    const serialMatch = cleanBlock.match(
      /(?:ক্রমিক|Serial)\s*[:ঃ-]?\s*([০-৯0-9]+)/i
    );
    const wardMatch = cleanBlock.match(
      /ওয়ার্ড\s*[:ঃ-]\s*([০-৯0-9]+)/i
    );
    const addressMatch = cleanBlock.match(
      /ঠিকানা\s*[:ঃ-]\s*([^\n]+?)(?=\s*(?:\n|ওয়ার্ড|$))/i
    );
    const gender = /মহিলা|Female/i.test(cleanBlock) ? 'মহিলা' : 'পুরুষ';

    if (nameMatch || voterNoMatch) {
      records.push({
        serial: serialMatch ? serialMatch[1].trim() : String(idx + 1).padStart(3, '0'),
        gender,
        voterNo: voterNoMatch ? voterNoMatch[1].trim() : '-',
        name: nameMatch ? cleanBanglaOcrText(nameMatch[1]) : 'অজানা নাম',
        father: fatherMatch ? cleanBanglaOcrText(fatherMatch[1]) : '-',
        mother: motherMatch ? cleanBanglaOcrText(motherMatch[1]) : '-',
        occupation: occupationMatch ? cleanBanglaOcrText(occupationMatch[1]) : '-',
        dob: dobMatch ? dobMatch[1].trim() : '-',
        ward: wardMatch ? wardMatch[1].trim() : defaultWard,
        code: '-',
        post: '-',
        address: addressMatch ? cleanBanglaOcrText(addressMatch[1]) : '-'
      });
    }
  });

  return records;
}


function normalizeExcelGender(value) {
  const v = String(value ?? '').trim().toLowerCase();
  if (v.includes('মহিলা') || v.includes('নারী') || v === 'female' || v === 'f') return 'মহিলা';
  if (v.includes('পুরুষ') || v === 'male' || v === 'm') return 'পুরুষ';
  return '';
}

async function parseExcelFile(file) {
  if (!window.XLSX) throw new Error('Excel লাইব্রেরি লোড হয়নি। ইন্টারনেট সংযোগ দিয়ে পেজ রিফ্রেশ করুন।');
  const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) throw new Error('Excel ফাইলে কোনো Worksheet পাওয়া যায়নি।');

  const sourceRows = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
  if (!sourceRows.length) throw new Error('Excel শিটে কোনো তথ্যের সারি নেই।');

  // হেডার normalize করার পর সব alias-ও underscore ছাড়া রাখা হয়েছে।
  const aliases = {
    serialno: 'serial', serial: 'serial', serialnumber: 'serial',
    voterno: 'voterNo', voterid: 'voterNo',
    name: 'name',
    fathername: 'father', father: 'father',
    mothername: 'mother', mother: 'mother',
    occupation: 'occupation', profession: 'occupation',
    birthdate: 'dob', dob: 'dob', dateofbirth: 'dob',
    gender: 'gender',
    wardno: 'ward', ward: 'ward',
    postcode: 'code', areacode: 'areaCode', postoffice: 'post',
    address: 'address', upazila: 'upazila'
  };

  const records = [];
  let skipped = 0;
  sourceRows.forEach((source, index) => {
    const mapped = {};
    Object.entries(source).forEach(([key, value]) => {
      // হেডারের স্পেস, আন্ডারস্কোর বা হাইফেন বাদ দিয়ে নির্ভরযোগ্যভাবে কলাম শনাক্ত করুন।
      const normalizedKey = String(key).trim().toLowerCase().replace(/[^a-z0-9]/g, '');
      const target = aliases[normalizedKey];
      if (target) mapped[target] = String(value ?? '').trim();
    });

    const name = mapped.name || '';
    const ward = mapped.ward || '';
    const gender = normalizeExcelGender(mapped.gender);
    if (!name || !/^[০-৯0-9]+$/.test(ward) || !gender) {
      skipped++;
      return;
    }

    records.push({
      // Excel-এর মূল serial_no হুবহু রাখুন; অনুপস্থিত হলে নতুন ক্রমিক বানাবেন না।
      serial: mapped.serial || '',
      voterNo: mapped.voterNo || '-',
      name,
      father: mapped.father || '-',
      mother: mapped.mother || '-',
      occupation: mapped.occupation || '-',
      dob: mapped.dob || '-',
      gender,
      ward,
      code: mapped.code || '-',
      post: mapped.post || '-',
      address: mapped.address || '-',
      areaCode: mapped.areaCode || '-',
      upazila: mapped.upazila || 'নড়াইল সদর'
    });
  });

  if (!records.length) throw new Error('Excel থেকে কোনো বৈধ ভোটার পাওয়া যায়নি। নাম, ওয়ার্ড ও লিঙ্গের কলাম যাচাই করুন।');
  if (skipped) {
    const proceed = confirm(`${records.length}টি বৈধ রেকর্ড পাওয়া গেছে; ${skipped}টি খালি নাম/অবৈধ ওয়ার্ড/লিঙ্গের সারি বাদ যাবে।\n\nবৈধ রেকর্ডগুলো আমদানি করবেন?`);
    if (!proceed) return [];
  }
  return records;
}

function parseJsonContent(text) {
  const parsed = JSON.parse(text);
  const arr = Array.isArray(parsed) ? parsed : parsed.voters || [];
  return arr.map((item, i) => ({
    serial: item.serial || item.serialNo || String(i + 1).padStart(3, '0'),
    gender: item.gender || 'পুরুষ',
    voterNo: item.voterNo || item.voterId || item.nid || '-',
    name: item.name || '-',
    father: item.father || item.fatherName || item.father_name || '-',
    mother: item.mother || item.motherName || item.mother_name || '-',
    occupation: item.occupation || '-',
    dob: item.dob || item.dateOfBirth || item.date_of_birth || '-',
    ward: String(item.ward || item.ward_no || ''),
    code: item.code || '-',
    post: item.post || '-',
    address: item.address || item.area || '-'
  }));
}

function parseSimpleCSV(csvText) {
  // RFC-4180 style CSV reader: quoted commas and line breaks are preserved.
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (quoted) {
      if (ch === '"' && csvText[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field.trim()); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && csvText[i + 1] === '\n') i++;
      row.push(field.trim()); field = '';
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((v) => v !== '')) rows.push(row);
  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.replace(/^\uFEFF/, '').trim().toLowerCase());
  const get = (obj, ...keys) => {
    for (const key of keys) if (obj[key] !== undefined && String(obj[key]).trim() !== '') return String(obj[key]).trim();
    return '';
  };
  return rows.slice(1).map((cols, i) => {
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = cols[idx] || ''; });
    return {
      serial: get(obj, 'serial', 'serial_no', 'serialno') || String(i + 1).padStart(3, '0'),
      gender: get(obj, 'gender') || 'পুরুষ',
      voterNo: get(obj, 'voter_no', 'voterno', 'voterid', 'nid') || '-',
      name: get(obj, 'name'),
      father: get(obj, 'father', 'father_name') || '-',
      mother: get(obj, 'mother', 'mother_name') || '-',
      occupation: get(obj, 'profession', 'occupation') || '-',
      dob: get(obj, 'dob', 'date_of_birth') || '-',
      ward: get(obj, 'ward', 'ward_no') || '',
      code: get(obj, 'postcode', 'code') || '-',
      post: get(obj, 'post_office', 'post') || '-',
      address: get(obj, 'address') || '-',
      areaCode: get(obj, 'area_code', 'areacode') || '-',
      upazila: get(obj, 'upazila') || 'নড়াইল সদর'
    };
  }).filter((v) => v.name);
}

function populateWardDropdown() {
  const select = document.getElementById('qWard');
  const currentVal = select.value;
  const wards = [...new Set(votersData.map((v) => String(v.ward || '').trim()).filter(Boolean))];
  const toNumber = (value) => Number(String(value).replace(/[০-৯]/g, d => '০১২৩৪৫৬৭৮৯'.indexOf(d)));
  wards.sort((a, b) => toNumber(a) - toNumber(b));

  select.innerHTML =
    '<option value="">সকল ওয়ার্ড</option>' +
    wards.map((w) => `<option value="${w}">ওয়ার্ড ${w}</option>`).join('');

  if (currentVal) select.value = currentVal;
}

function setGenderFilter(gender) {
  selectedGender = gender;
  document.getElementById('gAll').className = 'gender-btn' + (gender === '' ? ' active-all' : '');
  document.getElementById('gMale').className = 'gender-btn' + (gender === 'পুরুষ' ? ' active-male' : '');
  document.getElementById('gFemale').className = 'gender-btn' + (gender === 'মহিলা' ? ' active-female' : '');
  applyFilters();
}

function resetFilters() {
  ['qAll', 'qName', 'qFather', 'qMother', 'qVoterNo', 'qSerial', 'qDob', 'qOccupation', 'qAddress'].forEach(
    (id) => {
      document.getElementById(id).value = '';
    }
  );
  document.getElementById('qWard').value = '';
  document.getElementById('sortBy').value = 'serial';
  document.getElementById('familyMode').checked = false;
  setGenderFilter('');
}

function normalizeSearchText(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[০-৯]/g, (digit) => '০১২৩৪৫৬৭৮৯'.indexOf(digit))
    .toLocaleLowerCase('bn')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeDateSearch(value) {
  return normalizeSearchText(value).replace(/[^a-z0-9]/g, '');
}

function applyFilters() {
  const qAll = normalizeSearchText(document.getElementById('qAll').value);
  const qName = normalizeSearchText(document.getElementById('qName').value);
  const qFather = normalizeSearchText(document.getElementById('qFather').value);
  const qMother = normalizeSearchText(document.getElementById('qMother').value);
  const qVoterNo = normalizeSearchText(document.getElementById('qVoterNo').value);
  const qSerial = normalizeSearchText(document.getElementById('qSerial').value);
  const qDob = normalizeDateSearch(document.getElementById('qDob').value);
  const qOccupation = normalizeSearchText(document.getElementById('qOccupation').value);
  const qWard = document.getElementById('qWard').value.trim();
  const qAddress = normalizeSearchText(document.getElementById('qAddress').value);
  const sortBy = document.getElementById('sortBy').value;
  const familyMode = document.getElementById('familyMode').checked;

  let matched = votersData.filter((v) => {
    if (selectedGender && v.gender !== selectedGender) return false;
    if (qWard && String(v.ward || '').trim() !== qWard) return false;
    if (qName && !normalizeSearchText(v.name).includes(qName)) return false;
    if (qFather && !normalizeSearchText(v.father).includes(qFather)) return false;
    if (qMother && !normalizeSearchText(v.mother).includes(qMother)) return false;
    if (qVoterNo && !normalizeSearchText(v.voterNo).includes(qVoterNo)) return false;
    if (qSerial && !normalizeSearchText(v.serial).includes(qSerial)) return false;
    if (qDob && !normalizeDateSearch(v.dob).includes(qDob)) return false;
    if (qOccupation && !normalizeSearchText(v.occupation).includes(qOccupation)) return false;
    if (qAddress && !normalizeSearchText(v.address).includes(qAddress)) return false;

    if (qAll) {
      const hay = [
        v.serial, v.gender, v.voterNo, v.name, v.father,
        v.mother, v.occupation, v.dob, v.ward, v.code, v.post, v.address,
        v.areaCode, v.upazila
      ]
        .join(' ')
        .toLowerCase();
      if (!normalizeSearchText(hay).includes(qAll)) return false;
    }
    return true;
  });

  if (familyMode && matched.length > 0) {
    const familyKeys = new Set(
      matched.map((m) => `${(m.father || '').trim()}|${(m.address || '').trim()}`)
    );
    matched = votersData.filter((v) =>
      familyKeys.has(`${(v.father || '').trim()}|${(v.address || '').trim()}`)
    );
  }

  matched.sort((a, b) => {
    if (sortBy === 'name') return (a.name || '').localeCompare(b.name || '', 'bn');
    if (sortBy === 'voterNo') return (a.voterNo || '').localeCompare(b.voterNo || '', 'bn');
    // বাংলা/ইংরেজি অঙ্ককে সংখ্যায় রূপান্তর করে মূল ক্রমিক অনুযায়ী সাজান।
    const toSerialNumber = (value) => {
      const digits = String(value || '').replace(/[০-৯]/g, (d) => '০১২৩৪৫৬৭৮৯'.indexOf(d));
      const number = Number(digits);
      return digits.trim() && Number.isFinite(number) ? number : Number.MAX_SAFE_INTEGER;
    };
    return toSerialNumber(a.serial) - toSerialNumber(b.serial);
  });

  renderStatsAndCards(matched);
}

function renderStatsAndCards(matched) {
  const total = votersData.length;
  const maleCount = matched.filter((v) => v.gender === 'পুরুষ').length;
  const femaleCount = matched.filter((v) => v.gender === 'মহিলা').length;

  document.getElementById('statTotal').textContent = total;
  document.getElementById('statResult').textContent = matched.length;
  document.getElementById('statMale').textContent = maleCount;
  document.getElementById('statFemale').textContent = femaleCount;

  const limit = 50;
  const shown = matched.slice(0, limit);
  document.getElementById('resultSummaryLine').textContent =
    `প্রথম ${shown.length} জন দেখানো হচ্ছে • মোট ${matched.length} জন মিলেছে — আরও নির্দিষ্ট করে খুঁজুন`;

  const grid = document.getElementById('cardsGrid');
  if (shown.length === 0) {
    grid.innerHTML = '<div class="empty-box">কোনো ভোটার তথ্য পাওয়া যায়নি।</div>';
    return;
  }

  const isAdmin = currentUser && currentUser.role === 'admin';

  grid.innerHTML = shown
    .map((v) => {
      const isFemale = v.gender === 'মহিলা';
      const tagClass = isFemale ? 'card-tag-female' : 'card-tag-male';
      const tagText = `#${v.serial || '-'} • ${v.gender || 'পুরুষ'}`;
      return `
        <article class="voter-card">
          <div>
            <div class="card-top">
              <span class="${tagClass}">${tagText}</span>
              <span class="card-serial-right">${v.serial || '-'}</span>
            </div>
            <div class="card-id-line">ID: ${v.voterNo || '-'}</div>
            <h3 class="card-name">${v.name || '-'}</h3>

            <div class="card-parents-grid">
              <div>
                <span class="info-lbl">👨 পিতা</span>
                <span class="info-val">${v.father || '-'}</span>
              </div>
              <div>
                <span class="info-lbl">👩 মাতা</span>
                <span class="info-val">${v.mother || '-'}</span>
              </div>
              <div>
                <span class="info-lbl">💼 পেশা</span>
                <span class="info-val">${v.occupation || '-'}</span>
              </div>
              <div>
                <span class="info-lbl">📅 জন্ম তারিখ</span>
                <span class="info-val">${v.dob || '-'}</span>
              </div>
            </div>

            <div class="card-sub-boxes">
              <div>
                <span class="info-lbl">📍 ওয়ার্ড</span>
                <span class="info-val">${v.ward || '-'}</span>
              </div>
              <div>
                <span class="info-lbl">🔢 কোড</span>
                <span class="info-val">${v.code || '-'}</span>
              </div>
              <div>
                <span class="info-lbl">📮 ডাকঘর</span>
                <span class="info-val">${v.post || '-'}</span>
              </div>
            </div>

            <div class="card-address">
              🏠 ঠিকানা: <strong>${v.address || '-'}</strong>
            </div>
          </div>

          <div class="card-actions">
            ${isAdmin ? `
              <button type="button" class="act-btn" onclick="copyVoterCard(${v.id})">📋 সব কপি</button>
              <button type="button" class="act-btn" onclick="shareVoterCard(${v.id})">📤 শেয়ার</button>
              <button type="button" class="act-btn" onclick="downloadSingleJSON(${v.id})">⬇ ডাউনলোড</button>
              <button type="button" class="act-btn del" onclick="deleteVoterRecord(${v.id})">🗑 মুছুন</button>
            ` : ''}
            <button type="button" class="act-btn" onclick="viewFamily(${v.id})">👨‍👩‍👧 পরিবার</button>
          </div>        </article>
      `;
    })
    .join('');
}

function formatVoterText(v) {
  return [
    `নাম: ${v.name || '-'}`,
    `ভোটার নং: ${v.voterNo || '-'}`,
    `ক্রমিক: ${v.serial || '-'} (${v.gender || '-'})`,
    `পিতা: ${v.father || '-'}`,
    `মাতা: ${v.mother || '-'}`,
    `পেশা: ${v.occupation || '-'}`,
    `জন্ম তারিখ: ${v.dob || '-'}`,
    `ওয়ার্ড: ${v.ward || '-'} | কোড: ${v.code || '-'} | ডাকঘর: ${v.post || '-'}`,
    `ঠিকানা: ${v.address || '-'}`
  ].join('\n');
}

function copyVoterCard(id) {
  const v = votersData.find((item) => item.id === id);
  if (!v) return;
  navigator.clipboard?.writeText(formatVoterText(v));
  alert('ভোটারের তথ্য কপি করা হয়েছে!');
}

async function shareVoterCard(id) {
  const v = votersData.find((item) => item.id === id);
  if (!v) return;
  const text = formatVoterText(v);
  if (navigator.share) {
    try {
      await navigator.share({ title: v.name, text });
      return;
    } catch (_) {}
  }
  navigator.clipboard?.writeText(text);
  alert('শেয়ার তথ্য ক্লিপবোর্ডে কপি হয়েছে।');
}

function viewFamily(id) {
  const v = votersData.find((item) => item.id === id);
  if (!v) return;
  document.getElementById('qFather').value = v.father || '';
  document.getElementById('familyMode').checked = true;
  applyFilters();
}

function downloadSingleJSON(id) {
  if (!currentUser || currentUser.role !== 'admin') return;
  const v = votersData.find((item) => item.id === id);
  if (!v) return;
  const blob = new Blob([JSON.stringify(v, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `voter_${v.voterNo || v.id}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function exportFilteredJSON() {
  if (!currentUser || currentUser.role !== 'admin') return;
  const blob = new Blob([JSON.stringify(votersData, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `voters_export_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function toggleAddVoterDrawer(show) {
  if (!currentUser || currentUser.role !== 'admin') return;
  document.getElementById('adminAddVoterSection').classList.toggle('hidden', !show);
}

async function addNewVoterRecord(e) {
  e.preventDefault();
  if (!currentUser || currentUser.role !== 'admin') return;

  const newVoter = {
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

  await addInStore('voters', newVoter);
  votersData = await getAllFromStore('voters');
  document.getElementById('newVoterForm').reset();
  populateWardDropdown();
  updateBannerText();
  applyFilters();
  alert('নতুন ভোটার তথ্য যুক্ত হয়েছে!');
}

async function deleteVoterRecord(id) {
  if (!currentUser || currentUser.role !== 'admin') return;
  if (!confirm('এই ভোটার তথ্যটি মুছে ফেলতে চান?')) return;
  await deleteFromStore('voters', id);
  votersData = await getAllFromStore('voters');
  populateWardDropdown();
  updateBannerText();
  applyFilters();
}

async function clearAllVotersData() {
  if (!currentUser || currentUser.role !== 'admin') return;
  if (!confirm('সতর্কতা! সব ভোটার ডাটা স্থায়ীভাবে মুছে ফেলতে চান?')) return;
  await clearStore('voters');
  votersData = [];
  populateWardDropdown();
  updateBannerText();
  applyFilters();
  document.getElementById('statusSubline').textContent = 'সব ভোটার ডাটা মুছে ফেলা হয়েছে। নতুন ফাইল আপলোড করুন।';
  alert('সব ভোটার ডাটা মুছে ফেলা হয়েছে!');
}

async function toggleUserModal(show) {
  if (!currentUser || currentUser.role !== 'admin') return;
  const modal = document.getElementById('userModal');
  modal.classList.toggle('hidden', !show);
  if (show) {
    usersData = await getAllFromStore('users');
    renderUserList();
  }
}

async function createNewUser(e) {
  e.preventDefault();
  if (!currentUser || currentUser.role !== 'admin') return;

  const id = document.getElementById('newUName').value.trim();
  const pass = document.getElementById('newUPass').value.trim();
  const name = document.getElementById('newUFullName').value.trim();

  if (usersData.some((u) => u.id.toLowerCase() === id.toLowerCase())) {
    alert('এই ইউজার আইডি ইতিমধ্যে আছে।');
    return;
  }

  await putInStore('users', { id, pass, name, role: 'user', active: true });
  usersData = await getAllFromStore('users');
  document.getElementById('createUserForm').reset();
  renderUserList();
}

async function toggleUserActive(userId) {
  if (userId === currentUser.id) return;
  const target = usersData.find((u) => u.id === userId);
  if (!target) return;
  target.active = !target.active;
  await putInStore('users', target);
  usersData = await getAllFromStore('users');
  renderUserList();
}

async function removeUserAccount(userId) {
  if (userId === currentUser.id) return;
  if (!confirm(`${userId} ইউজারকে বাদ দিতে চান?`)) return;
  await deleteFromStore('users', userId);
  usersData = await getAllFromStore('users');
  renderUserList();
}

function renderUserList() {
  const box = document.getElementById('userListContainer');
  box.innerHTML = usersData
    .map(
      (u) => `
      <div class="user-row">
        <div>
          <strong>${u.name || u.id}</strong> (@${u.id}) •
          <span class="role-pill ${u.role === 'admin' ? 'admin-pill' : 'user-pill'}">${u.role}</span>
          <div style="font-size:0.75rem;color:#64748b;">
            পাসওয়ার্ড: ${u.pass} | অবস্থা: ${u.active ? 'সক্রিয়' : 'বাদ/ব্লক'}
          </div>
        </div>
        ${
          u.role === 'admin'
            ? '<span style="font-size:0.75rem;color:#64748b;">অ্যাডমিন</span>'
            : `<div style="display:flex;gap:6px;">
                <button type="button" class="act-btn" onclick="toggleUserActive('${u.id}')">
                  ${u.active ? 'ব্লক করুন' : 'চালু করুন'}
                </button>
                <button type="button" class="act-btn del" onclick="removeUserAccount('${u.id}')">বাদ দিন</button>
              </div>`
        }
      </div>
    `
    )
    .join('');
}

