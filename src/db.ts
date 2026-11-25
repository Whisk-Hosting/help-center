import postgres from "postgres";
import { env } from "./whisk.js";

// DATABASE_URL is pooled in transaction mode: no prepared statements across statements, and no
// startup parameters (the pool refuses them). Every statement's deadline is set on the database
// instead, by migrations/0002_statement_timeout.sql, so one slow query never holds a page long.
export const sql = postgres(env("DATABASE_URL"), {
  prepare: false,
  max: 5,
  idle_timeout: 20,
  connect_timeout: 10,
  onnotice: () => {},
});

export type Sql = typeof sql;
