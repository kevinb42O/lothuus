export function reservationMailConfig() {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM?.trim();
  if (!apiKey || !from || (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production')) return null;
  return { apiKey, from };
}
