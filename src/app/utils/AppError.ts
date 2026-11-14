export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    // For clients that show their own wording, such as the Bangla site
    public readonly code?: string,
    public readonly details?: Record<string, string | number>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}
