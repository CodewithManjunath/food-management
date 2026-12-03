create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  role text not null check (role in ('donor', 'ngo', 'volunteer', 'organisation', 'admin')),
  verified boolean not null default false,
  rejected boolean not null default false,
  bio text,
  org_name text,
  address text,
  photo_url text,
  created_at timestamptz not null default now()
);

create table if not exists public.profile_private (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  email text not null,
  phone text,
  lat double precision,
  lng double precision,
  constraint profile_private_lat_range check (lat is null or lat between -90 and 90),
  constraint profile_private_lng_range check (lng is null or lng between -180 and 180)
);

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  kind text not null check (kind in ('donation', 'request')),
  title text not null,
  quantity integer not null default 1 check (quantity between 1 and 100000),
  expiry_at timestamptz not null,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  address text,
  photo_url text,
  status text not null default 'open'
    check (status in ('open', 'claimed', 'picked_up', 'delivered', 'cancelled')),
  claimed_by uuid references public.profiles(id),
  volunteer_id uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  title text not null,
  description text,
  event_date timestamptz not null,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  address text,
  photo_url text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now()
);

create table if not exists public.contributions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  ngo_id uuid not null references public.profiles(id),
  amount integer not null check (amount between 10 and 100000),
  order_id text unique not null,
  payment_id text,
  status text not null default 'created' check (status in ('created', 'paid', 'failed')),
  created_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  type text not null,
  data jsonb not null default '{}'::jsonb,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_posts_status_expiry on public.posts(status, expiry_at);
create index if not exists idx_posts_user_claimed_volunteer on public.posts(user_id, claimed_by, volunteer_id);
create index if not exists idx_events_status_date on public.events(status, event_date);
create index if not exists idx_notifications_user_read on public.notifications(user_id, is_read);
create index if not exists idx_contributions_user_status on public.contributions(user_id, status);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_role text := coalesce(new.raw_user_meta_data ->> 'role', 'donor');
  safe_role text;
begin
  safe_role := case
    when requested_role in ('donor', 'ngo', 'volunteer', 'organisation') then requested_role
    else 'donor'
  end;

  insert into public.profiles (id, name, role, verified)
  values (
    new.id,
    left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'name'), ''), split_part(new.email, '@', 1)), 100),
    safe_role,
    safe_role in ('donor', 'volunteer')
  );

  insert into public.profile_private (user_id, email, phone)
  values (new.id, lower(new.email), left(nullif(trim(new.raw_user_meta_data ->> 'phone'), ''), 20));

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.profile_private enable row level security;
alter table public.posts enable row level security;
alter table public.events enable row level security;
alter table public.contributions enable row level security;
alter table public.notifications enable row level security;

revoke all on public.profiles, public.profile_private, public.posts, public.events,
  public.contributions, public.notifications from anon, authenticated;
grant all on public.profiles, public.profile_private, public.posts, public.events,
  public.contributions, public.notifications to service_role;

create or replace function public.foodshare_stats()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'meals_saved', coalesce((select sum(quantity) from public.posts where status = 'delivered' and kind = 'donation'), 0),
    'ngos', (select count(*) from public.profiles where role = 'ngo' and verified),
    'volunteers', (select count(*) from public.profiles where role = 'volunteer'),
    'raised', coalesce((select sum(amount) from public.contributions where status = 'paid'), 0)
  );
$$;

revoke all on function public.foodshare_stats() from public, anon, authenticated;
grant execute on function public.foodshare_stats() to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('food-uploads', 'food-uploads', true, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public can view food photos" on storage.objects;
create policy "Public can view food photos"
  on storage.objects for select
  using (bucket_id = 'food-uploads');

drop policy if exists "Users upload photos to their own folder" on storage.objects;
create policy "Users upload photos to their own folder"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'food-uploads'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Users update photos in their own folder" on storage.objects;
create policy "Users update photos in their own folder"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'food-uploads'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'food-uploads'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Users delete photos in their own folder" on storage.objects;
create policy "Users delete photos in their own folder"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'food-uploads'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
