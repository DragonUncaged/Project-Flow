import { exec, one } from "@/server/db";

export async function getSetting(key: string): Promise<string | null> {
  const row = await one<{ value: string }>("select value from projectflow.settings where key = $1", [key]);
  return row?.value ?? null;
}

export async function setSetting(key: string, value: string) {
  await exec(
    "insert into projectflow.settings (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value",
    [key, value],
  );
}
