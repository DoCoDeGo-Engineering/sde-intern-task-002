import { Hono } from 'hono'

const app = new Hono<{ Bindings: Env }>()

type HomeRequest = {
  name?: unknown
}

type MemberRequest = {
  name?: unknown
}
type BillRequest = {
  title?: unknown
  totalCents?: unknown
}

function isValidName(name: unknown): name is string {
  return typeof name === 'string' && name.trim().length > 0
}

app.get('/api/health', (c) => {
  return c.json({ status: 'ok' })
})

// Create a home
app.post('/api/homes', async (c) => {
  const body = await c.req.json<HomeRequest>().catch(() => null)

  if (!body || !isValidName(body.name)) {
    return c.json({ error: 'A valid home name is required' }, 422)
  }

  const id = crypto.randomUUID()
  const name = body.name.trim()

  await c.env.DB.prepare('INSERT INTO homes (id, name) VALUES (?, ?)').bind(id, name).run()

  return c.json({ id, name }, 201)
})

// Add a member to a home
app.post('/api/homes/:homeId/members', async (c) => {
  const homeId = c.req.param('homeId')

  const body = await c.req.json<MemberRequest>().catch(() => null)

  if (!body || !isValidName(body.name)) {
    return c.json({ error: 'A valid member name is required' }, 422)
  }

  const home = await c.env.DB.prepare('SELECT id FROM homes WHERE id = ?')
    .bind(homeId)
    .first<{ id: string }>()

  if (!home) {
    return c.json({ error: 'Home not found' }, 404)
  }

  const id = crypto.randomUUID()
  const name = body.name.trim()

  // Assign the next position atomically in the INSERT statement.
  await c.env.DB.prepare(`
    INSERT INTO members (id, home_id, name, position)
    SELECT ?, ?, ?, COALESCE(MAX(position), -1) + 1
    FROM members
    WHERE home_id = ?
  `)
    .bind(id, homeId, name, homeId)
    .run()

  return c.json(
    {
      id,
      homeId,
      name,
    },
    201,
  )
})

// Create a bill and split it equally among home members.
app.post('/api/homes/:homeId/bills', async (c) => {
  const homeId = c.req.param('homeId')
  const body = await c.req.json<BillRequest>().catch(() => null)

  if (
    !body ||
    !isValidName(body.title) ||
    typeof body.totalCents !== 'number' ||
    !Number.isSafeInteger(body.totalCents) ||
    body.totalCents <= 0
  ) {
    return c.json({ error: 'A valid bill title and positive total amount are required' }, 422)
  }

  const home = await c.env.DB.prepare('SELECT id FROM homes WHERE id = ?')
    .bind(homeId)
    .first<{ id: string }>()

  if (!home) {
    return c.json({ error: 'Home not found' }, 404)
  }

  const members = await c.env.DB.prepare(
    'SELECT id FROM members WHERE home_id = ? ORDER BY position ASC',
  )
    .bind(homeId)
    .all<{ id: string }>()

  if (members.results.length === 0) {
    return c.json({ error: 'Add members before creating a bill' }, 422)
  }

  const id = crypto.randomUUID()
  const title = body.title.trim()
  const totalCents = body.totalCents

  // Divide the bill equally, distributing leftover cents to earlier members.
  const baseShare = Math.floor(totalCents / members.results.length)
  const remainder = totalCents % members.results.length

  const shares = members.results.map((member, index) => ({
    id: crypto.randomUUID(),
    memberId: member.id,
    amountCents: baseShare + (index < remainder ? 1 : 0),
    paidAt: null,
  }))

  // Insert the bill and all its shares in one atomic D1 batch.
  const statements = [
    c.env.DB.prepare(
      'INSERT INTO bills (id, home_id, title, total_cents) VALUES (?, ?, ?, ?)',
    ).bind(id, homeId, title, totalCents),
    ...shares.map((share) =>
      c.env.DB.prepare(
        'INSERT INTO shares (id, bill_id, member_id, amount_cents) VALUES (?, ?, ?, ?)',
      ).bind(share.id, id, share.memberId, share.amountCents),
    ),
  ]

  await c.env.DB.batch(statements)

  return c.json(
    {
      id,
      homeId,
      title,
      totalCents,
      shares,
    },
    201,
  )
})

type PaymentShare = {
  id: string
  billId: string
  memberId: string
  amountCents: number
  paidAt: string | null
}

// Mark a share as paid.
app.post('/api/bills/:billId/shares/:shareId/pay', async (c) => {
  const billId = c.req.param('billId')
  const shareId = c.req.param('shareId')
  const key = c.req.header('Idempotency-Key')?.trim()

  if (!key) {
    return c.json({ error: 'Idempotency-Key header is required' }, 400)
  }

  const bill = await c.env.DB.prepare('SELECT id FROM bills WHERE id = ?')
    .bind(billId)
    .first<{ id: string }>()

  if (!bill) {
    return c.json({ error: 'Bill not found' }, 404)
  }

  const share = await c.env.DB.prepare(
    `SELECT id, bill_id, member_id, amount_cents, paid_at, idempotency_key
     FROM shares
     WHERE id = ? AND bill_id = ?`,
  )
    .bind(shareId, billId)
    .first<{
      id: string
      bill_id: string
      member_id: string
      amount_cents: number
      paid_at: string | null
      idempotency_key: string | null
    }>()

  if (!share) {
    return c.json({ error: 'Share not found' }, 404)
  }

  // A repeated request with the original key returns the original result.
  if (share.paid_at !== null) {
    if (share.idempotency_key === key) {
      return c.json({
        id: share.id,
        billId: share.bill_id,
        memberId: share.member_id,
        amountCents: share.amount_cents,
        paidAt: share.paid_at,
      })
    }

    return c.json({ error: 'Share has already been paid' }, 409)
  }

  const paidAt = new Date().toISOString()

  // The conditional UPDATE makes payment safe against concurrent requests.
  await c.env.DB.prepare(
    `UPDATE shares
     SET paid_at = ?, idempotency_key = ?
     WHERE id = ? AND bill_id = ? AND paid_at IS NULL`,
  )
    .bind(paidAt, key, shareId, billId)
    .run()

  // Read the final database state to handle concurrent requests correctly.
  const updated = await c.env.DB.prepare(
    `SELECT id, bill_id, member_id, amount_cents, paid_at, idempotency_key
     FROM shares
     WHERE id = ? AND bill_id = ?`,
  )
    .bind(shareId, billId)
    .first<{
      id: string
      bill_id: string
      member_id: string
      amount_cents: number
      paid_at: string | null
      idempotency_key: string | null
    }>()

  if (!updated || updated.paid_at === null) {
    return c.json({ error: 'Unable to process payment' }, 500)
  }

  if (updated.idempotency_key !== key) {
    return c.json({ error: 'Share has already been paid' }, 409)
  }

  const result: PaymentShare = {
    id: updated.id,
    billId: updated.bill_id,
    memberId: updated.member_id,
    amountCents: updated.amount_cents,
    paidAt: updated.paid_at,
  }

  return c.json(result, 200)
})

// Get the outstanding balance for every member in a home.
app.get('/api/homes/:homeId/balances', async (c) => {
  const homeId = c.req.param('homeId')

  const home = await c.env.DB.prepare('SELECT id FROM homes WHERE id = ?')
    .bind(homeId)
    .first<{ id: string }>()

  if (!home) {
    return c.json({ error: 'Home not found' }, 404)
  }

  const result = await c.env.DB.prepare(
    `SELECT
       m.id AS memberId,
       m.name AS name,
       COALESCE(
         SUM(
           CASE
             WHEN s.paid_at IS NULL THEN s.amount_cents
             ELSE 0
           END
         ),
         0
       ) AS outstandingCents
     FROM members m
     LEFT JOIN shares s ON s.member_id = m.id
     LEFT JOIN bills b ON b.id = s.bill_id AND b.home_id = m.home_id
     WHERE m.home_id = ?
       AND (s.id IS NULL OR b.id IS NOT NULL)
     GROUP BY m.id, m.name, m.position
     ORDER BY m.position ASC`,
  )
    .bind(homeId)
    .all<{
      memberId: string
      name: string
      outstandingCents: number
    }>()

  return c.json({ balances: result.results })
})

// Return JSON for unknown routes.
app.notFound((c) => {
  return c.json({ error: 'Route not found' }, 404)
})

// Return JSON for unexpected server errors.
app.onError((error, c) => {
  console.error(error)
  return c.json({ error: 'Internal server error' }, 500)
})

export default app
