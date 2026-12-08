-- =====================================================================
-- Holiday Fair POS: database schema for Supabase (PostgreSQL)
--
-- How to use:
--   Supabase Dashboard > SQL Editor > New query > paste this whole file > Run
--
-- This file is safe to run again. Tables and data that already exist are
-- kept; functions and access rules are replaced with the versions below.
--
-- Do NOT move this file into supabase/migrations. That folder is run
-- automatically by the Supabase GitHub integration.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Login accounts that may use the app
--    Create these two users in Supabase > Authentication > Users.
--    If you use other email addresses, change them here AND in config.js.
-- ---------------------------------------------------------------------
create table if not exists public.app_accounts (
  email text primary key,
  role  text not null check (role in ('team', 'admin'))
);

insert into public.app_accounts (email, role) values
  ('team@holiday-fair.invalid',  'team'),
  ('admin@holiday-fair.invalid', 'admin')
on conflict (email) do update set role = excluded.role;


-- ---------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------

-- Settings: always exactly one row (id = 1)
create table if not exists public.settings (
  id               int primary key default 1 check (id = 1),
  delivered_copies int    not null default 300    check (delivered_copies >= 0),
  price            bigint not null default 300000 check (price > 0),
  unit_cost        bigint not null default 156750 check (unit_cost >= 0),
  mode             text   not null default 'TEST' check (mode in ('TEST', 'LIVE')),
  updated_at       timestamptz not null default now(),
  updated_by       text
);
insert into public.settings (id) values (1) on conflict (id) do nothing;

-- Staff
create table if not exists public.staff (
  name       text primary key,
  role       text not null check (role in ('admin', 'staff')),
  sort_order int  not null default 0
);
insert into public.staff (name, role, sort_order) values
  ('Aika',   'admin', 1),
  ('Sara A', 'staff', 2),
  ('Sara G', 'staff', 3),
  ('Elsa',   'staff', 4)
on conflict (name) do update set role = excluded.role, sort_order = excluded.sort_order;

-- Pre-orders (imported from the "Orders" sheet as CSV).
-- Picked-up copies are not stored here: they are always counted from the
-- pickups table, so a void or a test reset can never leave a wrong number.
create table if not exists public.preorders (
  order_id       text primary key check (length(trim(order_id)) > 0),
  order_key      text generated always as (upper(regexp_replace(order_id, '[^A-Za-z0-9]', '', 'g'))) stored unique,
  name           text not null,
  email          text,
  payment_method text,
  qty            int  not null check (qty > 0),
  amount_paid    bigint,
  amount_billed  bigint,
  amount_check   text,
  notes          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  updated_by     text
);

-- Sales at the fair (walk-up sales, and payments collected for unpaid pre-orders)
create table if not exists public.sales (
  id             bigint generated always as identity primary key,
  receipt_no     text   not null unique,
  kind           text   not null default 'walkup' check (kind in ('walkup', 'preorder_payment')),
  preorder_id    text   references public.preorders (order_id) on update cascade,
  qty            int    not null check (qty > 0),
  unit_price     bigint not null,
  amount         bigint not null check (amount >= 0),
  method         text   not null check (method in ('CASH', 'QRIS')),
  cash_received  bigint,
  change_given   bigint not null default 0 check (change_given >= 0),
  donation       bigint not null default 0 check (donation >= 0),
  buyer_name     text,
  buyer_email    text,
  buyer_type     text check (buyer_type in ('Parent', 'Student', 'Staff', 'Other')),
  details_later  boolean not null default false,
  qris_ref       text,
  staff_name     text not null references public.staff (name) on update cascade,
  device_name    text not null,
  is_test        boolean not null default false,
  client_ref     uuid unique,
  created_at     timestamptz not null default now(),
  voided         boolean not null default false,
  voided_at      timestamptz,
  voided_by      text,
  voided_device  text,
  void_reason    text
);
create index if not exists sales_created_at_idx  on public.sales (created_at);
create index if not exists sales_preorder_id_idx on public.sales (preorder_id);

-- Pick-ups of pre-orders
create table if not exists public.pickups (
  id             bigint generated always as identity primary key,
  preorder_id    text not null references public.preorders (order_id) on update cascade,
  qty            int  not null check (qty > 0),
  receiver_type  text not null check (receiver_type in ('customer', 'proxy')),
  receiver_name  text,
  staff_name     text not null references public.staff (name) on update cascade,
  device_name    text not null,
  is_test        boolean not null default false,
  client_ref     uuid unique,
  created_at     timestamptz not null default now(),
  voided         boolean not null default false,
  voided_at      timestamptz,
  voided_by      text,
  voided_device  text,
  void_reason    text
);
create index if not exists pickups_preorder_id_idx on public.pickups (preorder_id);

-- Cash counts (start float, shift change, end of day, moving cash to the safe)
create table if not exists public.cash_counts (
  id              bigint generated always as identity primary key,
  kind            text not null check (kind in ('start', 'shift', 'end', 'move')),
  denominations   jsonb  not null default '{}'::jsonb,
  counted_amount  bigint not null default 0,
  expected_amount bigint,
  difference      bigint,
  note            text,
  counted_by      text,
  witness         text,
  staff_name      text not null references public.staff (name) on update cascade,
  device_name     text not null,
  is_test         boolean not null default false,
  client_ref      uuid unique,
  created_at      timestamptz not null default now(),
  voided          boolean not null default false,
  voided_at       timestamptz,
  voided_by       text,
  voided_device   text,
  void_reason     text
);


-- ---------------------------------------------------------------------
-- 3. Who is calling? (used by the access rules and the functions)
-- ---------------------------------------------------------------------
create or replace function public.app_role()
returns text
language sql stable security definer set search_path = ''
as $$
  select a.role
  from public.app_accounts a
  where a.email = lower(coalesce(auth.jwt() ->> 'email', ''))
$$;

create or replace function public.is_team()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.app_role() is not null
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(public.app_role() = 'admin', false)
$$;


-- ---------------------------------------------------------------------
-- 4. Functions (all writes go through these)
--    Old versions are dropped first so their parameters can change later.
-- ---------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in (
        'whoami', 'walkup_remaining', 'preorder_is_paid', 'preorder_amount_due',
        'record_sale', 'record_pickup', 'void_transaction',
        'admin_update_settings', 'admin_import_preorders', 'admin_reset_test_data'
      )
  loop
    execute 'drop function ' || r.sig;
  end loop;
end $$;

-- Which account is signed in (the app checks this right after login)
create function public.whoami()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('email', auth.jwt() ->> 'email', 'role', public.app_role())
$$;

-- Copies left for walk-up sale
--   = delivered copies - all pre-ordered copies - walk-up copies sold
-- Test sales count only while the app is in TEST mode.
create function public.walkup_remaining()
returns int
language sql stable security definer set search_path = ''
as $$
  select s.delivered_copies
       - coalesce((select sum(p.qty) from public.preorders p), 0)::int
       - coalesce((select sum(x.qty) from public.sales x
                   where x.kind = 'walkup' and not x.voided
                     and (not x.is_test or s.mode = 'TEST')), 0)::int
  from public.settings s
  where s.id = 1
$$;

-- Is a pre-order paid?
--   Paid in advance: "Amount Check" is OK and an amount was paid,
--   or paid at the fair: a payment was collected through record_sale.
create function public.preorder_is_paid(p_order_id text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((
           select upper(regexp_replace(coalesce(p.amount_check, ''), '[^A-Za-z]', '', 'g')) = 'OK'
                  and coalesce(p.amount_paid, 0) > 0
           from public.preorders p
           where p.order_id = p_order_id), false)
      or exists (
           select 1 from public.sales x
           where x.preorder_id = p_order_id
             and x.kind = 'preorder_payment'
             and not x.voided
             and (not x.is_test or (select s.mode = 'TEST' from public.settings s where s.id = 1)))
$$;

-- Amount still to collect for a pre-order (billed - paid, never below 0)
create function public.preorder_amount_due(p_order_id text)
returns bigint
language sql stable security definer set search_path = ''
as $$
  select greatest(coalesce(p.amount_billed, p.qty * s.price) - coalesce(p.amount_paid, 0), 0)
  from public.preorders p
  cross join public.settings s
  where p.order_id = p_order_id and s.id = 1
$$;


-- record_sale: one walk-up sale, or the payment for an unpaid pre-order.
-- All devices wait in line for the settings row lock, so two sales can
-- never both take the last copy. Sending the same p_client_ref twice
-- returns the first sale instead of creating a second one.
create function public.record_sale(
  p_client_ref    uuid,
  p_qty           int,
  p_method        text,
  p_staff         text,
  p_device        text,
  p_cash_received bigint  default null,
  p_donation      bigint  default 0,
  p_buyer_name    text    default null,
  p_buyer_email   text    default null,
  p_buyer_type    text    default null,
  p_details_later boolean default false,
  p_qris_ref      text    default null,
  p_preorder_id   text    default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s          public.settings;
  v_test     boolean;
  v_row      public.sales;
  v_pre      public.preorders;
  v_kind     text := 'walkup';
  v_qty      int;
  v_amount   bigint;
  v_donation bigint := greatest(coalesce(p_donation, 0), 0);
  v_received bigint;
  v_change   bigint := 0;
  v_left     int;
  v_seq      int;
  v_name     text := nullif(trim(coalesce(p_buyer_name, '')), '');
  v_email    text := nullif(trim(coalesce(p_buyer_email, '')), '');
  v_later    boolean := coalesce(p_details_later, false);
begin
  if not public.is_team() then
    raise exception 'Not signed in. Enter the team passcode again.';
  end if;
  if p_client_ref is null then
    raise exception 'Missing request id. Reload the page and try again.';
  end if;

  -- Wait for our turn (one sale at a time across all devices)
  select * into s from public.settings where id = 1 for update;
  v_test := s.mode = 'TEST';

  -- Same request sent again (e.g. after a network error): return the first result
  select * into v_row from public.sales where client_ref = p_client_ref;
  if found then
    return to_jsonb(v_row) || jsonb_build_object('duplicate', true, 'remaining', public.walkup_remaining());
  end if;

  if not exists (select 1 from public.staff where name = p_staff) then
    raise exception 'Choose who is working at this device first.';
  end if;
  if nullif(trim(coalesce(p_device, '')), '') is null then
    raise exception 'This device has no name. Open Device settings.';
  end if;
  if p_method is null or p_method not in ('CASH', 'QRIS') then
    raise exception 'Choose CASH or QRIS.';
  end if;
  if p_buyer_type is not null and p_buyer_type not in ('Parent', 'Student', 'Staff', 'Other') then
    raise exception 'Unknown buyer type.';
  end if;

  if p_preorder_id is null then
    -- Walk-up sale
    if p_qty is null or p_qty < 1 then
      raise exception 'Choose at least 1 copy.';
    end if;
    select public.walkup_remaining() into v_left;
    if p_qty > v_left then
      if v_left <= 0 then
        raise exception 'Sold out: no copies are left for walk-up sale.';
      end if;
      raise exception 'Only % left for walk-up sale.',
        case when v_left = 1 then '1 copy is' else v_left || ' copies are' end;
    end if;
    if v_name is null and not v_later then
      raise exception 'Enter the buyer''s name, or tap "Add details later".';
    end if;
    v_qty    := p_qty;
    v_amount := p_qty * s.price;
  else
    -- Payment for an unpaid pre-order
    v_kind := 'preorder_payment';
    select * into v_pre from public.preorders where order_id = p_preorder_id for update;
    if not found then
      raise exception 'Order % was not found.', p_preorder_id;
    end if;
    if public.preorder_is_paid(v_pre.order_id) then
      raise exception 'Order % is already paid.', v_pre.order_id;
    end if;
    select public.preorder_amount_due(v_pre.order_id) into v_amount;
    if v_amount <= 0 then
      raise exception 'Order % has nothing to collect, but its payment is not confirmed. Call Aika.', v_pre.order_id;
    end if;
    v_qty   := v_pre.qty;
    v_name  := coalesce(v_name, v_pre.name);
    v_email := coalesce(v_email, v_pre.email);
    v_later := false;
  end if;

  if p_method = 'CASH' then
    v_received := p_cash_received;
    if v_received is null or v_received < v_amount + v_donation then
      raise exception 'Cash received is less than the amount to pay.';
    end if;
    v_change := v_received - v_amount - v_donation;
  else
    v_received := null;
    v_change   := 0;
  end if;

  -- Receipt number: W-001, W-002 ... (T-001 ... in TEST mode)
  select coalesce(max(nullif(regexp_replace(receipt_no, '[^0-9]', '', 'g'), '')::int), 0) + 1
    into v_seq
    from public.sales where is_test = v_test;

  insert into public.sales (
    receipt_no, kind, preorder_id, qty, unit_price, amount, method,
    cash_received, change_given, donation,
    buyer_name, buyer_email, buyer_type, details_later, qris_ref,
    staff_name, device_name, is_test, client_ref
  ) values (
    (case when v_test then 'T-' else 'W-' end) || lpad(v_seq::text, 3, '0'),
    v_kind, v_pre.order_id, v_qty, s.price, v_amount, p_method,
    v_received, v_change, v_donation,
    v_name, v_email, p_buyer_type, v_later, nullif(trim(coalesce(p_qris_ref, '')), ''),
    p_staff, trim(p_device), v_test, p_client_ref
  )
  returning * into v_row;

  return to_jsonb(v_row) || jsonb_build_object('duplicate', false, 'remaining', public.walkup_remaining());
end;
$$;


-- record_pickup: hand over pre-ordered copies (all or part of the order).
-- The order row is locked, so two devices can never hand over the same copies.
create function public.record_pickup(
  p_client_ref    uuid,
  p_preorder_id   text,
  p_qty           int,
  p_receiver_type text,
  p_staff         text,
  p_device        text,
  p_receiver_name text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_test   boolean;
  v_pre    public.preorders;
  v_row    public.pickups;
  v_picked int;
  v_left   int;
  v_rname  text := nullif(trim(coalesce(p_receiver_name, '')), '');
begin
  if not public.is_team() then
    raise exception 'Not signed in. Enter the team passcode again.';
  end if;
  if p_client_ref is null then
    raise exception 'Missing request id. Reload the page and try again.';
  end if;

  select * into v_pre from public.preorders where order_id = p_preorder_id for update;
  if not found then
    raise exception 'Order % was not found.', p_preorder_id;
  end if;
  select s.mode = 'TEST' into v_test from public.settings s where s.id = 1;

  select * into v_row from public.pickups where client_ref = p_client_ref;
  if found then
    select v_pre.qty - coalesce(sum(k.qty), 0) into v_left
      from public.pickups k
      where k.preorder_id = v_pre.order_id and not k.voided and (not k.is_test or v_test);
    return to_jsonb(v_row) || jsonb_build_object('duplicate', true, 'left_after', v_left);
  end if;

  if not exists (select 1 from public.staff where name = p_staff) then
    raise exception 'Choose who is working at this device first.';
  end if;
  if nullif(trim(coalesce(p_device, '')), '') is null then
    raise exception 'This device has no name. Open Device settings.';
  end if;
  if not public.preorder_is_paid(v_pre.order_id) then
    raise exception 'Payment for order % is not confirmed. Collect payment first.', v_pre.order_id;
  end if;

  select coalesce(sum(k.qty), 0) into v_picked
    from public.pickups k
    where k.preorder_id = v_pre.order_id and not k.voided and (not k.is_test or v_test);
  v_left := v_pre.qty - v_picked;

  if v_left <= 0 then
    raise exception 'ALREADY PICKED UP: order % has no copies left to hand over.', v_pre.order_id;
  end if;
  if p_qty is null or p_qty < 1 or p_qty > v_left then
    raise exception 'Order % has only % left to hand over.', v_pre.order_id,
      case when v_left = 1 then '1 copy' else v_left || ' copies' end;
  end if;
  if p_receiver_type is null or p_receiver_type not in ('customer', 'proxy') then
    raise exception 'Choose who is collecting.';
  end if;
  if p_receiver_type = 'proxy' and v_rname is null then
    raise exception 'Enter the name of the person collecting.';
  end if;

  insert into public.pickups (
    preorder_id, qty, receiver_type, receiver_name,
    staff_name, device_name, is_test, client_ref
  ) values (
    v_pre.order_id, p_qty, p_receiver_type,
    case when p_receiver_type = 'proxy' then v_rname else v_pre.name end,
    p_staff, trim(p_device), v_test, p_client_ref
  )
  returning * into v_row;

  return to_jsonb(v_row) || jsonb_build_object('duplicate', false, 'left_after', v_left - p_qty);
end;
$$;


-- void_transaction: mark a sale, pick-up or cash count as void (never deleted).
--   Staff: only their own record, within 10 minutes.
--   Admin (Aika, signed in with the admin password): any record.
create function public.void_transaction(
  p_kind   text,      -- 'sale' | 'pickup' | 'cash_count'
  p_id     bigint,
  p_reason text,
  p_staff  text,
  p_device text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_admin   boolean;
  v_test    boolean;
  v_reason  text := nullif(trim(coalesce(p_reason, '')), '');
  v_staff   text;
  v_created timestamptz;
  v_voided  boolean;
  v_pre_id  text;
  v_kind    text;
  v_result  jsonb;
begin
  if not public.is_team() then
    raise exception 'Not signed in. Enter the team passcode again.';
  end if;
  if v_reason is null then
    raise exception 'Enter the reason for the void.';
  end if;
  if not exists (select 1 from public.staff where name = p_staff) then
    raise exception 'Choose who is working at this device first.';
  end if;
  v_admin := public.is_admin();
  select s.mode = 'TEST' into v_test from public.settings s where s.id = 1;

  if p_kind = 'sale' then
    select staff_name, created_at, voided, preorder_id, kind
      into v_staff, v_created, v_voided, v_pre_id, v_kind
      from public.sales where id = p_id for update;
  elsif p_kind = 'pickup' then
    select staff_name, created_at, voided
      into v_staff, v_created, v_voided
      from public.pickups where id = p_id for update;
  elsif p_kind = 'cash_count' then
    select staff_name, created_at, voided
      into v_staff, v_created, v_voided
      from public.cash_counts where id = p_id for update;
  else
    raise exception 'Unknown record type: %', p_kind;
  end if;

  if not found then
    raise exception 'Record not found.';
  end if;
  if v_voided then
    raise exception 'This record is already void.';
  end if;
  if not v_admin and (v_staff <> p_staff or v_created < now() - interval '10 minutes') then
    raise exception 'Only Aika can void this: it is older than 10 minutes or was recorded by someone else.';
  end if;

  if p_kind = 'sale' and v_kind = 'preorder_payment' and exists (
       select 1 from public.pickups k
       where k.preorder_id = v_pre_id and not k.voided and (not k.is_test or v_test)) then
    raise exception 'Copies for order % were already handed over. Void the pick-up first.', v_pre_id;
  end if;

  if p_kind = 'sale' then
    update public.sales
       set voided = true, voided_at = now(), voided_by = p_staff,
           voided_device = trim(coalesce(p_device, '')), void_reason = v_reason
     where id = p_id
    returning to_jsonb(sales.*) into v_result;
  elsif p_kind = 'pickup' then
    update public.pickups
       set voided = true, voided_at = now(), voided_by = p_staff,
           voided_device = trim(coalesce(p_device, '')), void_reason = v_reason
     where id = p_id
    returning to_jsonb(pickups.*) into v_result;
  else
    update public.cash_counts
       set voided = true, voided_at = now(), voided_by = p_staff,
           voided_device = trim(coalesce(p_device, '')), void_reason = v_reason
     where id = p_id
    returning to_jsonb(cash_counts.*) into v_result;
  end if;

  return v_result;
end;
$$;


-- Admin: change settings (delivered copies, price, cost, TEST/LIVE)
create function public.admin_update_settings(
  p_delivered_copies int,
  p_price            bigint,
  p_unit_cost        bigint,
  p_mode             text,
  p_staff            text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.settings;
begin
  if not public.is_admin() then
    raise exception 'Admin only. Unlock Admin with the admin password.';
  end if;
  if p_delivered_copies is null or p_delivered_copies < 0 then
    raise exception 'Delivered copies must be 0 or more.';
  end if;
  if p_price is null or p_price <= 0 then
    raise exception 'Price must be more than 0.';
  end if;
  if p_unit_cost is null or p_unit_cost < 0 then
    raise exception 'Cost must be 0 or more.';
  end if;
  if p_mode is null or p_mode not in ('TEST', 'LIVE') then
    raise exception 'Mode must be TEST or LIVE.';
  end if;

  update public.settings
     set delivered_copies = p_delivered_copies,
         price            = p_price,
         unit_cost        = p_unit_cost,
         mode             = p_mode,
         updated_at       = now(),
         updated_by       = p_staff
   where id = 1
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;


-- Admin: import pre-orders (can be run again and again).
--   New Order IDs are added. Existing ones are updated.
--   Orders missing from the file are kept (never deleted).
--   All or nothing: if one row is wrong, nothing is changed.
create function public.admin_import_preorders(p_rows jsonb, p_staff text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r         record;
  v_test    boolean;
  v_key     text;
  v_keys    text[] := '{}';
  v_old     public.preorders;
  v_picked  int;
  v_ins     int := 0;
  v_upd     int := 0;
  v_same    int := 0;
  v_kept    int;
begin
  if not public.is_admin() then
    raise exception 'Admin only. Unlock Admin with the admin password.';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'The file has no orders.';
  end if;

  -- Pause sales while the import runs (the copies reserved for pre-orders change)
  select s.mode = 'TEST' into v_test from public.settings s where s.id = 1 for update;

  for r in
    select * from jsonb_to_recordset(p_rows) as x(
      order_id text, name text, email text, payment_method text, qty int,
      amount_paid bigint, amount_billed bigint, amount_check text, notes text)
  loop
    if nullif(trim(coalesce(r.order_id, '')), '') is null then
      raise exception 'A row has no Order ID.';
    end if;
    v_key := upper(regexp_replace(r.order_id, '[^A-Za-z0-9]', '', 'g'));
    if v_key = '' then
      raise exception 'Order ID "%" has no letters or numbers.', r.order_id;
    end if;
    if v_key = any (v_keys) then
      raise exception 'Order ID % appears more than once in the file.', r.order_id;
    end if;
    v_keys := v_keys || v_key;
    if nullif(trim(coalesce(r.name, '')), '') is null then
      raise exception 'Order % has no name.', r.order_id;
    end if;
    if r.qty is null or r.qty < 1 then
      raise exception 'Order % has no number of copies.', r.order_id;
    end if;

    select * into v_old from public.preorders where order_key = v_key for update;
    if found then
      select coalesce(sum(k.qty), 0) into v_picked
        from public.pickups k
        where k.preorder_id = v_old.order_id and not k.voided and (not k.is_test or v_test);
      if r.qty < v_picked then
        raise exception 'Order %: the file says % but % already picked up.', v_old.order_id,
          case when r.qty = 1 then '1 copy' else r.qty || ' copies' end,
          case when v_picked = 1 then '1 copy was' else v_picked || ' copies were' end;
      end if;
      if (v_old.name, v_old.email, v_old.payment_method, v_old.qty, v_old.amount_paid,
          v_old.amount_billed, v_old.amount_check, v_old.notes)
         is not distinct from
         (trim(r.name), nullif(trim(coalesce(r.email, '')), ''), nullif(trim(coalesce(r.payment_method, '')), ''), r.qty, r.amount_paid,
          r.amount_billed, nullif(trim(coalesce(r.amount_check, '')), ''), nullif(trim(coalesce(r.notes, '')), '')) then
        v_same := v_same + 1;
      else
        update public.preorders
           set name           = trim(r.name),
               email          = nullif(trim(coalesce(r.email, '')), ''),
               payment_method = nullif(trim(coalesce(r.payment_method, '')), ''),
               qty            = r.qty,
               amount_paid    = r.amount_paid,
               amount_billed  = r.amount_billed,
               amount_check   = nullif(trim(coalesce(r.amount_check, '')), ''),
               notes          = nullif(trim(coalesce(r.notes, '')), ''),
               updated_at     = now(),
               updated_by     = p_staff
         where order_id = v_old.order_id;
        v_upd := v_upd + 1;
      end if;
    else
      insert into public.preorders (
        order_id, name, email, payment_method, qty,
        amount_paid, amount_billed, amount_check, notes, updated_by
      ) values (
        trim(r.order_id), trim(r.name), nullif(trim(coalesce(r.email, '')), ''),
        nullif(trim(coalesce(r.payment_method, '')), ''), r.qty,
        r.amount_paid, r.amount_billed, nullif(trim(coalesce(r.amount_check, '')), ''),
        nullif(trim(coalesce(r.notes, '')), ''), p_staff
      );
      v_ins := v_ins + 1;
    end if;
  end loop;

  select count(*) into v_kept from public.preorders where not (order_key = any (v_keys));

  return jsonb_build_object(
    'added', v_ins, 'updated', v_upd, 'unchanged', v_same, 'not_in_file', v_kept,
    'orders', (select count(*) from public.preorders),
    'copies', (select coalesce(sum(qty), 0) from public.preorders),
    'remaining', public.walkup_remaining());
end;
$$;


-- Admin: delete test data only (sales, pick-ups and cash counts marked as test).
-- Pre-orders and settings are kept.
create function public.admin_reset_test_data(p_confirm text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_pickups int;
  v_sales   int;
  v_cash    int;
begin
  if not public.is_admin() then
    raise exception 'Admin only. Unlock Admin with the admin password.';
  end if;
  if p_confirm is distinct from 'RESET' then
    raise exception 'Type RESET to confirm.';
  end if;

  perform 1 from public.settings where id = 1 for update;
  delete from public.pickups     where is_test; get diagnostics v_pickups = row_count;
  delete from public.sales       where is_test; get diagnostics v_sales   = row_count;
  delete from public.cash_counts where is_test; get diagnostics v_cash    = row_count;

  return jsonb_build_object('pickups', v_pickups, 'sales', v_sales, 'cash_counts', v_cash);
end;
$$;


-- ---------------------------------------------------------------------
-- 5. Access rules (RLS = row level security)
--    Only the team and admin logins can read. Nobody can write to the
--    tables directly: every change goes through the functions above.
-- ---------------------------------------------------------------------
alter table public.app_accounts enable row level security;
revoke all on table public.app_accounts from anon, authenticated;
grant usage on schema public to authenticated;

do $$
declare t text;
begin
  foreach t in array array['settings', 'staff', 'preorders', 'sales', 'pickups', 'cash_counts']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "team can read" on public.%I', t);
    execute format('create policy "team can read" on public.%I for select to authenticated using ((select public.is_team()))', t);
    execute format('revoke all on table public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate, references, trigger on table public.%I from authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
  end loop;
end $$;

-- Who may call which function
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig, p.proname as name
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in (
        'app_role', 'is_team', 'is_admin', 'whoami',
        'walkup_remaining', 'preorder_is_paid', 'preorder_amount_due',
        'record_sale', 'record_pickup', 'void_transaction',
        'admin_update_settings', 'admin_import_preorders', 'admin_reset_test_data'
      )
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    if r.name not in ('walkup_remaining', 'preorder_is_paid', 'preorder_amount_due') then
      execute format('grant execute on function %s to authenticated', r.sig);
    end if;
  end loop;
end $$;


-- ---------------------------------------------------------------------
-- 6. Realtime: tell every device when these tables change
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise notice 'Publication supabase_realtime not found: skipped.';
    return;
  end if;
  foreach t in array array['settings', 'preorders', 'sales', 'pickups', 'cash_counts']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Refresh the API so the new functions can be called right away
notify pgrst, 'reload schema';
