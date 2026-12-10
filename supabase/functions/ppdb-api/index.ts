import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const supabase = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const body = await req.json();
    const data = body?.data ?? {};
    const student = data["DATA CALON SISWA"] ?? {};
    const name = String(student.nama ?? "").trim();
    const unit = String(student.unit ?? "").trim();

    if (name.length < 2) return json({ error: "Nama calon siswa wajib diisi." }, 400);
    if (!["SD IT Qudwah Sungai Rengit", "KB Islam Terpadu Qudwah"].includes(unit)) {
      return json({ error: "Unit pendidikan tidak valid." }, 400);
    }

    const registrationId = "PSB-" + new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0,14)
      + "-" + crypto.getRandomValues(new Uint16Array(1))[0].toString().padStart(5,"0");

    const { data: row, error } = await supabase.from("pendaftaran").insert({
      nomor_pendaftaran: registrationId,
      nama_calon_siswa: name,
      unit_pendidikan: unit,
      data,
      dokumen: Array.isArray(body?.dokumen) ? body.dokumen : [],
    }).select("nomor_pendaftaran").single();

    if (error) return json({ error: error.message }, 400);
    return json({
      ok: true,
      registrationId: row.nomor_pendaftaran,
      message: "Terima kasih. Data pendaftaran telah berhasil diterima.",
    }, 200);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Terjadi kesalahan server." }, 500);
  }
});

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
