/**
 * PSB SIT QU DWAH — Code.gs
 * Database pendaftaran, panel admin, reset password OTP, dan kwitansi.
 *
 * PENTING:
 * 1. Ganti ADMIN_INITIAL_PASSWORD sebelum menjalankan setAdminPassword().
 * 2. Jalankan setupPSB() sekali jika database belum dibuat.
 * 3. Jalankan setAdminPassword() sekali untuk membuat password admin.
 * 4. Deploy ulang sebagai Web App setelah mengganti kode.
 */

const APP_TITLE = "Pendaftaran Siswa Baru - SIT Qudwah";
const PROP_SHEET_ID = "PSB_SHEET_ID";
const PROP_FOLDER_ID = "PSB_FOLDER_ID";

const ADMIN_EMAIL = "sitqudwah@gmail.com";
const ADMIN_INITIAL_PASSWORD = "GANTI_DENGAN_PASSWORD_RAHASIA_MINIMAL_8_KARAKTER";
const ADMIN_SALT_KEY = "PSB_ADMIN_SALT";
const ADMIN_HASH_KEY = "PSB_ADMIN_HASH";
const ADMIN_CACHE_PREFIX = "PSB_ADMIN_SESSION_";
const ADMIN_RESET_PREFIX = "PSB_RESET_";

const PSB_PAYMENT_SHEET = "Pembayaran";
const PSB_RECEIPT_FOLDER = "Kwitansi Pembayaran PSB";

function doGet(e) {
  try {
    const page = e && e.parameter ? e.parameter.page : "";
    const file = page === "admin" ? "Admin" : "Index";
    const title = page === "admin"
      ? "Panel Admin PSB - SIT Qudwah"
      : APP_TITLE;

    return HtmlService.createHtmlOutputFromFile(file)
      .setTitle(title)
      .addMetaTag("viewport", "width=device-width, initial-scale=1")
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  } catch (error) {
    return HtmlService.createHtmlOutput(
      "<h2>Terjadi Kesalahan</h2><pre>" +
      escapeHtml_(error && error.message ? error.message : error) +
      "</pre>"
    );
  }
}

/** Jalankan sekali dari editor Apps Script untuk menyiapkan database. */
function setupPSB() {
  const props = PropertiesService.getScriptProperties();
  let ss;
  const oldSheetId = props.getProperty(PROP_SHEET_ID);

  if (oldSheetId) {
    try {
      ss = SpreadsheetApp.openById(oldSheetId);
    } catch (err) {
      ss = null;
    }
  }

  if (!ss) {
    ss = SpreadsheetApp.create("Database Pendaftaran Siswa Baru - SIT Qudwah");
    props.setProperty(PROP_SHEET_ID, ss.getId());
  }

  let sheet = ss.getSheetByName("Pendaftaran");
  if (!sheet) sheet = ss.insertSheet("Pendaftaran");

  const headers = [
    "Waktu Pendaftaran", "Nomor Pendaftaran", "Nama Calon Siswa",
    "NIK Calon Siswa", "Nama Ayah", "Nama Ibu", "Nama Wali",
    "No. HP", "Email", "Data Lengkap (JSON)", "Tautan Dokumen",
    "Status Pendaftaran"
  ];

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  } else {
    // Menjamin kolom status tersedia tanpa mengubah data lama.
    if (sheet.getLastColumn() < 12 || !sheet.getRange(1, 12).getValue()) {
      sheet.getRange(1, 12).setValue("Status Pendaftaran");
    }
  }

  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, 12)
    .setFontWeight("bold")
    .setBackground("#12324a")
    .setFontColor("#ffffff");
  sheet.autoResizeColumns(1, 12);

  let folder;
  const oldFolderId = props.getProperty(PROP_FOLDER_ID);
  if (oldFolderId) {
    try {
      folder = DriveApp.getFolderById(oldFolderId);
    } catch (err) {
      folder = null;
    }
  }

  if (!folder) {
    folder = DriveApp.createFolder("Dokumen Pendaftaran Siswa - SIT Qudwah");
    props.setProperty(PROP_FOLDER_ID, folder.getId());
  }

  return {
    spreadsheetUrl: ss.getUrl(),
    folderUrl: folder.getUrl(),
    message: "Persiapan database selesai."
  };
}

function getAppInfo() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty(PROP_SHEET_ID) || !props.getProperty(PROP_FOLDER_ID)) {
    throw new Error("Database belum disiapkan. Jalankan setupPSB terlebih dahulu.");
  }

  return {
    title: APP_TITLE,
    school: "Sekolah Islam Terpadu Qudwah",
    subtitle: "Formulir Penerimaan Peserta Didik Baru"
  };
}

/** Menyimpan pendaftaran dan dokumen ke Drive. */
function submitPSB(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const props = PropertiesService.getScriptProperties();
    const sheetId = props.getProperty(PROP_SHEET_ID);
    const folderId = props.getProperty(PROP_FOLDER_ID);
    if (!sheetId || !folderId) throw new Error("Database belum disiapkan.");

    const data = payload && payload.data ? payload.data : {};
    const studentData = data["DATA CALON SISWA"] || {};
    const allowedUnits = ["SD IT Qudwah Sungai Rengit", "KB Islam Terpadu Qudwah"];
    if (allowedUnits.indexOf(String(studentData.unit || "")) === -1) {
      throw new Error("Silakan pilih Unit Pendidikan sebelum mengirim pendaftaran.");
    }
    const files = payload && Array.isArray(payload.files) ? payload.files : [];
    const folder = DriveApp.getFolderById(folderId);

    const registrationId = "PSB-" +
      Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyyMMdd-HHmmss") +
      "-" + Math.floor(100 + Math.random() * 900);

    const fileLinks = [];
    files.forEach(function(file) {
      if (!file || !file.data || !file.name) return;

      const bytes = Utilities.base64Decode(file.data);
      if (bytes.length > 8 * 1024 * 1024) {
        throw new Error("Ukuran setiap dokumen maksimal 8 MB: " + file.name);
      }

      const safeName = registrationId + "_" +
        String(file.name).replace(/[^\w.\-() ]/g, "_");
      const blob = Utilities.newBlob(
        bytes,
        file.mimeType || "application/octet-stream",
        safeName
      );
      const saved = folder.createFile(blob);
      fileLinks.push(saved.getName() + " — " + saved.getUrl());
    });

    const ss = SpreadsheetApp.openById(sheetId);
    let sheet = ss.getSheetByName("Pendaftaran");
    if (!sheet) sheet = ss.insertSheet("Pendaftaran");

    if (sheet.getLastColumn() < 12) {
      sheet.getRange(1, 12).setValue("Status Pendaftaran");
    }

    const student = data["DATA CALON SISWA"] || {};
    const father = data["DATA AYAH KANDUNG"] || {};
    const mother = data["DATA IBU KANDUNG"] || {};
    const guardian = data["DATA WALI"] || {};
    const contact = data["KONTAK"] || {};

    sheet.appendRow([
      new Date(),
      registrationId,
      student.nama || "",
      student.nik || "",
      father.nama || "",
      mother.nama || "",
      guardian.nama || "",
      contact.hp || "",
      contact.email || "",
      JSON.stringify(data),
      fileLinks.join("\n"),
      "Menunggu Verifikasi"
    ]);

    return {
      ok: true,
      registrationId: registrationId,
      message: "Terima kasih. Data pendaftaran telah berhasil diterima."
    };
  } finally {
    lock.releaseLock();
  }
}

/* =========================
   ADMINISTRATOR
========================= */

/** Jalankan sekali setelah mengganti ADMIN_INITIAL_PASSWORD di atas. */
function setAdminPassword() {
  const password = String(ADMIN_INITIAL_PASSWORD || "");
  if (
    password === "GANTI_DENGAN_PASSWORD_RAHASIA_MINIMAL_8_KARAKTER" ||
    password.length < 8
  ) {
    throw new Error(
      "Buka Code.gs dan ganti ADMIN_INITIAL_PASSWORD dengan password rahasia minimal 8 karakter."
    );
  }

  const salt = Utilities.getUuid();
  const hash = makeAdminHash_(salt, password);
  const props = PropertiesService.getScriptProperties();
  props.setProperty(ADMIN_SALT_KEY, salt);
  props.setProperty(ADMIN_HASH_KEY, hash);
  Logger.log("Password administrator berhasil dibuat.");
}

function makeAdminHash_(salt, password) {
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    salt + "|" + password,
    Utilities.Charset.UTF_8
  );
  return Utilities.base64Encode(bytes);
}

function adminLogin(email, password) {
  try {
    email = String(email || "").trim().toLowerCase();
    password = String(password || "");

    if (email !== ADMIN_EMAIL.toLowerCase()) {
      return { ok: false, message: "Email administrator tidak sesuai." };
    }
    if (!password) {
      return { ok: false, message: "Password wajib diisi." };
    }

    const props = PropertiesService.getScriptProperties();
    const salt = props.getProperty(ADMIN_SALT_KEY);
    const savedHash = props.getProperty(ADMIN_HASH_KEY);

    if (!salt || !savedHash) {
      return { ok: false, message: "Password admin belum dibuat. Jalankan setAdminPassword()." };
    }

    const enteredHash = makeAdminHash_(salt, password);
    if (enteredHash !== savedHash) {
      return { ok: false, message: "Password tidak sesuai." };
    }

    const token = Utilities.getUuid() + Utilities.getUuid();
    CacheService.getScriptCache().put(
      ADMIN_CACHE_PREFIX + token,
      email,
      21600
    );

    return { ok: true, token: token, message: "Login berhasil." };
  } catch (error) {
    return { ok: false, message: "Kesalahan sistem: " + error.message };
  }
}

function checkAdminSession_(token) {
  if (!token) throw new Error("Sesi tidak valid. Silakan login kembali.");

  const email = CacheService.getScriptCache().get(
    ADMIN_CACHE_PREFIX + token
  );
  if (email !== ADMIN_EMAIL.toLowerCase()) {
    throw new Error("Sesi berakhir. Silakan login kembali.");
  }
  return true;
}

function getAdminSheet_() {
  const props = PropertiesService.getScriptProperties();
  const sheetId = props.getProperty(PROP_SHEET_ID);
  if (!sheetId) throw new Error("Database tidak ditemukan.");

  const ss = SpreadsheetApp.openById(sheetId);
  const sheet = ss.getSheetByName("Pendaftaran");
  if (!sheet) throw new Error("Sheet Pendaftaran tidak ditemukan.");

  if (sheet.getLastColumn() < 12 || !sheet.getRange(1, 12).getValue()) {
    sheet.getRange(1, 12).setValue("Status Pendaftaran");
  }

  sheet.getRange(1, 12)
    .setFontWeight("bold")
    .setBackground("#12324a")
    .setFontColor("#ffffff");

  return sheet;
}

function adminList(token) {
  checkAdminSession_(token);
  const sheet = getAdminSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { ok: true, data: [] };

  const values = sheet.getRange(2, 1, lastRow - 1, 12).getValues();
  const result = values.map(function(row) {
    let detail = {};
    try {
      detail = JSON.parse(row[9] || "{}");
    } catch (err) {
      detail = {};
    }

    return {
      tanggal: row[0] instanceof Date
        ? Utilities.formatDate(row[0], Session.getScriptTimeZone(), "dd-MM-yyyy HH:mm")
        : String(row[0] || ""),
      nomor: String(row[1] || ""),
      nama: String(row[2] || ""),
      ayah: String(row[4] || ""),
      detail: detail,
      dokumen: String(row[10] || ""),
      status: String(row[11] || "Menunggu Verifikasi")
    };
  });

  result.reverse();
  return { ok: true, data: result };
}

function adminUpdateStatus(token, nomor, status) {
  checkAdminSession_(token);

  const allowed = ["Menunggu Verifikasi", "Diterima", "Ditolak"];
  if (allowed.indexOf(status) === -1) {
    throw new Error("Status tidak diizinkan.");
  }

  const sheet = getAdminSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) throw new Error("Data pendaftaran kosong.");

  const ids = sheet.getRange(2, 2, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(nomor)) {
      sheet.getRange(i + 2, 12).setValue(status);
      return { ok: true, message: "Status berhasil diperbarui." };
    }
  }

  throw new Error("Nomor pendaftaran tidak ditemukan.");
}

function adminEditRegistration(token, nomor, data) {
  checkAdminSession_(token);
  const allowedUnits = ["SD IT Qudwah Sungai Rengit", "KB Islam Terpadu Qudwah"];
  const student = data && data["DATA CALON SISWA"] ? data["DATA CALON SISWA"] : {};
  if (allowedUnits.indexOf(String(student.unit || "")) === -1) {
    throw new Error("Unit pendidikan harus dipilih dari dua pilihan yang tersedia.");
  }
  const sheet = getAdminSheet_();
  const last = sheet.getLastRow();
  if (last < 2) throw new Error("Data pendaftaran tidak ditemukan.");
  const rows = sheet.getRange(2, 1, last - 1, 12).getValues();
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][1]) !== String(nomor)) continue;
    const father = data["DATA AYAH KANDUNG"] || {};
    const mother = data["DATA IBU KANDUNG"] || {};
    const guardian = data["DATA WALI"] || {};
    const contact = data["KONTAK"] || {};
    const rowNo = i + 2;
    sheet.getRange(rowNo, 3, 1, 8).setValues([[
      student.nama || "", student.nik || "", father.nama || "", mother.nama || "",
      guardian.nama || "", contact.hp || "", contact.email || "", JSON.stringify(data)
    ]]);
    return { ok: true, message: "Data pendaftar berhasil diperbarui." };
  }
  throw new Error("Nomor pendaftaran tidak ditemukan.");
}

function adminDeleteRegistration(token, nomor) {
  checkAdminSession_(token);
  const sheet = getAdminSheet_();
  const last = sheet.getLastRow();
  if (last < 2) throw new Error("Data pendaftaran kosong.");
  const ids = sheet.getRange(2, 2, last - 1, 1).getValues();
  let rowNo = -1;
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(nomor)) { rowNo = i + 2; break; }
  }
  if (rowNo < 0) throw new Error("Nomor pendaftaran tidak ditemukan.");
  sheet.deleteRow(rowNo);
  // Hapus baris riwayat pembayaran terkait agar tidak tertinggal sebagai transaksi yatim.
  const props = PropertiesService.getScriptProperties();
  const sheetId = props.getProperty(PROP_SHEET_ID);
  const ss = SpreadsheetApp.openById(sheetId);
  const pay = ss.getSheetByName(PSB_PAYMENT_SHEET);
  if (pay && pay.getLastRow() > 1) {
    const idsPay = pay.getRange(2, 3, pay.getLastRow() - 1, 1).getValues();
    for (let i = idsPay.length - 1; i >= 0; i--) {
      if (String(idsPay[i][0]) === String(nomor)) pay.deleteRow(i + 2);
    }
  }
  return { ok: true, message: "Data pendaftar dan riwayat pembayaran pada spreadsheet berhasil dihapus. Berkas PDF lama di Drive tidak ikut dihapus." };
}

function adminLogout(token) {
  if (token) {
    CacheService.getScriptCache().remove(ADMIN_CACHE_PREFIX + token);
  }
  return { ok: true };
}

function getWebAppUrl() {
  return ScriptApp.getService().getUrl();
}

/* =========================
   RESET PASSWORD VIA OTP
========================= */

function requestAdminPasswordReset(email) {
  email = String(email || "").trim().toLowerCase();
  if (email !== ADMIN_EMAIL.toLowerCase()) {
    return { ok: false, message: "Email administrator tidak terdaftar." };
  }

  const otp = String(Math.floor(100000 + Math.random() * 900000));
  const cache = CacheService.getScriptCache();
  cache.put(ADMIN_RESET_PREFIX + email, otp, 300);

  try {
    MailApp.sendEmail({
      to: ADMIN_EMAIL,
      subject: "Kode Reset Password Admin PSB SIT Qudwah",
      body:
        "Assalamu'alaikum.\n\n" +
        "Kode verifikasi reset password Panel Admin PSB SIT Qudwah:\n\n" +
        otp +
        "\n\nKode berlaku selama 5 menit.\n" +
        "Jika Anda tidak meminta reset password, abaikan email ini."
    });

    return { ok: true, message: "Kode OTP telah dikirim ke email administrator." };
  } catch (error) {
    cache.remove(ADMIN_RESET_PREFIX + email);
    return { ok: false, message: "Gagal mengirim email: " + error.message };
  }
}

function resetAdminPassword(email, otp, newPassword) {
  email = String(email || "").trim().toLowerCase();
  otp = String(otp || "").trim();
  newPassword = String(newPassword || "");

  if (email !== ADMIN_EMAIL.toLowerCase()) {
    throw new Error("Email administrator tidak sesuai.");
  }
  if (newPassword.length < 8) {
    throw new Error("Password minimal 8 karakter.");
  }

  const cache = CacheService.getScriptCache();
  const savedOtp = cache.get(ADMIN_RESET_PREFIX + email);
  if (!savedOtp || savedOtp !== otp) {
    throw new Error("Kode OTP salah atau sudah kedaluwarsa.");
  }

  const salt = Utilities.getUuid();
  const hash = makeAdminHash_(salt, newPassword);
  const props = PropertiesService.getScriptProperties();
  props.setProperty(ADMIN_SALT_KEY, salt);
  props.setProperty(ADMIN_HASH_KEY, hash);
  cache.remove(ADMIN_RESET_PREFIX + email);

  // Semua sesi lama dibatalkan dengan mengandalkan token cache yang kedaluwarsa.
  return { ok: true, message: "Password administrator berhasil diperbarui." };
}

function otorisasiEmailAdmin() {
  MailApp.getRemainingDailyQuota();
  Logger.log("Izin pengiriman email berhasil diberikan.");
}

function testKirimEmailAdmin() {
  const kuota = MailApp.getRemainingDailyQuota();
  Logger.log("Kuota email tersedia: " + kuota);

  MailApp.sendEmail({
    to: ADMIN_EMAIL,
    subject: "TES EMAIL PSB SIT QUDWAH",
    body: "Pengujian pengiriman email dari aplikasi PSB SIT Qudwah."
  });

  Logger.log("Perintah pengiriman email berhasil dijalankan.");
}

function getLogoSITQudwah() {
  const LOGO_FILE_ID = "1CMNuB7jvpMJQFi2wF6RMfMzGEXBajL-z";
  const file = DriveApp.getFileById(LOGO_FILE_ID);
  const blob = file.getBlob();
  return "data:" + blob.getContentType() + ";base64," +
    Utilities.base64Encode(blob.getBytes());
}

/* =========================
   MODUL KWITANSI PEMBAYARAN
========================= */

function getPaymentSheet_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(PROP_SHEET_ID);
  if (!id) throw new Error("Database PSB belum disiapkan.");

  const ss = SpreadsheetApp.openById(id);
  let sh = ss.getSheetByName(PSB_PAYMENT_SHEET);

  const headers = [
    "Waktu Simpan", "Nomor Kwitansi", "Nomor Pendaftaran", "Nama Siswa",
    "Nama Pembayar", "Tanggal Pembayaran", "Keperluan", "Jenis Pembayaran",
    "Tagihan Awal", "Potongan (%)", "Nominal Potongan", "Tagihan Bersih",
    "Dibayar Sekarang", "Akumulasi Dibayar", "Sisa Tagihan", "Cicilan Ke",
    "Catatan", "URL PDF Google Drive", "Unit Pendidikan"
  ];

  if (!sh) {
    sh = ss.insertSheet(PSB_PAYMENT_SHEET);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
  } else if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
  } else if (sh.getLastColumn() < headers.length || !sh.getRange(1, headers.length).getValue()) {
    // Tambahkan kolom Unit Pendidikan pada sheet Pembayaran yang dibuat versi sebelumnya.
    sh.getRange(1, headers.length).setValue(headers[headers.length - 1]);
  }

  sh.getRange(1, 1, 1, 19)
    .setFontWeight("bold")
    .setBackground("#12324a")
    .setFontColor("#ffffff");
  return sh;
}

function adminGetStudentsForReceipt(token) {
  checkAdminSession_(token);
  const sh = getAdminSheet_();
  const last = sh.getLastRow();
  if (last < 2) return { ok: true, students: [] };

  const rows = sh.getRange(2, 1, last - 1, 12).getValues();
  const students = rows.map(function(r) {
    let d = {};
    try {
      d = JSON.parse(r[9] || "{}");
    } catch (err) {
      d = {};
    }

    const student = d["DATA CALON SISWA"] || {};
    const father = d["DATA AYAH KANDUNG"] || {};
    const mother = d["DATA IBU KANDUNG"] || {};
    const guardian = d["DATA WALI"] || {};

    return {
      nomor: String(r[1] || ""),
      nama: String(r[2] || student.nama || ""),
      unit: String(student.unit || ""),
      pembayar: String(father.nama || mother.nama || guardian.nama || ""),
      ayah: String(r[4] || ""),
      ibu: String(r[5] || ""),
      wali: String(r[6] || ""),
      status: String(r[11] || "Menunggu Verifikasi")
    };
  }).filter(function(s) {
    return s.nomor;
  }).reverse();

  return { ok: true, students: students };
}

function getPaymentRowsForStudent_(registrationNo) {
  const sh = getPaymentSheet_();
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 19).getValues().filter(function(r) {
    return String(r[2]) === String(registrationNo);
  });
}

function adminGetPaymentSummary(token, registrationNo) {
  checkAdminSession_(token);
  if (!registrationNo) throw new Error("Nomor pendaftaran wajib diisi.");

  const rows = getPaymentRowsForStudent_(registrationNo);
  let total = 0;
  let count = 0;
  let lastReceipt = "";

  rows.forEach(function(r) {
    total += Number(r[12] || 0);
    count++;
    lastReceipt = String(r[1] || "");
  });

  return {
    ok: true,
    totalPaid: total,
    paymentCount: count,
    lastReceipt: lastReceipt
  };
}

/**
 * Membuat PDF melalui Google Docs (bukan konversi HTML langsung).
 * Metode ini lebih kompatibel dengan Google Apps Script.
 */
function createReceiptPdf_(data, folder, safeNo) {
  const doc = DocumentApp.create("TEMP-" + safeNo);
  const body = doc.getBody();
  body.clear();
  // A4 portrait with exact 1 cm margins on all sides (points: 1 cm = 28.35 pt).
  body.setPageWidth(595.28);
  body.setPageHeight(841.89);
  body.setMarginTop(28.35);
  body.setMarginBottom(28.35);
  body.setMarginLeft(28.35);
  body.setMarginRight(28.35);

  const logoFile = DriveApp.getFileById("1CMNuB7jvpMJQFi2wF6RMfMzGEXBajL-z");
  const logoImage = body.appendImage(logoFile.getBlob());
  logoImage.setWidth(46).setHeight(46);
  logoImage.getParent().asParagraph().setAlignment(DocumentApp.HorizontalAlignment.CENTER);

  const schoolTitle = body.appendParagraph("SEKOLAH ISLAM TERPADU QUDWAH");
  schoolTitle.setHeading(DocumentApp.ParagraphHeading.HEADING2).setSpacingBefore(0).setSpacingAfter(1).setAlignment(DocumentApp.HorizontalAlignment.CENTER);
  schoolTitle.editAsText().setFontSize(13);

  const schoolPlace = body.appendParagraph("SUNGAI RENGIT");
  schoolPlace.setSpacingBefore(0).setSpacingAfter(1).setAlignment(DocumentApp.HorizontalAlignment.CENTER);
  schoolPlace.editAsText().setFontSize(9);

  const receiptSubTitle = body.appendParagraph("KWITANSI PEMBAYARAN PESERTA DIDIK BARU");
  receiptSubTitle.setSpacingBefore(0).setSpacingAfter(2).setAlignment(DocumentApp.HorizontalAlignment.CENTER);
  receiptSubTitle.editAsText().setFontSize(9);

  body.appendHorizontalRule();

  const receiptHeading = body.appendParagraph("KWITANSI");
  receiptHeading.setHeading(DocumentApp.ParagraphHeading.HEADING1).setSpacingBefore(3).setSpacingAfter(3).setAlignment(DocumentApp.HorizontalAlignment.CENTER);
  receiptHeading.editAsText().setFontSize(15);

  const receiptNumber = body.appendParagraph("Nomor Kwitansi: " + safeNo);
  receiptNumber.setSpacingBefore(0).setSpacingAfter(3).setAlignment(DocumentApp.HorizontalAlignment.RIGHT);
  receiptNumber.editAsText().setFontSize(8);

  const rows = [
    ["Telah diterima dari", String(data.pembayar || "Orang tua / wali siswa")],
    ["Nama calon siswa", String(data.nama || "")],
    ["Unit pendidikan", String(data.unit || "Belum tercatat")],
    ["Nomor pendaftaran", String(data.nomor || "")],
    ["Untuk pembayaran", String(data.keperluan || "")],
    ["Jenis pembayaran", String(data.jenis || "").toUpperCase()],
    ["Jumlah dibayarkan", formatRupiah_(data.bayar)],
    ["Total tagihan awal", formatRupiah_(data.tagihanAwal)],
    ["Potongan biaya (" + Number(data.persen || 0) + "%)", formatRupiah_(data.potongan)],
    ["Total setelah potongan", formatRupiah_(data.tagihanBersih)],
    ["Akumulasi pembayaran", formatRupiah_(data.akumulasi)],
    ["Sisa tagihan", formatRupiah_(data.sisa)],
    ["Tanggal", formatDateReceipt_(data.tanggal)]
  ];

  if (String(data.jenis) === "cicil") {
    rows.splice(6, 0, ["Cicilan ke", String(data.cicilanKe || 1)]);
  }

  const table = body.appendTable(rows);
  table.setBorderWidth(0.5);
  for (let i = 0; i < table.getNumRows(); i++) {
    table.getRow(i).getCell(0).editAsText().setFontSize(8);
    table.getRow(i).getCell(1).editAsText().setFontSize(8);
    const label = table.getRow(i).getCell(0).getText();
    const emphasize = [
      "Jumlah dibayarkan",
      "Total setelah potongan",
      "Sisa tagihan"
    ].indexOf(label) !== -1;
    table.getRow(i).getCell(0).editAsText().setBold(emphasize);
    table.getRow(i).getCell(1).editAsText().setBold(emphasize);
  }

  body.appendParagraph("");
  const terbilangParagraph = body.appendParagraph("Terbilang: " + terbilangRupiah_(data.bayar));
  terbilangParagraph.setSpacingBefore(2).setSpacingAfter(2);
  terbilangParagraph.editAsText().setFontSize(8).setBold(true);

  if (data.catatan) {
    const noteParagraph = body.appendParagraph("Catatan: " + String(data.catatan));
    noteParagraph.setSpacingBefore(0).setSpacingAfter(2);
    noteParagraph.editAsText().setFontSize(8);
  }

  body.appendParagraph("");
  const dateParagraph = body.appendParagraph("Sungai Rengit, " + formatDateReceipt_(data.tanggal));
  dateParagraph.setSpacingBefore(2).setSpacingAfter(0);
  dateParagraph.editAsText().setFontSize(8);
  const signatureTable = body.appendTable([["", ""], [String(data.pembayar || "(................................)"), String(data.penerima || "(................................)")], ["Orang Tua / Pembayar", "Petugas Penerima"]]);
  signatureTable.setBorderWidth(0);
  if (data.ttdPenerima && /^data:image\/(png|jpeg);base64,/.test(String(data.ttdPenerima))) {
    const parts = String(data.ttdPenerima).split(",");
    const mime = String(data.ttdPenerima).substring(5, String(data.ttdPenerima).indexOf(";"));
    const signatureBlob = Utilities.newBlob(Utilities.base64Decode(parts[1]), mime, "ttd-penerima");
    const sigCell = signatureTable.getRow(0).getCell(1);
    const sigParagraph = sigCell.appendParagraph("");
    sigParagraph.setAlignment(DocumentApp.HorizontalAlignment.CENTER);
    sigParagraph.appendInlineImage(signatureBlob).setWidth(95).setHeight(34);
  }
  for (let c = 0; c < 2; c++) {
    signatureTable.getRow(1).getCell(c).editAsText().setBold(true);
    signatureTable.getRow(1).getCell(c).editAsText().setFontSize(8);
    signatureTable.getRow(2).getCell(c).editAsText().setFontSize(7);
  }
  body.appendParagraph("");
  body.appendParagraph("Kwitansi ini merupakan bukti penerimaan pembayaran yang sah setelah ditandatangani petugas.")
    .setFontSize(7).setSpacingBefore(1).setSpacingAfter(0)
    .setAlignment(DocumentApp.HorizontalAlignment.CENTER);

  // Compact all paragraphs to keep the complete receipt on one A4 page.
  for (let i = 0; i < body.getNumChildren(); i++) {
    const child = body.getChild(i);
    if (child.getType() === DocumentApp.ElementType.PARAGRAPH) {
      const p = child.asParagraph();
      p.setSpacingBefore(0).setSpacingAfter(1).setLineSpacing(1);
    }
  }

  doc.saveAndClose();

  const tempFile = DriveApp.getFileById(doc.getId());
  const pdfBlob = tempFile.getAs(MimeType.PDF).setName(safeNo + ".pdf");
  const pdfFile = folder.createFile(pdfBlob);
  tempFile.setTrashed(true);
  return pdfFile;
}

function getRegisteredStudentUnit_(registrationNo) {
  const sheet = getAdminSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) throw new Error("Data pendaftaran belum tersedia.");

  const rows = sheet.getRange(2, 1, lastRow - 1, 12).getValues();
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][1]) === String(registrationNo)) {
      let details = {};
      try { details = JSON.parse(rows[i][9] || "{}"); } catch (err) {}
      const student = details["DATA CALON SISWA"] || {};
      const unit = String(student.unit || "").trim();
      if (!unit) throw new Error("Unit pendidikan siswa ini belum tercatat pada data pendaftaran.");
      return unit;
    }
  }
  throw new Error("Nomor pendaftaran tidak ditemukan.");
}

/** Folder tanda tangan penerima disimpan di dalam folder utama PSB. */
function getRecipientSignatureFolder_() {
  const parentId = PropertiesService.getScriptProperties().getProperty(PROP_FOLDER_ID);
  if (!parentId) throw new Error("Folder dokumen PSB belum tersedia.");
  const parent = DriveApp.getFolderById(parentId);
  const name = "Tanda Tangan Penerima Kwitansi";
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function recipientSignatureFileName_(name) {
  return "TTD-" + Utilities.base64EncodeWebSafe(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, String(name).trim().toLowerCase()
  )).replace(/=+$/g, "").substring(0, 32);
}

function adminSaveRecipientSignature(token, recipientName, dataUrl) {
  checkAdminSession_(token);
  const name = String(recipientName || "").trim();
  if (!name) throw new Error("Nama penerima wajib diisi.");
  const match = String(dataUrl || "").match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) throw new Error("File tanda tangan harus berupa PNG atau JPG yang valid.");
  const bytes = Utilities.base64Decode(match[2]);
  if (bytes.length > 2 * 1024 * 1024) throw new Error("Ukuran tanda tangan maksimal 2 MB.");
  const mime = match[1];
  const ext = mime === "image/png" ? "png" : "jpg";
  const folder = getRecipientSignatureFolder_();
  const fileName = recipientSignatureFileName_(name) + "." + ext;
  const old = folder.getFilesByName(fileName);
  while (old.hasNext()) old.next().setTrashed(true);
  const file = folder.createFile(Utilities.newBlob(bytes, mime, fileName));
  file.setDescription(name);
  return {ok:true, dataUrl:"data:" + mime + ";base64," + Utilities.base64Encode(file.getBlob().getBytes())};
}

function adminListRecipientSignatures(token) {
  checkAdminSession_(token);
  const folder = getRecipientSignatureFolder_();
  const it = folder.getFiles();
  const names = [];
  while (it.hasNext()) {
    const file = it.next();
    const name = String(file.getDescription() || "").trim();
    if (name && names.indexOf(name) === -1) names.push(name);
  }
  names.sort(function(a, b) { return a.localeCompare(b, "id"); });
  return {ok:true, names:names};
}

function adminGetRecipientSignature(token, recipientName) {
  checkAdminSession_(token);
  const name = String(recipientName || "").trim();
  if (!name) return {ok:false};
  const folder = getRecipientSignatureFolder_();
  const base = recipientSignatureFileName_(name);
  for (const ext of ["png", "jpg"]) {
    const it = folder.getFilesByName(base + "." + ext);
    if (it.hasNext()) {
      const blob = it.next().getBlob();
      return {ok:true, dataUrl:"data:" + blob.getContentType() + ";base64," + Utilities.base64Encode(blob.getBytes())};
    }
  }
  return {ok:false};
}

function adminSaveReceipt(token, payload) {
  checkAdminSession_(token);
  if (!payload || !payload.data) {
    throw new Error("Data kwitansi tidak lengkap.");
  }

  const d = payload.data;
  const registrationNo = String(d.nomor || "").trim();
  const amount = Number(d.bayar || 0);
  const initialBill = Number(d.tagihanAwal || 0);
  const discountPercent = Number(d.persen || 0);

  if (!registrationNo || !d.nama || amount <= 0 || initialBill <= 0) {
    throw new Error("Nomor pendaftaran, nama siswa, tagihan, dan pembayaran wajib valid.");
  }
  if (discountPercent < 0 || discountPercent > 100) {
    throw new Error("Persentase potongan harus antara 0 sampai 100.");
  }
  // Unit diambil dari data pendaftaran asli, bukan dari nilai kiriman browser.
  d.unit = getRegisteredStudentUnit_(registrationNo);

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    // Validasi ulang di server agar angka dari browser tidak bisa dimanipulasi.
    const paymentRows = getPaymentRowsForStudent_(registrationNo);
    const previousPaid = paymentRows.reduce(function(sum, r) {
      return sum + Number(r[12] || 0);
    }, 0);

    const discount = Math.round(initialBill * discountPercent / 100);
    const netBill = initialBill - discount;
    const expectedAccumulated = previousPaid + amount;
    const remaining = netBill - expectedAccumulated;

    if (amount > netBill || expectedAccumulated > netBill) {
      throw new Error("Pembayaran melebihi sisa tagihan. Periksa kembali riwayat pembayaran.");
    }
    if (String(d.jenis) === "lunas" && (previousPaid > 0 || amount !== netBill)) {
      throw new Error("Pembayaran lunas hanya dapat dilakukan jika belum ada pembayaran sebelumnya dan nominal sama dengan tagihan bersih.");
    }
    if (String(d.jenis) !== "lunas" && String(d.jenis) !== "cicil") {
      throw new Error("Jenis pembayaran tidak valid.");
    }

    // Pastikan nilai yang direkam sesuai hasil perhitungan server.
    d.potongan = discount;
    d.tagihanBersih = netBill;
    d.akumulasi = expectedAccumulated;
    d.sisa = remaining;
    d.bayar = amount;

    const props = PropertiesService.getScriptProperties();
    const parentId = props.getProperty(PROP_FOLDER_ID);
    if (!parentId) throw new Error("Folder dokumen PSB belum tersedia.");

    const parent = DriveApp.getFolderById(parentId);
    const folderIterator = parent.getFoldersByName(PSB_RECEIPT_FOLDER);
    const folder = folderIterator.hasNext()
      ? folderIterator.next()
      : parent.createFolder(PSB_RECEIPT_FOLDER);

    const safeNo = String(d.nomorKwitansi || ("KW-PSB-" + Date.now()))
      .replace(/[^A-Za-z0-9_-]/g, "_");

    // Cegah penyimpanan ganda dengan nomor kwitansi yang sama.
    const paymentSheet = getPaymentSheet_();
    const last = paymentSheet.getLastRow();
    if (last >= 2) {
      const existing = paymentSheet.getRange(2, 2, last - 1, 1).getValues();
      const duplicate = existing.some(function(row) {
        return String(row[0]) === safeNo;
      });
      if (duplicate) throw new Error("Nomor kwitansi ini sudah pernah disimpan. Buat kwitansi baru.");
    }

    // PDF dibuat di browser dari tampilan kwitansi yang sama dengan pratinjau/cetak.
    // Simpan byte PDF yang dikirim browser agar file Drive identik dengan unduhan.
    const pdfBase64 = String(payload.pdfBase64 || "");
    if (!pdfBase64) throw new Error("Data PDF tidak diterima. Silakan buat ulang kwitansi.");
    if (pdfBase64.length > 9000000) throw new Error("Ukuran PDF terlalu besar untuk dikirim. Kurangi ukuran gambar tanda tangan/logo.");
    const pdfBytes = Utilities.base64Decode(pdfBase64);
    const pdfBlob = Utilities.newBlob(pdfBytes, "application/pdf", safeNo + ".pdf");
    const file = folder.createFile(pdfBlob);

    paymentSheet.appendRow([
      new Date(), safeNo, registrationNo, String(d.nama),
      String(d.pembayar || ""), String(d.tanggal || ""),
      String(d.keperluan || ""), String(d.jenis || ""),
      initialBill, discountPercent, discount, netBill,
      amount, expectedAccumulated, remaining,
      Number(d.cicilanKe || 0), String(d.catatan || ""), file.getUrl(),
      String(d.unit || "")
    ]);

    return {
      ok: true,
      nomorKwitansi: safeNo,
      fileUrl: file.getUrl(),
      fileName: file.getName()
    };
  } finally {
    lock.releaseLock();
  }
}

/** Hapus satu kwitansi dari sheet Pembayaran dan pindahkan PDF terkait ke Sampah Drive. */
function adminDeleteReceipt(token, receiptNo) {
  checkAdminSession_(token);
  const target = String(receiptNo || "").trim();
  if (!target) throw new Error("Nomor kwitansi wajib diisi.");

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sh = getPaymentSheet_();
    const last = sh.getLastRow();
    if (last < 2) throw new Error("Riwayat kwitansi tidak ditemukan.");

    const values = sh.getRange(2, 1, last - 1, 19).getValues();
    let sheetRow = -1;
    let pdfUrl = "";
    for (let i = 0; i < values.length; i++) {
      if (String(values[i][1] || "") === target) {
        sheetRow = i + 2;
        pdfUrl = String(values[i][17] || "");
        break;
      }
    }
    if (sheetRow < 0) throw new Error("Kwitansi tidak ditemukan atau sudah dihapus.");

    // Pindahkan PDF terkait ke Sampah. Jika URL bukan URL Drive yang valid,
    // jangan hapus catatan pembayaran agar tidak meninggalkan file yatim.
    if (pdfUrl) {
      const match = pdfUrl.match(/[-\w]{25,}/);
      if (match) {
        try {
          DriveApp.getFileById(match[0]).setTrashed(true);
        } catch (err) {
          throw new Error("PDF tidak dapat dipindahkan ke Sampah Drive. Riwayat kwitansi tidak dihapus. Detail: " + err.message);
        }
      }
    }

    sh.deleteRow(sheetRow);
    return { ok: true, message: "Kwitansi " + target + " berhasil dihapus. PDF terkait dipindahkan ke Sampah Google Drive." };
  } finally {
    lock.releaseLock();
  }
}

function adminListReceipts(token, registrationNo) {
  checkAdminSession_(token);
  const sh = getPaymentSheet_();
  const last = sh.getLastRow();
  if (last < 2) return { ok: true, data: [] };

  const rows = sh.getRange(2, 1, last - 1, 19).getValues()
    .filter(function(r) {
      return !registrationNo || String(r[2]) === String(registrationNo);
    });

  rows.reverse();
  return {
    ok: true,
    data: rows.map(function(r) {
      return {
        waktu: r[0] instanceof Date
          ? Utilities.formatDate(r[0], Session.getScriptTimeZone(), "dd-MM-yyyy HH:mm")
          : String(r[0] || ""),
        nomorKwitansi: String(r[1] || ""),
        nomor: String(r[2] || ""),
        nama: String(r[3] || ""),
        tanggal: String(r[5] || ""),
        jenis: String(r[7] || ""),
        bayar: Number(r[12] || 0),
        akumulasi: Number(r[13] || 0),
        sisa: Number(r[14] || 0),
        url: String(r[17] || ""),
        unit: String(r[18] || "")
      };
    })
  };
}

/* =========================
   UTILITAS
========================= */

function formatRupiah_(value) {
  return "Rp " + Number(value || 0).toLocaleString("id-ID");
}

function formatDateReceipt_(value) {
  if (!value) return "-";
  const parts = String(value).split("-");
  if (parts.length === 3) {
    const date = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    return Utilities.formatDate(date, Session.getScriptTimeZone(), "dd MMMM yyyy");
  }
  return String(value);
}

function terbilangRupiah_(number) {
  let n = Math.floor(Math.abs(Number(number) || 0));
  if (!n) return "Nol rupiah";

  const words = [
    "", "satu", "dua", "tiga", "empat", "lima", "enam",
    "tujuh", "delapan", "sembilan", "sepuluh", "sebelas"
  ];

  function spell(x) {
    if (x < 12) return words[x];
    if (x < 20) return spell(x - 10) + " belas";
    if (x < 100) return spell(Math.floor(x / 10)) + " puluh " + spell(x % 10);
    if (x < 200) return "seratus " + spell(x - 100);
    if (x < 1000) return spell(Math.floor(x / 100)) + " ratus " + spell(x % 100);
    if (x < 2000) return "seribu " + spell(x - 1000);
    if (x < 1000000) return spell(Math.floor(x / 1000)) + " ribu " + spell(x % 1000);
    if (x < 1000000000) return spell(Math.floor(x / 1000000)) + " juta " + spell(x % 1000000);
    if (x < 1000000000000) return spell(Math.floor(x / 1000000000)) + " miliar " + spell(x % 1000000000);
    return spell(Math.floor(x / 1000000000000)) + " triliun " + spell(x % 1000000000000);
  }

  return spell(n).replace(/\s+/g, " ").trim() + " rupiah";
}

function escapeHtml_(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}