-- Clean-up-Fuzz-1 (3 Dec 2026), refueler.io
-- 1. Commission is per venue, not hardcoded in create-order. Every existing venue keeps 15 %.
--    create-order v11 refuses an order if the value is missing or outside 0–50.
alter table public.venue_partners
  add column if not exists commission_pct numeric(5,2) not null default 15.00
  constraint venue_partners_commission_pct_range check (commission_pct >= 0 and commission_pct <= 50);

comment on column public.venue_partners.commission_pct is
  'Refueler commission for this venue, percent of order value (0-50). Read by create-order.';

-- 2. The BOLT11 invoice is no longer stored. Clear the old encrypted copies (expired invoices,
--    never read by anything). orders.bolt11_invoice is already empty on every row.
update public.merchant_orders set bolt11_invoice = null where bolt11_invoice is not null;
