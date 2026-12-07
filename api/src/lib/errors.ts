// The only error statuses our handlers produce on purpose. Anything else becomes a 500.
export type ErrorStatus = 400 | 404 | 409 | 422

/**
 * An error that is safe to show to the client. The global onError handler turns it into
 * `{ "error": message }` with this status. Any other thrown error becomes a generic 500.
 */
export class HttpError extends Error {
  readonly status: ErrorStatus

  constructor(status: ErrorStatus, message: string) {
    super(message)
    this.name = 'HttpError'
    this.status = status
  }
}

export const badRequest = (message: string) => new HttpError(400, message)
export const notFound = (message: string) => new HttpError(404, message)
export const conflict = (message: string) => new HttpError(409, message)
export const unprocessable = (message: string) => new HttpError(422, message)
