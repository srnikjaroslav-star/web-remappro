-- Credit spends keep the original RP-XXXXXXXX in external_ref.
-- The visible order number is assigned later from the FIFO credit lot:
-- RP<invoice>-PP or RP-MAN-YYYY-PP. Credit amounts are unchanged.

alter table public.orders
  add column if not exists external_ref text,
  add column if not exists credit_document_ref text;

create index if not exists orders_external_ref_idx
  on public.orders (external_ref)
  where external_ref is not null and external_ref <> '';
