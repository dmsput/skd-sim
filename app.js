'use strict';
/* =========================================================
   Simulasi SKD - aplikasi offline (PWA), tanpa dependensi.
   Data soal: soal.json (bawaan) + soal impor (IndexedDB).
   Riwayat & pengaturan tersimpan di perangkat.
   ========================================================= */

/* ---------- util ---------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { toast('Penyimpanan penuh atau diblokir'); } },
  del(k) { try { localStorage.removeItem(k); } catch { /* abaikan */ } }
};
const fmt = sec => {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(s).padStart(2, '0');
};
const tgl = ts => new Date(ts).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600);
}
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

/* ---------- konstanta & pengaturan ---------- */
const KATS = ['TWK', 'TIU', 'TKP'];
const STD = { TWK: 30, TIU: 35, TKP: 45 };      // jumlah soal SKD standar
const HURUF = 'ABCDEF';
const DEF_SET = {
  // Nilai contoh (ambang SKD 2024). Ganti sesuai pengumuman resmi tahun Anda mendaftar.
  pg: { TWK: 65, TIU: 80, TKP: 166 },
  durasiMenit: 100,
  hanyaTerverifikasi: false
};
let SET = (() => { const s = LS.get('skd.set', {}); return { ...DEF_SET, ...s, pg: { ...DEF_SET.pg, ...(s.pg || {}) } }; })();
const saveSet = () => LS.set('skd.set', SET);

/* ---------- IndexedDB ---------- */
let _db;
function db() {
  if (_db) return _db;
  _db = new Promise((res, rej) => {
    const r = indexedDB.open('skdsim', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('imported', { keyPath: 'id' });
      d.createObjectStore('history', { keyPath: 'ts' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return _db;
}
async function dbTx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const out = fn(t.objectStore(store));
    t.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
const dbAll = s => dbTx(s, 'readonly', st => st.getAll());
const dbGet = (s, k) => dbTx(s, 'readonly', st => st.get(k));
const dbPut = (s, v) => dbTx(s, 'readwrite', st => st.put(v));
const dbPutMany = (s, arr) => dbTx(s, 'readwrite', st => { arr.forEach(v => st.put(v)); });
const dbClear = s => dbTx(s, 'readwrite', st => st.clear());

/* ---------- bank soal ---------- */
let BUNDLED = [], IMPORTED = [], BANK = [];
function validateQ(q) {
  if (!q || typeof q !== 'object') return 'bukan objek';
  if (!q.id || typeof q.id !== 'string') return 'id kosong';
  if (!KATS.includes(q.kategori)) return 'kategori harus TWK, TIU, atau TKP';
  if (!q.soal || typeof q.soal !== 'string') return 'teks soal kosong';
  if (!Array.isArray(q.opsi) || q.opsi.length < 2 || q.opsi.length > 6 || q.opsi.some(o => typeof o !== 'string' || !o.trim())) return 'opsi harus 2-6 teks';
  if (q.kategori === 'TKP') {
    if (!Array.isArray(q.skor) || q.skor.length !== q.opsi.length || q.skor.some(v => !Number.isInteger(v) || v < 0 || v > 5)) return 'skor TKP harus array bilangan 0-5 sepanjang opsi';
  } else if (!Number.isInteger(q.kunci) || q.kunci < 0 || q.kunci >= q.opsi.length) {
    return 'kunci di luar jangkauan opsi';
  }
  return null;
}
const normQ = q => ({ ...q, subtema: (q.subtema || 'Umum').trim(), terverifikasi: q.terverifikasi === true });
function rebuildBank() {
  const m = new Map();
  [...BUNDLED, ...IMPORTED].forEach(q => { if (!validateQ(q)) m.set(q.id, normQ(q)); });
  BANK = [...m.values()];
}
const pool = () => SET.hanyaTerverifikasi ? BANK.filter(q => q.terverifikasi) : BANK;
async function loadBank() {
  try {
    const r = await fetch('soal.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    BUNDLED = Array.isArray(j) ? j : (j.soal || []);
    LS.set('skd.bundledCache', BUNDLED);
  } catch {
    BUNDLED = LS.get('skd.bundledCache', []);
  }
  try { IMPORTED = await dbAll('imported'); } catch { IMPORTED = []; }
  rebuildBank();
}

/* ---------- sesi ujian ---------- */
let S = LS.get('skd.sesi', null);
let TIMER = null;
const saveS = () => LS.set('skd.sesi', S);

// Soal yang belum pernah keluar didahulukan; di antara yang sama sering, urutannya acak.
// Penghitung disimpan di perangkat dan bertambah saat sesi diselesaikan.
const SEEN = LS.get('skd.seen', {});
function pilihBaru(arr, n) {
  return shuffle(arr).sort((a, b) => (SEEN[a.id] || 0) - (SEEN[b.id] || 0)).slice(0, n);
}

function mulaiSesi(o) {
  let items = [];
  if (o.mode === 'full') {
    for (const k of KATS) items.push(...pilihBaru(pool().filter(q => q.kategori === k), STD[k]));
  } else {
    items = pilihBaru(pool().filter(q =>
      (o.kategori === 'SEMUA' || q.kategori === o.kategori) &&
      (o.subtema === 'SEMUA' || q.subtema === o.subtema)), o.jumlah);
  }
  if (!items.length) { toast('Tidak ada soal yang cocok'); return; }
  // Urutan opsi diacak agar posisi jawaban tidak bisa dihafal.
  // Dilewati bila opsi berupa angka atau uang, karena urutannya bermakna.
  items = items.map(q => {
    if (q.opsi.some(o => /^(\d|Rp)/.test(o.trim()))) return q;
    const idx = shuffle(q.opsi.map((_, i) => i));
    const p = { ...q, opsi: idx.map(i => q.opsi[i]) };
    if (q.kategori === 'TKP') p.skor = idx.map(i => q.skor[i]);
    else p.kunci = idx.indexOf(q.kunci);
    return p;
  });
  const durasi = o.mode === 'full' ? SET.durasiMenit * 60 : (o.timer ? Math.round(items.length * 55) : 0);
  S = {
    mode: o.mode, mulai: Date.now(), durasi, akhir: durasi ? Date.now() + durasi * 1000 : 0,
    items, jawab: {}, ragu: {}, detik: {}, cur: 0, t0: Date.now(), instan: !!o.instan
  };
  saveS();
  location.hash = '#/ujian';
}
function touch() {
  if (!S) return;
  const now = Date.now();
  S.detik[S.cur] = (S.detik[S.cur] || 0) + Math.min((now - S.t0) / 1000, 600);
  S.t0 = now;
}
const poin = (q, a) => a == null ? 0 : (q.kategori === 'TKP' ? (q.skor[a] || 0) : (a === q.kunci ? 5 : 0));

async function selesaiSesi() {
  if (!S || S.selesai) return;
  S.selesai = true;
  touch();
  const s = S;
  const items = s.items.map((q, i) => {
    const a = s.jawab[i];
    return {
      id: q.id, kategori: q.kategori, subtema: q.subtema || 'Umum', soal: q.soal, opsi: q.opsi,
      kunci: q.kunci ?? null, skor: q.skor ?? null, pembahasan: q.pembahasan || '',
      jawab: a == null ? null : a, poin: poin(q, a), ragu: !!s.ragu[i], detik: Math.round(s.detik[i] || 0)
    };
  });
  const rec = {
    ts: Date.now(), mode: s.mode, mulai: s.mulai, dipakai: Math.round((Date.now() - s.mulai) / 1000),
    durasi: s.durasi, items, pg: { ...SET.pg }
  };
  clearInterval(TIMER);
  items.forEach(x => { SEEN[x.id] = (SEEN[x.id] || 0) + 1; });
  LS.set('skd.seen', SEEN);
  try { await dbPut('history', rec); } catch (e) { toast('Gagal menyimpan riwayat'); }
  S = null; LS.del('skd.sesi');
  location.hash = '#/hasil/' + rec.ts;
}

function ringkas(rec) {
  const r = {};
  for (const k of KATS) {
    const it = rec.items.filter(x => x.kategori === k);
    const n = it.length, sum = it.reduce((a, x) => a + x.poin, 0);
    r[k] = { n, sum, max: n * 5, skala: n ? sum * STD[k] / n : 0, lengkap: n === STD[k] };
  }
  r.total = KATS.reduce((a, k) => a + r[k].sum, 0);
  r.totalSkala = KATS.reduce((a, k) => a + r[k].skala, 0);
  r.ada = KATS.filter(k => r[k].n > 0);
  r.lulus = r.ada.length > 0 && r.ada.every(k => r[k].skala >= (rec.pg[k] ?? 0));
  return r;
}

/* ---------- router ---------- */
const app = () => $('#app');
function route() {
  clearInterval(TIMER);
  const [, p, arg] = (location.hash || '#/').split('/');
  window.scrollTo(0, 0);
  switch (p || '') {
    case '': return vHome();
    case 'ujian': return vUjian();
    case 'hasil': return vHasil(Number(arg));
    case 'riwayat': return vRiwayat();
    case 'pengaturan': return vPengaturan();
    case 'tips': return vTips();
    default: location.hash = '#/';
  }
}

/* ---------- beranda ---------- */
let INSTALL_EVT = null;
function vHome() {
  const P = pool();
  const cnt = k => P.filter(q => q.kategori === k).length;
  const kurang = KATS.filter(k => cnt(k) < STD[k]);
  const last = null;
  app().innerHTML = `
    <h1>Latihan SKD CPNS</h1>
    ${S ? `<div class="card">
      <b>Ujian belum selesai</b>
      <div class="muted">${S.mode === 'full' ? 'Simulasi penuh' : 'Latihan'} - ${Object.keys(S.jawab).length}/${S.items.length} terjawab</div>
      <div class="row" style="margin-top:10px">
        <button class="primary grow" id="lanjut">Lanjutkan</button>
        <button class="danger" id="batal">Batalkan</button>
      </div></div>` : ''}
    <div class="card">
      <h2 style="margin-top:0">Simulasi penuh</h2>
      <div class="muted">TWK ${STD.TWK} - TIU ${STD.TIU} - TKP ${STD.TKP} soal - ${SET.durasiMenit} menit</div>
      <div class="grid3" style="margin:10px 0">
        ${KATS.map(k => `<div class="stat"><b>${cnt(k)}</b><span class="muted">${k} tersedia</span></div>`).join('')}
      </div>
      ${kurang.length ? `<div class="muted" style="color:var(--warn)">Soal ${kurang.join(', ')} kurang dari standar (${kurang.map(k => STD[k]).join('/')}). Simulasi memakai soal yang ada dan nilainya diskalakan. Tambahkan soal di Atur.</div>` : ''}
      <button class="primary block" id="full" style="margin-top:10px" ${P.length ? '' : 'disabled'}>Mulai simulasi</button>
    </div>
    <div class="card">
      <h2 style="margin-top:0">Latihan per topik</h2>
      <label for="lk">Kategori</label>
      <select id="lk"><option value="SEMUA">Semua</option>${KATS.map(k => `<option>${k}</option>`).join('')}</select>
      <label for="ls">Subtema</label>
      <select id="ls"></select>
      <label for="lj">Jumlah soal</label>
      <input id="lj" type="number" min="1" max="200" value="10" inputmode="numeric">
      <label class="check"><input type="checkbox" id="lt"> Pakai batas waktu (sekitar 55 detik per soal)</label>
      <label class="check"><input type="checkbox" id="li" checked> Tampilkan kunci dan pembahasan setelah menjawab</label>
      <button class="primary block" id="latih" ${P.length ? '' : 'disabled'}>Mulai latihan</button>
    </div>
    <div id="lastbox"></div>
    ${INSTALL_EVT ? '<button class="block" id="pasang">Pasang aplikasi ke layar utama</button>' : ''}
    <p class="muted">Soal bawaan berstatus contoh dan belum terverifikasi. Cek kunci jawaban sebelum dijadikan acuan.</p>`;

  const fillSub = () => {
    const k = $('#lk').value;
    const subs = [...new Set(P.filter(q => k === 'SEMUA' || q.kategori === k).map(q => q.subtema))].sort();
    $('#ls').innerHTML = '<option value="SEMUA">Semua</option>' + subs.map(s => `<option>${esc(s)}</option>`).join('');
  };
  fillSub();
  $('#lk').onchange = fillSub;
  $('#full').onclick = () => mulaiSesi({ mode: 'full' });
  $('#latih').onclick = () => mulaiSesi({
    mode: 'latihan', kategori: $('#lk').value, subtema: $('#ls').value,
    jumlah: Math.max(1, Math.min(200, parseInt($('#lj').value, 10) || 10)), timer: $('#lt').checked, instan: $('#li').checked
  });
  if (S) {
    $('#lanjut').onclick = () => { location.hash = '#/ujian'; };
    $('#batal').onclick = () => { if (confirm('Batalkan ujian yang sedang berjalan? Jawaban tidak disimpan.')) { S = null; LS.del('skd.sesi'); vHome(); } };
  }
  if (INSTALL_EVT) $('#pasang').onclick = async () => { INSTALL_EVT.prompt(); await INSTALL_EVT.userChoice; INSTALL_EVT = null; vHome(); };

  dbAll('history').then(h => {
    if (!h.length || !$('#lastbox')) return;
    h.sort((a, b) => b.ts - a.ts);
    const r = h[0], ri = ringkas(r);
    $('#lastbox').innerHTML = `<a class="card" style="display:block;text-decoration:none;color:inherit" href="#/hasil/${r.ts}">
      <div class="row between"><b>Hasil terakhir</b><span class="badge ${ri.lulus ? 'ok' : 'bad'}">${ri.lulus ? 'Di atas ambang' : 'Di bawah ambang'}</span></div>
      <div class="muted">${tgl(r.ts)} - ${r.mode === 'full' ? 'Simulasi penuh' : 'Latihan'} - total ${ri.total}</div></a>`;
  }).catch(() => { });
}

/* ---------- ujian ---------- */
function vUjian() {
  if (!S) { location.hash = '#/'; return; }
  S.t0 = Date.now();
  gambar();
  tick();
  TIMER = setInterval(tick, 1000);
}
function tick() {
  if (!S) return;
  const el = $('#timer'); if (!el) return;
  if (S.akhir) {
    const sisa = Math.round((S.akhir - Date.now()) / 1000);
    el.textContent = fmt(sisa);
    el.classList.toggle('low', sisa <= 300);
    if (sisa <= 0) { clearInterval(TIMER); toast('Waktu habis'); selesaiSesi(); }
  } else {
    el.textContent = fmt((Date.now() - S.mulai) / 1000);
  }
}
function gambar() {
  const q = S.items[S.cur], n = S.items.length, a = S.jawab[S.cur];
  const kunci = S.instan && a != null;
  const maxSkor = q.kategori === 'TKP' ? Math.max(...q.skor) : null;
  const opts = q.opsi.map((o, i) => {
    let cls = 'opt' + (a === i ? ' sel' : '');
    if (kunci) {
      const benar = q.kategori === 'TKP' ? q.skor[i] === maxSkor : i === q.kunci;
      if (benar) cls += ' right'; else if (a === i) cls += ' wrong';
    }
    return `<button class="${cls}" data-i="${i}"><span class="k">${HURUF[i]}</span><span>${esc(o)}</span>${kunci && q.kategori === 'TKP' ? `<span class="pt">+${q.skor[i]}</span>` : ''}</button>`;
  }).join('');
  let jelas = '';
  if (kunci) {
    const bnr = q.kategori === 'TKP' ? q.skor[a] === maxSkor : a === q.kunci;
    const ket = q.kategori === 'TKP'
      ? `Skor jawaban Anda: <b>${q.skor[a]}</b> dari maksimal ${maxSkor}.`
      : (bnr ? '<b>Benar.</b>' : `<b>Kurang tepat.</b> Kunci: ${HURUF[q.kunci]}.`);
    jelas = `<div class="explain">${ket}${q.pembahasan ? '<br>' + esc(q.pembahasan) : ''}</div>`;
  }
  const akhir = S.cur === n - 1;
  app().innerHTML = `
    <div class="examhead">
      <button id="daftar">Soal ${S.cur + 1} / ${n}</button>
      <span class="timer" id="timer">--:--</span>
    </div>
    <div class="card">
      <div class="q-meta"><span class="badge">${q.kategori}</span><span class="badge">${esc(q.subtema || 'Umum')}</span>${S.ragu[S.cur] ? '<span class="badge warn">Ragu-ragu</span>' : ''}</div>
      <p class="q-text">${esc(q.soal)}</p>
      ${opts}
      ${jelas}
    </div>
    <div class="navbar">
      <button id="prev" ${S.cur === 0 ? 'disabled' : ''}>Sebelumnya</button>
      <button id="ragu" class="flagbtn ${S.ragu[S.cur] ? 'on' : ''}">Ragu</button>
      <button id="next" class="primary">${akhir ? 'Selesai' : 'Berikutnya'}</button>
    </div>`;
  $$('.opt').forEach(b => b.onclick = () => {
    if (S.instan && S.jawab[S.cur] != null) return;
    S.jawab[S.cur] = Number(b.dataset.i); saveS(); gambar(); tick();
  });
  $('#prev').onclick = () => pindah(S.cur - 1);
  $('#next').onclick = () => akhir ? dialogSelesai() : pindah(S.cur + 1);
  $('#ragu').onclick = () => { S.ragu[S.cur] = !S.ragu[S.cur]; saveS(); gambar(); tick(); };
  $('#daftar').onclick = dialogDaftar;
}
function pindah(i) {
  if (i < 0 || i >= S.items.length) return;
  touch(); S.cur = i; saveS(); gambar(); tick(); window.scrollTo(0, 0);
}
function dlg() {
  let d = $('#dlg');
  if (!d) { d = document.createElement('dialog'); d.id = 'dlg'; document.body.appendChild(d); }
  return d;
}
function dialogDaftar() {
  const d = dlg();
  const n = S.items.length;
  d.innerHTML = `<h2 style="margin-top:0">Daftar soal</h2>
    <div class="qgrid">${S.items.map((_, i) => `<button data-i="${i}" class="${S.jawab[i] != null ? 'done' : ''} ${S.ragu[i] ? 'flag' : ''} ${i === S.cur ? 'cur' : ''}">${i + 1}</button>`).join('')}</div>
    <p class="muted">Terjawab ${Object.keys(S.jawab).length}/${n} - Ragu ${Object.values(S.ragu).filter(Boolean).length}</p>
    <div class="row"><button id="tutup" class="grow">Tutup</button><button id="fin" class="primary grow">Selesai</button></div>`;
  d.showModal();
  $$('.qgrid button', d).forEach(b => b.onclick = () => { d.close(); pindah(Number(b.dataset.i)); });
  $('#tutup', d).onclick = () => d.close();
  $('#fin', d).onclick = () => { d.close(); dialogSelesai(); };
}
function dialogSelesai() {
  const d = dlg();
  const n = S.items.length, jaw = Object.keys(S.jawab).length, rg = Object.values(S.ragu).filter(Boolean).length;
  d.innerHTML = `<h2 style="margin-top:0">Akhiri ujian?</h2>
    <p>Terjawab <b>${jaw}</b> dari ${n}. Belum dijawab <b>${n - jaw}</b>. Ditandai ragu <b>${rg}</b>.</p>
    <p class="muted">Soal TWK dan TIU yang kosong bernilai 0. Tidak ada pengurangan untuk jawaban salah.</p>
    <div class="row"><button id="kembali" class="grow">Kembali</button><button id="ya" class="primary grow">Selesai</button></div>`;
  d.showModal();
  $('#kembali', d).onclick = () => d.close();
  $('#ya', d).onclick = () => { d.close(); selesaiSesi(); };
}

/* ---------- hasil ---------- */
let REVF = 'semua';
async function vHasil(ts) {
  const rec = await dbGet('history', ts).catch(() => null);
  if (!rec) { app().innerHTML = '<div class="card">Riwayat tidak ditemukan. <a href="#/riwayat">Kembali</a></div>'; return; }
  const r = ringkas(rec);
  const rows = KATS.filter(k => r[k].n).map(k => {
    const x = r[k], pg = rec.pg[k] ?? 0, ok = x.skala >= pg;
    const catatan = x.lengkap ? '' : `<div class="muted">${x.n} soal (standar ${STD[k]}). Nilai setara ${Math.round(x.skala)}.</div>`;
    return `<tr><td><b>${k}</b>${catatan}</td><td class="num">${x.sum}/${x.max}</td><td class="num">${pg}</td><td class="num"><span class="badge ${ok ? 'ok' : 'bad'}">${ok ? 'Lulus' : 'Kurang'}</span></td></tr>`;
  }).join('');
  const sub = {};
  rec.items.forEach(x => { const k = x.kategori + ' - ' + x.subtema; (sub[k] ||= { n: 0, p: 0, t: 0 }); sub[k].n++; sub[k].p += x.poin; sub[k].t += x.detik; });
  const subRows = Object.entries(sub).sort((a, b) => a[1].p / (a[1].n * 5) - b[1].p / (b[1].n * 5)).map(([k, v]) => {
    const pct = Math.round(v.p / (v.n * 5) * 100);
    return `<tr><td>${esc(k)}</td><td class="num">${v.n}</td><td style="width:34%"><div class="bar"><i style="width:${pct}%"></i></div></td><td class="num">${pct}%</td><td class="num">${Math.round(v.t / v.n)} dtk</td></tr>`;
  }).join('');
  const totalDtk = rec.items.reduce((a, x) => a + x.detik, 0);
  app().innerHTML = `
    <div class="row between"><h1 style="margin:0">Hasil</h1><span class="badge ${r.lulus ? 'ok' : 'bad'}">${r.lulus ? 'Semua di atas ambang' : 'Ada yang di bawah ambang'}</span></div>
    <div class="muted">${tgl(rec.ts)} - ${rec.mode === 'full' ? 'Simulasi penuh' : 'Latihan'} - waktu ${fmt(rec.dipakai)}</div>
    <div class="card" style="margin-top:10px">
      <div class="grid3"><div class="stat"><b>${r.total}</b><span class="muted">Total</span></div>
      <div class="stat"><b>${rec.items.filter(x => x.jawab != null).length}/${rec.items.length}</b><span class="muted">Terjawab</span></div>
      <div class="stat"><b>${Math.round(totalDtk / Math.max(1, rec.items.length))}</b><span class="muted">dtk/soal</span></div></div>
      <table style="margin-top:10px"><tr><th>Bagian</th><th class="num">Nilai</th><th class="num">Ambang</th><th class="num"></th></tr>${rows}</table>
      <p class="muted">Ambang adalah angka contoh di Pengaturan. Samakan dengan pengumuman resmi.</p>
    </div>
    <div class="card"><b>Per subtema</b> <span class="muted">(terlemah di atas)</span>
      <table><tr><th>Subtema</th><th class="num">Soal</th><th></th><th class="num">Benar</th><th class="num">Waktu</th></tr>${subRows}</table></div>
    <h2>Pembahasan</h2>
    <div class="tabs" id="tabs">
      ${[['semua', 'Semua'], ['salah', 'Salah'], ['kosong', 'Kosong'], ['ragu', 'Ragu']].map(([k, l]) => `<button data-f="${k}" class="${REVF === k ? 'on' : ''}">${l}</button>`).join('')}
    </div>
    <div id="rev"></div>
    <div class="row" style="margin-top:12px"><a class="btn grow" href="#/">Beranda</a><a class="btn grow" href="#/riwayat">Riwayat</a></div>`;
  $$('#tabs button').forEach(b => b.onclick = () => { REVF = b.dataset.f; $$('#tabs button').forEach(x => x.classList.toggle('on', x === b)); isiRev(rec); });
  isiRev(rec);
}
function isiRev(rec) {
  const lolos = x => {
    const salah = x.jawab != null && x.poin < 5;
    return REVF === 'semua' || (REVF === 'salah' && salah) || (REVF === 'kosong' && x.jawab == null) || (REVF === 'ragu' && x.ragu);
  };
  const list = rec.items.map((x, i) => [x, i]).filter(([x]) => lolos(x));
  $('#rev').innerHTML = list.length ? list.map(([x, i]) => {
    const tkp = x.kategori === 'TKP', mx = tkp ? Math.max(...x.skor) : 5;
    const st = x.jawab == null ? '<span class="pill skip">Kosong</span>'
      : tkp ? `<span class="pill ${x.poin === mx ? 'ok' : 'bad'}">+${x.poin}</span>`
        : `<span class="pill ${x.poin === 5 ? 'ok' : 'bad'}">${x.poin === 5 ? 'Benar' : 'Salah'}</span>`;
    const ops = x.opsi.map((o, j) => {
      const benar = tkp ? x.skor[j] === mx : j === x.kunci;
      let cls = 'opt'; if (benar) cls += ' right'; else if (x.jawab === j) cls += ' wrong';
      if (x.jawab === j) cls += ' sel';
      return `<div class="${cls}" style="cursor:default"><span class="k">${HURUF[j]}</span><span>${esc(o)}</span>${tkp ? `<span class="pt">+${x.skor[j]}</span>` : ''}</div>`;
    }).join('');
    return `<details class="rev"><summary><b>${i + 1}.</b> <span class="badge">${x.kategori}</span> ${st}${x.ragu ? ' <span class="pill">ragu</span>' : ''}<span class="muted" style="margin-left:auto">${x.detik} dtk</span></summary>
      <div class="body"><p class="q-text">${esc(x.soal)}</p>${ops}${x.pembahasan ? `<div class="explain">${esc(x.pembahasan)}</div>` : ''}</div></details>`;
  }).join('') : '<p class="muted">Tidak ada soal pada kategori ini.</p>';
}

/* ---------- riwayat ---------- */
async function vRiwayat() {
  const h = (await dbAll('history').catch(() => [])).sort((a, b) => b.ts - a.ts);
  const full = h.filter(x => x.mode === 'full').sort((a, b) => a.ts - b.ts);
  let chart = '';
  if (full.length >= 2) {
    const W = 320, H = 150, pad = 28, maxY = 550;
    const pts = full.map((x, i) => [pad + i * (W - 2 * pad) / (full.length - 1), H - pad - ringkas(x).totalSkala / maxY * (H - 2 * pad)]);
    const pgY = H - pad - (KATS.reduce((a, k) => a + (SET.pg[k] || 0), 0)) / maxY * (H - 2 * pad);
    chart = `<div class="card"><b>Skor simulasi penuh</b>
      <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Grafik skor simulasi penuh">
        <line x1="${pad}" y1="${pgY}" x2="${W - pad}" y2="${pgY}" stroke="var(--warn)" stroke-dasharray="4 4"/>
        <text x="${W - pad}" y="${pgY - 4}" font-size="9" fill="var(--warn)" text-anchor="end">jumlah ambang</text>
        <polyline fill="none" stroke="var(--brand)" stroke-width="2" points="${pts.map(p => p.join(',')).join(' ')}"/>
        ${pts.map(p => `<circle cx="${p[0]}" cy="${p[1]}" r="3.5" fill="var(--brand)"/>`).join('')}
        <text x="${pad}" y="${H - 8}" font-size="9" fill="var(--muted)">0</text><text x="${pad - 4}" y="${pad}" font-size="9" fill="var(--muted)" text-anchor="end">${maxY}</text>
      </svg></div>`;
  }
  app().innerHTML = `<h1>Riwayat</h1>${chart}
    ${h.length ? h.map(x => { const r = ringkas(x); return `<a class="card" style="display:block;text-decoration:none;color:inherit" href="#/hasil/${x.ts}">
      <div class="row between"><b>${x.mode === 'full' ? 'Simulasi penuh' : 'Latihan'} - ${r.total}</b><span class="badge ${r.lulus ? 'ok' : 'bad'}">${r.lulus ? 'Di atas ambang' : 'Di bawah ambang'}</span></div>
      <div class="muted">${tgl(x.ts)} - ${x.items.length} soal - ${fmt(x.dipakai)}</div></a>`; }).join('') : '<div class="card muted">Belum ada riwayat.</div>'}`;
}

/* ---------- pengaturan ---------- */
let LAPORAN = '';
function vPengaturan() {
  const st = {};
  BANK.forEach(q => { const k = q.kategori; (st[k] ||= { n: 0, v: 0 }); st[k].n++; if (q.terverifikasi) st[k].v++; });
  app().innerHTML = `<h1>Pengaturan</h1>
    <div class="card">
      <h2 style="margin-top:0">Ambang dan waktu</h2>
      <div class="muted">Angka bawaan hanyalah contoh. Isi sesuai pengumuman resmi tahun Anda mendaftar.</div>
      <div class="grid3">
        ${KATS.map(k => `<div><label for="pg${k}">${k}</label><input id="pg${k}" type="number" min="0" max="500" value="${SET.pg[k]}" inputmode="numeric"></div>`).join('')}
      </div>
      <label for="dur">Durasi simulasi penuh (menit)</label>
      <input id="dur" type="number" min="1" max="300" value="${SET.durasiMenit}" inputmode="numeric">
      <label class="check"><input type="checkbox" id="ver" ${SET.hanyaTerverifikasi ? 'checked' : ''}> Pakai hanya soal bertanda terverifikasi</label>
      <button class="primary block" id="simpan">Simpan</button>
    </div>
    <div class="card">
      <h2 style="margin-top:0">Bank soal</h2>
      <table><tr><th>Kategori</th><th class="num">Soal</th><th class="num">Terverifikasi</th></tr>
        ${KATS.map(k => `<tr><td>${k}</td><td class="num">${st[k]?.n || 0}</td><td class="num">${st[k]?.v || 0}</td></tr>`).join('')}</table>
      <p class="muted">Bawaan ${BUNDLED.length} - impor ${IMPORTED.length}. Soal dengan id sama akan diganti oleh yang diimpor.</p>
      <label for="fsoal">Impor soal (file .json)</label>
      <input id="fsoal" type="file" accept=".json,application/json">
      ${LAPORAN ? `<pre class="err">${esc(LAPORAN)}</pre>` : ''}
      <details style="margin-top:8px"><summary>Format file soal</summary>
<pre class="err">{ "soal": [
  { "id": "tiu-num-0100", "kategori": "TIU", "subtema": "Numerik",
    "soal": "2, 4, 8, ... ?",
    "opsi": ["10","12","14","16","18"],
    "kunci": 3,                       // indeks opsi, mulai 0
    "pembahasan": "Dikali 2.",
    "sumber": "buatan sendiri",
    "terverifikasi": true },
  { "id": "tkp-0100", "kategori": "TKP", "subtema": "Pelayanan",
    "soal": "...", "opsi": ["a","b","c","d","e"],
    "skor": [1,2,5,4,3] }           // nilai tiap opsi
] }</pre></details>
      <button class="danger block" id="hapusImpor" style="margin-top:8px">Hapus semua soal impor</button>
    </div>
    <div class="card">
      <h2 style="margin-top:0">Cadangan</h2>
      <div class="muted">Berisi riwayat, soal impor, dan pengaturan. Simpan berkala.</div>
      <div class="row" style="margin-top:8px"><button id="ekspor" class="grow">Ekspor cadangan</button></div>
      <label for="fcad">Impor cadangan</label>
      <input id="fcad" type="file" accept=".json,application/json">
      <button class="danger block" id="hapusRiw" style="margin-top:12px">Hapus semua riwayat</button>
    </div>`;
  $('#simpan').onclick = () => {
    KATS.forEach(k => { SET.pg[k] = Math.max(0, parseInt($('#pg' + k).value, 10) || 0); });
    SET.durasiMenit = Math.max(1, parseInt($('#dur').value, 10) || 100);
    SET.hanyaTerverifikasi = $('#ver').checked;
    saveSet(); toast('Tersimpan');
  };
  $('#fsoal').onchange = async e => { if (e.target.files[0]) { await imporSoal(e.target.files[0]); vPengaturan(); } };
  $('#hapusImpor').onclick = async () => {
    if (!confirm('Hapus semua soal impor? Soal bawaan tetap ada.')) return;
    await dbClear('imported'); IMPORTED = []; rebuildBank(); LAPORAN = ''; vPengaturan();
  };
  $('#ekspor').onclick = eksporCadangan;
  $('#fcad').onchange = async e => { if (e.target.files[0]) { await imporCadangan(e.target.files[0]); vPengaturan(); } };
  $('#hapusRiw').onclick = async () => { if (confirm('Hapus semua riwayat? Tidak bisa dibatalkan.')) { await dbClear('history'); for (const k in SEEN) delete SEEN[k]; LS.set('skd.seen', SEEN); toast('Riwayat dihapus'); } };
}
async function imporSoal(file) {
  let j;
  try { j = JSON.parse(await file.text()); } catch (e) { LAPORAN = 'File bukan JSON yang valid: ' + e.message; return; }
  const arr = Array.isArray(j) ? j : j && j.soal;
  if (!Array.isArray(arr) || !arr.length) { LAPORAN = 'Tidak ada daftar soal. Gunakan array soal atau objek {"soal":[...]}.'; return; }
  const ok = [], err = [], seen = new Set();
  arr.forEach((q, i) => {
    const e = validateQ(q);
    if (e) err.push(`#${i + 1} (${q && q.id || 'tanpa id'}): ${e}`);
    else if (seen.has(q.id)) err.push(`#${i + 1} (${q.id}): id ganda di dalam file`);
    else { seen.add(q.id); ok.push(normQ(q)); }
  });
  if (ok.length) { await dbPutMany('imported', ok); IMPORTED = await dbAll('imported'); rebuildBank(); }
  LAPORAN = `Berhasil: ${ok.length} soal. Ditolak: ${err.length}.` + (err.length ? '\n' + err.slice(0, 30).join('\n') + (err.length > 30 ? '\n...' : '') : '');
}
async function eksporCadangan() {
  const data = { app: 'skd-sim', versi: 1, diekspor: new Date().toISOString(), pengaturan: SET, riwayat: await dbAll('history'), impor: await dbAll('imported') };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = 'cadangan-skd-' + new Date().toISOString().slice(0, 10) + '.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
async function imporCadangan(file) {
  try {
    const d = JSON.parse(await file.text());
    if (d.app !== 'skd-sim') throw new Error('bukan file cadangan aplikasi ini');
    if (Array.isArray(d.riwayat) && d.riwayat.length) await dbPutMany('history', d.riwayat.filter(r => r && typeof r.ts === 'number'));
    if (Array.isArray(d.impor)) { const ok = d.impor.filter(q => !validateQ(q)).map(normQ); if (ok.length) await dbPutMany('imported', ok); }
    if (d.pengaturan) { SET = { ...DEF_SET, ...d.pengaturan, pg: { ...DEF_SET.pg, ...(d.pengaturan.pg || {}) } }; saveSet(); }
    IMPORTED = await dbAll('imported'); rebuildBank();
    toast('Cadangan dipulihkan');
  } catch (e) { toast('Gagal: ' + e.message); }
}

/* ---------- tips ---------- */
function vTips() {
  app().innerHTML = `<h1>Tips SKD</h1><div class="card tips">
    <p class="muted">Tips umum. Tidak ada trik yang menggantikan latihan rutin.</p>
    <h3>Waktu</h3><ul>
      <li>110 soal dalam 100 menit: sekitar 55 detik per soal.</li>
      <li>Soal bisa dilewati dan dikerjakan kembali. Lewati yang menghabiskan lebih dari sekitar 1,5 menit.</li>
      <li>Jawaban salah di TWK dan TIU tidak mengurangi nilai. Isi semua soal.</li></ul>
    <h3>TWK</h3><ul>
      <li>Pancasila, UUD 1945, NKRI, Bhinneka Tunggal Ika, sejarah nasional, bela negara, integritas, nasionalisme.</li>
      <li>Hafalkan pasal kunci UUD 1945 serta tokoh dan tanggal sejarah yang sering keluar.</li></ul>
    <h3>TIU</h3><ul>
      <li>Verbal (sinonim, antonim, analogi, silogisme), numerik, dan figural.</li>
      <li>Hafal kuadrat, pangkat, pecahan ke persen, dan pola deret umum. Soal numerik paling cepat dilatih karena polanya berulang.</li></ul>
    <h3>TKP</h3><ul>
      <li>Setiap opsi punya skor 1 sampai 5. Tidak ada jawaban salah mutlak.</li>
      <li>Pilih sikap proaktif, melayani, bekerja sama, berintegritas, dan sesuai aturan (nilai BerAKHLAK).</li>
      <li>Hindari sikap pasif, menyalahkan orang lain, atau melanggar aturan.</li></ul>
    <h3>Ambang lulus</h3><ul>
      <li>Nilai ketiga bagian harus melewati ambang masing-masing, dan peringkat ditentukan total nilai.</li>
      <li>Isi ambang sesuai pengumuman resmi di Pengaturan.</li></ul>
    <h3>Cara memakai aplikasi ini</h3><ul>
      <li>Gunakan latihan per topik dengan pembahasan langsung untuk belajar, lalu simulasi penuh tanpa pembahasan untuk menguji.</li>
      <li>Lihat tabel "Per subtema" di hasil untuk menemukan bagian terlemah dan terlambat.</li></ul>
  </div>`;
}

/* ---------- mulai ---------- */
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); INSTALL_EVT = e; if ((location.hash || '#/') === '#/') vHome(); });
(async function init() {
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch { /* abaikan */ }
  await loadBank();
  window.addEventListener('hashchange', route);
  route();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => { });
  }
})();
