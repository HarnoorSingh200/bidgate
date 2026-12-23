-- People who asked to hear from BidGate first.
create table public.waitlist (
  id        bigint generated always as identity primary key,
  email     text not null unique check (char_length(email) <= 254 and email = lower(email)),
  company   text check (char_length(company) <= 120),
  source    text not null check (source in ('home', 'demo')),
  joined_at timestamptz not null default now()
);

-- Emails are private. Row level security is on with no policies, and the browser roles
-- (anon, authenticated) get no grant, so the public key can neither read nor add rows.
-- Only our own server code (service_role, signed with the app's AWS role) can use the table.
alter table public.waitlist enable row level security;
revoke all on public.waitlist from anon, authenticated;
grant select, insert, update on public.waitlist to service_role;
