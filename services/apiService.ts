
export interface ApiResponsePayload {
  text: string;
  durationMs: number;
  error?: string;
  type?: string; // To carry over specific error types from backend
}

type ApiProvider = 'gemini' | 'openai';

export const generateResponse = async (
  apiProvider: ApiProvider,
  params: any
): Promise<ApiResponsePayload> => {
  const startTime = performance.now();
  try {
    const response = await fetch('/api/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ apiProvider, ...params }),
    });

    const result = await response.json();
    const durationMs = performance.now() - startTime;

    if (!response.ok) {
      const err = new Error(result.error || `Request failed with status ${response.status}`);
      (err as any).cause = result.type;
      throw err;
    }

    return { ...result, durationMs };
  } catch (error) {
    const err = error as Error & { cause?: string };
    console.error(`Error calling /api/generate for ${apiProvider}:`, err);
    const durationMs = performance.now() - startTime;
    return {
      text: err.message,
      durationMs,
      error: err.cause || err.name,
    };
  }
};
