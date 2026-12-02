export class PortalRequestError extends Error {
  constructor(public code: string, status: number) {
    super(status === 409 ? 'Os dados mudaram. Atualize a tela e tente novamente.' : 'Não foi possível concluir a solicitação.');
  }
}

export async function portalRequest<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/portal' + path, {
    method, signal, cache: 'no-store',
    ...(body === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    })
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new PortalRequestError(typeof body?.error === 'string' ? body.error : '', response.status);
  }
  return response.status === 204 ? undefined as T : response.json() as Promise<T>;
}
