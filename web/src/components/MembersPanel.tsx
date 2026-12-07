import { type FormEvent, useId, useState } from 'react'
import { toApiError, useAddMember } from '../lib/queries'
import type { Member } from '../lib/schemas'
import { EmptyState } from './StatusViews'

export function MembersPanel({ homeId, members }: { homeId: string; members: Member[] }) {
  const addMember = useAddMember(homeId)
  const [name, setName] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const nameId = useId()

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (addMember.isPending) return
    const trimmed = name.trim()
    if (!trimmed) return setFormError('Enter a name.')

    setFormError(null)
    addMember.mutate(trimmed, {
      onSuccess: () => setName(''),
      onError: (error) => setFormError(toApiError(error).message),
    })
  }

  return (
    <section className="card" aria-labelledby="members-heading">
      <h2 id="members-heading">Members</h2>
      {members.length === 0 ? (
        <EmptyState title="No members yet.">Add one to start splitting bills.</EmptyState>
      ) : (
        <ol className="members">
          {members.map((member) => (
            <li key={member.id}>{member.name}</li>
          ))}
        </ol>
      )}
      <form className="inline-form" onSubmit={handleSubmit} noValidate>
        <label htmlFor={nameId} className="visually-hidden">
          Member name
        </label>
        <input
          id={nameId}
          value={name}
          maxLength={100}
          placeholder="Name"
          onChange={(event) => setName(event.target.value)}
        />
        <button type="submit" className="button secondary" disabled={addMember.isPending}>
          {addMember.isPending ? 'Adding…' : 'Add'}
        </button>
      </form>
      {formError ? (
        <p className="row-error" role="alert">
          {formError}
        </p>
      ) : null}
    </section>
  )
}
