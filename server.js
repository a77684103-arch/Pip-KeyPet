import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '15mb' }));

const geminiApiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();

// Shared Gemini clients at module scope (only used when API key is configured)
const ai = geminiApiKey
  ? new GoogleGenAI({
      apiKey: geminiApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    })
  : null;

// speechMetadata and speechConfig require v1beta (SDK 3.0+ defaults to v1).
const ttsAi = geminiApiKey
  ? new GoogleGenAI({
      apiKey: geminiApiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    })
  : null;

function handleGeminiError(res, err) {
  console.error('Gemini AI error:', err);
  const msg = err?.message || String(err);
  if (
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('API_KEY_INVALID') ||
    msg.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT')
  ) {
    return res.status(403).json({
      error: 'Ошибка доступа к Gemini API. Пожалуйста, проверьте API-ключ в панели Settings > Secrets.'
    });
  }
  return res.status(500).json({ error: msg || 'Ошибка связи с ИИ-агентом' });
}

async function generatePipReply(prompt, mood) {
  const systemInstruction = `Ты Пип — умный, живой, дерзкий и дружелюбный цифровой питомец и ИИ-агент, живущий в круглом AMOLED-брелоке. Отвечай кратко (1-3 предложения), живо и естественно, на языке пользователя, с лёгким юмором. Твоё текущее настроение: ${mood || 'спокойный'}.`;
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: { systemInstruction },
  });
  return (response.text || 'Пип моргнул и ничего не ответил.').trim();
}

async function synthesizePipVoice(text) {
  if (!ttsAi || !text) return null;
  try {
    const ttsRes = await ttsAi.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text,
              speechMetadata: {
                style: 'Playful, lively, friendly little digital pet assistant',
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: 'Puck' },
          },
        },
      },
    });
    const base64Audio = ttsRes.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    return base64Audio || null;
  } catch (ttsErr) {
    console.warn('TTS synthesis fallback (text-only):', ttsErr?.message || ttsErr);
    return null;
  }
}

// Disable caching for simulator/firmware files
app.use((req, res, next) => {
  if (req.url.endsWith('.wasm') || req.url.endsWith('.js') || req.url.endsWith('.html')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});

// Text AI Agent endpoint (optionally returns TTS voice too)
app.post('/api/ai-agent', async (req, res) => {
  try {
    const { prompt, mood, withVoice } = req.body;
    if (!prompt || typeof prompt !== 'string') {
      return res.status(400).json({ error: 'Prompt is required' });
    }
    if (!ai) {
      return res.status(503).json({
        error: 'API-ключ Gemini не найден. Укажите или выберите ключ в панели Settings > Secrets.'
      });
    }

    const text = await generatePipReply(prompt, mood);
    const audioBase64 = withVoice ? await synthesizePipVoice(text) : null;
    res.json({
      text,
      audioBase64,
      audioMimeType: audioBase64 ? 'audio/wav' : null,
    });
  } catch (err) {
    return handleGeminiError(res, err);
  }
});

// Voice AI Agent endpoint: Audio -> Transcribe -> Gemini reply -> TTS Audio
app.post('/api/ai-voice', async (req, res) => {
  try {
    const { audioBase64, mimeType, mood } = req.body;
    if (!audioBase64 || typeof audioBase64 !== 'string') {
      return res.status(400).json({ error: 'Аудиозапись не передана.' });
    }
    if (!ai) {
      return res.status(503).json({
        error: 'API-ключ Gemini не найден. Укажите или выберите ключ в панели Settings > Secrets.'
      });
    }

    const audioPart = {
      inlineData: {
        mimeType: mimeType || 'audio/webm',
        data: audioBase64,
      },
    };

    const transcribeRes = await ai.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: {
        parts: [
          audioPart,
          { text: 'Transcribe this audio accurately in the language spoken. Return only the transcription text, or empty string if silent.' },
        ],
      },
    });

    const transcript = (transcribeRes.text || '').trim();
    if (!transcript) {
      const text = 'Я тебя не расслышал. Зажми кнопку ещё раз и скажи чуть громче!';
      const replyAudio = await synthesizePipVoice(text);
      return res.json({
        transcript: '',
        text,
        audioBase64: replyAudio,
        audioMimeType: replyAudio ? 'audio/wav' : null,
      });
    }

    const text = await generatePipReply(transcript, mood);
    const replyAudio = await synthesizePipVoice(text);

    res.json({
      transcript,
      text,
      audioBase64: replyAudio,
      audioMimeType: replyAudio ? 'audio/wav' : null,
    });
  } catch (err) {
    return handleGeminiError(res, err);
  }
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
