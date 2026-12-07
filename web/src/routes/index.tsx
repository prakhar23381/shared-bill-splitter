import { useMutation } from '@tanstack/react-query'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { type FormEvent, useId, useState } from 'react'
import { api } from '../lib/api'
import { toApiError } from '../lib/queries'
import { readRecentHomes, rememberHome } from '../lib/recentHomes'

export const Route = createFileRoute('/')({
  component: StartPage,
})

function StartPage() {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [recentHomes] = useState(readRecentHomes)
  const nameId = useId()

  const createHome = useMutation({
    mutationFn: (homeName: string) => api.createHome(homeName),
    onSuccess: (home) => {
      rememberHome(home)
      void navigate({ to: '/homes/$homeId', params: { homeId: home.id } })
    },
    onError: (error) => setFormError(toApiError(error).message),
  })

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (createHome.isPending) return
    const trimmed = name.trim()
    if (!trimmed) return setFormError('Give the home a name.')
    setFormError(null)
    createHome.mutate(trimmed)
  }

  return (
    <div className="start">
      <section className="card form">
        <h1>Split bills in a shared home</h1>
        <p className="muted">
          Create a home, add the people who live there, and split each bill to the cent.
        </p>
        <form className="inline-form" onSubmit={handleSubmit} noValidate>
          <label htmlFor={nameId} className="visually-hidden">
            Home name
          </label>
          <input
            id={nameId}
            value={name}
            maxLength={100}
            placeholder="Flat 4B"
            onChange={(event) => setName(event.target.value)}
          />
          <button type="submit" className="button" disabled={createHome.isPending}>
            {createHome.isPending ? 'Creating…' : 'Create home'}
          </button>
        </form>
        {formError ? (
          <p className="row-error" role="alert">
            {formError}
          </p>
        ) : null}
      </section>

      <section className="card">
        <h2>Recent homes</h2>
        {recentHomes.length === 0 ? (
          <p className="muted">Homes you create or open on this device show up here.</p>
        ) : (
          <ul className="recent">
            {recentHomes.map((home) => (
              <li key={home.id}>
                <Link to="/homes/$homeId" params={{ homeId: home.id }}>
                  {home.name}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
