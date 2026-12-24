import {
  createProjectBodySchema,
  type Project,
  type ProjectChatsResponse,
  type ProjectListResponse,
  updateProjectBodySchema,
} from "@deniai/client-contract";
import {
  caller,
  clientError,
  clientJson,
  type ClientRequestContext,
  isoDate,
  NO_STORE,
  readBody,
} from "./context";

/** `/projects/*` of the native client API, over the `projects` tRPC router. */

type ProjectRow = Omit<Project, "archivedAt" | "updatedAt"> & {
  archivedAt: Date | null;
  updatedAt: Date;
};

function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    instructions: row.instructions,
    color: row.color,
    defaultModel: row.defaultModel,
    organizationId: row.organizationId,
    organizationName: row.organizationName,
    canManage: row.canManage,
    canShare: row.canShare,
    archivedAt: row.archivedAt ? isoDate(row.archivedAt) : null,
    updatedAt: isoDate(row.updatedAt),
  };
}

async function projectResponse(context: ClientRequestContext, id: string, status = 200) {
  const found = await (await caller(context)).projects.get({ id });
  if (!found) return clientError(404, "not_found", "Project not found");
  return clientJson(toProject(found.project), status);
}

export async function listProjects(context: ClientRequestContext) {
  const api = await caller(context);
  const [projects, teams] = await Promise.all([
    api.projects.list({ includeArchived: true }),
    api.projects.organizations(),
  ]);
  const body: ProjectListResponse = {
    projects: projects.map(toProject),
    teams: teams.map(({ id, name, canShareProjects }) => ({ id, name, canShareProjects })),
  };
  return clientJson(body);
}

export async function createProject(context: ClientRequestContext) {
  const input = await readBody(context.request, createProjectBodySchema);
  const created = await (await caller(context)).projects.create(input);
  return projectResponse(context, created.id, 201);
}

export async function getProject(context: ClientRequestContext, [id]: string[]) {
  return projectResponse(context, id!);
}

export async function updateProject(context: ClientRequestContext, [id]: string[]) {
  const { archived, organizationId, ...fields } = await readBody(
    context.request,
    updateProjectBodySchema,
  );
  const api = await caller(context);
  if (Object.keys(fields).length > 0) {
    // The router replaces every field; the ones left out keep their value.
    const current = await api.projects.get({ id: id! });
    if (!current) return clientError(404, "not_found", "Project not found");
    const { name, description, instructions, color, defaultModel } = current.project;
    await api.projects.update({
      name,
      description,
      instructions,
      color,
      defaultModel,
      ...fields,
      id: id!,
    });
  }
  if (organizationId === null) await api.projects.unshare({ id: id! });
  else if (organizationId) await api.projects.share({ id: id!, organizationId });
  if (archived === true) await api.projects.archive({ id: id! });
  if (archived === false) await api.projects.restore({ id: id! });
  return projectResponse(context, id!);
}

export async function deleteProject(context: ClientRequestContext, [id]: string[]) {
  await (await caller(context)).projects.delete({ id: id! });
  return new Response(null, { status: 204, headers: NO_STORE });
}

export async function projectChats(context: ClientRequestContext, [id]: string[]) {
  const rows = await (await caller(context)).projects.getProjectChats({ projectId: id! });
  const body: ProjectChatsResponse = {
    chats: rows.map((row) => ({
      id: row.id,
      title: row.title,
      updatedAt: isoDate(row.updated_at),
    })),
  };
  return clientJson(body);
}
