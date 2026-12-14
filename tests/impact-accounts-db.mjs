// Exercise the optional migration in a disposable in-memory database.
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

test("profile table grants each user only their own ciphertext",async()=>{
  const db=new PGlite();
  try{
    await db.exec(`create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as
        $$ select current_setting('app.current_user', true)::uuid $$;
      grant usage on schema auth to authenticated;`);
    await db.exec(await readFile(new URL("../db/impact-profile.sql",import.meta.url),"utf8"));
    const first=randomUUID(), second=randomUUID();
    await db.query("insert into auth.users values ($1), ($2)",[first,second]);
    await db.exec("set role authenticated");
    const selectOwner=id=>db.query("select set_config('app.current_user',$1,false)",[id]);
    const insert=id=>db.query("insert into public.live_map_profiles values ($1,1,repeat('x',55)) returning revision",[id]);
    await selectOwner(first);
    assert.equal((await insert(first)).rows[0].revision,1);
    await selectOwner(second);
    const read=()=>db.query("select revision from public.live_map_profiles");
    assert.equal((await read()).rows.length,0);
    assert.equal((await db.query("update public.live_map_profiles set revision=2 returning revision")).rows.length,0);
    assert.equal((await insert(second)).rows[0].revision,1);
    await db.exec("reset role;set role anon");
    await assert.rejects(read(),/permission denied/);
  } finally {await db.close();}
});
