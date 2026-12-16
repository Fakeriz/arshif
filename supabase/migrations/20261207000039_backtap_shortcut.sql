-- Back Tap / iOS Shortcut capture: personal API tokens + atomic shortcut_ingest RPC.
-- Pure SQL / PL/pgSQL (no pgcrypto functions) so migrations run identically on Postgres 17 & PGlite.

-- ---------------------------------------------------------------- 1. shortcut_tokens
create table public.shortcut_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  label text not null default 'Back Tap' check (char_length(btrim(label)) between 1 and 40),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  token_prefix text not null check (char_length(token_prefix) between 8 and 20),
  default_account_id uuid references public.accounts (id) on delete set null,
  auto_apply boolean not null default true,
  timezone text not null default 'Asia/Jakarta' check (char_length(timezone) between 1 and 64),
  last_used_at timestamptz,
  use_count integer not null default 0 check (use_count >= 0),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create index shortcut_tokens_user_active_idx
  on public.shortcut_tokens (user_id, created_at desc)
  where revoked_at is null;

-- ---------------------------------------------------------------- 2. shortcut_tokens trigger
create or replace function public.shortcut_tokens_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('lock_timeout', '3000', true);

  if exists (select 1 from public.profiles where id = new.user_id and suspended_at is not null) then
    raise exception 'account_suspended' using errcode = '42501';
  end if;

  new.label := btrim(new.label);
  new.timezone := btrim(new.timezone);

  if new.default_account_id is not null
     and not exists (select 1 from public.accounts where id = new.default_account_id and user_id = new.user_id) then
    raise exception 'account_not_owned' using errcode = '42501';
  end if;

  if (tg_op = 'INSERT' and new.revoked_at is null)
     or (tg_op = 'UPDATE' and old.revoked_at is not null and new.revoked_at is null) then
    perform pg_advisory_xact_lock(hashtext('shortcut_tokens:' || new.user_id::text));
    if (select count(*) from public.shortcut_tokens where user_id = new.user_id and revoked_at is null) >= 3 then
      raise exception 'quota_shortcut_tokens' using errcode = 'P0002';
    end if;
  end if;

  return new;
end $$;

create trigger shortcut_tokens_check before insert or update on public.shortcut_tokens
  for each row execute function public.shortcut_tokens_check();

revoke execute on function public.shortcut_tokens_check() from public, anon, authenticated;

-- ---------------------------------------------------------------- 3. strict RLS + column grants
alter table public.shortcut_tokens enable row level security;
revoke all on public.shortcut_tokens from public, anon, authenticated;

grant select (
  id, user_id, label, token_prefix, default_account_id, auto_apply, timezone,
  last_used_at, use_count, created_at, revoked_at
) on public.shortcut_tokens to authenticated;

grant update (label, default_account_id, auto_apply, timezone) on public.shortcut_tokens to authenticated;
grant all on public.shortcut_tokens to service_role;

create policy shortcut_tokens_select on public.shortcut_tokens
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy shortcut_tokens_update on public.shortcut_tokens
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------- 4. expand CHECK constraints
alter table public.transactions drop constraint if exists transactions_source_check;
alter table public.transactions add constraint transactions_source_check
  check (source in ('manual', 'scan', 'voice', 'import', 'smartlog', 'invoice', 'shortcut'));

alter table public.ai_jobs drop constraint if exists ai_jobs_kind_check;
alter table public.ai_jobs add constraint ai_jobs_kind_check
  check (kind in ('scan', 'voice', 'import', 'coach', 'shortcut'));

-- ---------------------------------------------------------------- 5. atomic shortcut_ingest RPC
create or replace function public.shortcut_ingest(
  p_user uuid,
  p_capture_key text,
  p_package text,
  p_bank text,
  p_posted_at timestamptz,
  p_date date,
  p_time time,
  p_type text,
  p_amount bigint,
  p_currency text,
  p_merchant text,
  p_category_key text,
  p_account_id uuid,
  p_auto_apply boolean,
  p_excerpt text,
  p_fingerprint text,
  p_doubts text[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_suspended timestamptz;
  v_item public.smartlog_items;
  v_existing_tx_type text;
  v_existing_cat text;
  v_existing_to_account uuid;
  v_account uuid;
  v_account_currency text;
  v_rule public.smartlog_rules;
  v_tx_type text;
  v_cat text;
  v_to_account uuid := null;
  v_to_currency text;
  v_reasons text[];
  v_status text;
  v_id uuid := gen_random_uuid();
  v_tx_id uuid := null;
  v_pkg text;
  v_bank text;
  v_fp text;
  v_merchant text;
begin
  perform set_config('lock_timeout', '3000', true);

  if p_user is null then
    return jsonb_build_object('status', 'disabled');
  end if;

  select suspended_at into v_suspended from public.profiles where id = p_user;
  if not found or v_suspended is not null then
    return jsonb_build_object('status', 'disabled');
  end if;

  perform pg_advisory_xact_lock(hashtext('shortcut:' || p_user::text || ':' || coalesce(p_capture_key, '')));

  select * into v_item
  from public.smartlog_items
  where user_id = p_user and capture_key = p_capture_key;
  if found then
    if v_item.transaction_id is not null then
      select t.type, t.category_key, t.to_account_id
        into v_existing_tx_type, v_existing_cat, v_existing_to_account
      from public.transactions t
      where t.id = v_item.transaction_id and t.user_id = p_user;
    end if;
    return jsonb_build_object(
      'status', v_item.status,
      'id', v_item.id,
      'transaction_id', v_item.transaction_id,
      'reasons', to_jsonb(v_item.reasons),
      'repeat', true,
      'tx_type', coalesce(v_existing_tx_type, v_item.type),
      'category_key', coalesce(
        v_existing_cat,
        case when p_category_key ~ '^[a-z_]{1,32}$' then p_category_key else 'other' end
      ),
      'account_id', v_item.account_id,
      'to_account_id', v_existing_to_account
    );
  end if;

  if p_capture_key is null or char_length(p_capture_key) not between 1 and 200
     or p_date is null or p_time is null
     or p_type is null or p_type not in ('expense', 'income')
     or p_amount is null or p_amount <= 0
     or p_currency is null or p_currency !~ '^[A-Z]{3}$' then
    raise exception 'bad_input' using errcode = '22023';
  end if;

  v_pkg := left(coalesce(nullif(btrim(p_package), ''), 'shortcut.capture'), 100);
  v_bank := case when p_bank ~ '^[a-z0-9]{1,24}$' then p_bank else 'cash' end;
  v_fp := left(coalesce(nullif(btrim(p_fingerprint), ''), p_capture_key), 64);
  v_merchant := left(coalesce(p_merchant, ''), 120);

  v_reasons := array(
    select distinct d
    from unnest(coalesce(p_doubts, '{}')) d
    where d in ('type_unclear', 'topup', 'multiple_amounts', 'low_confidence', 'review_mode')
    order by d
  );

  if p_account_id is not null then
    select a.id, a.currency into v_account, v_account_currency
    from public.accounts a
    where a.id = p_account_id and a.user_id = p_user;
  end if;

  v_tx_type := p_type;
  v_cat := case when p_category_key ~ '^[a-z_]{1,32}$' then p_category_key else 'other' end;

  if p_type = 'expense' then
    select * into v_rule
    from public.smartlog_rules r
    where r.user_id = p_user
      and strpos(lower(coalesce(p_merchant, '') || ' ' || coalesce(p_excerpt, '')), lower(btrim(r.pattern))) > 0
    order by char_length(btrim(r.pattern)) desc, r.created_at asc
    limit 1;

    if found then
      if v_rule.action = 'categorize' then
        v_cat := v_rule.category_key;
      elsif v_rule.action = 'transfer' and v_rule.to_account_id is not null then
        select a.currency into v_to_currency
        from public.accounts a
        where a.id = v_rule.to_account_id and a.user_id = p_user;
        if v_account is not null and v_rule.to_account_id <> v_account and v_to_currency = p_currency then
          v_reasons := array_remove(v_reasons, 'topup');
          v_tx_type := 'transfer';
          v_cat := 'savings';
          v_to_account := v_rule.to_account_id;
        end if;
      end if;
    end if;
  end if;

  if not coalesce(p_auto_apply, false) and not ('review_mode' = any(v_reasons)) then
    v_reasons := array_append(v_reasons, 'review_mode');
  end if;

  if v_account is null then
    v_reasons := array_append(v_reasons, 'no_link');
  elsif v_account_currency <> p_currency then
    v_reasons := array_append(v_reasons, 'account_currency');
  end if;

  if exists (
       select 1 from public.smartlog_items i
       where i.user_id = p_user
         and i.fingerprint = v_fp
         and i.created_at > now() - interval '2 days'
     )
     or (v_account is not null and exists (
       select 1 from public.transactions t
       where t.user_id = p_user
         and t.account_id = v_account
         and t.type in (p_type, v_tx_type)
         and t.amount = p_amount
         and t.currency = p_currency
         and t.date = p_date
         and abs(extract(epoch from (t.time - p_time))) <= 600
     )) then
    v_reasons := array_append(v_reasons, 'duplicate');
  end if;

  v_status := case when cardinality(v_reasons) = 0 then 'applied' else 'review' end;

  insert into public.smartlog_items (
    id, user_id, capture_key, package, bank, posted_at, date, time, type, amount, currency,
    merchant, account_id, status, reasons, excerpt, fingerprint
  )
  values (
    v_id, p_user, p_capture_key, v_pkg, v_bank, coalesce(p_posted_at, now()), p_date, p_time, p_type, p_amount, p_currency,
    v_merchant, v_account, v_status, v_reasons,
    case when v_status = 'review' then left(p_excerpt, 300) end, v_fp
  );

  if v_status = 'applied' then
    insert into public.transactions (
      id, user_id, type, merchant, category_key, account_id, to_account_id, date, time, amount, currency, source
    )
    values (
      v_id, p_user, v_tx_type, v_merchant, v_cat, v_account, v_to_account,
      p_date, p_time, p_amount, p_currency, 'shortcut'
    );
    update public.smartlog_items
    set transaction_id = v_id, resolved_at = now()
    where id = v_id;
    v_tx_id := v_id;
  end if;

  return jsonb_build_object(
    'status', v_status,
    'id', v_id,
    'transaction_id', v_tx_id,
    'reasons', to_jsonb(v_reasons),
    'tx_type', v_tx_type,
    'category_key', v_cat,
    'account_id', v_account,
    'to_account_id', v_to_account
  );
end $$;

revoke execute on function public.shortcut_ingest(
  uuid, text, text, text, timestamptz, date, time, text, bigint, text, text, text, uuid, boolean, text, text, text[]
) from public, anon, authenticated;
grant execute on function public.shortcut_ingest(
  uuid, text, text, text, timestamptz, date, time, text, bigint, text, text, text, uuid, boolean, text, text, text[]
) to service_role;
