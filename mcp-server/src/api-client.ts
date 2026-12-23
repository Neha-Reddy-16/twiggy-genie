
import { COMMERCE_API_URL } from "./config.js";

export async function apiRequest<T>(
  endpoint: string,
  method: "GET" | "POST" | "PATCH" | "DELETE" = "GET",
  body?: unknown
): Promise<T> {
  const response = await fetch(
    `${COMMERCE_API_URL}${endpoint}`,
    {
      method,
      headers: {
        "Content-Type": "application/json",
      },
      ...(body !== undefined
        ? { body: JSON.stringify(body) }
        : {}),
    }
  );

  const responseData = await response.json();

  if (!response.ok) {
    throw new Error(
      responseData.message || `Commerce API error: ${response.status}`
    );
  }

  return responseData as T;
}

