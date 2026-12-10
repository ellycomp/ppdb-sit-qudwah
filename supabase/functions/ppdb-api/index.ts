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

    // Upload berkas ke Google Drive melalui service account; kredensial hanya berada di Edge Function secrets.
    const driveLinks: Array<{name:string; id:string; url:string}> = [];
    if (files.length) {
      const folderId = Deno.env.get("GOOGLE_DRIVE_FOLDER_ID");
      if (!folderId || !Deno.env.get("GOOGLE_SERVICE_ACCOUNT_JSON")) {
        return reply({ error: "Integrasi Google Drive belum dikonfigurasi oleh administrator." }, 503);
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
  const raw = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_JSON");
  if (!raw) throw new Error("Secret GOOGLE_SERVICE_ACCOUNT_JSON belum diatur.");
  const account = JSON.parse(raw);
  const now = Math.floor(Date.now() / 1000);
  const enc = (v: unknown) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(v))))
    .replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  const unsigned = enc({ alg: "RS256", typ: "JWT" }) + "." + enc({
    iss: account.client_email, scope: "https://www.googleapis.com/auth/drive",
    aud: account.token_uri || "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600,
  });
  const pem = String(account.private_key).replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
  const binary = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", binary, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const jwt = unsigned + "." + btoa(String.fromCharCode(...new Uint8Array(signature))).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  const tokenRes = await fetch(account.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
  });
  const tokenData = await tokenRes.json();
  if (!tokenRes.ok) throw new Error("Autentikasi Google Drive gagal: " + (tokenData.error_description || tokenData.error));
  return tokenData.access_token;
}

function reply(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
