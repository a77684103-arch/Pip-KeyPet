import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '15mb' }));

// Disable caching for simulator/firmware files
app.use((req, res, next) => {
  if (req.url.endsWith('.wasm') || req.url.endsWith('.js') || req.url.endsWith('.html')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});

// Serve docs/ at root
app.use(express.static(path.join(__dirname, 'docs')));

// Serve sim/web at /simulator and /sim
app.use('/simulator', express.static(path.join(__dirname, 'sim', 'web')));
app.use('/sim', express.static(path.join(__dirname, 'sim', 'web')));

// Serve root assets
app.use('/assets', express.static(path.join(__dirname, 'assets')));

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Pip KeyPet server running on http://0.0.0.0:${PORT}`);
});
