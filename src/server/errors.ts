/** An error that carries the HTTP status the API should answer with. */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export const badRequest = (message: string) => new HttpError(400, message);
export const unauthorized = (message = "Please sign in.") =>
  new HttpError(401, message);
export const forbidden = (message = "You don't have permission to do that.") =>
  new HttpError(403, message);
export const notFound = (message = "Not found.") => new HttpError(404, message);
export const conflict = (message: string) => new HttpError(409, message);

/** Turn SQLite constraint failures into readable 4xx errors. */
export function fromSqliteError(error: unknown, uniqueMessage: string): never {
  const code = (error as { code?: string })?.code ?? "";
  if (code === "SQLITE_CONSTRAINT_UNIQUE" || code === "SQLITE_CONSTRAINT_PRIMARYKEY") {
    throw conflict(uniqueMessage);
  }
  if (code.startsWith("SQLITE_CONSTRAINT")) {
    throw badRequest("Some of those values aren't allowed.");
  }
  throw error;
}
