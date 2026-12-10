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
