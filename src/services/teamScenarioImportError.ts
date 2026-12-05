import { TeamApiError, type TeamValidationIssue } from "./teamClient";

export type ImportField = "file" | "format" | "name" | "category";
type ImportIssue = Pick<TeamValidationIssue, "message"> & Partial<Pick<TeamValidationIssue, "path">>;

export interface ImportFailure {
  summary: string;
  fields: Partial<Record<ImportField, ImportIssue[]>>;
  otherIssues: ImportIssue[];
  importRecordId?: string;
  traceId?: string;
}

function fieldFor(path: string): ImportField | undefined {
  const field = path.toLowerCase().replace(/^\/?(?:request\.)?/, "").replaceAll("/", ".");
  switch (field) {
    case "name":
    case "metadata.name":
      return "name";
    case "category":
    case "metadata.category":
      return "category";
    case "file":
    case "source":
    case "metadata":
      return "file";
    case "format":
      return "format";
  }
}

export function importFailure(cause: unknown): ImportFailure {
  if (!(cause instanceof TeamApiError)) {
    return { summary: cause instanceof Error ? cause.message : String(cause), fields: {}, otherIssues: [] };
  }

  const result: ImportFailure = {
    summary: cause.summary,
    fields: {},
    otherIssues: [],
    importRecordId: cause.importRecordId,
    traceId: cause.traceId,
  };
  for (const [path, messages] of Object.entries(cause.fields)) {
    const field = fieldFor(path);
    for (const message of messages) {
      const issue = { message, path: field === path.toLowerCase() ? undefined : path };
      if (field) (result.fields[field] ??= []).push(issue);
      else result.otherIssues.push(issue);
    }
  }
  for (const issue of cause.report?.errors ?? []) {
    // A schema issue without a matching override belongs to the uploaded file.
    const field = fieldFor(issue.path) ?? "file";
    (result.fields[field] ??= []).push(issue);
  }
  if (cause.code === "IMPORT_FILE_EMPTY" || cause.code === "IMPORT_FILE_TOO_LARGE") {
    (result.fields.file ??= []).push({ message: cause.summary });
  }
  if (cause.code === "IMPORT_FORMAT_UNSUPPORTED") {
    (result.fields.format ??= []).push({ message: cause.summary });
  }
  return result;
}
