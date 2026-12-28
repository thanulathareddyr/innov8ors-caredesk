export async function parseApiJson<T extends object>(
  res: Response,
  fallbackError = 'Request failed'
): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  const rawText = await res.text();
  const trimmed = rawText.trim();
  const looksLikeJson =
    contentType.toLowerCase().includes('application/json') ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[');

  if (!looksLikeJson) {
    throw new Error(
      res.ok
        ? 'The app server returned HTML instead of JSON. Please refresh or re-publish the shared link.'
        : `${fallbackError} (server returned ${res.status} HTML — please refresh or re-publish the shared link).`
    );
  }

  try {
    return (trimmed ? JSON.parse(trimmed) : {}) as T;
  } catch {
    throw new Error(`${fallbackError} (invalid JSON response).`);
  }
}

export async function safeReadJson<T extends object>(res: Response): Promise<T | null> {
  try {
    return await parseApiJson<T>(res, 'Unexpected server response');
  } catch {
    return null;
  }
}
