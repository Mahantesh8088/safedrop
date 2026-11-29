import {
  GoogleGenAI,
  type Content,
  type FunctionDeclaration,
  type GenerateContentResponse,
} from '@google/genai';

export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
export const FALLBACK_GEMINI_MODELS = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;
export const DEFAULT_GEMINI_TIMEOUT_MS = 45000;

const RETIRED_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
  'gemini-2.5-flash',
]);

let resolvedWorkingModel: string | null = null;

export type GeminiErrorCode =
  | 'GEMINI_KEY_MISSING'
  | 'GEMINI_KEY_INVALID'
  | 'GEMINI_RATE_LIMITED'
  | 'GEMINI_TIMEOUT'
  | 'GEMINI_EMPTY_RESPONSE'
  | 'GEMINI_MODEL_NOT_FOUND'
  | 'GEMINI_UPSTREAM_ERROR';

export class GeminiServiceError extends Error {
  readonly code: GeminiErrorCode;
  readonly httpStatus: number;
  readonly retryable: boolean;

  constructor(
    code: GeminiErrorCode,
    message: string,
    httpStatus: number,
    retryable: boolean = false
  ) {
    super(message);
    this.name = 'GeminiServiceError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryable = retryable;
  }
}

export interface GeminiGenerateArgs {
  contents: Content[];
  systemInstruction: string;
  functionDeclarations: FunctionDeclaration[];
  timeoutMs?: number;
}

export interface GeminiClientAdapter {
  generateWithTools(args: GeminiGenerateArgs): Promise<GenerateContentResponse>;
}

function getConfiguredApiKey(): string | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') return null;
  return key;
}

export function isGeminiConfigured(): boolean {
  return getConfiguredApiKey() !== null;
}

function getValidEnvModel(): string | null {
  const envModel = process.env.GEMINI_MODEL?.trim();
  if (!envModel || RETIRED_MODELS.has(envModel.toLowerCase())) {
    return null;
  }
  return envModel;
}

export function getActiveGeminiModel(): string {
  return resolvedWorkingModel || getValidEnvModel() || DEFAULT_GEMINI_MODEL;
}

function getCandidateModels(): string[] {
  const envModel = getValidEnvModel();
  const ordered = [
    ...(resolvedWorkingModel ? [resolvedWorkingModel] : []),
    ...(envModel ? [envModel] : []),
    ...FALLBACK_GEMINI_MODELS,
  ];
  return Array.from(new Set(ordered));
}

function classifyGeminiError(err: unknown): GeminiServiceError {
  if (err instanceof GeminiServiceError) return err;

  const rawMsg = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  const lower = rawMsg.toLowerCase();
  const status = Number(
    (err as { status?: number; statusCode?: number })?.status ??
      (err as { statusCode?: number })?.statusCode ??
      0
  );

  if (lower.includes('timeout') || lower.includes('aborted')) {
    return new GeminiServiceError(
      'GEMINI_TIMEOUT',
      'SafeDrop AI took too long to respond. Please retry your message in a moment.',
      504,
      true
    );
  }

  if (
    status === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('quota')
  ) {
    return new GeminiServiceError(
      'GEMINI_RATE_LIMITED',
      'SafeDrop AI has temporarily hit its Gemini API rate or quota limit. Please wait a few seconds and retry, or check your billing quota in Settings > Secrets.',
      429,
      true
    );
  }

  if (
    status === 401 ||
    status === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    lower.includes('unauthorized')
  ) {
    return new GeminiServiceError(
      'GEMINI_KEY_INVALID',
      'The configured GEMINI_API_KEY was rejected by the Gemini API. Please verify your API key in Settings > Secrets (or your local .env file).',
      502,
      false
    );
  }

  if (status === 404 || lower.includes('not_found')) {
    return new GeminiServiceError(
      'GEMINI_MODEL_NOT_FOUND',
      'The configured Gemini model is unavailable for this API key. Please check GEMINI_MODEL or your Gemini API settings.',
      502,
      false
    );
  }

  return new GeminiServiceError(
    'GEMINI_UPSTREAM_ERROR',
    'SafeDrop AI encountered a temporary error communicating with the AI service. Please try again.',
    502,
    true
  );
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(
            new GeminiServiceError(
              'GEMINI_TIMEOUT',
              'SafeDrop AI timed out waiting for a response. Please retry.',
              504,
              true
            )
          );
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createGeminiClientAdapter(): GeminiClientAdapter {
  return {
    async generateWithTools(args: GeminiGenerateArgs): Promise<GenerateContentResponse> {
      const apiKey = getConfiguredApiKey();
      if (!apiKey) {
        throw new GeminiServiceError(
          'GEMINI_KEY_MISSING',
          'SafeDrop AI is not configured yet: the server environment variable GEMINI_API_KEY is missing. Set GEMINI_API_KEY in your server environment (or AI Studio Settings > Secrets) and restart the server.',
          503,
          false
        );
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const candidateModels = getCandidateModels();
      const timeoutMs = args.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;
      let lastError: GeminiServiceError | null = null;

      for (const model of candidateModels) {
        const maxAttempts = 2;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          try {
            const response = await withTimeout(
              ai.models.generateContent({
                model,
                contents: args.contents,
                config: {
                  systemInstruction: args.systemInstruction,
                  tools:
                    args.functionDeclarations.length > 0
                      ? [{ functionDeclarations: args.functionDeclarations }]
                      : undefined,
                },
              }),
              timeoutMs
            );
            resolvedWorkingModel = model;
            return response;
          } catch (err) {
            const classified = classifyGeminiError(err);
            lastError = classified;

            // If this model returned 404 NOT_FOUND, try the next active model in the fallback chain
            if (classified.code === 'GEMINI_MODEL_NOT_FOUND') {
              if (resolvedWorkingModel === model) {
                resolvedWorkingModel = null;
              }
              break;
            }

            // Retry once on transient upstream 5xx errors
            if (
              attempt < maxAttempts &&
              classified.code === 'GEMINI_UPSTREAM_ERROR' &&
              classified.retryable
            ) {
              await sleep(450 * attempt);
              continue;
            }
            throw classified;
          }
        }
      }

      throw lastError ?? new GeminiServiceError('GEMINI_UPSTREAM_ERROR', 'Gemini request failed.', 502, true);
    },
  };
}
