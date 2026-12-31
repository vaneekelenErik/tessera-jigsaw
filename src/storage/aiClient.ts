import type { User } from 'firebase/auth';
import type { AiPuzzleMeta, ComplexityTier, WasgijTwistType } from '../types/puzzle';
import type { AiStyleMasterId } from '../data/aiPromptMasters';

export interface AiQuotaStatus {
  isGuest: boolean;
  tier: 'guest' | 'free' | 'pro';
  limit: number;
  used: number;
  remaining: number;
  resetAt: string | null;
  liveAiConfigured: boolean;
}

export interface AiStudioGenerateResponse {
  title: string;
  imageDataUrl: string;
  aiMeta: AiPuzzleMeta;
  quota: AiQuotaStatus;
}

export interface AiWasgijDirectResponse {
  title: string;
  boxTagline: string;
  solutionPrompt: string;
  hintsLeaflet: [string, string, string];
  clueImageDataUrl: string;
  twistType: WasgijTwistType;
  previewMode: boolean;
}

export interface AiWasgijSolutionResponse {
  solutionImageDataUrl: string;
  aiMeta: AiPuzzleMeta;
  quota: AiQuotaStatus;
}

export class AiProxyError extends Error {
  code: string;
  status: number;
  quota?: AiQuotaStatus;

  constructor(message: string, code: string, status: number, quota?: AiQuotaStatus) {
    super(message);
    this.code = code;
    this.status = status;
    this.quota = quota;
  }
}

async function buildAuthHeaders(user: User | null | undefined): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (user) {
    try {
      const token = await user.getIdToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch {
      // Proceed as guest if token unavailable
    }
  }
  return headers;
}

async function parseProxyResponse<T>(resp: Response): Promise<T> {
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new AiProxyError(
      json?.error || `Request failed (${resp.status})`,
      json?.code || 'AI_ERROR',
      resp.status,
      json?.quota
    );
  }
  return json as T;
}

export async function fetchAiQuota(user: User | null | undefined): Promise<AiQuotaStatus> {
  const headers = await buildAuthHeaders(user);
  const resp = await fetch('/api/ai/quota', {
    method: 'GET',
    headers,
    credentials: 'same-origin',
  });
  return parseProxyResponse<AiQuotaStatus>(resp);
}

export async function generateAiStudioPuzzle(
  user: User | null | undefined,
  params: {
    subject: string;
    styleMasterId: AiStyleMasterId;
    complexityTier: ComplexityTier;
    pieceCount: number;
  }
): Promise<AiStudioGenerateResponse> {
  const headers = await buildAuthHeaders(user);
  const resp = await fetch('/api/ai/studio', {
    method: 'POST',
    headers,
    credentials: 'same-origin',
    body: JSON.stringify(params),
  });
  return parseProxyResponse<AiStudioGenerateResponse>(resp);
}

export async function requestWasgijDirect(
  user: User | null | undefined,
  params: {
    inputMode: 'text' | 'photo' | 'sketch';
    twistType: WasgijTwistType;
    promptText: string;
    referenceImageDataUrl?: string;
    locale: 'en' | 'nl';
  }
): Promise<AiWasgijDirectResponse> {
  const headers = await buildAuthHeaders(user);
  const resp = await fetch('/api/ai/wasgij/direct', {
    method: 'POST',
    headers,
    credentials: 'same-origin',
    body: JSON.stringify(params),
  });
  return parseProxyResponse<AiWasgijDirectResponse>(resp);
}

export async function requestWasgijSolution(
  user: User | null | undefined,
  params: {
    twistType: WasgijTwistType;
    solutionPrompt: string;
    clueImageDataUrl: string;
    pieceCount: number;
  }
): Promise<AiWasgijSolutionResponse> {
  const headers = await buildAuthHeaders(user);
  const resp = await fetch('/api/ai/wasgij/solution', {
    method: 'POST',
    headers,
    credentials: 'same-origin',
    body: JSON.stringify(params),
  });
  return parseProxyResponse<AiWasgijSolutionResponse>(resp);
}

export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const resp = await fetch(dataUrl);
  return resp.blob();
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image data.'));
    reader.readAsDataURL(blob);
  });
}
