export type Home = {
  id: string
  name: string
}

export type Member = {
  id: string
  homeId: string
  name: string
}

export type Share = {
  id: string
  memberId: string
  amountCents: number
  paidAt: string | null
}

export type Bill = {
  id: string
  homeId: string
  title: string
  totalCents: number
  shares: Share[]
}

export type Balance = {
  memberId: string
  name: string
  outstandingCents: number
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10_000)

  try {
    const response = await fetch(path, {
      ...options,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...options.headers,
      },
    })

    const data: unknown = await response.json().catch(() => null)

    if (!response.ok) {
      const message =
        typeof data === 'object' &&
        data !== null &&
        'error' in data &&
        typeof data.error === 'string'
          ? data.error
          : `Request failed with status ${response.status}`

      throw new Error(message)
    }

    return data as T
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('The request timed out. Please try again.')
    }

    if (err instanceof TypeError) {
      throw new Error('Unable to connect to the server. Please try again.')
    }

    throw err
  } finally {
    clearTimeout(timeout)
  }
}

export function createHome(name: string) {
  return request<Home>('/api/homes', {
    method: 'POST',
    body: JSON.stringify({ name }),
  })
}

export function addMember(homeId: string, name: string) {
  return request<Member>(`/api/homes/${homeId}/members`, {
    method: 'POST',
    body: JSON.stringify({ name }),
  })
}

export function createBill(homeId: string, title: string, totalCents: number) {
  return request<Bill>(`/api/homes/${homeId}/bills`, {
    method: 'POST',
    body: JSON.stringify({ title, totalCents }),
  })
}

export function payShare(billId: string, shareId: string, idempotencyKey: string) {
  return request<Share>(`/api/bills/${billId}/shares/${shareId}/pay`, {
    method: 'POST',
    headers: {
      'Idempotency-Key': idempotencyKey,
    },
  })
}

export function getBalances(homeId: string) {
  return request<{ balances: Balance[] }>(`/api/homes/${homeId}/balances`)
}
