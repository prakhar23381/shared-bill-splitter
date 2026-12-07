import { describe, expect, it } from 'vitest'
import { expectJsonError, rawPost } from './extra-helpers'
import { call, createHome, type Member } from './helpers'

describe('create a home: edge cases', () => {
  it.each([
    ['an empty name', { name: '' }],
    ['a whitespace name', { name: '   ' }],
    ['a missing name', {}],
    ['a number name', { name: 42 }],
    ['a null name', { name: null }],
    ['a name over 100 characters', { name: 'x'.repeat(101) }],
    ['an array body', ['Flat 4B']],
    ['a null body', null],
  ])('rejects %s with 422', async (_label, body) => {
    const response = await call('POST', '/api/homes', { body })

    expectJsonError(response, 422)
  })

  it('rejects a body that is not valid JSON with 400', async () => {
    expectJsonError(await rawPost('/api/homes', '{"name": '), 400)
  })

  it('rejects an empty body with 400', async () => {
    expectJsonError(await rawPost('/api/homes', ''), 400)
  })

  it('trims the name', async () => {
    const response = await call<{ name: string }>('POST', '/api/homes', {
      body: { name: '  Flat 4B  ' },
    })

    expect(response.status).toBe(201)
    expect(response.body.name).toBe('Flat 4B')
  })

  it('accepts a name of exactly 100 characters', async () => {
    const response = await call('POST', '/api/homes', { body: { name: 'x'.repeat(100) } })

    expect(response.status).toBe(201)
  })

  it('gives each home a different id', async () => {
    const a = await call<{ id: string }>('POST', '/api/homes', { body: { name: 'A' } })
    const b = await call<{ id: string }>('POST', '/api/homes', { body: { name: 'A' } })

    expect(a.body.id).not.toBe(b.body.id)
  })
})

describe('add a member: edge cases', () => {
  it('rejects an invalid name with 422', async () => {
    const { homeId } = await createHome([])

    const response = await call('POST', `/api/homes/${homeId}/members`, { body: { name: ' ' } })

    expectJsonError(response, 422)
  })

  it('rejects invalid JSON with 400', async () => {
    const { homeId } = await createHome([])

    expectJsonError(await rawPost(`/api/homes/${homeId}/members`, 'not json'), 400)
  })

  it('answers 404 for a missing home even when the body is invalid (URL is checked first)', async () => {
    const response = await call('POST', '/api/homes/does-not-exist/members', { body: {} })

    expectJsonError(response, 404)
  })

  it('allows two members with the same name', async () => {
    const { members } = await createHome(['Asha', 'Asha'])

    expect(members.map((m) => m.name)).toEqual(['Asha', 'Asha'])
    expect(members[0]?.id).not.toBe(members[1]?.id)
  })

  it('trims the member name and returns the home id', async () => {
    const { homeId } = await createHome([])

    const response = await call<Member>('POST', `/api/homes/${homeId}/members`, {
      body: { name: '  Ben ' },
    })

    expect(response.status).toBe(201)
    expect(response.body).toEqual({ id: expect.any(String), homeId, name: 'Ben' })
  })

  it('keeps every member when many are added at the same time', async () => {
    const { homeId } = await createHome([])
    const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']

    const responses = await Promise.all(
      names.map((name) => call<Member>('POST', `/api/homes/${homeId}/members`, { body: { name } })),
    )

    expect(responses.map((r) => r.status)).toEqual(names.map(() => 201))
    expect(new Set(responses.map((r) => r.body.id)).size).toBe(names.length)
  })
})

describe('errors are always JSON', () => {
  it('answers an unknown route with a JSON 404', async () => {
    const response = await call('GET', '/api/nothing-here')

    expectJsonError(response, 404)
  })
})
