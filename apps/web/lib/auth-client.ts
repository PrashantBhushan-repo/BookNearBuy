/**
 * Browser-side calls to the account routes. They go to this website's own address
 * (/api/v1/auth/..., forwarded to the API), so the session cookie stays on this site and the
 * browser sends an Origin header the API checks.
 */
export interface AuthResult {
  ok: boolean;
  status: number;
  /** A sentence to show the parent when something went wrong. */
  message: string;
  code?: string;
  /** Field name to message, for errors on specific fields. */
  fieldErrors: Record<string, string>;
  /** The answer's body, for callers that need more than ok or not (check it with Zod). */
  data?: unknown;
}

const FIELD_NAMES: Record<string, string> = {
  email: 'Email',
  password: 'Password',
  displayName: 'Name',
  confirmAdult: '',
  acceptTerms: '',
  consent: '',
  nickname: 'Name',
  birthYear: 'Year of birth',
  'child.nickname': 'Name',
  'child.birthYear': 'Year of birth',
  'child.languages': 'Languages:',
  languages: 'Languages:',
};

export function postAuth(path: string, body: object = {}): Promise<AuthResult> {
  return callApi('POST', `auth/${path}`, body);
}

/** Any signed-in call from the browser: children, account, the shop portal. */
export function callApi(
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: object,
): Promise<AuthResult> {
  return send(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
}

/** Sends a file as the raw request body (stock files, N3), with its own content type. */
export function uploadFile(path: string, file: Blob, contentType: string): Promise<AuthResult> {
  return send(path, { method: 'POST', headers: { 'content-type': contentType }, body: file });
}

async function send(path: string, init: RequestInit): Promise<AuthResult> {
  let response: Response;
  try {
    response = await fetch(`/api/v1/${path}`, init);
  } catch {
    return {
      ok: false,
      status: 0,
      message: 'We could not reach BookNearBuy. Check your connection and try again.',
      fieldErrors: {},
    };
  }
  const data = (await response.json().catch(() => ({}))) as {
    message?: string | string[];
    code?: string;
    problems?: { field: string; message: string }[];
  };
  const fieldErrors: Record<string, string> = {};
  for (const problem of data.problems ?? []) {
    const name = FIELD_NAMES[problem.field];
    fieldErrors[problem.field] = name ? `${name} ${problem.message}.` : `${problem.message}.`;
  }
  const message = Array.isArray(data.message) ? data.message.join(' ') : (data.message ?? '');
  return {
    ok: response.ok,
    status: response.status,
    message:
      response.status >= 500
        ? 'Something went wrong on our side. Please try again in a minute.'
        : response.status === 400 && Object.keys(fieldErrors).length > 0
          ? 'Please check the fields marked below.'
          : message,
    code: data.code,
    fieldErrors,
    data,
  };
}
