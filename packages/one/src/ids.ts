import { randomUUID } from "node:crypto";

/** A new row id, e.g. `sch_3f2a…`; the prefix only helps when reading logs. */
export function createId(prefix: string) {
  return `${prefix}_${randomUUID().replaceAll("-", "")}`;
}
