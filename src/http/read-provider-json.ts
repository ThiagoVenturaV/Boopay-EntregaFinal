import { AccessError } from '../security/credentials';

export async function readProviderJson(response: Response, maximumBytes = 512 * 1024): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new AccessError(502, 'store_response_unavailable');
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maximumBytes) {
        await reader.cancel();
        throw new AccessError(502, 'store_response_unavailable');
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch {
    throw new AccessError(502, 'store_response_unavailable');
  } finally {
    reader.releaseLock();
  }
}
