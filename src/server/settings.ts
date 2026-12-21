import { getDb } from "@/server/db";

export function getSetting(key: string): string | null {
  const row = getDb().prepare("select value from settings where key = ?").get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? null;
}

export function setSetting(key: string, value: string) {
  getDb()
    .prepare(
      "insert into settings (key, value) values (?, ?) on conflict (key) do update set value = excluded.value",
    )
    .run(key, value);
}
