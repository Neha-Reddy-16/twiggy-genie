import { COMMERCE_API_URL } from "./config.js";

export interface ApiErrorResponse {
  success?: boolean;
  code?: string;
  message?: string;
  details?: unknown;
}

export class CommerceApiError extends Error {
  status: number;
  code?: string | undefined;
  details?: unknown;

  constructor(
    message: string,
    status: number,
    code?: string | undefined,
    details?: unknown
  ) {
    super(message);
    this.name = "CommerceApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function apiRequest<T>(
  endpoint: string,
  method: "GET" | "POST" | "PATCH" | "DELETE" = "GET",
  body?: unknown,
  authToken?: string
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (authToken) {
    headers["Authorization"] = `Bearer ${authToken}`;
  }

  const response = await fetch(`${COMMERCE_API_URL}${endpoint}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  const text = await response.text();
  let responseData: unknown = {};
  try {
    responseData = text ? JSON.parse(text) : {};
  } catch {
    responseData = { message: text };
  }

  if (!response.ok) {
    const errBody = responseData as ApiErrorResponse;
    throw new CommerceApiError(
      errBody.message || `Commerce API error: ${response.status}`,
      response.status,
      errBody.code,
      errBody.details
    );
  }

  return responseData as T;
}
