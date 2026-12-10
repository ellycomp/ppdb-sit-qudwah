-- PPDB SIT Qudwah: initial Supabase schema
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  role text not null default 'admin' check (role in ('admin'))
);

create table if not exists public.pendaftaran (
  id uuid primary key default gen_random_uuid(),
  nomor_pendaftaran text not null unique,
  nama_calon_siswa text not null,
  unit_pendidikan text not null,
  data jsonb not null default '{}'::jsonb,
  dokumen jsonb not null default '[]'::jsonb,
  status text not null default 'Menunggu Verifikasi'
    check (status in ('Menunggu Verifikasi','Diterima','Ditolak')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.pembayaran (
  id uuid primary key default gen_random_uuid(),
  pendaftaran_id uuid not null references public.pendaftaran(id) on delete cascade,
  nomor_kwitansi text unique,
  jenis_pembayaran text not null default 'Angsuran'
    check (jenis_pembayaran in ('Angsuran','Lunas')),
  jumlah numeric(14,2) not null check (jumlah >= 0),
  diskon_persen numeric(5,2) not null default 0 check (diskon_persen between 0 and 100),
  keterangan text,
  created_at timestamptz not null default now()
);

create index if not exists pendaftaran_created_at_idx on public.pendaftaran(created_at desc);
create index if not exists pendaftaran_status_idx on public.pendaftaran(status);
create index if not exists pembayaran_pendaftaran_idx on public.pembayaran(pendaftaran_id);

alter table public.profiles enable row level security;
alter table public.pendaftaran enable row level security;
alter table public.pembayaran enable row level security;

drop policy if exists "Admins read profiles" on public.profiles;
create policy "Admins read profiles" on public.profiles
for select to authenticated
using (id = auth.uid());

drop policy if exists "Public submit registration" on public.pendaftaran;
create policy "Public submit registration" on public.pendaftaran
for insert to anon, authenticated
with check (
  length(nomor_pendaftaran) between 8 and 40
  and length(nama_calon_siswa) between 2 and 150
  and unit_pendidikan in ('SD IT Qudwah Sungai Rengit','KB Islam Terpadu Qudwah')
);

drop policy if exists "Admins read registrations" on public.pendaftaran;
create policy "Admins read registrations" on public.pendaftaran
for select to authenticated
using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

drop policy if exists "Admins update registrations" on public.pendaftaran;
create policy "Admins update registrations" on public.pendaftaran
for update to authenticated
using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

drop policy if exists "Admins read payments" on public.pembayaran;
create policy "Admins read payments" on public.pembayaran
for select to authenticated
using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

drop policy if exists "Admins manage payments" on public.pembayaran;
create policy "Admins manage payments" on public.pembayaran
for all to authenticated
using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ppdb-documents','ppdb-documents',false,8388608,array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 8388608,
allowed_mime_types = array['image/jpeg','image/png','image/webp','application/pdf'];

drop policy if exists "Public upload PPDB documents" on storage.objects;
create policy "Public upload PPDB documents" on storage.objects
for insert to anon, authenticated
with check (bucket_id = 'ppdb-documents');

drop policy if exists "Admins read PPDB documents" on storage.objects;
create policy "Admins read PPDB documents" on storage.objects
for select to authenticated
using (bucket_id = 'ppdb-documents' and exists (
  select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'
));
