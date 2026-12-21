-- =====================================================================
--  RIFAS - Esquema de base de datos para Supabase
--  Copiá y pegá TODO este archivo en:  Supabase > SQL Editor > New query
--  y ejecutalo una sola vez.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) TABLAS
-- ---------------------------------------------------------------------

-- Perfiles (se crea uno automáticamente por cada usuario que se registra)
create table if not exists public.profiles (
  id        uuid primary key references auth.users(id) on delete cascade,
  nombre    text,
  telefono  text,
  rol       text not null default 'vendedor' check (rol in ('admin','vendedor')),
  creado_en timestamptz default now()
);

-- Configuración de la rifa (una fila)
create table if not exists public.rifa (
  id         bigint generated always as identity primary key,
  nombre     text not null default 'Mi Rifa',
  precio     numeric default 0,            -- precio por número
  digitos    int default 4,                -- cantidad de dígitos (0000 = 4)
  numero_min int default 0,
  numero_max int default 9999,
  activa     boolean default true,
  creado_en  timestamptz default now()
);

-- Números de la rifa
create table if not exists public.numeros (
  id                 bigint generated always as identity primary key,
  rifa_id            bigint references public.rifa(id) on delete cascade,
  numero             int not null,
  estado             text not null default 'disponible'
                       check (estado in ('disponible','asignado','vendido')),
  asignado_a         uuid references public.profiles(id) on delete set null,
  comprador_nombre   text,
  comprador_telefono text,
  vendido_por        uuid references public.profiles(id) on delete set null,
  vendido_en         timestamptz,
  unique (rifa_id, numero)
);

create index if not exists idx_numeros_asignado on public.numeros (asignado_a);
create index if not exists idx_numeros_estado   on public.numeros (estado);
create index if not exists idx_numeros_rifa      on public.numeros (rifa_id);

-- ---------------------------------------------------------------------
-- 2) ALTA AUTOMÁTICA DE PERFIL AL REGISTRARSE
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public as $$
begin
  insert into public.profiles (id, nombre, telefono)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'nombre', split_part(new.email,'@',1)),
    new.raw_user_meta_data->>'telefono'
  )
  on conflict (id) do nothing;
  return new;
end; $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- 3) HELPER: ¿el usuario actual es admin?  (evita recursión de RLS)
-- ---------------------------------------------------------------------
create or replace function public.es_admin()
returns boolean
language sql
security definer stable set search_path = public as $$
  select exists(
    select 1 from public.profiles
    where id = auth.uid() and rol = 'admin'
  );
$$;

-- ---------------------------------------------------------------------
-- 4) ROW LEVEL SECURITY
-- ---------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.rifa     enable row level security;
alter table public.numeros  enable row level security;

-- --- profiles ---
drop policy if exists profiles_select        on public.profiles;
drop policy if exists profiles_update_own    on public.profiles;
drop policy if exists profiles_update_admin  on public.profiles;

create policy profiles_select on public.profiles for select
  using ( id = auth.uid() or public.es_admin() );

create policy profiles_update_own on public.profiles for update
  using ( id = auth.uid() )
  with check ( id = auth.uid() and rol = 'vendedor' );  -- no puede autopromoverse

create policy profiles_update_admin on public.profiles for update
  using ( public.es_admin() )
  with check ( public.es_admin() );

-- --- rifa ---
drop policy if exists rifa_select       on public.rifa;
drop policy if exists rifa_update_admin on public.rifa;
drop policy if exists rifa_insert_admin on public.rifa;

create policy rifa_select on public.rifa for select
  using ( auth.uid() is not null );

create policy rifa_update_admin on public.rifa for update
  using ( public.es_admin() ) with check ( public.es_admin() );

create policy rifa_insert_admin on public.rifa for insert
  with check ( public.es_admin() );

-- --- numeros ---
drop policy if exists numeros_select        on public.numeros;
drop policy if exists numeros_update_seller on public.numeros;
drop policy if exists numeros_update_admin  on public.numeros;
drop policy if exists numeros_insert_admin  on public.numeros;

-- admin ve todo; el vendedor ve solo los suyos (asignados + vendidos)
create policy numeros_select on public.numeros for select
  using ( public.es_admin() or asignado_a = auth.uid() );

-- el vendedor solo puede modificar sus propios números y no puede re-asignarlos
create policy numeros_update_seller on public.numeros for update
  using ( asignado_a = auth.uid() )
  with check ( asignado_a = auth.uid() );

-- el admin puede modificar cualquiera (asignar rangos, editar, anular)
create policy numeros_update_admin on public.numeros for update
  using ( public.es_admin() ) with check ( public.es_admin() );

create policy numeros_insert_admin on public.numeros for insert
  with check ( public.es_admin() );

-- ---------------------------------------------------------------------
-- 5) SEMBRAR LA RIFA Y LOS 10.000 NÚMEROS  (0000 a 9999)
-- ---------------------------------------------------------------------
-- Si todavía no existe ninguna rifa, crea una y genera sus números.
do $$
declare
  v_rifa_id bigint;
begin
  if not exists (select 1 from public.rifa) then
    insert into public.rifa (nombre, precio, digitos, numero_min, numero_max)
      values ('Mi Rifa', 0, 4, 0, 9999)
      returning id into v_rifa_id;

    insert into public.numeros (rifa_id, numero)
      select v_rifa_id, g from generate_series(0, 9999) as g;
  end if;
end $$;

-- =====================================================================
--  LISTO.
--  Ahora:
--   1) Registrate en la app con tu email.
--   2) Volvé acá y ejecutá (reemplazando tu email) para hacerte ADMIN:
--
--      update public.profiles set rol = 'admin'
--      where id = (select id from auth.users where email = 'TU-EMAIL@ejemplo.com');
-- =====================================================================
