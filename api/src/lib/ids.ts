// Random, unguessable string IDs. The tests only require ids to be strings.
export function newId(): string {
  return crypto.randomUUID()
}
