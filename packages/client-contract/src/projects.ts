import { z } from "zod";

const isoDate = z.string().describe("ISO 8601 timestamp");

/** A project the account can open: its own, or one shared with a team it belongs to. */
export const projectSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  instructions: z.string(),
  /** Palette name (`amber`, `sky`, ...); clients map it to a colour of their theme. */
  color: z.string(),
  /** Model of new chats in the project; null follows the account's default. */
  defaultModel: z.string().nullable(),
  /** The team it is shared with; null for a personal project. */
  organizationId: z.string().nullable(),
  organizationName: z.string().nullable(),
  /** The account may edit, archive and delete it. */
  canManage: z.boolean(),
  /** The account may share it with a team or stop sharing it. */
  canShare: z.boolean(),
  archivedAt: isoDate.nullable(),
  updatedAt: isoDate,
});
export type Project = z.infer<typeof projectSchema>;

export const projectTeamSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Sharing needs an active team plan. */
  canShareProjects: z.boolean(),
});
export type ProjectTeam = z.infer<typeof projectTeamSchema>;

/** `GET /api/client/v1/projects`: by name, archived ones included. */
export const projectListResponseSchema = z.object({
  projects: z.array(projectSchema),
  teams: z.array(projectTeamSchema),
});
export type ProjectListResponse = z.infer<typeof projectListResponseSchema>;

const projectFields = {
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(240).nullable(),
  instructions: z.string().trim().max(4000),
  color: z.string().trim().min(1).max(32),
  defaultModel: z.string().trim().min(1).max(80).nullable(),
};

/** `POST /api/client/v1/projects`: answers with {@link projectSchema}. */
export const createProjectBodySchema = z.object({
  ...projectFields,
  /** Create it in this team instead of the personal account. */
  organizationId: z.string().min(1).nullable().optional(),
});
export type CreateProjectBody = z.infer<typeof createProjectBodySchema>;

/** `PATCH /api/client/v1/projects/:id`: every field optional, at least one. */
export const updateProjectBodySchema = z
  .object({
    ...projectFields,
    archived: z.boolean(),
    /** Share with this team, or null to stop sharing. */
    organizationId: z.string().min(1).nullable(),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, "Nothing to update");
export type UpdateProjectBody = z.infer<typeof updateProjectBodySchema>;

/** `GET /api/client/v1/projects/:id/chats`: the account's 100 latest chats in it. */
export const projectChatsResponseSchema = z.object({
  chats: z.array(z.object({ id: z.string(), title: z.string().nullable(), updatedAt: isoDate })),
});
export type ProjectChatsResponse = z.infer<typeof projectChatsResponseSchema>;
