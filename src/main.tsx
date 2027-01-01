import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

async function bootstrap(): Promise<void> {
  try {
    const sample = 'Thiết kế tiếng Việt: nhanh, rõ, ấm áp';
    await Promise.all([400, 500, 600, 700, 800].map((weight) => document.fonts.load(`normal ${weight} 400px "Inter"`, sample)));
    await document.fonts.ready;
    const { cache } = await import('fabric');
    cache.clearFontCache();
  } finally {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  }
}

void bootstrap()
