import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  try {
    const body = await req.json();
    if (body?.action === "save_receipt") {
      return await saveReceipt(body, req);
    }
    if (body?.action === "delete_receipt") {
      return await deleteReceipt(body, req);
    }
    if (body?.action === "get_receipt_pdf") {
      return await getReceiptPdf(body, req);
    }
    if (body?.action === "staff_list") {
      return await staffList(req);
    }
    if (body?.action === "staff_save") {
      return await staffSave(body, req);
    }
    if (body?.action === "staff_delete") {
      return await staffDelete(body, req);
    }
    const data = body?.data ?? {};
    const student = data["DATA CALON SISWA"] ?? {};
    const name = String(student.nama ?? "").trim();
    const unit = String(student.unit ?? "").trim();
    if (name.length < 2) return reply({ error: "Nama calon siswa wajib diisi." }, 400);
    if (!["SD IT Qudwah Sungai Rengit", "KB Islam Terpadu Qudwah"].includes(unit)) {
      return reply({ error: "Unit pendidikan tidak valid." }, 400);
    }

    const files = Array.isArray(body.files) ? body.files : [];
    if (files.length > 5) return reply({ error: "Maksimal 5 dokumen." }, 400);
    for (const f of files) {
      if (!f?.data || !f?.name) return reply({ error: "Dokumen tidak valid." }, 400);
      if (Math.floor(String(f.data).length * 0.75) > 8 * 1024 * 1024) {
        return reply({ error: "Ukuran setiap dokumen maksimal 8 MB." }, 400);
      }
    }

    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const registrationId = "PSB-" + new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0,14)
      + "-" + crypto.getRandomValues(new Uint16Array(1))[0].toString().padStart(5,"0");

    // Upload berkas ke Google Drive menggunakan OAuth akun arsipadm.qudwah@gmail.com.
    const driveLinks: Array<{name:string; id:string; url:string}> = [];
    if (files.length) {
      const folderId = Deno.env.get("GOOGLE_DRIVE_FOLDER_ID");
      if (!folderId || !Deno.env.get("GOOGLE_CLIENT_ID") ||
          !Deno.env.get("GOOGLE_CLIENT_SECRET") || !Deno.env.get("GOOGLE_REFRESH_TOKEN")) {
        return reply({ error: "Integrasi Google Drive OAuth belum dikonfigurasi lengkap." }, 503);
      }
      const token = await getGoogleAccessToken();
      for (const file of files) {
        const safeName = registrationId + "_" + String(file.name).replace(/[^\w.() -]/g, "_");
        const bytes = Uint8Array.from(atob(file.data), c => c.charCodeAt(0));
        const metadata = { name: safeName, parents: [folderId] };
        const boundary = "ppdb_" + crypto.randomUUID();
        const multipart = new Blob([
          "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n",
          JSON.stringify(metadata),
          "\r\n--" + boundary + "\r\nContent-Type: " + (file.mimeType || "application/octet-stream") + "\r\n\r\n",
          bytes,
          "\r\n--" + boundary + "--",
        ]);
        const up = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink", {
          method: "POST",
          headers: { Authorization: "Bearer " + token, "Content-Type": "multipart/related; boundary=" + boundary },
          body: multipart,
        });
        const uploaded = await up.json();
        if (!up.ok) throw new Error("Upload Google Drive gagal: " + (uploaded.error?.message || up.status));
        driveLinks.push({ name: uploaded.name, id: uploaded.id, url: uploaded.webViewLink || "https://drive.google.com/file/d/" + uploaded.id + "/view" });
      }
    }

    const { data: row, error } = await supabase.from("pendaftaran").insert({
      nomor_pendaftaran: registrationId,
      nama_calon_siswa: name,
      unit_pendidikan: unit,
      data,
      dokumen: driveLinks,
    }).select("nomor_pendaftaran").single();

    if (error) throw new Error("Gagal menyimpan database: " + error.message);
    return reply({ ok: true, registrationId: row.nomor_pendaftaran, message: "Terima kasih. Data pendaftaran telah berhasil diterima." });
  } catch (e) {
    return reply({ error: e instanceof Error ? e.message : "Terjadi kesalahan server." }, 500);
  }
});

async function saveReceipt(body: any, req: Request): Promise<Response> {
  const authHeader = req.headers.get("Authorization") || "";
  const jwt = authHeader.replace(/^Bearer\s+/i, "");
  if (!jwt) return reply({ error: "Sesi administrator tidak ditemukan." }, 401);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await supabase.auth.getUser(jwt);
  if (userError || !userData.user) return reply({ error: "Sesi login tidak valid: " + (userError?.message || "pengguna tidak ditemukan") }, 401);
  const { data: profile, error: profileError } = await supabase
    .from("profiles").select("role").eq("id", userData.user.id).maybeSingle();
  if (profileError || profile?.role !== "admin") return reply({ error: "Akses administrator ditolak." }, 403);

  const d = body?.data || {};
  const registrationId = String(d.pendaftaran_id || "");
  const amount = Number(d.jumlah || 0);
  const bill = Number(d.tagihan_awal || 0);
  const discountPercent = Number(d.diskon_persen || 0);
  const receiptNo = String(d.nomor_kwitansi || "").trim();
  if (!registrationId || !receiptNo || amount <= 0 || bill <= 0 ||
      discountPercent < 0 || discountPercent > 100) {
    return reply({ error: "Data pembayaran tidak valid." }, 400);
  }

  const { data: student, error: studentError } = await supabase.from("pendaftaran")
    .select("id,nomor_pendaftaran,nama_calon_siswa,unit_pendidikan")
    .eq("id", registrationId).single();
  if (studentError || !student) return reply({ error: "Data pendaftar tidak ditemukan." }, 404);

  const { data: previous, error: previousError } = await supabase.from("pembayaran")
    .select("jumlah,tagihan_bersih").eq("pendaftaran_id", registrationId);
  if (previousError) throw previousError;
  const paid = (previous || []).reduce((sum: number, row: any) => sum + Number(row.jumlah || 0), 0);
  const discount = Math.round(bill * discountPercent / 100);
  const net = bill - discount;
  const accumulated = paid + amount;
  const remaining = net - accumulated;
  if (remaining < 0) return reply({ error: "Pembayaran melebihi sisa tagihan." }, 400);
  if (String(d.jenis_pembayaran) === "Lunas" && (paid > 0 || amount !== net)) {
    return reply({ error: "Pembayaran lunas harus satu kali dan sama dengan tagihan bersih." }, 400);
  }
  if (!["Angsuran", "Lunas"].includes(String(d.jenis_pembayaran))) {
    return reply({ error: "Jenis pembayaran tidak valid." }, 400);
  }

  const pdfBase64 = String(body.pdfBase64 || "");
  if (!pdfBase64 || pdfBase64.length > 9000000) return reply({ error: "PDF kwitansi tidak valid atau terlalu besar." }, 400);
  const folderId = Deno.env.get("GOOGLE_DRIVE_FOLDER_ID");
  if (!folderId) return reply({ error: "GOOGLE_DRIVE_FOLDER_ID belum diatur." }, 503);
  const token = await getGoogleAccessToken();
  const safeName = receiptNo.replace(/[^A-Za-z0-9_-]/g, "_") + ".pdf";
  // Decode the Base64 payload; data URIs may include extra MIME parameters.
  const base64Payload = pdfBase64.includes(",") ? pdfBase64.slice(pdfBase64.indexOf(",") + 1) : pdfBase64;
  const normalizedBase64 = base64Payload.replace(/\s/g, "");
  if (!normalizedBase64 || !/^[A-Za-z0-9+/]*={0,2}$/.test(normalizedBase64)) {
    return reply({ error: "Format data PDF tidak valid (bukan Base64 standar)." }, 400);
  }
  let decodedPdf: string;
  try { decodedPdf = atob(normalizedBase64); }
  catch (_) { return reply({ error: "Isi PDF gagal didekode. Silakan muat ulang halaman dan buat kwitansi kembali." }, 400); }
  if (decodedPdf.length < 1000 || decodedPdf.slice(0, 5) !== "%PDF-") {
    return reply({ error: "PDF yang diterima kosong atau bukan dokumen PDF yang valid (" + decodedPdf.length + " byte)." }, 400);
  }
  const bytes = Uint8Array.from(decodedPdf, c => c.charCodeAt(0));
  if (bytes.length < 6000 || new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") {
    return reply({ error: "PDF kwitansi kosong atau tidak valid. File tidak diunggah ke Google Drive." }, 400);
  }
  const boundary = "receipt_" + crypto.randomUUID();
  const multipart = new Blob([
    "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n",
    JSON.stringify({ name: safeName, parents: [folderId] }),
    "\r\n--" + boundary + "\r\nContent-Type: application/pdf\r\n\r\n",
    bytes, "\r\n--" + boundary + "--",
  ]);
  const upload = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "multipart/related; boundary=" + boundary },
    body: multipart,
  });
  const uploaded = await upload.json();
  if (!upload.ok) throw new Error("Unggah kwitansi ke Google Drive gagal: " + (uploaded.error?.message || upload.status));

  const row = {
    pendaftaran_id: registrationId, nomor_kwitansi: receiptNo,
    jenis_pembayaran: String(d.jenis_pembayaran), jumlah: amount,
    diskon_persen: discountPercent, keterangan: String(d.keterangan || ""),
    nama_pembayar: String(d.nama_pembayar || ""), tanggal_pembayaran: d.tanggal_pembayaran,
    keperluan: String(d.keperluan || ""), tagihan_awal: bill,
    nominal_potongan: discount, tagihan_bersih: net,
    akumulasi_dibayar: accumulated, sisa_tagihan: remaining,
    cicilan_ke: Number(d.cicilan_ke || 0),
    url_pdf: uploaded.webViewLink || "https://drive.google.com/file/d/" + uploaded.id + "/view",
    unit_pendidikan: student.unit_pendidikan,
  };
  const { data: saved, error: insertError } = await supabase.from("pembayaran").insert(row).select("*").single();
  if (insertError) {
    await fetch("https://www.googleapis.com/drive/v3/files/" + uploaded.id, {
      method: "DELETE", headers: { Authorization: "Bearer " + token },
    });
    throw insertError;
  }
  return reply({ ok: true, payment: saved, fileUrl: row.url_pdf });
}


async function getReceiptPdf(body: any, req: Request): Promise<Response> {
  const authHeader = req.headers.get("Authorization") || "";
  const jwt = authHeader.replace(/^Bearer\s+/i, "");
  if (!jwt) return reply({ error: "Sesi administrator tidak ditemukan." }, 401);
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await supabase.auth.getUser(jwt);
  if (userError || !userData.user) return reply({ error: "Sesi login tidak valid." }, 401);
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", userData.user.id).maybeSingle();
  if (profile?.role !== "admin") return reply({ error: "Akses administrator ditolak." }, 403);

  const paymentId = String(body?.payment_id || "");
  if (!paymentId) return reply({ error: "ID kwitansi tidak ditemukan." }, 400);
  const { data: payment, error } = await supabase.from("pembayaran")
    .select("url_pdf,nomor_kwitansi").eq("id", paymentId).single();
  if (error || !payment) return reply({ error: "Data kwitansi tidak ditemukan." }, 404);
  const urlText = String(payment.url_pdf || "");
  let driveFileId = "";
  try {
    const parsedUrl = new URL(urlText);
    const pathParts = parsedUrl.pathname.split("/").filter(Boolean);
    const fileIndex = pathParts.indexOf("d");
    if (pathParts.includes("file") && fileIndex >= 0) driveFileId = pathParts[fileIndex + 1] || "";
    if (!driveFileId) driveFileId = parsedUrl.searchParams.get("id") || "";
  } catch (_) {
    driveFileId = "";
  }
  if (!driveFileId) return reply({ error: "File PDF kwitansi belum tersimpan di Google Drive." }, 404);

  const token = await getGoogleAccessToken();
  const response = await fetch("https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(driveFileId) + "?alt=media", {
    headers: { Authorization: "Bearer " + token },
  });
  if (!response.ok) throw new Error("Gagal mengambil PDF dari Google Drive: " + await response.text());
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > 7 * 1024 * 1024) return reply({ error: "Ukuran PDF terlalu besar untuk dibagikan langsung melalui perangkat." }, 413);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x8000, bytes.length)));
  return reply({ ok: true, fileName: String(payment.nomor_kwitansi || "kwitansi") + ".pdf", pdfBase64: btoa(binary) });
}

async function deleteReceipt(body: any, req: Request): Promise<Response> {
  const authHeader = req.headers.get("Authorization") || "";
  const jwt = authHeader.replace(/^Bearer\s+/i, "");
  if (!jwt) return reply({ error: "Sesi administrator tidak ditemukan." }, 401);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await supabase.auth.getUser(jwt);
  if (userError || !userData.user) return reply({ error: "Sesi login tidak valid: " + (userError?.message || "pengguna tidak ditemukan") }, 401);
  const { data: profile, error: profileError } = await supabase
    .from("profiles").select("role").eq("id", userData.user.id).maybeSingle();
  if (profileError || profile?.role !== "admin") return reply({ error: "Akses administrator ditolak." }, 403);

  const paymentId = String(body?.payment_id || "");
  if (!paymentId) return reply({ error: "ID kwitansi tidak ditemukan." }, 400);
  const { data: payment, error: findError } = await supabase
    .from("pembayaran").select("id,url_pdf,nomor_kwitansi").eq("id", paymentId).single();
  if (findError || !payment) return reply({ error: "Kwitansi tidak ditemukan." }, 404);

  // Hapus berkas PDF dari Drive bila kwitansi memiliki tautan file.
  const driveMatch = String(payment.url_pdf || "").match(/\/file\/d\/([^/?]+)/);
  if (driveMatch?.[1]) {
    const token = await getGoogleAccessToken();
    const driveDelete = await fetch("https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(driveMatch[1]), {
      method: "DELETE", headers: { Authorization: "Bearer " + token },
    });
    if (!driveDelete.ok && driveDelete.status !== 404) {
      const detail = await driveDelete.text();
      throw new Error("PDF di Google Drive belum terhapus: " + detail);
    }
  }

  const { error: deleteError } = await supabase.from("pembayaran").delete().eq("id", paymentId);
  if (deleteError) throw deleteError;
  return reply({ ok: true, message: "Kwitansi " + payment.nomor_kwitansi + " berhasil dihapus." });
}


async function adminDb(req: Request) {
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt) throw new Error("Sesi administrator tidak ditemukan.");
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.auth.getUser(jwt);
  if (error || !data.user) throw new Error("Sesi login tidak valid.");
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", data.user.id).maybeSingle();
  if (profile?.role !== "admin") throw new Error("Akses administrator ditolak.");
  return supabase;
}
async function staffList(req: Request): Promise<Response> {
  const supabase = await adminDb(req);
  const { data, error } = await supabase.from("petugas_penerima").select("id,nama,drive_file_id").order("nama");
  if (error) throw error;
  const token = await getGoogleAccessToken();
  const staff = [];
  for (const row of data || []) {
    const file = await fetch("https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(row.drive_file_id) + "?alt=media", { headers: { Authorization: "Bearer " + token } });
    if (!file.ok) throw new Error("Gagal membaca tanda tangan " + row.nama + " dari Google Drive.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x8000, bytes.length)));
    staff.push({ id: row.id, nama: row.nama, signatureData: "data:" + (file.headers.get("content-type") || "image/png") + ";base64," + btoa(binary) });
  }
  return reply({ ok: true, staff });
}
async function staffSave(body: any, req: Request): Promise<Response> {
  try {
    const supabase = await adminDb(req);
    const name = String(body?.nama || "").trim();
    if (name.length < 2 || name.length > 120) {
      return reply({ error: "Nama petugas wajib diisi (2–120 karakter)." }, 400);
    }

    const imageData = String(body?.signatureData || "");
    const match = imageData.match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      return reply({ error: "Tanda tangan harus berupa gambar PNG atau JPG." }, 400);
    }

    const mime = match[1];
    let bytes: Uint8Array;
    try {
      bytes = Uint8Array.from(atob(match[2]), c => c.charCodeAt(0));
    } catch {
      return reply({ error: "File tanda tangan tidak dapat dibaca. Pilih ulang file PNG/JPG." }, 400);
    }

    if (!bytes.length || bytes.length > 1024 * 1024) {
      return reply({ error: "Ukuran tanda tangan maksimal 1 MB." }, 400);
    }

    const folderId = Deno.env.get("GOOGLE_DRIVE_FOLDER_ID");
    if (!folderId) {
      return reply({ error: "Secret GOOGLE_DRIVE_FOLDER_ID belum diatur di Supabase." }, 503);
    }

    const token = await getGoogleAccessToken();
    const ext = mime === "image/png" ? "png" : "jpg";
    const safeName = name.replace(/[^A-Za-z0-9_-]/g, "_");
    const fileName = "TANDA_TANGAN_PETUGAS_" + safeName + "." + ext;
    const boundary = "staff_" + crypto.randomUUID();

    const multipart = new Blob([
      "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n",
      JSON.stringify({ name: fileName, parents: [folderId] }),
      "\r\n--" + boundary + "\r\nContent-Type: " + mime + "\r\n\r\n",
      bytes,
      "\r\n--" + boundary + "--"
    ]);

    const upload = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "multipart/related; boundary=" + boundary
        },
        body: multipart
      }
    );

    const uploaded = await upload.json().catch(() => ({}));
    if (!upload.ok || !uploaded.id) {
      const detail = uploaded?.error?.message || ("HTTP " + upload.status);
      throw new Error("Google Drive gagal menerima tanda tangan: " + detail);
    }

    const { data, error } = await supabase
      .from("petugas_penerima")
      .insert({ nama: name, drive_file_id: uploaded.id })
      .select("id,nama")
      .single();

    if (error) {
      await fetch(
        "https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(uploaded.id),
        {
          method: "DELETE",
          headers: { Authorization: "Bearer " + token }
        }
      );
      throw new Error("Google Drive berhasil diunggah, tetapi database gagal menyimpan petugas: " + error.message);
    }

    return reply({
      ok: true,
      staff: data,
      message: "Petugas dan tanda tangannya berhasil disimpan."
    });
  } catch (error) {
    console.error("STAFF_SAVE_ERROR:", error);
    return reply({
      error: error instanceof Error
        ? error.message
        : "Kesalahan tidak diketahui saat menyimpan tanda tangan."
    }, 500);
  }
}

async function staffDelete(body: any, req: Request): Promise<Response> {
  const supabase = await adminDb(req);
  const id = String(body?.id || "");
  if (!id) return reply({ error: "ID petugas tidak ditemukan." }, 400);
  const { data: row, error } = await supabase.from("petugas_penerima").select("id,drive_file_id,nama").eq("id", id).single();
  if (error || !row) return reply({ error: "Petugas tidak ditemukan." }, 404);
  const token = await getGoogleAccessToken();
  const removed = await fetch("https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(row.drive_file_id), { method: "DELETE", headers: { Authorization: "Bearer " + token } });
  if (!removed.ok && removed.status !== 404) throw new Error("Gagal menghapus tanda tangan dari Google Drive.");
  const { error: delError } = await supabase.from("petugas_penerima").delete().eq("id", id);
  if (delError) throw delError;
  return reply({ ok: true, message: "Petugas " + row.nama + " dihapus." });
}

async function getGoogleAccessToken(): Promise<string> {
  const clientId = Deno.env.get("GOOGLE_CLIENT_ID");
  const clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET");
  const refreshToken = Deno.env.get("GOOGLE_REFRESH_TOKEN");
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error("Secret Google OAuth belum lengkap. Periksa GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, dan GOOGLE_REFRESH_TOKEN.");
  }

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error("Autentikasi Google Drive OAuth gagal: " +
      (tokenData.error_description || tokenData.error || tokenRes.status));
  }
  return tokenData.access_token as string;
}

function reply(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
