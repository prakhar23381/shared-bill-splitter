import { type FormEvent, useId, useState } from 'react'
import { parseDollarsToCents } from '../lib/money'
import { toApiError, useCreateBill } from '../lib/queries'

export function AddBillForm({ homeId, memberCount }: { homeId: string; memberCount: number }) {
  const createBill = useCreateBill(homeId)
  const [title, setTitle] = useState('')
  const [amount, setAmount] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const titleId = useId()
  const amountId = useId()
  const noMembers = memberCount === 0

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (createBill.isPending) return

    const trimmed = title.trim()
    const totalCents = parseDollarsToCents(amount)
    if (!trimmed) return setFormError('Give the bill a title.')
    if (totalCents === null) return setFormError('Enter an amount like 12.34 (more than 0).')

    setFormError(null)
    createBill.mutate(
      { title: trimmed, totalCents },
      {
        onSuccess: () => {
          setTitle('')
          setAmount('')
        },
        // Typed values stay in the form so the user can fix them and try again.
        onError: (error) => setFormError(toApiError(error).message),
      },
    )
  }

  return (
    <form className="card form" onSubmit={handleSubmit} noValidate>
      <h2>Add a bill</h2>
      <div className="form-row">
        <div className="field grow">
          <label htmlFor={titleId}>Title</label>
          <input
            id={titleId}
            value={title}
            maxLength={200}
            placeholder="Electricity"
            onChange={(event) => setTitle(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor={amountId}>Amount ($)</label>
          <input
            id={amountId}
            value={amount}
            inputMode="decimal"
            placeholder="120.00"
            onChange={(event) => setAmount(event.target.value)}
          />
        </div>
        <button type="submit" className="button" disabled={createBill.isPending || noMembers}>
          {createBill.isPending ? 'Adding…' : 'Add bill'}
        </button>
      </div>
      {noMembers ? (
        <p className="muted small">Add a member first. A bill is split between all members.</p>
      ) : null}
      {formError ? (
        <p className="row-error" role="alert">
          {formError}
        </p>
      ) : null}
    </form>
  )
}
