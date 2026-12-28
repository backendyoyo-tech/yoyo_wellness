const publicErrors = {
  INVALID_REQUEST: { status: 400, message: 'Invalid request.' },
  UNAUTHENTICATED: {
    status: 401,
    message: 'Authentication is required or credentials are invalid.',
  },
  FORBIDDEN: { status: 403, message: 'This action is forbidden.' },
  NOT_FOUND: { status: 404, message: 'Route not found.' },
  CONFLICT: {
    status: 409,
    message: 'The operation conflicts with the current state.',
  },
  PAYLOAD_TOO_LARGE: { status: 413, message: 'Request body too large.' },
  UNSUPPORTED_MEDIA_TYPE: {
    status: 415,
    message: 'Unsupported request encoding.',
  },
  RATE_LIMITED: { status: 429, message: 'Too many requests. Try again later.' },
  INTERNAL_ERROR: { status: 500, message: 'An unexpected error occurred.' },
  NOT_READY: { status: 503, message: 'Service is not ready.' },
} as const;

export class HttpError extends Error {
  readonly status: number;

  constructor(readonly code: keyof typeof publicErrors) {
    const { status, message } = publicErrors[code];
    super(message);
    this.status = status;
  }
}
