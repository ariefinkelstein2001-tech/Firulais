/* ════════════════════════════════════════════════════════════
   Servidor Firulais (Railway)
   - Sirve la página estática (index.html, imágenes, etc.)
   - Expone /api/cachupin: trae el producto "Cachupin" desde Shopify
     usando la Admin API (token secreto, solo del lado del servidor).
   Variables de entorno (se configuran en Railway):
     SHOPIFY_STORE_DOMAIN  → kairos-brewing.myshopify.com
     SHOPIFY_ADMIN_TOKEN   → token de Admin API (shpat_...)
   ════════════════════════════════════════════════════════════ */
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
/* verify: guarda el body crudo (rawBody) para poder validar la firma HMAC
   de los webhooks de Shopify más abajo, sin tener que mover esta ruta. */
app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));

const STORE = process.env.SHOPIFY_STORE_DOMAIN;   // kairos-brewing.myshopify.com
const TOKEN = process.env.SHOPIFY_ADMIN_TOKEN;    // shpat_...
const API_VERSION = '2024-07';
/* Producto exacto que muestra la web: "Firulais Cachupin - Lata 473cc" (4/8/12 pack).
   En la tienda hay más de un producto "Cachupin" (ej: mayorista ZORBO), así que
   apuntamos al ID correcto. Se puede sobrescribir con SHOPIFY_PRODUCT_ID en Railway. */
const PRODUCT_ID = process.env.SHOPIFY_PRODUCT_ID || '10230364274983';
/* Pack de Regalo: "Pack de Regalo Firulais" en Shopify (4 latas + vaso + empaque, $12.470).
   Se puede sobrescribir con SHOPIFY_GIFT_PRODUCT_ID en Railway. */
const GIFT_PRODUCT_ID = process.env.SHOPIFY_GIFT_PRODUCT_ID || '10620028944679';

/* ── Almacenamiento del ranking (archivo JSON) ──
   Para que el ranking PERSISTA entre deploys, montá un Volume en Railway
   y seteá DATA_DIR a su ruta (ej: /data). Sin eso, se reinicia en cada deploy. */
const DATA_DIR = process.env.DATA_DIR || __dirname;
const SCORES_FILE = path.join(DATA_DIR, 'scores.json');

function leerScores() {
  try { return JSON.parse(fs.readFileSync(SCORES_FILE, 'utf8')); }
  catch (_) { return []; }
}
function guardarScores(arr) {
  try { fs.writeFileSync(SCORES_FILE, JSON.stringify(arr)); return true; }
  catch (e) { console.error('No se pudo guardar scores:', e.message); return false; }
}

/* Siembra 200 jugadores ficticios (poquísimos puntos), conservando a los reales.
   Solo agrega los que falten; no duplica ni borra. */
function seedScores() {
  const existing = leerScores();
  const seedCount = existing.filter(s => s && s.seed).length;
  if (seedCount >= 200) return; // ya están sembrados
  const existingEmails = new Set(existing.map(s => s.email));
  const nombres = [
    'Benjamín','Martín','Vicente','Agustín','Matías','Tomás','Cristóbal','Joaquín','Sebastián','Maximiliano',
    'Diego','Felipe','Ignacio','Lucas','Gabriel','Nicolás','Alonso','Bruno','Emilio','Gaspar',
    'Pablo','Andrés','Javier','Camilo','Franco','Dante','Renato','Damián','Simón','Bastián',
    'Nacho','Pancho','Maxi','Beni','Joaco','Tomi','Mati','Seba','Cris','Guille',
    'Sofía','Isidora','Florencia','Emilia','Antonella','Catalina','Josefa','Maite','Trinidad','Amanda',
    'Fernanda','Valentina','Javiera','Antonia','Constanza','Martina','Agustina','Magdalena','Rafaela','Pía',
    'Colomba','Anaís','Daniela','Paula','Carolina','Francisca','Bárbara','Macarena','Rocío','Belén',
    'Montserrat','Ignacia','Manuela','Elena','Laura','Paz','Coté','Cata','Feña','Vale',
    'Javi','Dani','Flo','Isi','Mane','Nico','Pipe','Cami','Fran','Tato'
  ];
  const inis = 'ABCDEFGHIJLMNOPRSTUVZ'.split('');
  const nuevos = [];
  for (let i = 0; i < 200; i++) {
    const email = `seed${i}@firulais.seed`;
    if (existingEmails.has(email)) continue; // no duplicar
    const fn = nombres[i % nombres.length];
    const ini = inis[Math.floor(i / nombres.length) % inis.length];
    // Cola natural: la mayoría con poquísimos puntos (1-8), unos pocos destacan (hasta ~17)
    const base = 1 + ((i * 7 + 3) % 8);
    const boost = (i % 11 === 0) ? 4 + ((i * 5) % 6) : ((i % 5 === 0) ? 2 : 0);
    nuevos.push({ email, nombre: `${fn} ${ini}.`, score: base + boost, seed: true });
  }
  if (nuevos.length) {
    guardarScores(existing.concat(nuevos));
    console.log('Sembrados', nuevos.length, 'jugadores ficticios (conservando reales)');
  }
}
seedScores();

/* ── Helper: suscribe/actualiza un perfil en Klaviyo (best-effort) ── */
async function klaviyoSubscribe({ first, last, email, phone, score }) {
  const PRIV = process.env.KLAVIYO_PRIVATE_KEY;
  const LIST = process.env.KLAVIYO_LIST_ID || 'S2grGC';
  if (!PRIV) return { ok: false, status: 0, detail: 'Falta KLAVIYO_PRIVATE_KEY' };

  const headers = {
    'Authorization': `Klaviyo-API-Key ${PRIV}`,
    'revision': '2024-10-15',
    'Content-Type': 'application/json',
    'Accept': 'application/json'
  };

  // 2) Best-effort: enriquece el perfil con nombre/teléfono/puntaje (NO rompe la suscripción)
  const properties = {};
  if (phone) properties.telefono = phone;
  if (score != null) properties.mejor_puntaje_juego = score;
  const enrichAttrs = { email: email };
  if (first) enrichAttrs.first_name = first;
  if (last) enrichAttrs.last_name = last;
  if (Object.keys(properties).length) enrichAttrs.properties = properties;
  if (first || last || Object.keys(properties).length) {
    fetch('https://a.klaviyo.com/api/profiles/', {
      method: 'POST', headers,
      body: JSON.stringify({ data: { type: 'profile', attributes: enrichAttrs } })
    }).then(async pr => {
      if (!pr.ok && pr.status !== 409) console.error('Klaviyo enrich:', pr.status, await pr.text());
    }).catch(() => {});
  }

  // 1) Suscripción (solo email + consentimiento) → mete el contacto en la lista
  try {
    const r = await fetch('https://a.klaviyo.com/api/profile-subscription-bulk-create-jobs/', {
      method: 'POST', headers,
      body: JSON.stringify({
        data: {
          type: 'profile-subscription-bulk-create-job',
          attributes: {
            custom_source: 'Firulais Web',
            profiles: { data: [{ type: 'profile', attributes: {
              email: email,
              subscriptions: { email: { marketing: { consent: 'SUBSCRIBED' } } }
            } }] }
          },
          relationships: { list: { data: { type: 'list', id: LIST } } }
        }
      })
    });
    if (r.status === 202 || r.ok) return { ok: true, status: r.status };
    const body = await r.text();
    console.error('Klaviyo rechazo:', r.status, body);
    let detail = body;
    try { const j = JSON.parse(body); detail = (j.errors && j.errors[0] && (j.errors[0].detail || j.errors[0].title)) || body; } catch (_) {}
    return { ok: false, status: r.status, detail };
  } catch (e) {
    return { ok: false, status: 0, detail: e.message };
  }
}

function shopifyFetch(endpoint) {
  return fetch(`https://${STORE}/admin/api/${API_VERSION}/${endpoint}`, {
    headers: {
      'X-Shopify-Access-Token': TOKEN,
      'Content-Type': 'application/json'
    }
  });
}

/* Trae todas las páginas de un endpoint de Shopify (sigue el header Link: rel="next"). */
async function shopifyFetchAll(endpoint, maxPages = 6) {
  let url = `https://${STORE}/admin/api/${API_VERSION}/${endpoint}`;
  let out = [];
  for (let i = 0; url && i < maxPages; i++) {
    const r = await fetch(url, { headers: { 'X-Shopify-Access-Token': TOKEN, 'Content-Type': 'application/json' } });
    if (!r.ok) throw new Error(`Shopify ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const json = await r.json();
    const key = Object.keys(json)[0]; // 'orders' o 'checkouts'
    out = out.concat(json[key] || []);
    const link = r.headers.get('link') || '';
    const next = link.split(',').find(s => s.includes('rel="next"'));
    url = next ? next.slice(next.indexOf('<') + 1, next.indexOf('>')) : null;
  }
  return out;
}

/* Datos del producto Cachupin (variante, precio, dominio para el checkout) */
app.get('/api/cachupin', async (req, res) => {
  if (!STORE || !TOKEN) {
    return res.status(500).json({ error: 'Faltan SHOPIFY_STORE_DOMAIN o SHOPIFY_ADMIN_TOKEN' });
  }
  try {
    const [prodRes, shopRes] = await Promise.all([
      shopifyFetch('products.json?limit=250'),
      shopifyFetch('shop.json')
    ]);
    if (!prodRes.ok) {
      const body = await prodRes.text();
      return res.status(502).json({ error: 'Shopify rechazó la consulta de productos', status: prodRes.status, body });
    }
    const { products = [] } = await prodRes.json();
    // 1) Match exacto por ID (el producto retail correcto).
    // 2) Si no está, elegir el "Cachupin" que NO sea mayorista (preferir vendor Firulais).
    const esCachup = p => /cachup/i.test(p.title || '') || /cachup/i.test(p.handle || '');
    const esMayorista = p => /mayor|wholesale|zorbo/i.test((p.title || '') + ' ' + (p.handle || ''));
    const cachupines = products.filter(esCachup);
    const product =
      products.find(p => String(p.id) === String(PRODUCT_ID)) ||
      cachupines.find(p => /firulais/i.test(p.vendor || '') && !esMayorista(p)) ||
      cachupines.find(p => !esMayorista(p)) ||
      cachupines[0];
    if (!product) {
      return res.status(404).json({ error: 'No se encontró un producto "Cachupin" en la tienda' });
    }
    const variants = (product.variants || []).map(v => ({
      variantId: v.id,
      title: v.title,                 // ej: "6 Pack", "12", "24"
      price: v.price,
      available: v.available !== false
    }));
    if (!variants.length) {
      return res.status(404).json({ error: 'El producto Cachupin no tiene variantes' });
    }
    let currency = 'CLP';
    if (shopRes.ok) {
      const shop = await shopRes.json();
      currency = (shop.shop && shop.shop.currency) || currency;
    }
    /* Pack de Regalo (4 latas + vaso + empaque, $12.470): producto aparte en Shopify.
       1) Si está SHOPIFY_GIFT_PRODUCT_ID, se usa ese producto tal cual.
       2) Si no, se busca un producto con "regalo" (o "vaso" + "pack") en el título,
          nunca una Gift Card, y solo se usa si su precio es $12.470. Así no se cuela
          otro producto con precio distinto. */
    const GIFT_PRICE = 12470;
    const esGiftCard = p => /gift.?card|tarjeta/i.test((p.title || '') + ' ' + (p.handle || '')) || p.product_type === 'Gift Card';
    const precioDe = p => Number(((p.variants || [])[0] || {}).price);
    let giftProduct = GIFT_PRODUCT_ID && products.find(p => String(p.id) === String(GIFT_PRODUCT_ID));
    if (!giftProduct) {
      giftProduct = products.find(p => {
        const t = (p.title || '') + ' ' + (p.handle || '');
        const esRegalo = /regalo/i.test(t) || (/vaso/i.test(t) && /pack/i.test(t));
        return esRegalo && !esGiftCard(p) && !esMayorista(p) && precioDe(p) === GIFT_PRICE;
      });
    }
    const gv = giftProduct && (giftProduct.variants || [])[0];
    const gift = gv ? { variantId: gv.id, title: giftProduct.title, price: gv.price } : null;
    res.json({
      title: product.title,
      currency: currency,
      storeDomain: STORE,
      variants: variants,
      gift: gift
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ════════════════════════════════════════════════════════════
   INSTAGRAM (@firulais_cl) — feed real para la sección del final del home
   Acepta dos tipos de token en INSTAGRAM_ACCESS_TOKEN (Railway):
     IGAA... → "Instagram API with Instagram Login" (dura 60 días; el servidor
               lo renueva solo cada ~7 días y lo guarda en DATA_DIR).
     EAA...  → token de Usuario del sistema del portafolio comercial (no vence).
               Usa graph.facebook.com con el ID de la cuenta de Instagram
               (INSTAGRAM_USER_ID, por defecto el de @firulais_cl).
   Las fotos se sirven a través de /api/instagram/img/:id porque el CDN de
   Instagram bloquea mostrarlas directo desde otro dominio.
   ════════════════════════════════════════════════════════════ */
const IG_USER_ID = process.env.INSTAGRAM_USER_ID || '17841428737111618'; // @firulais_cl
const IG_TOKEN_FILE = path.join(DATA_DIR, 'ig-token.json');
const IG_CACHE_MS = 30 * 60 * 1000;           // refresca el feed cada 30 min
const IG_REFRESH_MS = 7 * 24 * 60 * 60 * 1000; // renueva el token cada 7 días
let igCache = { at: 0, posts: [] };
let igLastError = null;
const igImgCache = new Map();                  // id → { at, buf, type }

function igLeerToken() {
  try {
    const saved = JSON.parse(fs.readFileSync(IG_TOKEN_FILE, 'utf8'));
    if (saved && saved.token) return saved;
  } catch (_) {}
  return process.env.INSTAGRAM_ACCESS_TOKEN ? { token: process.env.INSTAGRAM_ACCESS_TOKEN, at: 0 } : null;
}
async function igToken() {
  const t = igLeerToken();
  if (!t) return null;
  if (!t.token.startsWith('IG')) return t.token; // EAA (usuario del sistema): no se renueva
  if (Date.now() - (t.at || 0) > IG_REFRESH_MS) {
    try {
      const r = await fetch(`https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(t.token)}`);
      const j = await r.json();
      if (j.access_token) {
        const nuevo = { token: j.access_token, at: Date.now() };
        try { fs.writeFileSync(IG_TOKEN_FILE, JSON.stringify(nuevo)); } catch (_) {}
        return nuevo.token;
      }
      console.error('Instagram: no se pudo renovar el token', j.error && j.error.message);
    } catch (e) { console.error('Instagram refresh:', e.message); }
  }
  return t.token;
}
async function igPosts() {
  if (igCache.posts.length && Date.now() - igCache.at < IG_CACHE_MS) return igCache.posts;
  const token = await igToken();
  if (!token) return [];
  const fields = 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp';
  const base = token.startsWith('IG')
    ? 'https://graph.instagram.com/me/media'
    : `https://graph.facebook.com/v21.0/${IG_USER_ID}/media`;
  const r = await fetch(`${base}?fields=${fields}&limit=15&access_token=${encodeURIComponent(token)}`);
  const j = await r.json();
  if (!r.ok || !Array.isArray(j.data)) throw new Error((j.error && j.error.message) || 'Respuesta inválida de Instagram');
  igLastError = null;
  igCache = {
    at: Date.now(),
    posts: j.data
      .map(p => ({
        id: p.id,
        type: p.media_type,                                   // IMAGE | VIDEO | CAROUSEL_ALBUM
        src: p.media_type === 'VIDEO' ? p.thumbnail_url : p.media_url,
        permalink: p.permalink,
        caption: (p.caption || '').slice(0, 140)
      }))
      .filter(p => p.src)
  };
  igImgCache.clear();
  return igCache.posts;
}

app.get('/api/instagram', async (req, res) => {
  try {
    const posts = await igPosts();
    res.set('Cache-Control', 'public, max-age=600');
    res.json({
      ok: true,
      posts: posts.map(p => ({ id: p.id, type: p.type, permalink: p.permalink, caption: p.caption, img: `/api/instagram/img/${p.id}` }))
    });
  } catch (e) {
    console.error('Instagram:', e.message);
    igLastError = e.message;
    res.json({ ok: false, posts: [] }); // la web usa la grilla de respaldo
  }
});

app.get('/api/instagram/img/:id', async (req, res) => {
  try {
    const id = String(req.params.id);
    const hit = igImgCache.get(id);
    if (hit) return res.set({ 'Content-Type': hit.type, 'Cache-Control': 'public, max-age=3600' }).send(hit.buf);
    const post = (await igPosts()).find(p => p.id === id);
    if (!post) return res.status(404).end();
    const r = await fetch(post.src);
    if (!r.ok) return res.status(502).end();
    let buf = Buffer.from(await r.arrayBuffer());
    let type = r.headers.get('content-type') || 'image/jpeg';
    try {
      const sharp = require('sharp');
      buf = await sharp(buf).resize({ width: 640, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
      type = 'image/webp';
    } catch (_) { /* si sharp falla, se manda la original */ }
    igImgCache.set(id, { at: Date.now(), buf, type });
    res.set({ 'Content-Type': type, 'Cache-Control': 'public, max-age=3600' }).send(buf);
  } catch (e) {
    console.error('Instagram img:', e.message);
    res.status(502).end();
  }
});

/* ════════════════════════════════════════════════════════════
   COTIZACIONES DE EVENTOS (/eventos)
   - Guarda cada solicitud en DATA_DIR/eventos.json (montá un Volume en Railway
     con DATA_DIR=/data para que no se borren con cada deploy).
   - La manda a Klaviyo como evento "Cotización Evento Firulais" en el perfil
     del cliente: con un Flow en Klaviyo disparado por ese evento, el equipo
     recibe un correo por cada solicitud.
   - Se pueden ver en /api/admin/eventos (header x-admin-key = ADMIN_STATS_KEY).
   ════════════════════════════════════════════════════════════ */
const EVENTOS_FILE = path.join(DATA_DIR, 'eventos.json');
function leerEventos() {
  try { return JSON.parse(fs.readFileSync(EVENTOS_FILE, 'utf8')); } catch (_) { return []; }
}
const evTxt = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const evNum = (v, max) => Math.min(max, Math.max(0, parseInt(v, 10) || 0));

app.post('/api/eventos', async (req, res) => {
  const b = req.body || {};
  if (b.web) return res.json({ ok: true }); // honeypot: bots
  const ev = {
    id: crypto.randomUUID(),
    creado: new Date().toISOString(),
    nombre: evTxt(b.nombre, 120),
    email: evTxt(b.email, 160).toLowerCase(),
    telefono: evTxt(b.telefono, 20),
    fecha: evTxt(b.fecha, 20),
    comuna: evTxt(b.comuna, 80),
    tipo: evTxt(b.tipo, 40),
    asistentes: evNum(b.asistentes, 100000),
    horas: evNum(b.horas, 48),
    latas_cajas: evNum(b.latas_cajas, 10000),
    preparacion: ['Chelada', 'Michelada'].includes(b.preparacion) ? b.preparacion : '',
    michelar: (Array.isArray(b.michelar) ? b.michelar : []).slice(0, 10).map(x => evTxt(x, 60)).filter(Boolean),
    descripcion: evTxt(b.descripcion, 2000),
    total_referencial: evNum(b.total_referencial, 1e9),
    a_cotizar: !!b.a_cotizar,
    resumen: evTxt(b.resumen, 1500)
  };
  if (ev.nombre.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(ev.email) || !ev.comuna ||
      !ev.asistentes || !ev.horas || !ev.latas_cajas) {
    return res.status(400).json({ ok: false, error: 'Faltan datos del formulario' });
  }

  const lista = leerEventos();
  lista.push(ev);
  let guardado = true;
  try { fs.writeFileSync(EVENTOS_FILE, JSON.stringify(lista.slice(-2000))); }
  catch (e) { guardado = false; console.error('No se pudo guardar evento:', e.message); }
  console.log('Nueva cotización de evento:', ev.id, ev.email, ev.comuna, ev.resumen);

  let enKlaviyo = false;
  const PRIV = process.env.KLAVIYO_PRIVATE_KEY;
  if (PRIV) {
    const [first, ...rest] = ev.nombre.split(/\s+/);
    try {
      const r = await fetch('https://a.klaviyo.com/api/events/', {
        method: 'POST',
        headers: { 'Authorization': `Klaviyo-API-Key ${PRIV}`, 'revision': '2024-10-15', 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ data: { type: 'event', attributes: {
          metric: { data: { type: 'metric', attributes: { name: 'Cotización Evento Firulais' } } },
          profile: { data: { type: 'profile', attributes: Object.assign(
            { email: ev.email, first_name: first, last_name: rest.join(' ') || undefined },
            /^\+569\d{8}$/.test(ev.telefono) ? { phone_number: ev.telefono } : {}
          ) } },
          properties: {
            fecha: ev.fecha, comuna: ev.comuna, tipo: ev.tipo, asistentes: ev.asistentes, horas: ev.horas,
            latas_cajas: ev.latas_cajas, latas: ev.latas_cajas * 12, preparacion: ev.preparacion,
            michelar: ev.michelar.join(', '),
            descripcion: ev.descripcion, resumen: ev.resumen, telefono: ev.telefono, a_cotizar: ev.a_cotizar
          },
          value: ev.total_referencial,
          unique_id: ev.id,
          time: ev.creado
        } } })
      });
      enKlaviyo = r.status === 202 || r.ok;
      if (!enKlaviyo) console.error('Klaviyo evento cotización:', r.status, await r.text());
    } catch (e) { console.error('Klaviyo evento cotización:', e.message); }
  }

  if (!guardado && !enKlaviyo) return res.status(500).json({ ok: false, error: 'No se pudo registrar la solicitud' });
  res.json({ ok: true });
});

app.get('/api/admin/eventos', (req, res) => {
  if (!claveAdminValida(req)) return res.status(401).json({ error: 'No autorizado' });
  res.json(leerEventos().slice().reverse());
});

/* Chequeo rápido de configuración (abrir en el navegador: /api/health) */
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    version: 'klaviyo-diag-1',
    hasShopify: !!(process.env.SHOPIFY_STORE_DOMAIN && process.env.SHOPIFY_ADMIN_TOKEN),
    hasKlaviyoKey: !!process.env.KLAVIYO_PRIVATE_KEY,
    klaviyoKeyPrefix: (process.env.KLAVIYO_PRIVATE_KEY || '').slice(0, 3),
    klaviyoList: process.env.KLAVIYO_LIST_ID || 'S2grGC',
    hasInstagram: !!igLeerToken(),
    instagramPosts: igCache.posts.length,
    instagramError: igLastError
  });
});

/* Suscribe un perfil a la lista de Klaviyo (server-side, evita CORS/ad-blockers) */
app.post('/api/subscribe', async (req, res) => {
  const email = (req.body && req.body.email || '').trim();
  if (!email) return res.status(400).json({ error: 'Falta el email' });
  const r = await klaviyoSubscribe({
    first: (req.body.first || '').trim(),
    last:  (req.body.last  || '').trim(),
    email
  });
  if (r.ok) return res.json({ ok: true });
  return res.status(r.status === 0 ? 500 : 502).json({ error: 'Klaviyo: ' + r.detail, status: r.status });
});

/* DIAGNÓSTICO: prueba la suscripción y muestra la respuesta de Klaviyo.
   Abrir en el navegador: /api/klaviyo-test  (o ?email=tu@correo.cl) */
app.get('/api/klaviyo-test', async (req, res) => {
  const email = (req.query.email || ('test_' + Date.now() + '@firulais-test.cl')).trim();
  const r = await klaviyoSubscribe({ first: 'Test', last: 'Firulais', email });
  res.json({
    enviado_a_email: email,
    lista: process.env.KLAVIYO_LIST_ID || 'S2grGC',
    tiene_key: !!process.env.KLAVIYO_PRIVATE_KEY,
    key_prefijo: (process.env.KLAVIYO_PRIVATE_KEY || '').slice(0, 3),
    resultado: r
  });
});

/* ── Ranking del juego ── */

// Top N del ranking (para la tabla)
app.get('/api/leaderboard', (req, res) => {
  const all = leerScores();
  const scores = all
    .slice()
    .sort((a, b) => b.score - a.score)
    .slice(0, 100)
    .map(s => ({ nombre: s.nombre, score: s.score }));
  res.json({ leaderboard: scores, total: all.length });
});

// Guarda/actualiza el puntaje de un jugador + (best-effort) lo suma a Klaviyo
app.post('/api/score', async (req, res) => {
  const first = (req.body && req.body.first || '').trim();
  const last  = (req.body && req.body.last  || '').trim();
  const email = (req.body && req.body.email || '').trim().toLowerCase();
  const phone = (req.body && req.body.phone || '').trim();
  const score = Math.max(0, parseInt(req.body && req.body.score, 10) || 0);
  if (!email) return res.status(400).json({ error: 'Falta el email' });

  // Nombre visible en la tabla: nombre + inicial del apellido
  const nombre = (first || 'Anónimo') + (last ? ' ' + last.charAt(0).toUpperCase() + '.' : '');

  // Guardar/actualizar (mejor puntaje por email)
  const scores = leerScores();
  const idx = scores.findIndex(s => s.email === email);
  if (idx >= 0) {
    if (score > scores[idx].score) scores[idx].score = score;
    scores[idx].nombre = nombre;
    if (phone) scores[idx].phone = phone;
  } else {
    scores.push({ email, nombre, phone, score });
  }
  guardarScores(scores);

  // Suscribir a Klaviyo en segundo plano (no bloquea ni rompe el ranking)
  const mejor = (idx >= 0 ? scores[idx].score : score);
  klaviyoSubscribe({ first, last, email, phone, score: mejor }).then(r => {
    if (!r.ok) console.error('Klaviyo (score) no suscribió:', r.status, r.detail);
  });

  // Calcular posición en el ranking
  const ordenado = scores.slice().sort((a, b) => b.score - a.score);
  const pos = ordenado.findIndex(s => s.email === email) + 1;
  const top = ordenado.slice(0, 100).map(s => ({ nombre: s.nombre, score: s.score }));

  res.json({ ok: true, pos, total: scores.length, mejor, leaderboard: top });
});

/* ── Tramos de descuento según el puesto ── */
function tierPercent(pos) {
  if (pos <= 5) return 20;
  if (pos <= 10) return 15;
  if (pos <= 20) return 12;
  if (pos <= 100) return 10;
  return 0;   // del 101 en adelante, sin descuento
}
function nextTierInfo(pos) {
  if (pos <= 5) return null;            // ya está en lo más alto
  if (pos <= 10) return { pct: 20, rank: 5 };
  if (pos <= 20) return { pct: 15, rank: 10 };
  return { pct: 12, rank: 20 };
}

/* Estado del jugador: puesto, tramo actual y progreso al siguiente (para la barrita) */
app.get('/api/status', (req, res) => {
  const email = (req.query.email || '').trim().toLowerCase();
  if (!email) return res.json({ registered: false });
  const sorted = leerScores().slice().sort((a, b) => b.score - a.score);
  const idx = sorted.findIndex(s => s.email === email);
  if (idx < 0) return res.json({ registered: false });

  const pos = idx + 1;
  const mejor = sorted[idx].score;
  const percent = tierPercent(pos);
  const nt = nextTierInfo(pos);
  let nextPercent = null, nextThreshold = null, faltan = null;
  if (nt) {
    nextPercent = nt.pct;
    const boundary = sorted[nt.rank - 1];
    nextThreshold = boundary ? boundary.score : mejor;
    faltan = Math.max(0, nextThreshold - mejor + 1);
  }
  res.json({ registered: true, pos, mejor, percent, nextPercent, nextThreshold, faltan, total: sorted.length });
});

/* Crea un código de descuento único en Shopify (% off, 1 uso, vence en 24h) */
async function crearDescuentoShopify(percent, email) {
  if (!STORE || !TOKEN) return { ok: false, status: 0, error: 'Shopify no configurado' };
  const now = new Date();
  const ends = new Date(now.getTime() + 24 * 3600 * 1000);
  const code = 'FIRU' + percent + '-' + Math.random().toString(36).slice(2, 8).toUpperCase();
  try {
    const pr = await fetch(`https://${STORE}/admin/api/${API_VERSION}/price_rules.json`, {
      method: 'POST',
      headers: { 'X-Shopify-Access-Token': TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ price_rule: {
        title: `Firulais juego ${percent}% ${email}`,
        target_type: 'line_item', target_selection: 'all', allocation_method: 'across',
        value_type: 'percentage', value: `-${percent}.0`,
        customer_selection: 'all', usage_limit: 1,
        starts_at: now.toISOString(), ends_at: ends.toISOString()
      }})
    });
    if (!pr.ok) { const b = await pr.text(); return { ok: false, status: pr.status, error: b }; }
    const ruleId = (await pr.json()).price_rule.id;
    const dc = await fetch(`https://${STORE}/admin/api/${API_VERSION}/price_rules/${ruleId}/discount_codes.json`, {
      method: 'POST',
      headers: { 'X-Shopify-Access-Token': TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ discount_code: { code } })
    });
    if (!dc.ok) { const b = await dc.text(); return { ok: false, status: dc.status, error: b }; }
    return { ok: true, code, percent, endsAt: ends.toISOString() };
  } catch (e) {
    return { ok: false, status: 0, error: e.message };
  }
}

/* Canjear: genera el código del tramo según el puesto ACTUAL del jugador */
app.post('/api/redeem', async (req, res) => {
  const email = (req.body && req.body.email || '').trim().toLowerCase();
  if (!email) return res.status(400).json({ error: 'Falta el email' });
  const scores = leerScores();
  const sorted = scores.slice().sort((a, b) => b.score - a.score);
  const idx = sorted.findIndex(s => s.email === email);
  if (idx < 0) return res.status(404).json({ error: 'Todavía no estás en el ranking. Jugá primero.' });

  const pos = idx + 1;
  const percent = tierPercent(pos);
  const rec = scores.find(s => s.email === email);

  // Del puesto 101 en adelante no hay descuento
  if (!percent) {
    return res.status(400).json({ error: 'Vas #' + pos + '. Subí al top 100 jugando pa ganar tu cupón 🐾' });
  }

  // 1 código activo a la vez: si el tramo no cambió, reusar el mismo código
  if (rec && rec.issuedTier === percent && rec.issuedCode) {
    return res.json({ ok: true, code: rec.issuedCode, percent, reused: true });
  }
  const r = await crearDescuentoShopify(percent, email);
  if (!r.ok) {
    console.error('Descuento Shopify falló:', r.status, r.error);
    let detail = r.error || '';
    try { const j = JSON.parse(r.error); detail = j.errors ? JSON.stringify(j.errors) : detail; } catch (_) {}
    return res.status(502).json({ error: 'No se pudo generar el código', status: r.status, detail: String(detail).slice(0, 300) });
  }
  if (rec) { rec.issuedCode = r.code; rec.issuedTier = percent; guardarScores(scores); }
  res.json({ ok: true, code: r.code, percent, endsAt: r.endsAt });
});

/* ── Meta Conversions API: manda el evento "Purchase" server-side ──
   Complementa (no reemplaza) el Meta Pixel del navegador: como el checkout
   pasa por el dominio de Shopify (fuera de esta web), la compra se reporta
   acá vía webhook de Shopify → Meta, así aparece siempre en Meta Ads aunque
   el cliente tenga ad-blocker o bloqueo de cookies de terceros.
   Variables de entorno necesarias:
     META_CAPI_TOKEN       → token de acceso de la Conversions API (Events Manager → Configuración → Conversions API)
     META_PIXEL_ID         → opcional, por defecto usa el mismo ID del pixel de abajo
     SHOPIFY_WEBHOOK_SECRET→ "Signing secret" del webhook (Shopify admin → Notificaciones → Webhooks) */
function sha256(v) {
  return crypto.createHash('sha256').update(String(v).trim().toLowerCase()).digest('hex');
}

async function enviarCompraAMeta(order) {
  const PIXEL_ID = process.env.META_PIXEL_ID || '1544691450768570';
  const CAPI_TOKEN = process.env.META_CAPI_TOKEN;
  if (!CAPI_TOKEN) { console.error('Meta CAPI: falta META_CAPI_TOKEN, no se pudo reportar la compra'); return; }

  const userData = {};
  const email = (order.email || order.contact_email || '').trim();
  if (email) userData.em = [sha256(email)];
  const phone = order.phone || (order.customer && order.customer.phone) || '';
  if (phone) userData.ph = [sha256(phone.replace(/\D/g, ''))];

  const payload = {
    data: [{
      event_name: 'Purchase',
      event_time: Math.floor(new Date(order.created_at || Date.now()).getTime() / 1000),
      event_id: 'order_' + order.id, // evita duplicar si algún día también se dispara desde el navegador
      action_source: 'website',
      event_source_url: `https://${STORE}/`,
      user_data: userData,
      custom_data: {
        currency: order.currency || 'CLP',
        value: parseFloat(order.total_price || 0),
        order_id: String(order.id),
        content_type: 'product',
        contents: (order.line_items || []).map(li => ({ id: String(li.product_id || li.variant_id || ''), quantity: li.quantity || 1 }))
      }
    }]
  };
  try {
    const r = await fetch(`https://graph.facebook.com/v20.0/${PIXEL_ID}/events?access_token=${encodeURIComponent(CAPI_TOKEN)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    if (!r.ok) console.error('Meta CAPI rechazó la compra:', r.status, await r.text());
    else console.log('Meta CAPI: Purchase enviado para la orden', order.id);
  } catch (e) {
    console.error('Meta CAPI error:', e.message);
  }
}

/* Webhook de Shopify (orders/paid): valida la firma y reporta la compra a Meta. */
app.post('/webhooks/shopify/orders-paid', (req, res) => {
  const secret = process.env.SHOPIFY_WEBHOOK_SECRET;
  if (!secret) { console.error('Webhook orders/paid: falta SHOPIFY_WEBHOOK_SECRET'); return res.status(500).end(); }
  const hmacHeader = req.get('X-Shopify-Hmac-Sha256') || '';
  const digest = crypto.createHmac('sha256', secret).update(req.rawBody || Buffer.alloc(0)).digest('base64');
  const a = Buffer.from(digest), b = Buffer.from(hmacHeader);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).send('Firma inválida');
  }
  res.status(200).send('ok'); // responder rápido; Shopify reintenta si tarda
  enviarCompraAMeta(req.body).catch(e => console.error('enviarCompraAMeta:', e.message));
});

/* Registra el webhook orders/paid en Shopify si todavía no existe (best-effort, no bloquea el arranque). */
async function registrarWebhookOrdersPaid() {
  if (!STORE || !TOKEN) return;
  const APP_URL = process.env.APP_URL; // ej: https://firulais-production.up.railway.app
  if (!APP_URL) { console.log('Webhook orders/paid: seteá APP_URL (o registrá el webhook a mano en Shopify) para que las compras lleguen a Meta.'); return; }
  const address = `${APP_URL.replace(/\/$/, '')}/webhooks/shopify/orders-paid`;
  try {
    const existing = await shopifyFetch('webhooks.json?limit=250');
    if (!existing.ok) return;
    const { webhooks = [] } = await existing.json();
    if (webhooks.some(w => w.topic === 'orders/paid' && w.address === address)) return;
    const r = await fetch(`https://${STORE}/admin/api/${API_VERSION}/webhooks.json`, {
      method: 'POST',
      headers: { 'X-Shopify-Access-Token': TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ webhook: { topic: 'orders/paid', address, format: 'json' } })
    });
    if (r.ok) console.log('Webhook orders/paid registrado:', address);
    else console.error('No se pudo registrar el webhook orders/paid:', r.status, await r.text());
  } catch (e) {
    console.error('registrarWebhookOrdersPaid:', e.message);
  }
}
registrarWebhookOrdersPaid();

/* ── Estadísticas de compra (panel admin) ──
   Protegido con una clave simple (header x-admin-key) contra ADMIN_STATS_KEY.
   Trae pedidos y checkouts abandonados directo desde Shopify (sin base de datos propia). */
function claveAdminValida(req) {
  const clave = process.env.ADMIN_STATS_KEY;
  if (!clave) return false;
  const got = Buffer.from(req.get('x-admin-key') || '');
  const exp = Buffer.from(clave);
  return got.length === exp.length && crypto.timingSafeEqual(got, exp);
}

app.get('/api/admin/stats', async (req, res) => {
  if (!claveAdminValida(req)) return res.status(401).json({ error: 'No autorizado' });
  if (!STORE || !TOKEN) return res.status(500).json({ error: 'Shopify no configurado (SHOPIFY_STORE_DOMAIN / SHOPIFY_ADMIN_TOKEN)' });

  const dias = Math.min(90, Math.max(1, parseInt(req.query.days, 10) || 30));
  const desde = new Date(Date.now() - dias * 86400000).toISOString();

  let pedidos = [], errorPedidos = null;
  try {
    pedidos = await shopifyFetchAll(
      `orders.json?status=any&created_at_min=${encodeURIComponent(desde)}&limit=250&fields=id,name,created_at,total_price,currency,email,financial_status,cancelled_at`
    );
  } catch (e) { errorPedidos = e.message; }

  let checkouts = [], errorCheckouts = null;
  try {
    checkouts = await shopifyFetchAll(
      `checkouts.json?created_at_min=${encodeURIComponent(desde)}&limit=250`
    );
  } catch (e) { errorCheckouts = e.message; } // ej: falta el scope read_checkouts en el token

  const pagados = pedidos.filter(o => o.financial_status === 'paid' && !o.cancelled_at);
  const ingresosTotales = pagados.reduce((s, o) => s + parseFloat(o.total_price || 0), 0);
  const totalPedidos = pagados.length;
  const moneda = (pagados[0] && pagados[0].currency) || 'CLP';

  const abandonados = checkouts.filter(c => !c.completed_at);
  const valorPotencialPerdido = abandonados.reduce((s, c) => s + parseFloat(c.total_price || 0), 0);

  const porDia = {};
  for (const o of pagados) {
    const f = o.created_at.slice(0, 10);
    if (!porDia[f]) porDia[f] = { fecha: f, pedidos: 0, ingresos: 0 };
    porDia[f].pedidos++;
    porDia[f].ingresos += parseFloat(o.total_price || 0);
  }
  const serieDiaria = Object.values(porDia).sort((a, b) => a.fecha.localeCompare(b.fecha));

  const pedidosRecientes = pagados
    .slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    .slice(0, 20)
    .map(o => ({ id: o.name, fecha: o.created_at, total: o.total_price, moneda: o.currency, email: o.email || '' }));

  const abandonadosRecientes = abandonados
    .slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    .slice(0, 20)
    .map(c => ({ fecha: c.created_at, total: c.total_price || '0', email: c.email || '' }));

  res.json({
    ok: true,
    dias,
    ventas: {
      totalPedidos, ingresosTotales, moneda,
      ticketPromedio: totalPedidos ? ingresosTotales / totalPedidos : 0,
      error: errorPedidos
    },
    abandonados: {
      total: abandonados.length,
      valorPotencialPerdido,
      tasaAbandono: (abandonados.length + totalPedidos) ? abandonados.length / (abandonados.length + totalPedidos) : null,
      error: errorCheckouts
    },
    serieDiaria, pedidosRecientes, abandonadosRecientes
  });
});

/* ── Meta Pixel: se inyecta en el <head> de las páginas HTML servidas ──
   Se hace del lado del servidor para que aparezca en TODAS las páginas
   (home, políticas y cualquier ruta) sin duplicar el snippet en cada HTML. */
const META_PIXEL = `<!-- Meta Pixel Code -->
<script>
!function(f,b,e,v,n,t,s)
{if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];
s.parentNode.insertBefore(t,s)}(window, document,'script',
'https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '1544691450768570');
fbq('track', 'PageView');
</script>
<noscript><img height="1" width="1" style="display:none"
src="https://www.facebook.com/tr?id=1544691450768570&ev=PageView&noscript=1"
/></noscript>
<!-- End Meta Pixel Code -->
`;
// Versión del script de edad: cambia cuando cambia el archivo, así el
// navegador no usa una copia antigua guardada.
const AGE_GATE_V = (() => {
  try { return crypto.createHash('md5').update(fs.readFileSync(path.join(__dirname, 'age-gate.js'))).digest('hex').slice(0, 8); }
  catch (_) { return String(Date.now()); }
})();
function enviarHtmlConPixel(res, file) {
  fs.readFile(file, 'utf8', (err, html) => {
    if (err) return res.status(404).end();
    // Verificación de edad (+18) lo antes posible en el <head>
    let out = html.replace(/<head([^>]*)>/i, (m) => m + '\n<script src="/age-gate.js?v=' + AGE_GATE_V + '"></script>');
    out = out.includes('</head>')
      ? out.replace('</head>', META_PIXEL + '</head>')
      : out;
    // Que el navegador siempre pida la versión nueva de la página (Cloudflare
    // si no ponía 4 horas de caché y se veían textos antiguos)
    res.set('Cache-Control', 'no-cache');
    res.type('html').send(out);
  });
}

/* Páginas HTML (con Meta Pixel inyectado) — antes de los archivos estáticos */
app.get(['/', '/index.html'], (req, res) => enviarHtmlConPixel(res, path.join(__dirname, 'index.html')));
app.get('/politicas.html', (req, res) => enviarHtmlConPixel(res, path.join(__dirname, 'politicas.html')));
app.get(['/comprar', '/comprar.html'], (req, res) => enviarHtmlConPixel(res, path.join(__dirname, 'comprar.html')));
app.get(['/despachos', '/despachos.html'], (req, res) => enviarHtmlConPixel(res, path.join(__dirname, 'despachos.html')));
app.get(['/nosotros', '/nosotros.html'], (req, res) => enviarHtmlConPixel(res, path.join(__dirname, 'nosotros.html')));
app.get(['/eventos', '/eventos.html'], (req, res) => enviarHtmlConPixel(res, path.join(__dirname, 'eventos.html')));

/* Archivos estáticos de la página (imágenes, css, js, sitemap, etc.) */
app.use(express.static(path.join(__dirname)));
app.get('*', (req, res) => enviarHtmlConPixel(res, path.join(__dirname, 'index.html')));

const PORT = process.env.PORT || 8080;
app.listen(PORT, () => console.log(`Firulais escuchando en el puerto ${PORT}`));
