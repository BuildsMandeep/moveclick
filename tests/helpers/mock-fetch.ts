// A fetch replacement for SDK tests: records every request and answers from a handler.

export interface RecordedRequest {
  url: string
  method: string
  headers: Record<string, string>
  body: any
}

export interface MockReply {
  status?: number
  json?: unknown
  headers?: Record<string, string>
}

export function mockFetch(handler: (req: RecordedRequest, callIndex: number) => MockReply | Promise<MockReply>) {
  const requests: RecordedRequest[] = []
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const headers: Record<string, string> = {}
    new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).forEach((v, k) => {
      headers[k.toLowerCase()] = v
    })
    const signal = init?.signal
    if (signal?.aborted) throw signal.reason ?? new DOMException('aborted', 'AbortError')
    let body: unknown = undefined
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body)
      } catch {
        body = init.body
      }
    }
    const rec: RecordedRequest = { url, method: (init?.method ?? 'GET').toUpperCase(), headers, body }
    requests.push(rec)
    const reply = await handler(rec, requests.length - 1)
    return new Response(reply.json === undefined ? null : JSON.stringify(reply.json), {
      status: reply.status ?? 200,
      // retry-after-ms: 0 keeps SDK retries instant in tests.
      headers: { 'content-type': 'application/json', 'retry-after-ms': '0', ...reply.headers }
    })
  }
  return { fetch: fetchImpl as typeof fetch, requests }
}
