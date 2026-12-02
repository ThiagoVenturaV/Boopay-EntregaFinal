export type CepAddress = {
  postcode: string;
  street: string;
  neighborhood: string;
  city: string;
  state: string;
};

export async function lookupCep(raw: string, signal?: AbortSignal): Promise<CepAddress | null> {
  const digits = raw.replace(/\D/g, '');
  if (digits.length !== 8) return null;
  try {
    const res = await fetch('/api/cep/' + digits, { signal, cache: 'force-cache' });
    if (!res.ok) return null;
    const data = await res.json() as { cep?: string; logradouro?: string; bairro?: string; cidade?: string; estado?: string };
    if (!data.cidade && !data.logradouro) return null;
    return {
      postcode: data.cep || `${digits.slice(0, 5)}-${digits.slice(5)}`,
      street: data.logradouro ?? '',
      neighborhood: data.bairro ?? '',
      city: data.cidade ?? '',
      state: (data.estado ?? '').toUpperCase().slice(0, 2)
    };
  } catch {
    return null;
  }
}
