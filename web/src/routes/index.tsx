import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import {
  addMember,
  type Balance,
  type Bill,
  createBill,
  createHome,
  getBalances,
  type Home as HomeType,
  type Member,
  payShare,
} from '../lib/api'
import '../styles.css'

export const Route = createFileRoute('/')({
  component: Home,
})

function formatMoney(cents: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
  }).format(cents / 100)
}

function Home() {
  const [home, setHome] = useState<HomeType | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [bills, setBills] = useState<Bill[]>([])
  const [balances, setBalances] = useState<Balance[]>([])

  const [homeName, setHomeName] = useState('')
  const [memberName, setMemberName] = useState('')
  const [billTitle, setBillTitle] = useState('')
  const [billAmount, setBillAmount] = useState('')

  const [loading, setLoading] = useState(false)
  const [payingShare, setPayingShare] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function refreshBalances(homeId: string) {
    const result = await getBalances(homeId)
    setBalances(result.balances)
  }

  async function handleCreateHome(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    setLoading(true)

    try {
      const result = await createHome(homeName.trim())
      setHome(result)
      setHomeName('')
      setNotice('Your home has been created successfully.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create home')
    } finally {
      setLoading(false)
    }
  }

  async function handleAddMember(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!home || !memberName.trim()) return

    setError('')
    setNotice('')
    setLoading(true)

    try {
      const member = await addMember(home.id, memberName.trim())
      setMembers((current) => [...current, member])
      setMemberName('')
      setNotice(`${member.name} was added successfully.`)
      await refreshBalances(home.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add member')
    } finally {
      setLoading(false)
    }
  }

  async function handleCreateBill(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!home) return

    const amount = Number(billAmount)
    const totalCents = Math.round(amount * 100)

    if (!Number.isFinite(amount) || amount <= 0 || !Number.isSafeInteger(totalCents)) {
      setError('Enter a valid bill amount.')
      return
    }

    setError('')
    setNotice('')
    setLoading(true)

    try {
      const bill = await createBill(home.id, billTitle.trim(), totalCents)
      setBills((current) => [bill, ...current])
      setBillTitle('')
      setBillAmount('')
      setNotice('Bill created and split successfully.')
      await refreshBalances(home.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create bill')
    } finally {
      setLoading(false)
    }
  }

  async function handlePay(bill: Bill, shareId: string) {
    if (!home) return

    setError('')
    setNotice('')
    setPayingShare(shareId)

    try {
      await payShare(bill.id, shareId, crypto.randomUUID())

      setBills((current) =>
        current.map((item) =>
          item.id === bill.id
            ? {
                ...item,
                shares: item.shares.map((share) =>
                  share.id === shareId ? { ...share, paidAt: new Date().toISOString() } : share,
                ),
              }
            : item,
        ),
      )

      await refreshBalances(home.id)
      setNotice('Payment recorded successfully.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record payment')
    } finally {
      setPayingShare(null)
    }
  }

  const totalAmount = bills.reduce((sum, bill) => sum + bill.totalCents, 0)
  const paidAmount = bills.reduce(
    (sum, bill) =>
      sum +
      bill.shares.reduce((shareSum, share) => shareSum + (share.paidAt ? share.amountCents : 0), 0),
    0,
  )
  const outstandingAmount = balances.reduce((sum, balance) => sum + balance.outstandingCents, 0)

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">₹</div>
          <span>Splitwise Home</span>
        </div>
        <span className="top-label">SIMPLE · FAIR · TRANSPARENT</span>
      </header>

      <section className="hero">
        <div className="eyebrow">SHARED EXPENSE MANAGER</div>
        <h1>{home ? `Welcome to ${home.name}` : 'Expenses, made easier.'}</h1>
        <p>
          Keep track of shared bills, split expenses fairly, and know exactly who still owes what.
        </p>
      </section>

      {error && (
        <div className="error-message" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="success-message" role="status">
          {notice}
        </div>
      )}

      {!home ? (
        <section className="panel">
          <h2>Create your home</h2>
          <p className="muted">Start by creating a shared space for your roommates or family.</p>
          <form onSubmit={handleCreateHome}>
            <div className="field">
              <label htmlFor="homeName">Home name</label>
              <input
                id="homeName"
                value={homeName}
                onChange={(event) => setHomeName(event.target.value)}
                placeholder="e.g. Sunshine Apartments"
                required
                maxLength={100}
              />
              <button type="submit" className="primary-btn" disabled={loading}>
                {loading ? 'Creating...' : 'Create home →'}
              </button>
            </div>
          </form>
        </section>
      ) : (
        <>
          <section className="summary-grid">
            <div className="summary-card">
              <span>Total expenses</span>
              <strong>{formatMoney(totalAmount)}</strong>
            </div>
            <div className="summary-card">
              <span>Payments received</span>
              <strong>{formatMoney(paidAmount)}</strong>
            </div>
            <div className="summary-card">
              <span>Outstanding</span>
              <strong>{formatMoney(outstandingAmount)}</strong>
            </div>
          </section>

          <div className="dashboard-grid">
            <section className="panel">
              <h2>Home members</h2>
              <p className="muted">Manage everyone sharing expenses.</p>

              <form onSubmit={handleAddMember}>
                <div className="field">
                  <label htmlFor="memberName">Member name</label>
                  <input
                    id="memberName"
                    value={memberName}
                    onChange={(event) => setMemberName(event.target.value)}
                    placeholder="Enter member name"
                    required
                    maxLength={100}
                  />
                  <button type="submit" className="primary-btn" disabled={loading}>
                    {loading ? 'Please wait...' : '+ Add member'}
                  </button>
                  {/* <button className="primary-btn" disabled={loading}>
                    {loading ? 'Please wait...' : '+ Add member'}
                  </button> */}
                </div>
              </form>

              <div className="member-list">
                {members.length === 0 ? (
                  <div className="empty-state">No members added yet.</div>
                ) : (
                  members.map((member, index) => (
                    <div className="member-row" key={member.id}>
                      <div className="member-info">
                        <div className="avatar">{member.name.charAt(0).toUpperCase()}</div>
                        <span>{member.name}</span>
                      </div>
                      <span className="status">Member {index + 1}</span>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="panel">
              <h2>Add an expense</h2>
              <p className="muted">The amount will be divided equally among all home members.</p>

              <form onSubmit={handleCreateBill}>
                <div className="field">
                  <label htmlFor="billTitle">Expense title</label>
                  <input
                    id="billTitle"
                    value={billTitle}
                    onChange={(event) => setBillTitle(event.target.value)}
                    placeholder="e.g. Monthly groceries"
                    required
                    maxLength={100}
                  />
                </div>

                <div className="field">
                  <label htmlFor="billAmount">Total amount (₹)</label>
                  <input
                    id="billAmount"
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={billAmount}
                    onChange={(event) => setBillAmount(event.target.value)}
                    placeholder="e.g. 1500.00"
                    required
                  />
                  <button
                    type="submit"
                    className="primary-btn"
                    disabled={loading || members.length === 0}
                  >
                    {loading ? 'Creating...' : 'Create & split bill →'}
                  </button>
                  {/* <button className="primary-btn" disabled={loading || members.length === 0}>
                    {loading ? 'Creating...' : 'Create & split bill →'}
                  </button> */}
                </div>
                {members.length === 0 && <p className="muted">Add at least one member first.</p>}
              </form>
            </section>

            <section className="panel full-width">
              <h2>Recent expenses</h2>
              <p className="muted">Track each member's payment status.</p>

              {bills.length === 0 ? (
                <div className="empty-state">
                  Your bills will appear here once you create an expense.
                </div>
              ) : (
                <div className="bill-list">
                  {bills.map((bill) => (
                    <article key={bill.id}>
                      <div className="bill-header">
                        <div>
                          <div className="bill-title">{bill.title}</div>
                          <div className="bill-total">
                            {formatMoney(bill.totalCents)} · {bill.shares.length} members
                          </div>
                        </div>
                        <span className="status">
                          {bill.shares.every((share) => share.paidAt)
                            ? 'Fully paid'
                            : 'Payment pending'}
                        </span>
                      </div>

                      <div className="member-list">
                        {bill.shares.map((share) => {
                          const member = members.find((item) => item.id === share.memberId)

                          return (
                            <div className="share-row" key={share.id}>
                              <div className="member-info">
                                <div className="avatar">
                                  {member?.name.charAt(0).toUpperCase() ?? '?'}
                                </div>
                                <div>
                                  <div>{member?.name ?? 'Unknown member'}</div>
                                  <div className="bill-total">{formatMoney(share.amountCents)}</div>
                                </div>
                              </div>

                              {share.paidAt ? (
                                <span className="status paid">Paid ✓</span>
                              ) : (
                                <button
                                  type="button"
                                  className="secondary-btn"
                                  disabled={payingShare !== null}
                                  onClick={() => handlePay(bill, share.id)}
                                >
                                  {payingShare === share.id ? 'Saving...' : 'Mark paid'}
                                </button>
                                // <button
                                //   className="secondary-btn"
                                //   disabled={payingShare !== null}
                                //   onClick={() => handlePay(bill, share.id)}
                                // >
                                //   {payingShare === share.id ? 'Saving...' : 'Mark paid'}
                                // </button>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>

            <section className="panel full-width">
              <h2>Outstanding balances</h2>
              <p className="muted">The amount each member still needs to pay.</p>

              {balances.length === 0 ? (
                <div className="empty-state">No balances available yet.</div>
              ) : (
                <div className="member-list">
                  {balances.map((balance) => (
                    <div className="balance-row" key={balance.memberId}>
                      <div className="member-info">
                        <div className="avatar">{balance.name.charAt(0).toUpperCase()}</div>
                        <span>{balance.name}</span>
                      </div>
                      <strong className="amount">{formatMoney(balance.outstandingCents)}</strong>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}

      <footer className="empty-state">Shared Bill Splitter · Every rupee accounted for.</footer>
    </main>
  )
}
