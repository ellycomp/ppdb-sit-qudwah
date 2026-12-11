-- Extend pembayaran for the migrated PSB receipt workflow.
alter table public.pembayaran
  add column if not exists nama_pembayar text,
  add column if not exists tanggal_pembayaran date,
  add column if not exists keperluan text,
  add column if not exists tagihan_awal numeric(14,2) not null default 0,
  add column if not exists nominal_potongan numeric(14,2) not null default 0,
  add column if not exists tagihan_bersih numeric(14,2) not null default 0,
  add column if not exists akumulasi_dibayar numeric(14,2) not null default 0,
  add column if not exists sisa_tagihan numeric(14,2) not null default 0,
  add column if not exists cicilan_ke integer not null default 0,
  add column if not exists url_pdf text,
  add column if not exists unit_pendidikan text;

create index if not exists pembayaran_tanggal_idx
  on public.pembayaran(tanggal_pembayaran desc);

grant select, insert, update, delete on public.pembayaran to authenticated;

drop policy if exists "Admins manage payments" on public.pembayaran;
create policy "Admins manage payments"
on public.pembayaran
for all to authenticated
using (
  exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
)
with check (
  exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
);

-- Unique receipt numbers remain enforced by the existing unique constraint.
