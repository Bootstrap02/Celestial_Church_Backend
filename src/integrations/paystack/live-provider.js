/**
 * Real Paystack API client. Used in TEST mode (test keys, no real money) and, only when
 * explicitly allowed, LIVE mode. The secret key lives only on this server.
 * `fetch` is injectable so the request shapes can be tested without any network.
 */

export class PaystackApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.name = 'PaystackApiError';
    this.status = status;
    this.body = body;
  }
}

export function createLiveProvider({
  secretKey,
  baseUrl = 'https://api.paystack.co',
  preferredBank = 'test-bank',
  fetchImpl = fetch,
  mode = 'test',
}) {
  if (!secretKey) throw new Error('Paystack secret key is not set.');

  async function call(method, path, body) {
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new PaystackApiError(
        `Paystack returned an invalid response (${response.status}).`,
        response.status,
        null,
      );
    }
    if (!response.ok || payload?.status === false) {
      // Never echo the key or full response to callers; keep Paystack's own message.
      throw new PaystackApiError(
        payload?.message || `Paystack request failed (${response.status}).`,
        response.status,
        null,
      );
    }
    return payload.data;
  }

  return {
    name: `paystack-${mode}`,

    async createDedicatedVirtualAccount({ email, firstName, lastName, phone }) {
      const customer = await call('POST', '/customer', {
        email,
        first_name: firstName,
        last_name: lastName,
        ...(phone ? { phone } : {}),
      });
      const account = await call('POST', '/dedicated_account', {
        customer: customer.customer_code,
        preferred_bank: preferredBank,
        ...(phone ? { phone } : {}),
        first_name: firstName,
        last_name: lastName,
      });
      return {
        customerCode: customer.customer_code,
        accountNumber: account.account_number,
        bankName: account.bank?.name ?? '',
        accountName: account.account_name,
      };
    },

    async verifyPayment(reference) {
      const data = await call('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
      return {
        reference: data.reference,
        status: data.status,
        amountKobo: data.amount,
        currency: data.currency,
        paidAt: data.paid_at ?? null,
        accountNumber:
          data.authorization?.receiver_bank_account_number ??
          data.dedicated_account?.account_number ??
          null,
      };
    },

    async createTransferRecipient({ name, accountNumber, bankCode }) {
      const data = await call('POST', '/transferrecipient', {
        type: 'nuban',
        name,
        account_number: accountNumber,
        bank_code: bankCode,
        currency: 'NGN',
      });
      return { recipientCode: data.recipient_code };
    },

    async transfer({ amountKobo, recipientCode, reference, reason }) {
      const data = await call('POST', '/transfer', {
        source: 'balance',
        amount: amountKobo,
        recipient: recipientCode,
        reference,
        reason,
      });
      return { transferCode: data.transfer_code, status: data.status };
    },

    async verifyTransfer(reference) {
      const data = await call('GET', `/transfer/verify/${encodeURIComponent(reference)}`);
      return { status: data.status };
    },
  };
}
