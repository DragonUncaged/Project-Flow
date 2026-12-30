/**
 * Shared row types for the API and the UI, mirroring src/server/schema.ts.
 */

/** A status key from the project's own workflow, e.g. "todo" or "qa". */
export type IssueStatus = string;

export type IssuePriority = "urgent" | "high" | "medium" | "low" | "none";

export type WorkspaceRole = "owner" | "admin" | "member" | "viewer";

export type IssueLinkType = "blocks" | "relates_to" | "duplicates";

// Row/Insert/Update shapes per table.
export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          email: string;
          full_name: string;
          avatar_url: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          email: string;
          full_name?: string;
          avatar_url?: string | null;
        };
        Update: {
          full_name?: string;
          avatar_url?: string | null;
        };
        Relationships: [];
      };
      workspaces: {
        Row: {
          id: string;
          name: string;
          slug: string;
          logo_url: string | null;
          created_by: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          slug: string;
          logo_url?: string | null;
          created_by: string;
        };
        Update: {
          name?: string;
          slug?: string;
          logo_url?: string | null;
        };
        Relationships: [];
      };
      workspace_members: {
        Row: {
          id: string;
          workspace_id: string;
          user_id: string;
          role: WorkspaceRole;
          joined_at: string;
        };
        Insert: {
          id?: string;
          workspace_id: string;
          user_id: string;
          role?: WorkspaceRole;
        };
        Update: {
          role?: WorkspaceRole;
        };
        Relationships: [
          {
            foreignKeyName: "workspace_members_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "workspace_members_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      workspace_invites: {
        Row: {
          id: string;
          workspace_id: string;
          email: string;
          role: Exclude<WorkspaceRole, "owner">;
          invited_by: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          workspace_id: string;
          email: string;
          role?: Exclude<WorkspaceRole, "owner">;
          invited_by: string;
        };
        Update: {
          role?: Exclude<WorkspaceRole, "owner">;
        };
        Relationships: [
          {
            foreignKeyName: "workspace_invites_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "workspace_invites_invited_by_fkey";
            columns: ["invited_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      projects: {
        Row: {
          id: string;
          workspace_id: string;
          key: string;
          name: string;
          description: string | null;
          status: "active" | "archived";
          lead_id: string | null;
          visibility: "workspace" | "private";
          next_issue_number: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          workspace_id: string;
          key: string;
          name: string;
          description?: string | null;
          status?: "active" | "archived";
          lead_id?: string | null;
          visibility?: "workspace" | "private";
        };
        Update: {
          key?: string;
          name?: string;
          description?: string | null;
          status?: "active" | "archived";
          lead_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "projects_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "projects_lead_id_fkey";
            columns: ["lead_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      issues: {
        Row: {
          id: string;
          project_id: string;
          number: number;
          title: string;
          description: string;
          status: IssueStatus;
          priority: IssuePriority;
          assignee_id: string | null;
          reporter_id: string;
          labels: string[];
          due_date: string | null;
          story_points: number | null;
          parent_id: string | null;
          sort_order: number;
          completed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          number?: number;
          title: string;
          description?: string;
          status?: IssueStatus;
          priority?: IssuePriority;
          assignee_id?: string | null;
          reporter_id: string;
          labels?: string[];
          due_date?: string | null;
          story_points?: number | null;
          parent_id?: string | null;
          sort_order?: number;
        };
        Update: {
          title?: string;
          description?: string;
          status?: IssueStatus;
          priority?: IssuePriority;
          assignee_id?: string | null;
          labels?: string[];
          due_date?: string | null;
          story_points?: number | null;
          parent_id?: string | null;
          sort_order?: number;
        };
        Relationships: [
          {
            foreignKeyName: "issues_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "issues_assignee_id_fkey";
            columns: ["assignee_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "issues_reporter_id_fkey";
            columns: ["reporter_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "issues_parent_id_fkey";
            columns: ["parent_id"];
            isOneToOne: false;
            referencedRelation: "issues";
            referencedColumns: ["id"];
          },
        ];
      };
      comments: {
        Row: {
          id: string;
          issue_id: string;
          author_id: string;
          body: string;
          edited: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          issue_id: string;
          author_id: string;
          body: string;
        };
        Update: {
          body?: string;
          edited?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: "comments_issue_id_fkey";
            columns: ["issue_id"];
            isOneToOne: false;
            referencedRelation: "issues";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "comments_author_id_fkey";
            columns: ["author_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      issue_links: {
        Row: {
          id: string;
          source_issue_id: string;
          target_issue_id: string;
          link_type: IssueLinkType;
          created_by: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          source_issue_id: string;
          target_issue_id: string;
          link_type?: IssueLinkType;
          created_by: string;
        };
        Update: {
          link_type?: IssueLinkType;
        };
        Relationships: [
          {
            foreignKeyName: "issue_links_source_issue_id_fkey";
            columns: ["source_issue_id"];
            isOneToOne: false;
            referencedRelation: "issues";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "issue_links_target_issue_id_fkey";
            columns: ["target_issue_id"];
            isOneToOne: false;
            referencedRelation: "issues";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "issue_links_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      time_entries: {
        Row: {
          id: string;
          issue_id: string;
          user_id: string;
          minutes: number;
          note: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          issue_id: string;
          user_id: string;
          minutes: number;
          note?: string | null;
        };
        Update: {
          minutes?: number;
          note?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "time_entries_issue_id_fkey";
            columns: ["issue_id"];
            isOneToOne: false;
            referencedRelation: "issues";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "time_entries_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      activities: {
        Row: {
          id: string;
          workspace_id: string;
          project_id: string | null;
          issue_id: string | null;
          actor_id: string;
          action: string;
          details: Record<string, unknown>;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [
          {
            foreignKeyName: "activities_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "activities_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "activities_issue_id_fkey";
            columns: ["issue_id"];
            isOneToOne: false;
            referencedRelation: "issues";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "activities_actor_id_fkey";
            columns: ["actor_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: Record<string, never>;
    Functions: {
      create_workspace: {
        Args: { p_name: string; p_slug: string };
        Returns: string;
      };
      accept_workspace_invite: {
        Args: { p_invite_id: string };
        Returns: string;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}

export type Tables<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Row"];

export type Profile = Tables<"profiles">;
export type Workspace = Tables<"workspaces">;
export type WorkspaceMember = Tables<"workspace_members">;
export type WorkspaceInvite = Tables<"workspace_invites">;
export type Project = Tables<"projects">;
export type Issue = Tables<"issues">;
export type Comment = Tables<"comments">;
export type IssueLink = Tables<"issue_links">;
export type TimeEntry = Tables<"time_entries">;
export type Activity = Tables<"activities">;

/** Issue with joined relations, as fetched by the issue queries. */
export type IssueWithRelations = Issue & {
  assignee: Profile | null;
  reporter: Profile | null;
};

export type CommentWithAuthor = Comment & { author: Profile | null };

export type MemberWithProfile = WorkspaceMember & { profile: Profile | null };

export type ProjectVisibility = "workspace" | "private";

export interface WorkspaceLabel {
  id: string;
  workspace_id: string;
  name: string;
  color: string;
  created_at: string;
}
