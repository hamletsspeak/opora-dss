import type { VercelRequest, VercelResponse } from '@vercel/node';

// A standalone deployment of these former demo functions must not bypass Express.
// The supported Vercel entry point is the backend container in /vercel.json.
export default function retired(_req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(410).json({ error: 'Демонстрационный API отключён.', code: 'retired' });
}
