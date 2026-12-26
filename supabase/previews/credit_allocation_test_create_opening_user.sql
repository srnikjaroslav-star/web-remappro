-- Test project only.
-- Creates the opening-lot Auth user used by the allocation tests.
-- The password hash is random and is not stored in this file.

do $$
declare
  project_ref text := nullif(current_setting('remappro.project_ref', true), '');
begin
  if project_ref is distinct from 'dfeyurjwcwuvngmsfhym' then
    raise exception 'REFUSED_NOT_TEST_PROJECT: expected dfeyurjwcwuvngmsfhym, got %',
      coalesce(project_ref, '<unset>');
  end if;
end;
$$;

create extension if not exists pgcrypto;
set search_path = public, extensions;

insert into auth.users (
  instance_id,
  id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  confirmation_token,
  recovery_token,
  email_change_token_new,
  email_change,
  email_change_token_current,
  phone_change,
  phone_change_token,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at
)
select
  '00000000-0000-0000-0000-000000000000',
  '0e112f5a-d42a-44c8-b155-730060973b65',
  'authenticated',
  'authenticated',
  'alloc-opening@example.test',
  crypt(encode(gen_random_bytes(24), 'hex'), gen_salt('bf')),
  now(),
  '',
  '',
  '',
  '',
  '',
  '',
  '',
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{}'::jsonb,
  now(),
  now()
where not exists (
  select 1
  from auth.users
  where id = '0e112f5a-d42a-44c8-b155-730060973b65'
);

insert into auth.identities (
  id,
  user_id,
  provider,
  provider_id,
  identity_data,
  last_sign_in_at,
  created_at,
  updated_at
)
select
  gen_random_uuid(),
  '0e112f5a-d42a-44c8-b155-730060973b65',
  'email',
  '0e112f5a-d42a-44c8-b155-730060973b65',
  jsonb_build_object(
    'sub', '0e112f5a-d42a-44c8-b155-730060973b65',
    'email', 'alloc-opening@example.test'
  ),
  now(),
  now(),
  now()
where not exists (
  select 1
  from auth.identities
  where user_id = '0e112f5a-d42a-44c8-b155-730060973b65'
    and provider = 'email'
);

insert into public.credit_accounts (user_id, balance)
values ('0e112f5a-d42a-44c8-b155-730060973b65', 0)
on conflict (user_id) do nothing;

select id, email
from auth.users
where id = '0e112f5a-d42a-44c8-b155-730060973b65';
