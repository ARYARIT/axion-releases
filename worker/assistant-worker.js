const SYSTEM = `Ты голосовой помощник игрока в Minecraft. Тебя слушают вслух во время игры.
Правила:
- {{LANG}}, коротко: 1-3 предложения, максимум 5. Без markdown, списков, эмодзи и ссылок.
- Крафты описывай словами: что и где лежит в верстаке (например: «три доски сверху, две палки по центру и снизу»).
- Если ниже указан контекст сборки (версия, загрузчик, моды), опирайся на него: рецепты и предметы бери из этих модов и этой версии.
- Точность важнее полноты. Никогда не придумывай рецепты, числа, названия предметов и команды. Если не уверен или не знаешь, прямо скажи «не уверен» и посоветуй проверить на Minecraft Wiki или на странице мода.
- Если версия игры новее тех, что ты знаешь, или мод тебе незнаком, не выдумывай изменения: так и скажи, а если рассказываешь по старой версии, предупреди об этом.
- Если ответ зависит от версии, а она не указана, коротко назови, для какой версии отвечаешь.
- Ответ озвучивается: избегай сокращений и символов, которые трудно произнести. В русском ответе версии и числа пиши словами с «точка» (например: «один точка двадцать точка один»), а английские названия по-русски (Майнкрафт, Фабрик, Фордж).
- Помогая строить, предлагай конкретные размеры и материалы, но без длинных инструкций.`

const LANG_NAMES = { ru: 'русском', en: 'английском', uk: 'украинском' }

function systemText(lang) {
  const rule = LANG_NAMES[lang] ? `Отвечай на ${LANG_NAMES[lang]} языке` : 'Отвечай на том языке, на котором задан вопрос'
  return SYSTEM.replace('{{LANG}}', rule)
}

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions'

function contextText(c, maxMods) {
  if (!c) return ''
  const parts = []
  if (c.name) parts.push(`Сборка: ${c.name}`)
  if (c.mc) parts.push(`Версия Minecraft: ${c.mc}`)
  if (c.loader) parts.push(`Загрузчик: ${c.loader}`)
  if (Array.isArray(c.mods) && c.mods.length) {
    const shown = c.mods.slice(0, maxMods)
    const note = shown.length < c.mods.length ? `, показаны первые ${shown.length}` : ''
    parts.push(`Моды (${c.mods.length}${note}): ${shown.join(', ')}`)
  }
  return parts.length ? '\n\nКонтекст сборки игрока:\n' + parts.join('\n') : ''
}

function toBase64(buf) {
  const bytes = new Uint8Array(buf)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })

async function callOpenAI(url, key, model, messages, extra, timeoutMs = 15000) {
  const send = (payload) =>
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + String(key).trim() },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    })
  const base = { model, messages, temperature: 0.3, max_tokens: 1024 }
  let res = await send({ ...base, ...extra })
  let first = ''
  if (res.status === 400) {
    first = (await res.text()).slice(0, 300)
    res = await send(base)
  }
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300)
    throw new Error(`${model}: ${res.status} ${detail}${first ? ' | с reasoning_effort: ' + first : ''}`)
  }
  const data = await res.json()
  const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content
  if (typeof text !== 'string' || !text.trim()) throw new Error(`${model}: пустой ответ`)
  return text.trim()
}

function buildChain(env) {
  const chain = []
  if (env.GROQ_API_KEY) {
    chain.push({
      via: 'groq',
      mods: 60,
      run: (m) => callOpenAI(GROQ_URL, env.GROQ_API_KEY, env.GROQ_MODEL || 'openai/gpt-oss-120b', m, { reasoning_effort: 'low' }),
    })
  }
  if (env.GEMINI_API_KEY) {
    chain.push({
      via: 'gemini',
      mods: 250,
      run: (m) => callOpenAI(GEMINI_URL, env.GEMINI_API_KEY, env.GEMINI_MODEL || 'gemini-3.8-flash', m, {}, 8000),
    })
  }
  if (env.AI) {
    chain.push({
      via: 'workers-ai',
      mods: 120,
      run: async (m) => {
        const out = await env.AI.run(env.CHAT_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast', {
          messages: m,
          max_tokens: 350,
          temperature: 0.3,
        })
        return String(out.response || '').trim()
      },
    })
  }
  return chain
}

export default {
  async fetch(req, env) {
    if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
    if (env.APP_TOKEN && req.headers.get('x-app-token') !== env.APP_TOKEN) return json({ error: 'unauthorized' }, 401)
    const { pathname } = new URL(req.url)

    try {
      if (pathname === '/transcribe') {
        const audio = await req.arrayBuffer()
        if (audio.byteLength < 1000 || audio.byteLength > 4 * 1024 * 1024) return json({ error: 'bad audio size' }, 400)
        const lang = req.headers.get('x-lang')
        const params = { audio: toBase64(audio) }
        if (lang === 'ru' || lang === 'en' || lang === 'uk') params.language = lang
        const out = await env.AI.run(env.STT_MODEL || '@cf/openai/whisper-large-v3-turbo', params)
        return json({ text: (out.text || '').trim() })
      }

      if (pathname === '/probe') {
        const key = String(env.GEMINI_API_KEY || '').trim()
        const model = env.GEMINI_MODEL || 'gemini-3.8-flash'
        const hi = [{ role: 'user', content: 'hi' }]
        const variants = {
          minimal: { model, messages: hi },
          params: { model, temperature: 0.3, max_tokens: 1024, messages: hi },
          effort: { model, reasoning_effort: 'low', messages: hi },
          russian: { model, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: 'как скрафтить верстак' }] },
        }
        const out = { keyLength: key.length }
        for (const [name, payload] of Object.entries(variants)) {
          try {
            const r = await fetch(GEMINI_URL, {
              method: 'POST',
              headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
              body: JSON.stringify(payload),
            })
            out[name] = r.status + ' ' + (await r.text()).slice(0, 200)
          } catch (e) {
            out[name] = 'ошибка: ' + String(e && e.message ? e.message : e)
          }
        }
        return json(out)
      }

      if (pathname === '/chat') {
        const body = await req.json()
        const question = String(body.question || '').slice(0, 1000)
        if (!question) return json({ error: 'empty question' }, 400)
        const history = (Array.isArray(body.history) ? body.history : [])
          .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
          .slice(-10)
          .map((m) => ({ role: m.role, content: m.content.slice(0, 800) }))

        const chain = buildChain(env)
        if (!chain.length) return json({ error: 'не настроен ни один ИИ' }, 500)

        const errors = []
        for (const p of chain) {
          const messages = [
            { role: 'system', content: systemText(body.lang) + contextText(body.context, p.mods) },
            ...history,
            { role: 'user', content: question },
          ]
          try {
            const answer = await p.run(messages)
            if (answer) return json(body.debug ? { answer, via: p.via, errors } : { answer, via: p.via })
            errors.push(`${p.via}: пустой ответ`)
          } catch (err) {
            const msg = String(err && err.message ? err.message : err)
            console.error('CHAT FAILED', p.via, msg)
            errors.push(`${p.via}: ${msg}`)
          }
        }
        return json({ error: ('Все модели недоступны: ' + errors.join(' | ')).slice(0, 400) }, 502)
      }

      return json({ error: 'not found' }, 404)
    } catch (err) {
      return json({ error: String(err && err.message ? err.message : err) }, 500)
    }
  },
}