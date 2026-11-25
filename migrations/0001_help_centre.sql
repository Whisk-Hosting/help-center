-- The help center: one settings row, categories, articles, and what visitors do with them.

create table settings (
  id int primary key default 1 check (id = 1),
  site_name text not null default 'Help center',
  greeting text not null default 'How can we help?',
  accent text not null default '#0f7b6c',
  logo_id text,
  contact_email text not null default '',
  contact_on boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into settings (id) values (1) on conflict do nothing;

create table categories (
  id int generated always as identity primary key,
  slug text not null unique,
  name text not null,
  description text not null default '',
  icon text not null default 'book',
  position int not null default 0,
  created_at timestamptz not null default now()
);

create table articles (
  id int generated always as identity primary key,
  category_id int references categories (id) on delete set null,
  slug text not null unique,
  title text not null,
  summary text not null default '',
  body text not null default '',
  -- The body as plain text, kept by the app on every save, for search snippets.
  body_text text not null default '',
  status text not null default 'draft' check (status in ('draft', 'published')),
  visibility text not null default 'public' check (visibility in ('public', 'team')),
  position int not null default 0,
  author_id text,
  author_name text not null default '',
  views int not null default 0,
  helpful_yes int not null default 0,
  helpful_no int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  search tsvector generated always as (
    setweight(to_tsvector('english', title), 'A') ||
    setweight(to_tsvector('english', summary), 'B') ||
    setweight(to_tsvector('english', body_text), 'C')
  ) stored
);
create index articles_search on articles using gin (search);
create index articles_category on articles (category_id, position);

-- An article's old addresses keep working after its slug changes.
create table slug_redirects (
  slug text primary key,
  article_id int not null references articles (id) on delete cascade
);

create table article_views (
  article_id int not null references articles (id) on delete cascade,
  day date not null,
  n int not null default 0,
  primary key (article_id, day)
);

create table feedback (
  id int generated always as identity primary key,
  article_id int not null references articles (id) on delete cascade,
  helpful boolean not null,
  comment text not null default '',
  created_at timestamptz not null default now()
);
create index feedback_recent on feedback (created_at desc);

-- What visitors searched for, without who they are.
create table searches (
  id int generated always as identity primary key,
  query text not null,
  results int not null,
  created_at timestamptz not null default now()
);
create index searches_recent on searches (created_at desc);

create table messages (
  id int generated always as identity primary key,
  name text not null,
  email text not null,
  subject text not null default '',
  body text not null,
  article_id int references articles (id) on delete set null,
  status text not null default 'open' check (status in ('open', 'done')),
  emailed_at timestamptz,
  created_at timestamptz not null default now()
);
create index messages_recent on messages (status, created_at desc);

-- Typo-tolerant search on titles, where the database allows the extension.
do $$ begin
  create extension if not exists pg_trgm;
exception when others then
  raise notice 'pg_trgm is not available; search works without typo tolerance';
end $$;
