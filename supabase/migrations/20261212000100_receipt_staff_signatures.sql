create table if not exists public.petugas_penerima (
  id uuid primary key default gen_random_uuid(),
  nama text not null check (length(trim(nama)) between 2 and 120),
  drive_file_id text not null,
  created_at timestamptz not null default now()
);
create index if not exists petugas_penerima_nama_idx on public.petugas_penerima (nama);
alter table public.petugas_penerima enable row level security;
drop policy if exists "Admins manage receipt staff" on public.petugas_penerima;
create policy "Admins manage receipt staff" on public.petugas_penerima
for all to authenticated
using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));
