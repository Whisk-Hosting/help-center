-- Keys for /api/v1, made and turned off on the Settings screen. Only a hash of each key is kept,
-- with its first ten characters so people can tell keys apart.
create table api_keys (
  id int generated always as identity primary key,
  label text not null,
  prefix text not null,
  hash text not null unique,
  created_by text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
