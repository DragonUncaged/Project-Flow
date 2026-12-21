import type {
  Activity,
  Comment,
  Issue,
  Profile,
  TimeEntry,
} from "@/lib/database.types";

export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  full_name: string;
  avatar_url: string | null;
  is_instance_admin: number;
  created_at: string;
  updated_at: string;
}

/** Public shape of a user: never includes the password hash. */
export function toProfile(row: UserRow): Profile {
  return {
    id: row.id,
    email: row.email,
    full_name: row.full_name,
    avatar_url: row.avatar_url,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export type IssueRow = Omit<Issue, "labels"> & { labels: string };

export function toIssue(row: IssueRow): Issue {
  let labels: string[] = [];
  try {
    const parsed = JSON.parse(row.labels);
    if (Array.isArray(parsed)) labels = parsed.map(String);
  } catch {
    labels = [];
  }
  return { ...row, labels };
}

export function toComment(row: Omit<Comment, "edited"> & { edited: number }): Comment {
  return { ...row, edited: Boolean(row.edited) };
}

export function toActivity(row: Omit<Activity, "details"> & { details: string }): Activity {
  let details: Activity["details"] = {};
  try {
    details = JSON.parse(row.details);
  } catch {
    details = {};
  }
  return { ...row, details };
}

export type { TimeEntry };
